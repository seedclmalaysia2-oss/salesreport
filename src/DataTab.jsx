// Data tab — admin-only file library.
//
// Uploaded workbooks live in the private 'data-files' bucket with a row in
// public.data_files. They are for admins only; regular users never see this
// tab and RLS returns them nothing from data_files or the bucket even if they
// call the API directly. This component is only ever rendered for an admin
// (Dashboard gates it), but nothing here is load-bearing for security — the
// database is.

import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { parseFile, parseFilename } from "./lib/parseXlsx.js";
import {
  listFiles, uploadFile, replaceFile,
  softDeleteFile, restoreFile, purgeFile, downloadUrl,
  hydrateFileRows, getFileRows,
} from "./lib/files.js";
import FileNameTip from "./FileNameTip.jsx";
import { FILE_GUIDE, fileTitle, weeklyOverdueDays } from "./lib/fileGuide.js";
import { classifyFileRoles } from "./lib/fileRoles.js";
import {
  syncWeeklyFromFiles, invoiceFilesFrom, productSyncWarning,
  syncCustomersFromFiles, syncBrandsFromFiles, checkBrandTotal,
} from "./lib/weekly.js";
import { fetchAll } from "./lib/supabase.js";

const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function fmtSize(n) {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Human label for an entry. Prefers the filename over the DB kind so files
// that were parsed via a newer format (e.g. "Stock Sales Analysis - Detail")
// don't get labelled by their legacy 'invoice' DB kind. Falls back to the
// kind alone when only the kind is known (grouping headers etc.).
function detectedLabel(entryOrKind) {
  const kind = typeof entryOrKind === "string" ? entryOrKind : entryOrKind?.kind;
  const name = typeof entryOrKind === "string" ? null : entryOrKind?.name;
  if (name) {
    if (/^Stock Sales Analysis - Detail\b/i.test(name))       return "Stock Sales Analysis - Detail";
    if (/^Customer Invoice Listing\b/i.test(name))            return "Customer Invoice Listing";
    if (/Sales Analysis by customer\b/i.test(name) || /^Sales Analysis\s+\d{4}\b/i.test(name)) return "Sales Analysis · Customer";
    if (/Stock Sales Analysis - Summary by [Bb]rand\b/i.test(name)) return "Stock Sales · Brand";
    if (/^Customer (Data|List|Master)\b/i.test(name))          return "Customer List";
  }
  if (kind === "customer") return "Sales Analysis · Customer";
  if (kind === "brand") return "Stock Sales · Brand";
  if (kind === "invoice") return "Customer Invoice Listing"; // legacy fallback
  if (kind === "master") return "Customer List";
  if (kind === "group") return "Stock Sales · Product Group";
  return kind || "Unknown";
}

function kindColor(kind) {
  if (kind === "customer") return "var(--st-ok)";
  if (kind === "brand") return "var(--st-alt)";
  if (kind === "invoice") return "var(--st-info)";
  if (kind === "master") return "var(--st-watch)";
  return "rgba(var(--tint),0.55)";
}

function fmtDate(ts) {
  return ts
    ? new Date(ts).toLocaleString("en-MY", { day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" })
    : "—";
}

// Key like "2026-05" for grouping and label like "May 2026" for display. Files
// with no uploadedAt fall into an "Unknown" bucket that sorts last.
function monthKeyFor(ts) {
  if (!ts) return "unknown";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabelFor(key) {
  if (key === "unknown") return "Unknown date";
  const [y, m] = key.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

const Card = ({children, style}) => (
  <div style={{background:"rgba(var(--tint),0.02)",border:"1px solid rgba(var(--tint),0.06)",borderRadius:14,padding:20,marginBottom:20,...style}}>
    {children}
  </div>
);

const KPI = ({label, value, sub, color}) => (
  <div style={{flex:"1 1 180px",background:"rgba(var(--tint),0.02)",border:"1px solid rgba(var(--tint),0.06)",borderRadius:14,padding:"16px 18px"}}>
    <div style={{fontSize:10,textTransform:"uppercase",letterSpacing:1.2,color:"rgba(var(--tint),0.66)",marginBottom:6}}>{label}</div>
    <div style={{fontSize:20,fontWeight:700,color,fontFamily:"'Space Mono',monospace"}}>{value}</div>
    {sub && <div style={{fontSize:11,color:"rgba(var(--tint),0.65)",marginTop:4}}>{sub}</div>}
  </div>
);

const thStyle = {
  textAlign: "left", padding: "10px 14px", fontSize: 10, fontWeight: 600,
  letterSpacing: 1, color: "rgba(var(--tint),0.66)",
  borderBottom: "1px solid rgba(var(--tint),0.06)", textTransform: "uppercase",
  fontFamily: "'DM Sans',sans-serif", whiteSpace: "nowrap",
};

const tdStyle = {
  padding: "10px 14px", borderBottom: "1px solid rgba(var(--tint),0.04)",
  verticalAlign: "middle",
};

function actionBtn(color, disabled = false) {
  return {
    background: "transparent",
    // `color + "55"` only worked while `color` was a raw hex; it is a CSS var
    // now. The disabled border also derives from the tint ramp rather than a
    // flat white alpha, which was near-invisible on the light theme.
    border: `1px solid ${disabled ? "rgba(var(--tint),0.10)" : `color-mix(in srgb, ${color} 33%, transparent)`}`,
    color: disabled ? "rgba(var(--tint),0.25)" : color,
    borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    fontFamily: "'DM Sans',sans-serif", whiteSpace: "nowrap",
  };
}

// Stringify anything we might `throw` in this file — plain strings, Error
// instances, Supabase PostgrestError objects ({message, details, hint, code}),
// or bare objects that used to fall through to the useless "[object Object]".
// Prefer whichever field carries the human-readable text.
function fmtErr(e) {
  if (e == null) return "unknown error";
  if (typeof e === "string") return e;
  const parts = [];
  if (e.message) parts.push(e.message);
  if (e.details) parts.push(`(${e.details})`);
  if (e.hint)    parts.push(`hint: ${e.hint}`);
  if (e.code && !parts.length) parts.push(`code ${e.code}`);
  if (parts.length) return parts.join(" ");
  try {
    const j = JSON.stringify(e);
    if (j && j !== "{}") return j;
  } catch { /* fall through */ }
  return String(e);
}

export default function DataTab({ data, onRefresh }) {
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [showTrash, setShowTrash] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [selectedFiles, setSelectedFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(null);

  // Sorting + quick search. Defaults to newest-first, which is what the list
  // did before it was sortable.
  const [sort, setSort] = useState({ key: "uploadedAt", dir: "desc" });
  const [query, setQuery] = useState("");

  const toggleSort = (key) =>
    setSort(s => (s.key === key
      ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
      // First click on a new column: names read best A->Z, but dates and
      // sizes are almost always wanted biggest/newest first.
      : { key, dir: (key === "uploadedAt" || key === "sizeBytes") ? "desc" : "asc" }));

  const dropRef = useRef(null);
  const inputRef = useRef(null);
  const updateInputRef = useRef(null);
  const updateTargetRef = useRef(null);

  // listFiles() is a paginated read that can outlive this panel if the admin
  // switches tabs while it is in flight. FilePreviewModal already guards this
  // way; the file list did not.
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const refresh = async () => {
    setLoading(true);
    try {
      const list = await listFiles();
      if (!mountedRef.current) return list;
      setFiles(list);
      // Only clear a previous list-load failure. The upload handler calls
      // refresh() right after setting its "N file(s) failed" error, and
      // clearing it here made a failed upload look like nothing happened.
      setError(prev => (prev && prev.startsWith("Could not load files") ? null : prev));
      return list;
    } catch (e) {
      if (mountedRef.current) setError(`Could not load files: ${fmtErr(e)}`);
      return null;
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  useEffect(() => { refresh(); }, []);

  // Push the invoice-listing numbers into the weekly_sales board. This is the
  // link that makes an upload on this tab actually show up on the Weekly Sales
  // view — before, the two were disconnected. Idempotent, so the manual button
  // can also backfill files uploaded before this existed. `silent` suppresses
  // the "nothing to sync" note during the automatic post-upload run.
  const runWeeklySync = async (list, { silent = false } = {}) => {
    setSyncing(true);
    setError(null);
    try {
      // listFiles() is metadata-only, so pull the parsed rows for the invoice
      // files before the sync can bucket them into weeks.
      const hydrated = await hydrateFileRows(list ?? files);
      const res = await syncWeeklyFromFiles(hydrated);
      if (res.rows > 0) {
        setNotice(
          `Weekly Sales updated — ${res.weeks} week${res.weeks === 1 ? "" : "s"} ` +
          `synced from ${res.files} invoice file${res.files === 1 ? "" : "s"} ` +
          `(${res.periodStart} → ${res.periodEnd}). Open the Overview tab to see it.` +
          productSyncWarning(res)
        );
        onRefresh?.();
      } else if (!silent) {
        setNotice("No invoice rows to sync yet — upload a Customer Invoice Listing first.");
      }
      return res;
    } catch (e) {
      setError(`Weekly sync failed: ${fmtErr(e)}`);
      return null;
    } finally {
      setSyncing(false);
    }
  };

  // Count by kind, not invoiceFilesFrom() — the file list is metadata-only
  // (no parsed rows), and invoiceFilesFrom() gates on Array.isArray(f.rows).
  const invoiceFileCount = useMemo(
    () => files.filter(f => f.kind === "invoice" && !f.deletedAt).length,
    [files]
  );

  // Step-by-step recalculate with a visible checklist. Each stage sets its own
  // status (pending / running / done / error) plus a short numeric result so the
  // admin can watch the work happen instead of clicking a button that "silently
  // did something". We do the fetches directly here (via fetchAll) rather than
  // just calling onRefresh, so every stage's row count is visible before the
  // parent picks up the same data on its own re-fetch.
  const RECALC_STAGES = [
    { id: "files",       label: "Reload file library" },
    { id: "pushCust",    label: "Push customer files → customers_data (charts)" },
    { id: "pushBrand",   label: "Push brand files → brand_sales_data (charts)" },
    { id: "weekly",      label: "Sync invoice listings → weekly board" },
    { id: "customers",   label: "Fetch customer sales rows" },
    { id: "targets",     label: "Fetch monthly sales targets" },
    { id: "weeklyDb",    label: "Fetch weekly sales rows" },
    { id: "brands",      label: "Fetch brand sales rows (largest)" },
    { id: "reload",      label: "Refresh every dashboard chart" },
  ];
  const [recalculating, setRecalculating] = useState(false);
  const [lastRecalcAt, setLastRecalcAt] = useState(null);
  const [recalcSteps, setRecalcSteps] = useState({}); // { id: { status, detail } }

  const setStep = (id, patch) =>
    setRecalcSteps(prev => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));

  const recalcAll = async () => {
    setRecalculating(true);
    setError(null);
    setNotice(null);
    // Seed every stage as "pending" so the checklist renders in full from step 0.
    setRecalcSteps(Object.fromEntries(RECALC_STAGES.map(s => [s.id, { status: "pending" }])));

    let failed = false;
    const softErrors = [];
    const runStage = async (id, task) => {
      setStep(id, { status: "running" });
      const t0 = performance.now();
      try {
        const detail = await task();
        const ms = Math.round(performance.now() - t0);
        setStep(id, { status: "done", detail, ms });
        return detail;
      } catch (e) {
        setStep(id, { status: "error", detail: fmtErr(e) });
        failed = true;
        throw e;
      }
    };
    // Soft variant used for the fetch stages: report the failure on the row
    // but keep going, so a downstream fetch or the parent-refresh at the end
    // still runs. Steps that already wrote to the DB (customer/brand push,
    // weekly sync) MUST remain hard runStage — those failing means the DB
    // isn't in the state we're about to render.
    const runStageSoft = async (id, task) => {
      setStep(id, { status: "running" });
      const t0 = performance.now();
      try {
        const detail = await task();
        const ms = Math.round(performance.now() - t0);
        setStep(id, { status: "done", detail, ms });
        return detail;
      } catch (e) {
        const msg = fmtErr(e);
        setStep(id, { status: "error", detail: msg });
        softErrors.push(`${id}: ${msg}`);
        return null;
      }
    };

    let list = [];
    let hydrated = [];
    try {
      // 1. File library. runStage returns the DETAIL string for the UI, so we
      // capture the real list into the outer scope for later stages instead of
      // reusing the return value (which would leave `list` as the detail text
      // — the "(s || []).filter is not a function" bug). listFiles() is
      // metadata-only, so hydrate the parsed rows here — every push/sync stage
      // below needs them, and doing it once keeps it to a single fetch pass.
      await runStage("files", async () => {
        list = await listFiles();
        setFiles(list);
        hydrated = await hydrateFileRows(list);
        const n = list.filter(f => !f.deletedAt).length;
        return `${n} active file${n === 1 ? "" : "s"}`;
      });

      // 2. Push customer files → customers_data. This is the missing link that
      // makes uploaded workbooks actually change the charts: for each (sp, year)
      // the newest uploaded customer file replaces every row in customers_data
      // for that scope. Re-uploading a file with the same name just makes it
      // the newest and it wins. Empty files are skipped (see weekly.js) — the
      // skip list is echoed on the checklist row so a coverage gap is visible.
      await runStage("pushCust", async () => {
        const res = await syncCustomersFromFiles(hydrated);
        if (res.scopes === 0 && (!res.skipped || res.skipped.length === 0)) {
          return "no customer files to push";
        }
        const preview = res.scopeLabels.slice(0, 3).join(", ");
        const more = res.scopeLabels.length > 3 ? ` +${res.scopeLabels.length - 3} more` : "";
        const skip = res.skipped?.length
          ? ` · skipped ${res.skipped.length}: ${res.skipped.slice(0, 2).join(", ")}${res.skipped.length > 2 ? "…" : ""}`
          : "";
        return `${res.rows.toLocaleString()} rows across ${res.scopes} scope${res.scopes === 1 ? "" : "s"} (${preview}${more})${skip}`;
      });

      // 3. Push brand files → brand_sales_data (same shape as step 2).
      await runStage("pushBrand", async () => {
        const res = await syncBrandsFromFiles(hydrated);
        if (res.scopes === 0 && (!res.skipped || res.skipped.length === 0)) {
          return "no brand files to push";
        }
        const preview = res.scopeLabels.slice(0, 3).join(", ");
        const more = res.scopeLabels.length > 3 ? ` +${res.scopeLabels.length - 3} more` : "";
        const skip = res.skipped?.length
          ? ` · skipped ${res.skipped.length}: ${res.skipped.slice(0, 2).join(", ")}${res.skipped.length > 2 ? "…" : ""}`
          : "";
        return `${res.rows.toLocaleString()} rows across ${res.scopes} scope${res.scopes === 1 ? "" : "s"} (${preview}${more})${skip}`;
      });

      // 4. Invoice → weekly sync (idempotent). Skip cleanly when no invoice
      // files are present, but still mark the step "done" so the checklist
      // reads as complete rather than stuck.
      const invoiceCount = list.filter(f => f.kind === "invoice" && !f.deletedAt).length;
      if (invoiceCount === 0) {
        setStep("weekly", { status: "done", detail: "no invoice files to sync" });
      } else {
        await runStage("weekly", async () => {
          const res = await syncWeeklyFromFiles(hydrated);
          const prod = res.products?.error
            ? ` · product trend FAILED (${productSyncWarning(res).trim()})`
            : res.products?.rows ? ` · ${res.products.rows.toLocaleString()} product-month rows` : "";
          if (res.rows === 0) return `already in sync (${invoiceCount} file${invoiceCount === 1 ? "" : "s"})`;
          return `${res.weeks} week${res.weeks === 1 ? "" : "s"} · ${res.rows} rep-week rows${prod}`;
        });
      }

      // 3-6. Pull each dashboard table directly so the row counts are visible
      // per source. Wrapped in runStageSoft so a fetch failure (e.g. an RLS
      // permission slip) doesn't skip the parent-refresh below — the writes
      // above already landed, and the parent must still be told to re-render
      // or every chart stays on pre-Recalculate data.
      await runStageSoft("customers", async () => {
        const rows = await fetchAll("customers_data", "sp,year,customer,months,total");
        return `${rows.length.toLocaleString()} rows`;
      });
      await runStageSoft("targets", async () => {
        const rows = await fetchAll("sales_targets", "year,month,sp,target_amt");
        return `${rows.length.toLocaleString()} rows`;
      });
      await runStageSoft("weeklyDb", async () => {
        const rows = await fetchAll("weekly_sales", "period_start,period_end,sp,amount,uploaded_at");
        return `${rows.length.toLocaleString()} rows`;
      });
      await runStageSoft("brands", async () => {
        const rows = await fetchAll("brand_sales_data", "sp,year,customer,brand,amt,qty");
        return `${rows.length.toLocaleString()} rows`;
      });

      // 7. Nudge the parent to actually re-render every chart with fresh data.
      // The parent's own useEffect will re-run these same fetches — quick since
      // Supabase's connection is warm — and produce new object references so
      // memoised charts recompute.
      await runStage("reload", async () => {
        onRefresh?.();
        return "signalled parent refresh";
      });

      setLastRecalcAt(Date.now());
      if (softErrors.length) {
        // Writes went through but at least one fetch step erred (typically the
        // RLS grants on current_user_is_admin / current_user_visible_sps are
        // missing — see supabase/migrations/0013_grant_execute_on_helpers.sql).
        // Surface the actual message so it isn't a mystery.
        setError(
          `Recalculate finished with ${softErrors.length} fetch step${softErrors.length === 1 ? "" : "s"} failing:\n` +
          softErrors.join("\n") +
          `\n\nThe writes above succeeded; the missing piece is usually a Supabase RLS grant. Run supabase/migrations/0013_grant_execute_on_helpers.sql in the SQL editor.`
        );
        setNotice(
          `Writes completed, dashboard reload attempted despite fetch errors — reload the page (Ctrl+Shift+R) if charts still look stale.`
        );
      } else {
        setNotice(`Recalculated · all ${RECALC_STAGES.length} steps green · dashboard now shows the latest data.`);
      }
    } catch (e) {
      // The step that threw has already been marked "error"; leave the rest as
      // "pending" so the admin can see where it stopped.
      setError(`Recalculate stopped: ${fmtErr(e)}`);
    } finally {
      setRecalculating(false);
    }
    void failed; // referenced above via setStep; suppress "unused" nag if enabled
  };

  // Live (non-trashed) files, narrowed by the search box and ordered by the
  // current sort. Sorting on 'kind' uses the label shown in the Type column so
  // A->Z matches what the eye reads, not the internal 'customer'/'brand' value.
  const active = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = files.filter(f => !f.deletedAt);
    if (q) {
      list = list.filter(f =>
        (f.name || "").toLowerCase().includes(q) ||
        (f.sp || "").toLowerCase().includes(q) ||
        String(f.year || "").includes(q) ||
        detectedLabel(f).toLowerCase().includes(q)
      );
    }
    const { key, dir } = sort;
    const mul = dir === "asc" ? 1 : -1;
    const val = (f) => (key === "kind" ? detectedLabel(f) : f[key]);
    return [...list].sort((a, b) => {
      const av = val(a), bv = val(b);
      if (typeof av === "string" || typeof bv === "string") {
        // numeric:true so "Alan 2022" sorts before "Alan 2023" naturally
        return mul * String(av ?? "").localeCompare(String(bv ?? ""), undefined, {
          numeric: true, sensitivity: "base",
        });
      }
      return mul * ((av ?? 0) - (bv ?? 0));
    });
  }, [files, sort, query]);

  // How the list is bucketed. 'type' groups by file kind (customer / brand /
  // invoice) which is what most admins want when scanning the library; 'month'
  // groups by upload date. Sticky per browser so admins don't have to re-pick
  // on every visit.
  const [groupBy, setGroupBy] = useState(() => {
    try { return localStorage.getItem("dataTab.groupBy") || "type"; } catch { return "type"; }
  });
  useEffect(() => {
    try { localStorage.setItem("dataTab.groupBy", groupBy); } catch {}
  }, [groupBy]);

  // Group active files by the selected axis. Each group keeps the current
  // sort order for the files inside it.
  const grouped = useMemo(() => {
    const buckets = new Map();
    if (groupBy === "type") {
      for (const entry of active) {
        const key = entry.kind || "other";
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
      }
      const keys = [...buckets.keys()].sort((a, b) => {
        const ai = FILE_GUIDE[a]?.no ?? 99;
        const bi = FILE_GUIDE[b]?.no ?? 99;
        return ai - bi || a.localeCompare(b);
      });
      return keys.map(key => {
        const entries = buckets.get(key);
        // Reflect the actual filename subtypes in the header rather than the
        // static kind label — a group of 'invoice'-kind files can contain
        // Stock Sales Detail files, Customer Invoice Listings, or both.
        const subtypes = [...new Set(entries.map(e => detectedLabel(e)))];
        const label = fileTitle(key) || (subtypes.length === 1 ? subtypes[0] : subtypes.join(" · "));
        return {
          key,
          label,
          color: kindColor(key),
          entries,
          // From every file of this kind, not just the ones a search left on screen.
          overdue: weeklyOverdueDays(key, files.filter(f => f.kind === key)),
          totalSize: entries.reduce((s, e) => s + (e.sizeBytes || 0), 0),
        };
      });
    }
    // groupBy === "month"
    for (const entry of active) {
      const key = monthKeyFor(entry.uploadedAt);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(entry);
    }
    const keys = [...buckets.keys()].sort((a, b) => {
      if (a === "unknown") return 1;
      if (b === "unknown") return -1;
      return b.localeCompare(a);
    });
    return keys.map(key => ({
      key,
      label: monthLabelFor(key),
      color: "rgba(var(--tint),0.69)",
      entries: buckets.get(key),
      totalSize: buckets.get(key).reduce((s, e) => s + (e.sizeBytes || 0), 0),
    }));
  }, [active, files, groupBy]);

  // Which group sections are expanded. Keys include the group-by axis so
  // switching between Type and Month keeps each layout's open state separate.
  // Everything starts collapsed on every visit — the admin asked to land on a
  // tidy, all-hidden list and open only what they need (nothing auto-expands).
  const [openGroups, setOpenGroups] = useState(() => new Set());

  // Row selection for bulk delete. Ids reference data_files rows; a soft-delete
  // (move to trash, restorable) is applied so bulk delete is as safe as the
  // per-row Remove button.
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const groupKey = (k) => `${groupBy}:${k}`;
  const toggleGroup = (key) => {
    setOpenGroups(prev => {
      const next = new Set(prev);
      const scoped = groupKey(key);
      if (next.has(scoped)) next.delete(scoped);
      else next.add(scoped);
      return next;
    });
  };
  const expandAllGroups = () => setOpenGroups(prev => {
    const next = new Set(prev);
    grouped.forEach(g => next.add(groupKey(g.key)));
    return next;
  });
  const collapseAllGroups = () => setOpenGroups(prev => {
    const next = new Set(prev);
    grouped.forEach(g => next.delete(groupKey(g.key)));
    return next;
  });

  const liveCount = useMemo(() => files.filter(f => !f.deletedAt).length, [files]);
  const trashed = useMemo(
    () => files.filter(f => f.deletedAt).sort((a,b) => (b.deletedAt||0) - (a.deletedAt||0)),
    [files]
  );

  const onDownload = async (entry) => {
    setBusyId(entry.id);
    try {
      const url = await downloadUrl(entry);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      setError(fmtErr(e));
    } finally {
      setBusyId(null);
    }
  };

  const addFiles = (picked) => {
    setSelectedFiles(prev => {
      const seen = new Set(prev.map(f => f.name));
      return [...prev, ...picked.filter(f => !seen.has(f.name))];
    });
    setError(null);
  };

  const onDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dropRef.current) dropRef.current.style.borderColor = "rgba(var(--tint),0.1)";
    addFiles([...e.dataTransfer.files].filter(f => f.name.endsWith(".xlsx")));
  };

  const onUploadClick = async () => {
    const valid = selectedFiles.filter(f => parseFilename(f.name));
    if (!valid.length) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    const failures = [];
    let done = 0;
    for (const file of valid) {
      setProgress({ index: done, total: valid.length, file: file.name });
      try {
        const parsed = await parseFile(file);
        const problem = parsed.ok ? await checkBrandTotal(parsed) : parsed.error;
        if (problem) failures.push(`${file.name}: ${problem}`);
        else await uploadFile(file, parsed);
      } catch (e) {
        failures.push(`${file.name}: ${fmtErr(e)}`);
      }
      done += 1;
    }
    setProgress(null);
    setUploading(false);
    setSelectedFiles([]);
    if (failures.length) setError(`${failures.length} file(s) failed:\n${failures.join("\n")}`);
    const okCount = valid.length - failures.length;
    if (okCount > 0) setNotice(`Uploaded ${okCount} file${okCount === 1 ? "" : "s"}.`);
    const list = await refresh();
    // Push the freshly-uploaded workbooks into the fact tables the charts read
    // from. This is what makes an upload change what visitors see — before this,
    // customer/brand files only archived to data_files and every chart stayed
    // frozen. Best-effort: a sync failure surfaces as an inline error but does
    // not undo the upload itself.
    if (okCount > 0 && list) {
      // Map each uploaded file to its canonical fact-table kind. Two traps in
      // filename-based detection this avoids: (1) "Stock Sales Analysis - Detail"
      // is an INVOICE-kind file that feeds the Weekly board — NOT a brand file —
      // even though its name starts "Stock Sales…" like the brand summary does;
      // (2) the Weekly board is also fed by "Customer Invoice Listing". Deriving
      // the kind explicitly means a Stock-Detail upload syncs weekly, not brands.
      const parsedKindOf = (name) => {
        const k = parseFilename(name)?.kind || "";
        if (/Sales Analysis by customer/i.test(k)) return "customer";
        if (/Summary by brand/i.test(k))           return "brand";
        if (/Customer Invoice Listing/i.test(k) ||
            /Stock Sales Analysis - Detail/i.test(k)) return "invoice";
        return null;
      };
      const kinds = new Set(valid.map((f) => parsedKindOf(f.name)).filter(Boolean));
      // listFiles() is metadata-only — pull the parsed rows before any sync.
      const hydrated = await hydrateFileRows(list);
      const syncErrors = [];
      try {
        if (kinds.has("customer")) {
          const r = await syncCustomersFromFiles(hydrated);
          if (r.scopes > 0) setNotice(
            `Uploaded ${okCount} file${okCount === 1 ? "" : "s"} · pushed ${r.rows.toLocaleString()} customer rows to the dashboard.`
          );
        }
      } catch (e) { syncErrors.push(`customer sync: ${fmtErr(e)}`); }
      try {
        if (kinds.has("brand")) {
          const r = await syncBrandsFromFiles(hydrated);
          if (r.scopes > 0) setNotice(
            `Uploaded ${okCount} file${okCount === 1 ? "" : "s"} · pushed ${r.rows.toLocaleString()} brand rows to the dashboard.`
          );
        }
      } catch (e) { syncErrors.push(`brand sync: ${fmtErr(e)}`); }
      if (kinds.has("invoice")) {
        // Stock Sales Analysis - Detail / Customer Invoice Listing → Weekly board.
        // runWeeklySync sets its own "Weekly Sales updated…" notice on success.
        await runWeeklySync(hydrated, { silent: true });
      }
      if (syncErrors.length) {
        setError(
          `Files uploaded, but pushing to the charts hit an error. ` +
          `Click Recalculate to retry.\n${syncErrors.join("\n")}`
        );
      } else {
        // Same guardrail as the per-row Update: if this batch touched only
        // customer/brand files (no invoice/stock-detail), the Weekly Sales card
        // did NOT move — say so, so nobody reads that as a failure.
        if (!kinds.has("invoice") && (kinds.has("customer") || kinds.has("brand"))) {
          setNotice(prev =>
            `${prev || `Uploaded ${okCount} file${okCount === 1 ? "" : "s"}.`} ` +
            `Note: the Weekly Sales card is fed by the "Stock Sales Analysis - Detail" file — ` +
            `upload that to refresh the weekly numbers.`
          );
        }
        // Force every chart on every tab to recompute against the freshly
        // pushed fact-table rows. Without this the upload lands but the
        // dashboard keeps rendering the previous fetch.
        onRefresh?.();
      }
    }
  };

  const onUpdateFile = (entry) => {
    updateTargetRef.current = entry.id;
    updateInputRef.current?.click();
  };

  const onUpdateFilePicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const targetId = updateTargetRef.current;
    updateTargetRef.current = null;
    if (!file || !targetId) return;
    const target = files.find(f => f.id === targetId);
    if (!target) return;
    setBusyId(targetId);
    setError(null);
    try {
      const parsed = await parseFile(file);
      const problem = parsed.ok ? await checkBrandTotal(parsed) : parsed.error;
      if (problem) {
        setError(`Update failed: ${problem}`);
        return;
      }
      const updated = await replaceFile(target, file, parsed);
      const nextFiles = files.map(f => (f.id === updated.id ? updated : f));
      setFiles(nextFiles);
      // Kind-aware confirmation. The recurring confusion: updating a
      // "Sales Analysis by customer" file leaves the Weekly Sales card
      // unchanged, because that card is fed ONLY by the invoice-kind file
      // (Stock Sales Analysis - Detail / Customer Invoice Listing) — never by
      // customer or brand files. Say so here so nobody expects a customer or
      // brand update to move the weekly numbers. Invoice updates fall through
      // to runWeeklySync below, which sets its own "Weekly Sales updated…" note.
      if (updated.kind === "customer") {
        setNotice(
          `"${updated.name}" replaced — customer charts updated. ` +
          `Heads up: the Weekly Sales card reads the "Stock Sales Analysis - Detail" file, ` +
          `not this one — update that file to refresh the weekly numbers.`
        );
      } else if (updated.kind === "brand") {
        setNotice(
          `"${updated.name}" replaced — brand charts updated. ` +
          `(The Weekly Sales card is fed by the "Stock Sales Analysis - Detail" file, not this one.)`
        );
      } else {
        setNotice(`"${updated.name}" replaced.`);
      }
      // Replacing a workbook is the whole point of the Update button — the
      // dashboard must reflect the newer numbers immediately. Route each kind
      // through its fact-table sync, then nudge every chart to recompute.
      try {
        // The list is metadata-only. Without the other files' rows, a customer
        // update would rebuild its whole year from this one file.
        if (updated.kind === "customer") await syncCustomersFromFiles(await hydrateFileRows(nextFiles.filter(f => f.kind === "customer")));
        if (updated.kind === "brand")    await syncBrandsFromFiles(await hydrateFileRows(nextFiles.filter(f => f.kind === "brand")));
        if (updated.kind === "invoice")  await runWeeklySync(nextFiles, { silent: true });
        onRefresh?.();
      } catch (syncErr) {
        setError(
          `Replaced the file, but pushing to the charts failed. ` +
          `Click Recalculate to retry.\n${syncErr.message || syncErr}`
        );
      }
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusyId(null);
    }
  };

  const onDelete = async (entry) => {
    if (!confirm(`Move "${entry.name}" to trash? You can restore it later.`)) return;
    setBusyId(entry.id);
    try {
      const updated = await softDeleteFile(entry);
      setFiles(prev => prev.map(f => (f.id === updated.id ? updated : f)));
    } catch (e) {
      setError(fmtErr(e));
    } finally {
      setBusyId(null);
    }
  };

  const onRestore = async (entry) => {
    setBusyId(entry.id);
    try {
      const updated = await restoreFile(entry);
      setFiles(prev => prev.map(f => (f.id === updated.id ? updated : f)));
    } catch (e) {
      setError(fmtErr(e));
    } finally {
      setBusyId(null);
    }
  };

  const onPurge = async (entry) => {
    if (!confirm(`Permanently delete "${entry.name}" and its stored .xlsx? This cannot be undone.`)) return;
    setBusyId(entry.id);
    try {
      await purgeFile(entry);
      setFiles(prev => prev.filter(f => f.id !== entry.id));
    } catch (e) {
      setError(fmtErr(e));
    } finally {
      setBusyId(null);
    }
  };

  // Selection helpers. Selection is over the currently-visible (active) rows;
  // the master checkbox toggles all of them, an individual box toggles one.
  const selectedLive = useMemo(
    () => files.filter(f => selectedIds.has(f.id) && !f.deletedAt),
    [files, selectedIds]
  );
  const allActiveSelected = active.length > 0 && active.every(f => selectedIds.has(f.id));
  const someActiveSelected = active.some(f => selectedIds.has(f.id)) && !allActiveSelected;
  const toggleSelectAll = () => setSelectedIds(prev => {
    const next = new Set(prev);
    if (active.every(f => next.has(f.id))) active.forEach(f => next.delete(f.id));
    else active.forEach(f => next.add(f.id));
    return next;
  });
  const toggleSelectOne = (id) => setSelectedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const clearSelection = () => setSelectedIds(new Set());

  const onBulkDelete = async () => {
    const targets = selectedLive;
    if (!targets.length) return;
    if (!confirm(`Move ${targets.length} file${targets.length === 1 ? "" : "s"} to trash? You can restore them later.`)) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    const failures = [];
    for (const entry of targets) {
      try {
        const updated = await softDeleteFile(entry);
        setFiles(prev => prev.map(f => (f.id === updated.id ? updated : f)));
      } catch (e) {
        failures.push(`${entry.name}: ${fmtErr(e)}`);
      }
    }
    setBulkBusy(false);
    clearSelection();
    if (failures.length) setError(`${failures.length} file(s) could not be removed:\n${failures.join("\n")}`);
    else setNotice(`Moved ${targets.length} file${targets.length === 1 ? "" : "s"} to trash.`);
  };

  // Per-file role: "core" (the dashboard reads it → protected, Cannot delete) or
  // "redundant" (a newer live file fully covers it → Safe to delete).
  const fileRoles = useMemo(() => classifyFileRoles(files), [files]);
  const safeToDelete = useMemo(
    () => files.filter(f => !f.deletedAt && fileRoles.get(f.id) === "redundant"),
    [files, fileRoles]
  );

  const onDeleteAllSafe = async () => {
    const targets = safeToDelete;
    if (!targets.length) return;
    if (!confirm(
      `Move ${targets.length} redundant file${targets.length === 1 ? "" : "s"} to trash? ` +
      `Each is fully covered by a newer file, so the dashboard numbers won't change. You can restore them later.`
    )) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    const failures = [];
    for (const entry of targets) {
      try {
        const updated = await softDeleteFile(entry);
        setFiles(prev => prev.map(f => (f.id === updated.id ? updated : f)));
      } catch (e) {
        failures.push(`${entry.name}: ${fmtErr(e)}`);
      }
    }
    setBulkBusy(false);
    if (failures.length) setError(`${failures.length} file(s) could not be removed:\n${failures.join("\n")}`);
    else setNotice(`Moved ${targets.length} redundant file${targets.length === 1 ? "" : "s"} to trash — all restorable.`);
  };

  const validNames = selectedFiles.filter(f => parseFilename(f.name));
  const invalidNames = selectedFiles.filter(f => !parseFilename(f.name));

  // The Weekly board is fed ONLY by the invoice export ("Stock Sales Analysis -
  // Detail" / "Customer Invoice Listing"). Selecting a "Sales Analysis by
  // customer" (or brand) file without one of those is the #1 "the weekly board
  // didn't update" trap — so warn BEFORE the upload, not just after.
  const selectedKinds = new Set(
    validNames.map(f => {
      const k = parseFilename(f.name)?.kind || "";
      if (/Sales Analysis by customer/i.test(k)) return "customer";
      if (/Summary by brand/i.test(k)) return "brand";
      if (/Customer Invoice Listing/i.test(k) || /Stock Sales Analysis - Detail/i.test(k)) return "invoice";
      return null;
    }).filter(Boolean)
  );
  const weeklyWontMove = selectedKinds.has("customer") && !selectedKinds.has("invoice");

  const SortHeader = ({ label, k }) => {
    const on = sort.key === k;
    const nextDir = on && sort.dir === "asc" ? "Z–A" : "A–Z";
    return (
      <th
        onClick={() => toggleSort(k)}
        title={`Sort by ${label} (${nextDir})`}
        style={{...thStyle, cursor:"pointer", userSelect:"none", color: on ? "var(--st-accent)" : thStyle.color}}>
        <span style={{display:"inline-flex",alignItems:"center",gap:5}}>
          {label}
          <span style={{fontSize:9,opacity: on ? 1 : 0.35}}>
            {on ? (sort.dir === "asc" ? "▲" : "▼") : "⇅"}
          </span>
        </span>
      </th>
    );
  };

  return (
    <>
      <div style={{display:"flex",gap:16,marginBottom:16,flexWrap:"wrap"}}>
        <KPI label="Uploaded files" value={active.length} sub="admin-only · not visible to users" />
        <KPI label="Customer-year rows" value={data.customers?.length.toLocaleString() ?? "0"} sub="loaded into the dashboard" />
        <KPI label="Brand-sale rows" value={data.brandSales?.length.toLocaleString() ?? "0"} sub={`across ${(data.brands || []).length} brands`} />
        <KPI label="Years covered" value={(data.years || []).join(", ") || "—"} sub={`${(data.salespeople || []).length} salespeople`} />
      </div>

      {/* One-click "refresh everything the dashboard reads". Each stage renders
          its own checklist row below so the admin can watch the fetches finish
          instead of clicking a button that runs invisibly. */}
      <div style={{
        marginBottom:20,padding:"14px 18px",borderRadius:12,
        background:"color-mix(in srgb, var(--st-accent) 6%, transparent)",
        border:"1px solid color-mix(in srgb, var(--st-accent) 28%, transparent)",
      }}>
        <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
          <div style={{fontSize:22,lineHeight:1,flexShrink:0}} aria-hidden="true">🔄</div>
          <div style={{flex:"1 1 260px",minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:"var(--text)",marginBottom:2}}>
              Recalculate dashboard
            </div>
            <div style={{fontSize:12,color:"rgba(var(--tint),0.72)",lineHeight:1.5}}>
              Rebuilds every chart on every tab from your uploaded files — pushes each file's saved customer, brand, and invoice rows into the customer, brand, and Weekly Sales tables, then re-fetches everything. Uses the uploaded files' saved data, <strong style={{color:"var(--text)"}}>not a re-download</strong>. A data type whose file was removed is left untouched — never wiped. Each step below turns green as it completes.
            </div>
          </div>
          {lastRecalcAt && !recalculating && (
            <div style={{fontSize:11,color:"rgba(var(--tint),0.69)",fontFamily:"'Space Mono',monospace",whiteSpace:"nowrap"}}>
              Last run {fmtDate(lastRecalcAt)}
            </div>
          )}
          <button
            onClick={recalcAll}
            disabled={recalculating}
            style={{
              display:"inline-flex",alignItems:"center",gap:8,
              background: recalculating ? "color-mix(in srgb, var(--st-accent) 15%, transparent)" : "var(--st-accent)",
              color: recalculating ? "color-mix(in srgb, var(--st-accent) 90%, transparent)" : "#fff",
              border: recalculating ? "1px solid color-mix(in srgb, var(--st-accent) 40%, transparent)" : "none",
              borderRadius:8,padding:"10px 20px",fontSize:13,fontWeight:700,
              cursor: recalculating ? "wait" : "pointer",
              fontFamily:"'DM Sans',sans-serif",whiteSpace:"nowrap",
            }}>
            {recalculating ? (
              <>
                <span style={{
                  width:13,height:13,borderRadius:"50%",display:"inline-block",
                  border:"2px solid color-mix(in srgb, var(--st-accent) 35%, transparent)",borderTopColor:"var(--st-accent)",
                  animation:"seedspin 0.8s linear infinite",
                }} />
                Recalculating…
              </>
            ) : "🔄 Recalculate now"}
          </button>
        </div>

        {Object.keys(recalcSteps).length > 0 && (
          <ol style={{
            listStyle:"none",padding:0,margin:"14px 0 0",
            display:"grid",gridTemplateColumns:"repeat(auto-fill, minmax(min(280px,100%), 1fr))",gap:8,
          }}>
            {RECALC_STAGES.map((stage, idx) => {
              const s = recalcSteps[stage.id] || { status: "pending" };
              const glyph =
                s.status === "done"    ? "✓" :
                s.status === "running" ? "" :
                s.status === "error"   ? "✕" : "○";
              const color =
                s.status === "done"    ? "var(--st-ok)" :
                s.status === "running" ? "var(--st-info)" :
                s.status === "error"   ? "var(--st-bad)" : "rgba(var(--tint),0.35)";
              return (
                <li key={stage.id} style={{
                  display:"flex",alignItems:"center",gap:10,
                  padding:"8px 12px",borderRadius:8,fontSize:12,
                  background: s.status === "pending" ? "rgba(var(--tint),0.03)" : `${color}12`,
                  border: `1px solid ${s.status === "pending" ? "rgba(var(--tint),0.06)" : color + "40"}`,
                }}>
                  <span style={{
                    display:"inline-flex",alignItems:"center",justifyContent:"center",
                    width:20,height:20,borderRadius:"50%",flexShrink:0,
                    background: s.status === "pending" ? "rgba(var(--tint),0.06)" : `${color}22`,
                    color,fontSize:12,fontWeight:700,
                    border: s.status === "running" ? "none" : `1px solid ${color}66`,
                  }}>
                    {s.status === "running" ? (
                      <span style={{
                        width:11,height:11,borderRadius:"50%",display:"inline-block",
                        border:`2px solid ${color}40`,borderTopColor:color,
                        animation:"seedspin 0.8s linear infinite",
                      }} />
                    ) : glyph}
                  </span>
                  <div style={{minWidth:0,flex:1}}>
                    <div style={{color: s.status === "pending" ? "rgba(var(--tint),0.55)" : "var(--text)",fontWeight:500,lineHeight:1.3}}>
                      <span style={{color:"rgba(var(--tint),0.62)",fontFamily:"'Space Mono',monospace",marginRight:6}}>{idx+1}.</span>
                      {stage.label}
                    </div>
                    {s.detail && (
                      <div style={{color, fontSize:10.5,fontFamily:"'Space Mono',monospace",marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                        {s.detail}{s.ms != null ? ` · ${s.ms} ms` : ""}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Weekly Sales sync used to have its own dedicated panel here. It was
          removed because it duplicated two other paths that already do the
          same work more reliably:
            1. Every invoice-listing upload auto-runs runWeeklySync silently
               (see onUploadClick further down).
            2. The Recalculate button above runs the weekly sync as one of its
               nine stages, with a visible checklist row.
          Keep the runWeeklySync function itself — the per-file Update button
          on invoice rows still uses it. */}

      {error && (
        <div style={{marginBottom:16,padding:"10px 14px",background:"color-mix(in srgb, var(--st-bad) 10%, transparent)",border:"1px solid color-mix(in srgb, var(--st-bad) 30%, transparent)",borderRadius:8,fontSize:12,color:"var(--st-bad)",whiteSpace:"pre-wrap"}}>
          ⚠ {error}
        </div>
      )}
      {notice && (
        <div style={{marginBottom:16,padding:"10px 14px",background:"color-mix(in srgb, var(--st-ok) 8%, transparent)",border:"1px solid color-mix(in srgb, var(--st-ok) 25%, transparent)",borderRadius:8,fontSize:12,color:"var(--st-ok)",display:"flex",justifyContent:"space-between",gap:10}}>
          <span>✓ {notice}</span>
          <button onClick={() => setNotice(null)} style={{background:"transparent",border:"none",color:"var(--st-ok)",cursor:"pointer",fontSize:13}}>✕</button>
        </div>
      )}

      <Card>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14,flexWrap:"wrap",gap:10}}>
          <div style={{fontSize:14,fontWeight:600}}>
            📁 Uploaded files
            <span style={{color:"rgba(var(--tint),0.65)",fontWeight:400,fontSize:12}}>
              {" · "}
              {query.trim() && active.length !== liveCount
                ? `${active.length} of ${liveCount} files`
                : `${liveCount} file${liveCount===1?"":"s"}`}
              {" · admin-only"}
            </span>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            {liveCount > 0 && (
              <div style={{position:"relative",display:"flex",alignItems:"center"}}>
                <span style={{position:"absolute",left:10,fontSize:11,opacity:0.4,pointerEvents:"none"}}>🔍</span>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, rep, year, type…"
                  style={{
                    background:"rgba(var(--tint),0.04)",
                    border:"1px solid rgba(var(--tint),0.1)",
                    color:"var(--text)",borderRadius:8,
                    padding:"6px 26px 6px 28px",fontSize:12,width:230,outline:"none",
                    fontFamily:"'DM Sans',sans-serif",
                  }}
                />
                {query && (
                  <button
                    onClick={() => setQuery("")}
                    title="Clear search"
                    style={{position:"absolute",right:6,background:"transparent",border:"none",
                            color:"rgba(var(--tint),0.66)",cursor:"pointer",fontSize:13,padding:"0 2px"}}>✕</button>
                )}
              </div>
            )}
            {liveCount > 0 && (
              <div style={{
                display:"flex",alignItems:"center",gap:0,
                border:"1px solid rgba(var(--tint),0.12)",borderRadius:8,overflow:"hidden",
              }}>
                <span style={{fontSize:10,textTransform:"uppercase",letterSpacing:1,color:"rgba(var(--tint),0.67)",padding:"0 10px",fontWeight:600}}>Group by</span>
                {["type","month"].map((g, i) => (
                  <button key={g} onClick={() => setGroupBy(g)} style={{
                    background: groupBy === g ? "color-mix(in srgb, var(--st-accent) 15%, transparent)" : "transparent",
                    color: groupBy === g ? "var(--st-accent)" : "rgba(var(--tint),0.65)",
                    border:"none",
                    borderLeft: i === 0 ? "1px solid rgba(var(--tint),0.12)" : "1px solid rgba(var(--tint),0.12)",
                    padding:"6px 14px",fontSize:12,fontWeight:600,cursor:"pointer",
                    fontFamily:"'DM Sans',sans-serif",textTransform:"capitalize",
                  }}>{g}</button>
                ))}
              </div>
            )}
            {grouped.length > 1 && (
              <>
                <button onClick={expandAllGroups} style={actionBtn("var(--st-info)")} title="Expand every group">Expand all</button>
                <button onClick={collapseAllGroups} style={actionBtn("var(--st-info)")} title="Collapse every group">Collapse all</button>
              </>
            )}
            <button onClick={refresh} style={actionBtn("var(--st-info)")}>↻ Refresh</button>
          </div>
        </div>

        {/* The long explainer is only worth the space once there is actually
            something here; when empty this card collapses to one line so it
            stops dominating the screen above the upload area. */}
        {liveCount > 0 && (
          <div style={{fontSize:12,color:"rgba(var(--tint),0.67)",marginBottom:14,lineHeight:1.6}}>
            These workbooks live in a private bucket that only admins can read. Regular users never see this tab, and the
            database blocks them from the files even if they call the API directly. Downloads are short-lived signed links.
          </div>
        )}

        {loading ? (
          <div style={{fontSize:12,color:"rgba(var(--tint),0.65)",padding:"4px 0"}}>Loading files…</div>
        ) : !liveCount ? (
          <div style={{fontSize:12,color:"rgba(var(--tint),0.66)",padding:"2px 0 4px",lineHeight:1.6}}>
            Nothing on the server yet — files you upload below will appear here. Stored privately, admin-only.
          </div>
        ) : !active.length ? (
          <div style={{fontSize:12,color:"rgba(var(--tint),0.67)",padding:"14px 0",textAlign:"center"}}>
            No file matches “{query}”.{" "}
            <button onClick={() => setQuery("")} style={{background:"transparent",border:"none",color:"var(--st-info)",cursor:"pointer",fontSize:12,textDecoration:"underline",padding:0}}>
              Clear search
            </button>
          </div>
        ) : (
          <>
            {safeToDelete.length > 0 && (
              <div style={{
                display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:12,
                padding:"10px 14px",borderRadius:10,
                background:"color-mix(in srgb, var(--st-watch) 10%, transparent)",border:"1px solid color-mix(in srgb, var(--st-watch) 32%, transparent)",
              }}>
                <span style={{fontSize:12,fontWeight:600,color:"var(--text)"}}>
                  🧹 {safeToDelete.length} redundant file{safeToDelete.length===1?"":"s"} — a newer file already covers each
                </span>
                <button
                  onClick={onDeleteAllSafe}
                  disabled={bulkBusy}
                  style={{
                    display:"inline-flex",alignItems:"center",gap:6,
                    background: bulkBusy ? "color-mix(in srgb, var(--st-watch) 40%, transparent)" : "var(--st-watch)",
                    color:"#1a1205",border:"none",borderRadius:8,padding:"8px 16px",
                    fontSize:12,fontWeight:700,cursor: bulkBusy ? "wait" : "pointer",
                    fontFamily:"'DM Sans',sans-serif",whiteSpace:"nowrap",
                  }}>
                  {bulkBusy ? "Removing…" : `Delete all safe (${safeToDelete.length})`}
                </button>
                <span style={{fontSize:11,color:"rgba(var(--tint),0.55)"}}>Moves to trash — restorable; core files are protected</span>
              </div>
            )}
            {selectedLive.length > 0 && (
              <div style={{
                display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:12,
                padding:"10px 14px",borderRadius:10,
                background:"color-mix(in srgb, var(--st-bad) 8%, transparent)",border:"1px solid color-mix(in srgb, var(--st-bad) 30%, transparent)",
              }}>
                <span style={{fontSize:12,fontWeight:600,color:"var(--text)"}}>
                  {selectedLive.length} file{selectedLive.length===1?"":"s"} selected
                </span>
                <button
                  onClick={onBulkDelete}
                  disabled={bulkBusy}
                  style={{
                    display:"inline-flex",alignItems:"center",gap:6,
                    background: bulkBusy ? "color-mix(in srgb, var(--st-bad) 40%, transparent)" : "var(--st-bad)",
                    color:"#fff",border:"none",borderRadius:8,padding:"8px 16px",
                    fontSize:12,fontWeight:700,cursor: bulkBusy ? "wait" : "pointer",
                    fontFamily:"'DM Sans',sans-serif",whiteSpace:"nowrap",
                  }}>
                  {bulkBusy ? "Removing…" : `🗑 Move ${selectedLive.length} to trash`}
                </button>
                <button onClick={clearSelection} disabled={bulkBusy} style={actionBtn("rgba(var(--tint),0.6)", bulkBusy)}>Clear</button>
                <span style={{fontSize:11,color:"rgba(var(--tint),0.55)"}}>Moves to trash — restorable</span>
              </div>
            )}
          <div style={{overflowX:"auto",border:"1px solid rgba(var(--tint),0.06)",borderRadius:10}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead>
                <tr style={{background:"rgba(var(--tint),0.03)"}}>
                  <th style={{...thStyle,width:34,textAlign:"center",padding:"10px 8px"}}>
                    <input
                      type="checkbox"
                      checked={allActiveSelected}
                      ref={el => { if (el) el.indeterminate = someActiveSelected; }}
                      onChange={toggleSelectAll}
                      title="Select all files"
                      style={{cursor:"pointer",accentColor:"var(--st-bad)"}}
                    />
                  </th>
                  <SortHeader label="File" k="name" />
                  <SortHeader label="Type" k="kind" />
                  <SortHeader label="Size" k="sizeBytes" />
                  <SortHeader label="Uploaded" k="uploadedAt" />
                  <th style={thStyle}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {grouped.map(group => {
                  const isOpen = openGroups.has(groupKey(group.key));
                  return (
                    <Fragment key={group.key}>
                      <tr onClick={() => toggleGroup(group.key)}
                          style={{cursor:"pointer",background:`${group.color}12`}}>
                        <td colSpan={6} style={{
                          padding:"9px 14px",
                          borderTop:`1px solid ${group.color}33`,
                          borderLeft:`3px solid ${group.color}`,
                          borderBottom: isOpen ? `1px solid ${group.color}33` : "none",
                          fontSize:12,fontWeight:600,
                        }}>
                          <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                            <span style={{color: group.color,width:12,display:"inline-block",fontFamily:"'Space Mono',monospace"}}>{isOpen ? "▾" : "▸"}</span>
                            {groupBy === "type" && FILE_GUIDE[group.key]
                              ? <FileNameTip kind={group.key} color={group.color} />
                              : <span style={{color: group.color}}>{group.label}</span>}
                            <span style={{color:"rgba(var(--tint),0.67)",fontWeight:400,fontSize:11,fontFamily:"'Space Mono',monospace"}}>
                              · {group.entries.length} file{group.entries.length===1?"":"s"} · {fmtSize(group.totalSize)}
                            </span>
                            {group.overdue != null && (
                              <span style={{color:"var(--st-watch)",fontSize:11}}>
                                Upload due: last updated {group.overdue} days ago
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isOpen && group.entries.map(entry => (
                        <tr key={entry.id} style={selectedIds.has(entry.id) ? {background:"color-mix(in srgb, var(--st-bad) 6%, transparent)"} : undefined}>
                          <td style={{...tdStyle,textAlign:"center",width:34,padding:"10px 8px"}}>
                            <input
                              type="checkbox"
                              checked={selectedIds.has(entry.id)}
                              onChange={() => toggleSelectOne(entry.id)}
                              title="Select this file"
                              style={{cursor:"pointer",accentColor:"var(--st-bad)"}}
                            />
                          </td>
                          <td style={{...tdStyle,minWidth:280}}>
                            <div style={{display:"flex",alignItems:"flex-start",gap:8}}>
                              <span style={{color: kindColor(entry.kind),fontSize:14,marginTop:1,flexShrink:0}}>📄</span>
                              <div style={{minWidth:0,flex:1}}>
                                <div title={entry.name} style={{fontWeight:500,wordBreak:"break-word",lineHeight:1.35}}>{entry.name}</div>
                                <div style={{fontSize:10,color:"rgba(var(--tint),0.66)",fontFamily:"'Space Mono',monospace",marginTop:2}}>
                                  {entry.sp || "—"} · {entry.year || "—"} · {entry.rowCount} rows
                                </div>
                                {fileRoles.get(entry.id) === "redundant" && (
                                  <span title="A newer file already covers every month in this one — removing it won't change any dashboard number." style={{display:"inline-block",marginTop:4,padding:"2px 8px",borderRadius:5,fontSize:10,fontWeight:700,letterSpacing:0.3,background:"color-mix(in srgb, var(--st-watch) 18%, transparent)",color:"var(--st-watch)",whiteSpace:"nowrap"}}>
                                    ⚠ SAFE TO DELETE
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td style={tdStyle}>
                            <span style={{display:"inline-block",padding:"3px 10px",borderRadius:6,background:`color-mix(in srgb, ${kindColor(entry.kind)} 15%, transparent)`,color: kindColor(entry.kind),fontSize:11,fontWeight:600,whiteSpace:"nowrap"}}>
                              {detectedLabel(entry)}
                            </span>
                          </td>
                          <td style={{...tdStyle,fontFamily:"'Space Mono',monospace",color:"rgba(var(--tint),0.7)",whiteSpace:"nowrap"}}>{fmtSize(entry.sizeBytes)}</td>
                          <td style={{...tdStyle,fontFamily:"'Space Mono',monospace",color:"rgba(var(--tint),0.7)",whiteSpace:"nowrap",fontSize:11}}>{fmtDate(entry.uploadedAt)}</td>
                          <td style={tdStyle}>
                            <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                              <button onClick={() => setViewing(entry)} style={actionBtn("var(--st-info)")}>👁 View</button>
                              <button onClick={() => onDownload(entry)} disabled={busyId === entry.id} style={actionBtn("var(--st-ok)", busyId === entry.id)}>⬇ Save</button>
                              <button onClick={() => onUpdateFile(entry)} disabled={busyId === entry.id} style={actionBtn("var(--st-accent)", busyId === entry.id)}>↻ Update</button>
                              {fileRoles.get(entry.id) === "redundant" ? (
                                <button onClick={() => onDelete(entry)} disabled={busyId === entry.id} style={actionBtn("var(--st-bad)", busyId === entry.id)}>🗑 Delete</button>
                              ) : (
                                <span title="In use — the dashboard reads this file. Upload a newer file (it supersedes this one) to replace it." style={{...actionBtn("rgba(var(--tint),0.4)", true), cursor:"not-allowed"}}>🔒 Cannot delete</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {trashed.length > 0 && (
          <div style={{marginTop:16}}>
            <button onClick={() => setShowTrash(s => !s)} style={{background:"transparent",border:"none",color:"rgba(var(--tint),0.67)",fontSize:12,cursor:"pointer",padding:0}}>
              {showTrash ? "▾" : "▸"} 🗑 Trash ({trashed.length})
            </button>
            {showTrash && (
              <div style={{marginTop:10,border:"1px solid rgba(var(--tint),0.06)",borderRadius:10,overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead>
                    <tr style={{background:"rgba(var(--tint),0.03)"}}>
                      <th style={thStyle}>File</th>
                      <th style={thStyle}>Trashed</th>
                      <th style={thStyle}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trashed.map(entry => (
                      <tr key={entry.id}>
                        <td style={tdStyle}>
                          <div style={{fontWeight:500}}>{entry.name}</div>
                          <div style={{fontSize:10,color:"rgba(var(--tint),0.66)",fontFamily:"'Space Mono',monospace"}}>{entry.sp || "—"} · {entry.year || "—"}</div>
                        </td>
                        <td style={{...tdStyle,fontFamily:"'Space Mono',monospace",fontSize:11,color:"rgba(var(--tint),0.7)"}}>{fmtDate(entry.deletedAt)}</td>
                        <td style={tdStyle}>
                          <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                            <button onClick={() => setViewing(entry)} style={actionBtn("var(--st-info)")}>👁 View</button>
                            <button onClick={() => onRestore(entry)} disabled={busyId === entry.id} style={actionBtn("var(--st-ok)", busyId === entry.id)}>↺ Restore</button>
                            <button onClick={() => onPurge(entry)} disabled={busyId === entry.id} style={actionBtn("var(--st-bad)", busyId === entry.id)}>✕ Delete forever</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card>
        <div style={{fontSize:14,fontWeight:600,marginBottom:6}}>Upload workbooks</div>
        <div style={{fontSize:12,color:"rgba(var(--tint),0.67)",marginBottom:16,lineHeight:1.6}}>
          Drag <strong>.xlsx</strong> files matching one of these naming patterns:
          <ul style={{margin:"8px 0 0",paddingLeft:18,display:"flex",flexDirection:"column",gap:4}}>
            <li>
              <code style={{fontFamily:"'Space Mono',monospace",color:"var(--st-ok)",fontSize:11}}>{"<YYYY> Sales Analysis by customer [ddmmyyyy].xlsx"}</code>
              <span style={{color:"rgba(var(--tint),0.65)"}}> — customer summary (optional SP prefix; date-stamped period files combine month by month)</span>
            </li>
            <li>
              <code style={{fontFamily:"'Space Mono',monospace",color:"var(--st-alt)",fontSize:11}}>{"<YYYY> Stock Sales Analysis - Summary by Brand.xlsx"}</code>
              <span style={{color:"rgba(var(--tint),0.65)"}}> — yearly brand summary, all salespeople in one file (or one file each, with the name in front)</span>
            </li>
            <li>
              <code style={{fontFamily:"'Space Mono',monospace",color:"var(--st-info)",fontSize:11}}>{"Stock Sales Analysis - Detail <period>.xlsx"}</code>
              <span style={{color:"rgba(var(--tint),0.65)"}}> — line-level sales incl. CN/DN (feeds the weekly view; each month comes from the newest file that covers it)</span>
            </li>
          </ul>
        </div>

        <div
          ref={dropRef}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); if (dropRef.current) dropRef.current.style.borderColor = "color-mix(in srgb, var(--st-accent) 60%, transparent)"; }}
          onDragLeave={() => { if (dropRef.current) dropRef.current.style.borderColor = "rgba(var(--tint),0.1)"; }}
          onDrop={onDrop}
          style={{
            border:"2px dashed rgba(var(--tint),0.1)",borderRadius:12,padding:"40px 20px",
            textAlign:"center",cursor:"pointer",transition:"all 0.2s",background:"rgba(var(--tint),0.01)"
          }}>
          <div style={{fontSize:28,marginBottom:8,opacity:0.4}}>⤴</div>
          <div style={{fontSize:14,fontWeight:600,marginBottom:4}}>Drop xlsx files here</div>
          <div style={{fontSize:12,color:"rgba(var(--tint),0.65)"}}>or click to browse</div>
          <input ref={inputRef} type="file" accept=".xlsx" multiple style={{display:"none"}}
            onChange={(e) => addFiles([...e.target.files])} />
        </div>

        {selectedFiles.length > 0 && (
          <>
            {/* Action bar sits directly under the drop zone. It used to live below
                the file list, which pushed it off-screen with a long selection —
                so the one button that matters was invisible. */}
            <div style={{
              display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",
              marginTop:16,padding:"12px 14px",borderRadius:10,
              background:"color-mix(in srgb, var(--st-accent) 8%, transparent)",border:"1px solid color-mix(in srgb, var(--st-accent) 28%, transparent)",
            }}>
              <div style={{flex:"1 1 220px",fontSize:12,lineHeight:1.5}}>
                <strong style={{color:"var(--text)"}}>{validNames.length} file{validNames.length===1?"":"s"} ready</strong>
                <span style={{color:"rgba(var(--tint),0.72)"}}> — still on your computer, not uploaded yet</span>
                {invalidNames.length > 0 && (
                  <span style={{color:"var(--st-bad)"}}> · {invalidNames.length} skipped (filename doesn't match the pattern)</span>
                )}
              </div>
              <button
                onClick={onUploadClick}
                disabled={uploading || !validNames.length}
                style={{
                  background: uploading || !validNames.length ? "rgba(var(--tint),0.05)" : "var(--st-accent)",
                  color: uploading || !validNames.length ? "rgba(var(--tint),0.3)" : "#fff",
                  border:"none",borderRadius:8,padding:"10px 22px",fontSize:13,fontWeight:700,
                  cursor: uploading || !validNames.length ? "not-allowed" : "pointer",
                  fontFamily:"'DM Sans',sans-serif",whiteSpace:"nowrap",
                }}>
                {uploading ? "Uploading…" : `⤴ Upload ${validNames.length} file${validNames.length===1?"":"s"}`}
              </button>
              <button
                onClick={() => setSelectedFiles([])}
                disabled={uploading}
                style={{
                  background:"transparent",border:"1px solid rgba(var(--tint),0.15)",
                  color:"rgba(var(--tint),0.7)",borderRadius:8,padding:"9px 14px",fontSize:12,
                  cursor: uploading ? "not-allowed" : "pointer",fontFamily:"'DM Sans',sans-serif",
                }}>Clear</button>
            </div>

            {weeklyWontMove && (
              <div style={{
                marginTop:10,padding:"10px 12px",borderRadius:8,fontSize:12,lineHeight:1.55,
                background:"color-mix(in srgb, var(--st-watch) 12%, transparent)",
                border:"1px solid color-mix(in srgb, var(--st-watch) 36%, transparent)",
                color:"var(--text)",
              }}>
                <strong>⚠ This won't move the Weekly board.</strong>{" "}
                A “Sales Analysis by customer” file updates the Sales Analysis &amp; Customer
                views only. The Weekly board is fed by the{" "}
                <strong>“Stock Sales Analysis&nbsp;-&nbsp;Detail”</strong> export — upload that
                to refresh the weekly numbers.
              </div>
            )}

            {progress && (
              <div style={{marginTop:12}}>
                <div style={{fontSize:12,color:"rgba(var(--tint),0.7)",fontFamily:"'Space Mono',monospace",marginBottom:6}}>
                  [{progress.index + 1}/{progress.total}] uploading {progress.file}
                </div>
                <div style={{height:6,background:"rgba(var(--tint),0.06)",borderRadius:3,overflow:"hidden"}}>
                  <div style={{
                    width:`${Math.round((progress.index / Math.max(progress.total,1)) * 100)}%`,
                    height:"100%",background:"var(--st-accent)",transition:"width 0.2s",
                  }} />
                </div>
              </div>
            )}

            <div style={{fontSize:11,color:"rgba(var(--tint),0.66)",margin:"14px 0 6px",textTransform:"uppercase",letterSpacing:1}}>
              Selected files
            </div>
            <div style={{maxHeight:240,overflowY:"auto",border:"1px solid rgba(var(--tint),0.04)",borderRadius:8}}>
              {selectedFiles.map(f => {
                const info = parseFilename(f.name);
                return (
                  <div key={f.name} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"8px 12px",borderBottom:"1px solid rgba(var(--tint),0.03)",fontSize:12}}>
                    <div style={{display:"flex",alignItems:"center",gap:10,flex:1,minWidth:0}}>
                      <span style={{color: info ? "var(--st-ok)" : "var(--st-bad)",fontWeight:600,flexShrink:0}}>{info ? "✓" : "✗"}</span>
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",flex:1}}>{f.name}</span>
                      {info && <span style={{color:"rgba(var(--tint),0.65)",fontSize:10,fontFamily:"'Space Mono',monospace",flexShrink:0}}>
                        {info.kind === "Customer Invoice Listing"
                          ? `Invoice · ${info.periodLabel || (info.year ?? "—")}`
                          : info.kind === "Customer Data"
                            ? "Customer list · replaces the previous one"
                            : `${info.sp} · ${info.year}`}
                      </span>}
                    </div>
                    <button onClick={() => setSelectedFiles(prev => prev.filter(x => x.name !== f.name))} disabled={uploading} style={{background:"transparent",border:"none",color:"rgba(var(--tint),0.58)",cursor: uploading ? "not-allowed" : "pointer",fontSize:14,padding:"0 0 0 8px"}}>✕</button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>

      <DataSourceStatus data={data} />

      <input ref={updateInputRef} type="file" accept=".xlsx" style={{display:"none"}} onChange={onUpdateFilePicked} />
      {viewing && <FilePreviewModal entry={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

// Coverage of the data loaded for this admin: SP x year with row counts.
function DataSourceStatus({ data }) {
  const rows = data.customers || [];
  const brandRows = data.brandSales || [];
  if (!rows.length) return null;
  const sps = [...new Set(rows.map(r => r.sp))].sort();
  const years = [...new Set(rows.map(r => r.year))].sort();
  const custByKey = new Map();
  rows.forEach(r => custByKey.set(`${r.sp}|${r.year}`, (custByKey.get(`${r.sp}|${r.year}`) || 0) + 1));
  const brandByKey = new Map();
  brandRows.forEach(r => brandByKey.set(`${r.sp}|${r.year}`, (brandByKey.get(`${r.sp}|${r.year}`) || 0) + 1));

  // Collapsed by default — the admin asked this section to stay hidden on visit
  // and be opened only when they want to inspect coverage.
  const [open, setOpen] = useState(false);

  return (
    <Card>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap",
          width:"100%",background:"transparent",border:"none",padding:0,cursor:"pointer",
          color:"var(--text)",textAlign:"left",fontFamily:"'DM Sans',sans-serif",
          marginBottom: open ? 14 : 0,
        }}>
        <div style={{fontSize:14,fontWeight:600,display:"flex",alignItems:"center",gap:8}}>
          <span style={{color:"rgba(var(--tint),0.6)",fontFamily:"'Space Mono',monospace",fontSize:12}}>{open ? "▾" : "▸"}</span>
          🗂️ Dataset coverage <span style={{color:"rgba(var(--tint),0.65)",fontWeight:400,fontSize:12}}>· {sps.length} salespeople × {years.length} years</span>
        </div>
        <span style={{fontSize:11,color:"rgba(var(--tint),0.67)"}}>{open ? "each cell shows customer / brand-sale row count" : "click to show"}</span>
      </button>
      {open && (<>
      <div style={{overflow:"auto",border:"1px solid rgba(var(--tint),0.06)",borderRadius:10}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead>
            <tr style={{background:"rgba(var(--tint),0.03)"}}>
              <th style={thStyle}>Salesperson</th>
              {years.map(y => (
                <th key={y} style={{...thStyle,textAlign:"center",fontFamily:"'Space Mono',monospace"}}>{y}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sps.map(sp => (
              <tr key={sp} style={{borderTop:"1px solid rgba(var(--tint),0.05)"}}>
                <td style={{...tdStyle,fontWeight:600}}>
                  <div style={{display:"flex",alignItems:"center",gap:8}}>
                    <div style={{width:8,height:8,borderRadius:2,background:"var(--st-accent)"}} />
                    {sp}
                  </div>
                </td>
                {years.map(y => {
                  const c = custByKey.get(`${sp}|${y}`) || 0;
                  const b = brandByKey.get(`${sp}|${y}`) || 0;
                  const has = c > 0 || b > 0;
                  return (
                    <td key={y} style={{...tdStyle,textAlign:"center",color: has ? "var(--text)" : "rgba(var(--tint),0.25)"}}>
                      {has ? (
                        <div style={{fontFamily:"'Space Mono',monospace",fontSize:11,lineHeight:1.3}}>
                          <div>{c.toLocaleString()}c</div>
                          <div style={{color:"rgba(var(--tint),0.69)"}}>{b.toLocaleString()}b</div>
                        </div>
                      ) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{marginTop:10,fontSize:10,color:"rgba(var(--tint),0.66)",display:"flex",gap:14,flexWrap:"wrap"}}>
        <span>c = customer-year rows (monthly sales)</span>
        <span>b = brand-sale rows (per-customer × brand)</span>
      </div>
      </>)}
    </Card>
  );
}

function FilePreviewModal({ entry, onClose }) {
  // listFiles() no longer carries rows_json (metadata-only for speed), so pull
  // this one file's parsed rows on open. A just-uploaded/reprocessed entry may
  // still have them in memory, in which case we skip the fetch.
  const [fetched, setFetched] = useState(Array.isArray(entry.rows) ? entry.rows : null);
  const [loading, setLoading] = useState(!Array.isArray(entry.rows));
  const [loadErr, setLoadErr] = useState(null);
  useEffect(() => {
    if (Array.isArray(entry.rows)) return;
    let alive = true;
    setLoading(true); setLoadErr(null);
    getFileRows(entry.id)
      .then((r) => { if (alive) setFetched(r); })
      .catch((e) => { if (alive) setLoadErr(e.message || String(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entry.id]);
  const rows = Array.isArray(fetched) ? fetched : [];
  const cols = entry.kind === "customer"
    ? ["sp","year","customer","total",...MONTH_NAMES]
    : entry.kind === "invoice"
    ? ["date","invoice","customer","sp","amount"]
    : ["sp","year","customer","brand","amt","qty"];
  const getCell = (r, c) => {
    if (entry.kind === "customer" && MONTH_NAMES.includes(c)) return r.months?.[MONTH_NAMES.indexOf(c)];
    return r[c];
  };
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div onClick={(e) => e.stopPropagation()} style={{background:"var(--bg)",border:"1px solid rgba(var(--tint),0.1)",borderRadius:14,boxShadow:"0 12px 40px rgba(0,0,0,0.5)",maxWidth:1200,width:"100%",maxHeight:"90vh",display:"flex",flexDirection:"column",overflow:"hidden"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 20px",borderBottom:"1px solid rgba(var(--tint),0.06)"}}>
          <div style={{minWidth:0}}>
            <div style={{fontSize:14,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{entry.name}</div>
            <div style={{fontSize:11,color:"rgba(var(--tint),0.67)",marginTop:3,fontFamily:"'Space Mono',monospace"}}>
              {entry.sp || "—"} · {entry.year || "—"} · {entry.kind} · {rows.length} rows
            </div>
          </div>
          <button onClick={onClose} style={{background:"transparent",border:"none",color:"rgba(var(--tint),0.7)",fontSize:20,cursor:"pointer",padding:"4px 10px"}}>✕</button>
        </div>
        <div style={{overflow:"auto",flex:1}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:11,fontFamily:"'Space Mono',monospace"}}>
            <thead style={{position:"sticky",top:0,background:"var(--bg)"}}>
              <tr>
                {cols.map(c => (
                  <th key={c} style={{textAlign:"left",padding:"8px 10px",borderBottom:"1px solid rgba(var(--tint),0.08)",color:"rgba(var(--tint),0.7)",fontWeight:600,textTransform:"uppercase",letterSpacing:0.5,fontSize:10}}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 1000).map((r, i) => (
                <tr key={i} style={{borderBottom:"1px solid rgba(var(--tint),0.03)"}}>
                  {cols.map(c => {
                    const v = getCell(r, c);
                    const num = typeof v === "number";
                    return (
                      <td key={c} style={{padding:"6px 10px",textAlign: num ? "right" : "left",color: num && v === 0 ? "rgba(var(--tint),0.3)" : "rgba(var(--tint),0.85)"}}>
                        {num ? v.toLocaleString("en-MY",{maximumFractionDigits:2}) : (v ?? "")}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 1000 && (
            <div style={{padding:"10px 14px",fontSize:11,color:"rgba(var(--tint),0.65)",textAlign:"center"}}>
              Showing first 1000 of {rows.length} rows.
            </div>
          )}
          {loading && (
            <div style={{padding:"40px 20px",fontSize:12,color:"rgba(var(--tint),0.67)",textAlign:"center"}}>
              Loading rows…
            </div>
          )}
          {loadErr && !loading && (
            <div style={{padding:"20px",fontSize:12,color:"var(--st-bad)",textAlign:"center"}}>
              Couldn't load rows: {loadErr}
            </div>
          )}
          {!loading && !loadErr && !rows.length && (
            <div style={{padding:"40px 20px",fontSize:12,color:"rgba(var(--tint),0.67)",textAlign:"center"}}>
              No rows stored for this file.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
