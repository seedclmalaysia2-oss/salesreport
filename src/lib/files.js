// Backend-backed file store for uploaded workbooks.
//
// Replaces the old localStorage registry. Files live in the private
// 'data-files' storage bucket, with a row in public.data_files carrying the
// parsed rows and the visibility flag. Every rule here is also enforced by RLS
// (see 0007_file_acl_and_admin.sql) — the UI checks below are for a decent
// experience, not for security. A user who forges a request still gets nothing
// back, because the database, not the browser, decides what is visible.

import { supabase, fetchAll, withTimeoutRetry } from "./supabase.js";
import { aggregate } from "./parseXlsx.js";
import { mergeMonthlyRowsByMonth, withUnassignedCustomers } from "./periods.js";
export { withUnassignedCustomers, UNASSIGNED_SP } from "./periods.js";

const BUCKET = "data-files";

export const VISIBILITY = {
  PRIVATE: "private", // admins only
  SP: "sp", // only the reps in allowed_sps
  SHARED: "shared", // every signed-in user
};

export const VISIBILITY_LABELS = {
  private: "Private",
  sp: "Team only",
  shared: "Everyone",
};

export const VISIBILITY_HELP = {
  private: "Only admins can see or download this file.",
  sp: "Visible to the reps listed, plus admins.",
  shared: "Visible to every signed-in user.",
};

function rowToEntry(r) {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    sp: r.sp,
    year: r.year,
    rowCount: r.row_count ?? 0,
    sizeBytes: Number(r.size_bytes ?? 0),
    storagePath: r.storage_path,
    visibility: r.visibility,
    allowedSps: r.allowed_sps ?? [],
    rows: r.rows_json ?? null,
    uploadedBy: r.uploaded_by,
    uploadedAt: r.uploaded_at ? new Date(r.uploaded_at).getTime() : null,
    deletedAt: r.deleted_at ? new Date(r.deleted_at).getTime() : null,
    // 0-based month indices this file has activity in (invoice/customer), or
    // null when unknown — drives the Data tab's in-use vs safe-to-delete badges.
    coveredMonths: Array.isArray(r.covered_months) ? r.covered_months.map(Number) : null,
  };
}

// Non-admins never receive trashed rows (RLS filters them), so the trash view
// is naturally admin-only without a second query.
//
// METADATA ONLY. Each data_files row also carries a large rows_json blob (a
// file's full parsed rows); selecting it for every file grew big enough that
// Postgres canceled the query — "canceling statement due to statement timeout"
// — and the Data tab couldn't load. The library table only needs the light
// columns, so we never fetch rows_json here. `rows` comes back null; the paths
// that actually need it (fact-table sync, the preview modal) pull it on demand
// via hydrateFileRows() / getFileRows(). Keeps opening the Data tab instant no
// matter how many megabytes of parsed rows are archived.
const FILE_META_COLS =
  "id,name,kind,sp,year,row_count,size_bytes,storage_path,visibility,allowed_sps,uploaded_by,uploaded_at,deleted_at,covered_months";
export async function listFiles() {
  // Paginated like every other bulk read (see fetchAll). A plain .select() stops
  // at PostgREST's 1000-row cap, and data_files keeps every superseded and
  // soft-deleted upload — past the cap, older files silently vanished from the
  // library and the Trash view, making them unrestorable.
  const rows = await fetchAll("data_files", FILE_META_COLS);
  rows.sort((a, b) => {
    const ta = a.uploaded_at ? Date.parse(a.uploaded_at) : 0;
    const tb = b.uploaded_at ? Date.parse(b.uploaded_at) : 0;
    return tb - ta;
  });
  return rows.map(rowToEntry);
}

// The parsed rows for a single file (the preview modal, or any one-off need).
// Small query — one row's rows_json — so it never approaches the timeout.
export async function getFileRows(id) {
  const { data, error } = await supabase
    .from("data_files")
    .select("rows_json")
    .eq("id", id)
    .single();
  if (error) throw error;
  return Array.isArray(data?.rows_json) ? data.rows_json : [];
}

// Groups files so no single read asks for too many rows; a bigger file goes alone.
export function hydrateBatches(files, maxFiles = 5, maxRows = 10000) {
  const out = [];
  let cur = [];
  let rows = 0;
  for (const f of files) {
    const n = f.rowCount || 0;
    if (cur.length && (cur.length >= maxFiles || rows + n > maxRows)) { out.push(cur); cur = []; rows = 0; }
    cur.push(f);
    rows += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

// Fill in `rows` for the given metadata entries (those still missing it), in
// small parallel batches so no single statement is huge. Returns NEW entries
// with rows populated; entries that already have rows (e.g. a just-uploaded or
// just-reprocessed file) are passed through untouched. This is the counterpart
// to the metadata-only listFiles(): sync paths call it right before they need
// the parsed rows, so the heavy JSON is fetched only when it's actually used.
export async function hydrateFileRows(files) {
  const need = (files || []).filter((f) => f && f.id && f.rows == null && !f.deletedAt);
  if (!need.length) return files || [];
  const byId = new Map();
  // Asking for every batch at once made them compete until one ran past the
  // statement timeout and stopped the whole Recalculate. Three at a time, sized
  // by rows, is both faster and keeps each statement short.
  const queue = hydrateBatches(need);
  const worker = async () => {
    while (queue.length) {
      const grp = queue.shift();
      const { data, error } = await withTimeoutRetry(() => supabase
        .from("data_files")
        .select("id,rows_json")
        .in("id", grp.map((f) => f.id)));
      if (error) throw error;
      for (const r of data || []) byId.set(r.id, Array.isArray(r.rows_json) ? r.rows_json : []);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return (files || []).map((f) => (byId.has(f.id) ? { ...f, rows: byId.get(f.id) } : f));
}

function storagePathFor(file) {
  const safe = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
  const unique =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `uploads/${unique}-${safe}`;
}

// Months (0–11) an invoice / Stock-Detail file has activity in, read from each
// parsed row's ISO date ("YYYY-MM-DD"). Used by the coverage-aware supersede so
// a new invoice upload only retires an older file whose months it fully contains.
function monthsCoveredFromInvoiceRows(rows) {
  const s = new Set();
  for (const r of rows || []) {
    const d = r?.date;
    if (typeof d === "string" && d.length >= 7) {
      const m = parseInt(d.slice(5, 7), 10);
      if (m >= 1 && m <= 12) s.add(m - 1);
    }
  }
  return s;
}

// Months (0–11) a "Sales Analysis by Customer" file has activity in: any month
// column with a non-zero figure across its customer rows.
function monthsCoveredFromCustomerRows(rows) {
  const s = new Set();
  for (const r of rows || []) {
    const m = r?.months;
    if (Array.isArray(m)) for (let i = 0; i < 12; i++) if (Number(m[i])) s.add(i);
  }
  return s;
}

// The covered-months array stored on data_files (ascending 0-based indices) for
// an upload — invoice from line dates, customer from the monthly columns; null
// for kinds the Data tab classifies by scope alone (brand/group/master).
function coveredMonthsForUpload(parsed) {
  const set =
    parsed.kind === "invoice" ? monthsCoveredFromInvoiceRows(parsed.rows)
    : parsed.kind === "customer" ? monthsCoveredFromCustomerRows(parsed.rows)
    : null;
  return set ? [...set].sort((a, b) => a - b) : null;
}

// Uploads bytes first, then the metadata row. If the row insert fails we remove
// the orphaned object — otherwise the bucket slowly fills with blobs that no
// data_files row points at, which are invisible to every policy and can only be
// cleaned up with the service_role key.
export async function uploadFile(file, parsed, { visibility = VISIBILITY.PRIVATE } = {}) {
  const path = storagePathFor(file);

  const { error: upErr } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, {
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      upsert: false,
    });
  if (upErr) throw new Error(`Upload failed for ${file.name}: ${upErr.message}`);

  const { data: sessionData } = await supabase.auth.getSession();
  const uid = sessionData?.session?.user?.id ?? null;

  const row = {
    name: parsed.file || file.name,
    kind: parsed.kind,
    sp: parsed.sp ?? null,
    year: parsed.year ?? null,
    row_count: parsed.rowCount ?? 0,
    size_bytes: file.size ?? 0,
    storage_path: path,
    visibility,
    // A workbook is named for exactly one rep, so scoping it to that rep is
    // the only sensible meaning of 'sp'.
    allowed_sps: parsed.sp ? [parsed.sp] : [],
    rows_json: parsed.rows ?? null,
    covered_months: coveredMonthsForUpload(parsed),
    uploaded_by: uid,
  };

  const { data, error } = await supabase
    .from("data_files")
    .insert(row)
    .select()
    .single();

  if (error) {
    // Roll the storage object back so the bucket doesn't fill with orphans
    // that no data_files row points at. Then surface a specific message for
    // the check-constraint failure so the admin knows a migration is missing
    // instead of blaming the file.
    await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
    const isKindCheck =
      /data_files_kind_check|violates check constraint.*kind/i.test(error.message || "");
    if (isKindCheck) {
      throw new Error(
        row.kind === "master"
          ? `Saving ${file.name} failed: the database does not accept customer-list files yet. ` +
            `Run supabase/migrations/0026_customer_master_kind.sql in the Supabase SQL Editor, then upload again.`
          : `Saving ${file.name} failed: the database is on an older migration that only allows kind='customer' or 'brand'. ` +
            `Apply supabase/migrations/0009_add_invoice_kind.sql in the SQL Editor, then try the upload again.`
      );
    }
    // A very large export (e.g. a full Jan–Oct Stock-Detail, ~50k lines) makes
    // the single data_files insert outrun the database statement timeout.
    // Monthly files (~5–8k lines) save fine and coexist by month coverage.
    if (error.code === "57014" || /statement timeout/i.test(error.message || "")) {
      throw new Error(
        `${file.name} is too large to save in one upload (${(row.row_count || 0).toLocaleString()} lines). ` +
        `Export it one month at a time (e.g. 01/01–31/01, 01/02–28/02 …) and upload those files together — ` +
        `each month is kept from the newest file that covers it.`
      );
    }
    throw new Error(`Saving ${file.name} failed: ${error.message}`);
  }

  // Auto-delete the files this upload replaces (soft-delete → trash), so the
  // library keeps the right live set instead of a growing pile of date-stamped
  // exports. Non-fatal: the new row is already saved, so a supersede hiccup just
  // leaves a duplicate to tidy on the Data tab.
  if (row.kind === "invoice" && Number.isFinite(row.year)) {
    // COVERAGE-AWARE supersede for Stock-Detail / invoice files. The export is
    // NOT always a cumulative year-to-date file: since ~Sep 2026 the owner
    // uploads PERIOD slices (Jan–Aug, then Sep, then Oct, then daily Nov), and
    // the HQ Report + weekly merge take each calendar month from the newest file
    // that covers it (mergeDatedRowsByMonth, loadStockDetailRows). So only
    // soft-delete a prior live invoice file for the year whose month-coverage is
    // a SUBSET of this upload's: a cumulative, or a newer re-export of the SAME
    // period, retires the slices it contains (keeping the weekly sync light),
    // but a DISTINCT period (an Oct file vs this Nov file) is KEPT so no month is
    // dropped. Plain by-(kind,year) supersede wrongly emptied Jan–Oct from the
    // HQ Report once the exports went period-based.
    const newMonths = monthsCoveredFromInvoiceRows(parsed.rows);
    if (newMonths.size) {
      const { data: existing, error: exErr } = await supabase
        .from("data_files")
        .select("id, rows_json")
        .eq("kind", "invoice")
        .eq("year", row.year)
        .is("deleted_at", null)
        .neq("id", data.id);
      if (exErr) {
        console.warn(`Could not read prior invoice files to supersede ${row.name}:`, exErr.message);
      } else {
        const toTrash = (existing || [])
          .filter((e) => {
            const em = monthsCoveredFromInvoiceRows(e.rows_json);
            return em.size > 0 && [...em].every((m) => newMonths.has(m));
          })
          .map((e) => e.id);
        if (toTrash.length) {
          const { error } = await supabase
            .from("data_files")
            .update({ deleted_at: new Date().toISOString() })
            .in("id", toTrash);
          if (error) console.warn(`Could not supersede prior invoice copies of ${row.name}:`, error.message);
        }
      }
    }
  } else {
    // Customer / brand / group keep the classic same-name replacement — a
    // date-ranged customer export's period files must coexist (unioned
    // month-by-month), so a new upload retires only the same-NAME copy. The
    // customer master list ("Customer Data <year>.xlsx") is a full snapshot, so
    // the newest upload replaces every other live master file whatever its name.
    let supersede = supabase
      .from("data_files")
      .update({ deleted_at: new Date().toISOString() })
      .is("deleted_at", null)
      .neq("id", data.id);
    supersede =
      row.kind === "master"
        ? supersede.eq("kind", "master")
        : supersede.eq("name", row.name);
    const { error: supErr } = await supersede;
    if (supErr) console.warn(`Could not supersede prior copies of ${row.name}:`, supErr.message);
  }

  return rowToEntry(data);
}

// Replaces the bytes + parsed rows of an existing entry, keeping its id and
// visibility. The old object is removed after the row points at the new one.
export async function replaceFile(entry, file, parsed) {
  const path = storagePathFor(file);

  const { error: upErr } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, {
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      upsert: false,
    });
  if (upErr) throw new Error(`Upload failed for ${file.name}: ${upErr.message}`);

  const { data, error } = await supabase
    .from("data_files")
    .update({
      name: parsed.file || file.name,
      kind: parsed.kind,
      sp: parsed.sp ?? null,
      year: parsed.year ?? null,
      row_count: parsed.rowCount ?? 0,
      size_bytes: file.size ?? 0,
      storage_path: path,
      allowed_sps: parsed.sp ? [parsed.sp] : entry.allowedSps ?? [],
      rows_json: parsed.rows ?? null,
      uploaded_at: new Date().toISOString(),
      deleted_at: null,
    })
    .eq("id", entry.id)
    .select()
    .single();

  if (error) {
    await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
    throw new Error(`Update failed: ${error.message}`);
  }
  if (entry.storagePath && entry.storagePath !== path) {
    await supabase.storage.from(BUCKET).remove([entry.storagePath]).catch(() => {});
  }
  return rowToEntry(data);
}

export async function setVisibility(entry, visibility, allowedSps) {
  const patch = { visibility };
  if (Array.isArray(allowedSps)) patch.allowed_sps = allowedSps;
  const { data, error } = await supabase
    .from("data_files")
    .update(patch)
    .eq("id", entry.id)
    .select()
    .single();
  if (error) throw new Error(`Could not change visibility: ${error.message}`);
  return rowToEntry(data);
}

export async function softDeleteFile(entry) {
  const { data, error } = await supabase
    .from("data_files")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", entry.id)
    .select()
    .single();
  if (error) throw new Error(`Could not trash file: ${error.message}`);
  return rowToEntry(data);
}

export async function restoreFile(entry) {
  const { data, error } = await supabase
    .from("data_files")
    .update({ deleted_at: null })
    .eq("id", entry.id)
    .select()
    .single();
  if (error) throw new Error(`Could not restore file: ${error.message}`);
  return rowToEntry(data);
}

export async function purgeFile(entry) {
  if (entry.storagePath) {
    await supabase.storage.from(BUCKET).remove([entry.storagePath]).catch(() => {});
  }
  const { error } = await supabase.from("data_files").delete().eq("id", entry.id);
  if (error) throw new Error(`Could not delete file: ${error.message}`);
}

// Signed URL rather than a public one: the bucket is private, and the signature
// is only minted if the caller passes the storage read policy.
export async function downloadUrl(entry) {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(entry.storagePath, 60, { download: entry.name });
  if (error) throw new Error(`Could not prepare download: ${error.message}`);
  return data.signedUrl;
}

// Rebuild dashboard aggregates from whatever files this user is allowed to see.
// Returns null when there is nothing visible, so callers fall back to the
// server tables rather than rendering an empty dashboard.
export function recomputeFromFiles(files) {
  const active = files.filter((f) => !f.deletedAt && Array.isArray(f.rows));
  if (!active.length) return null;
  const customerRows = [];
  const brandRows = [];
  const custGroups = new Map(); // "sp|year" -> [file], merged month by month
  for (const f0 of active) {
    const f = f0.kind === "customer" ? withUnassignedCustomers(f0) : f0;
    if (f.kind === "customer") {
      const key = `${f.sp}|${f.year}`;
      if (!custGroups.has(key)) custGroups.set(key, []);
      custGroups.get(key).push(f);
    } else if (f.kind === "brand") brandRows.push(...f.rows);
  }
  for (const grp of custGroups.values()) customerRows.push(...mergeMonthlyRowsByMonth(grp));
  if (!customerRows.length && !brandRows.length) return null;
  return aggregate(customerRows, brandRows);
}
