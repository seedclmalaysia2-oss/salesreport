// Tests for the Data-tab file store's OVERWRITE rule.
//
// Stock-Detail / invoice uploads are COVERAGE-AWARE: a new file first reads the
// prior live invoice files for the year, then soft-deletes only those whose
// months are a SUBSET of the new one's (a cumulative, or a re-export of the same
// period, retires the slices it contains; a distinct period is kept). This is
// what lets the HQ Report keep every month when the owner uploads period slices
// rather than one cumulative file. Non-invoice files keep the classic same-name
// replacement (customer period files must coexist); the customer master snapshot
// replaces by kind.
//
// Supabase is mocked, so this is pure offline logic. The mock records the SELECT
// and UPDATE builders' filter calls so we can assert what each targeted.
import { describe, it, expect, beforeEach, vi } from "vitest";

const H = vi.hoisted(() => ({
  state: {
    updates: [], // each supersede UPDATE: { patch, filters: [["in","id",[…]], …] }
    selects: [], // each read: { cols, filters }
    inserts: [],
    insertId: "new-id",
    insertError: null,
    updateError: null,
    selectError: null,
    uploadError: null,
    // Prior live invoice files returned by the coverage-aware supersede's read.
    existingInvoice: [],
    // Rows handed back by the mocked fetchAll, for the listFiles paging test.
    allRows: [],
  },
}));

vi.mock("./supabase.js", () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: () => Promise.resolve({ error: H.state.uploadError }),
        remove: () => Promise.resolve({ error: null }),
      }),
    },
    auth: {
      getSession: () =>
        Promise.resolve({ data: { session: { user: { id: "uid-1" } } } }),
    },
    from: () => ({
      insert: (row) => {
        H.state.inserts.push(row);
        return {
          select: () => ({
            single: () =>
              Promise.resolve({
                data: H.state.insertError
                  ? null
                  : { id: H.state.insertId, ...row },
                error: H.state.insertError,
              }),
          }),
        };
      },
      // The coverage-aware invoice supersede reads prior invoice files first.
      select: (cols) => {
        const rec = { cols, filters: [] };
        H.state.selects.push(rec);
        const builder = {
          eq: (c, v) => (rec.filters.push(["eq", c, v]), builder),
          neq: (c, v) => (rec.filters.push(["neq", c, v]), builder),
          is: (c, v) => (rec.filters.push(["is", c, v]), builder),
          then: (resolve, reject) =>
            Promise.resolve({ data: H.state.existingInvoice, error: H.state.selectError }).then(resolve, reject),
        };
        return builder;
      },
      update: (patch) => {
        const rec = { patch, filters: [] };
        H.state.updates.push(rec);
        const builder = {
          is: (c, v) => (rec.filters.push(["is", c, v]), builder),
          neq: (c, v) => (rec.filters.push(["neq", c, v]), builder),
          eq: (c, v) => (rec.filters.push(["eq", c, v]), builder),
          in: (c, v) => (rec.filters.push(["in", c, v]), builder),
          then: (resolve, reject) =>
            Promise.resolve({ error: H.state.updateError }).then(resolve, reject),
        };
        return builder;
      },
    }),
  },
  // listFiles() reads through fetchAll so it pages past PostgREST's 1000-row
  // cap. Without this export the module would fail to evaluate.
  fetchAll: async () => H.state.allRows,
  aggregate: () => ({}),
  parseFile: async () => ({ ok: false }),
}));

import { hydrateBatches, listFiles, uploadFile } from "./files.js";

beforeEach(() => {
  H.state.updates.length = 0;
  H.state.selects.length = 0;
  H.state.inserts.length = 0;
  H.state.insertId = "new-id";
  H.state.insertError = null;
  H.state.updateError = null;
  H.state.selectError = null;
  H.state.uploadError = null;
  H.state.existingInvoice = [];
  H.state.allRows = [];
});

// The library used to do a single unbounded .select(), which silently stopped at
// PostgREST's 1000-row cap — past that, older uploads vanished from the list and
// from Trash. It now reads through the paginated fetchAll and sorts client-side,
// so the newest-first order has to be asserted here rather than trusted to the
// server's ORDER BY.
describe("listFiles", () => {
  it("returns newest-first regardless of the order the pages arrive in", async () => {
    H.state.allRows = [
      { id: "b", name: "mid.xlsx",    uploaded_at: "2026-05-02T00:00:00Z" },
      { id: "c", name: "oldest.xlsx", uploaded_at: "2026-01-09T00:00:00Z" },
      { id: "a", name: "newest.xlsx", uploaded_at: "2026-09-11T00:00:00Z" },
    ];
    const out = await listFiles();
    expect(out.map(e => e.id)).toEqual(["a", "b", "c"]);
  });

  it("does not drop rows that carry no uploaded_at", async () => {
    H.state.allRows = [
      { id: "dated",   name: "d.xlsx", uploaded_at: "2026-03-01T00:00:00Z" },
      { id: "undated", name: "u.xlsx", uploaded_at: null },
    ];
    const out = await listFiles();
    expect(out).toHaveLength(2);
    expect(out[0].id).toBe("dated");
    expect(out[1].uploadedAt).toBeNull();
  });
});

const fakeFile = (name) => ({ name, size: 123 });

// Helper: the single supersede UPDATE issued after the insert.
const supersede = () => {
  expect(H.state.updates.length).toBe(1);
  return H.state.updates[0];
};
const hasFilter = (rec, op, col, val) =>
  rec.filters.some(([o, c, v]) => o === op && c === col && v === val);

// The trash-id list from the coverage-aware invoice supersede's UPDATE…in("id").
const trashedIds = () => {
  const u = H.state.updates.find((r) => r.filters.some(([o, c]) => o === "in" && c === "id"));
  const f = u && u.filters.find(([o, c]) => o === "in" && c === "id");
  return f ? [...f[2]].sort() : [];
};

describe("uploadFile overwrite rule — invoice coverage-aware supersede", () => {
  it("retires a prior invoice file whose months are a SUBSET, keeps distinct periods", async () => {
    // Live 2026 invoice files: an August slice and a November slice.
    H.state.existingInvoice = [
      { id: "aug", rows_json: [{ date: "2026-08-05" }, { date: "2026-08-20" }] },
      { id: "nov", rows_json: [{ date: "2026-11-02" }] },
    ];
    // New upload covers Jan + Aug.
    const parsed = {
      file: "Stock Sales Analysis - Detail 31082026.xlsx",
      kind: "invoice", sp: null, year: 2026, rowCount: 2,
      rows: [{ date: "2026-01-10" }, { date: "2026-08-15" }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    // Aug ⊆ {Jan,Aug} → trashed; Nov ⊄ → kept.
    expect(trashedIds()).toEqual(["aug"]);
    // The prior-files read was scoped to (kind=invoice, year, live, not self).
    const sel = H.state.selects[0];
    expect(hasFilter(sel, "eq", "kind", "invoice")).toBe(true);
    expect(hasFilter(sel, "eq", "year", 2026)).toBe(true);
    expect(hasFilter(sel, "is", "deleted_at", null)).toBe(true);
    expect(hasFilter(sel, "neq", "id", "new-id")).toBe(true);
  });

  it("a newer re-export of the SAME period supersedes the earlier one", async () => {
    H.state.existingInvoice = [
      { id: "nov13", rows_json: [{ date: "2026-11-05" }, { date: "2026-11-13" }] },
    ];
    const parsed = {
      file: "Stock Sales Analysis - Detail 20112026.xlsx",
      kind: "invoice", sp: null, year: 2026, rowCount: 2,
      rows: [{ date: "2026-11-02" }, { date: "2026-11-20" }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    expect(trashedIds()).toEqual(["nov13"]); // Nov ⊆ Nov
  });

  it("a DISTINCT period is NOT superseded (nothing trashed)", async () => {
    H.state.existingInvoice = [{ id: "aug", rows_json: [{ date: "2026-08-05" }] }];
    const parsed = {
      file: "Stock Sales Analysis - Detail 23102026.xlsx",
      kind: "invoice", sp: null, year: 2026, rowCount: 1,
      rows: [{ date: "2026-10-10" }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    expect(H.state.updates).toHaveLength(0); // Oct ⊄ Aug → no supersede UPDATE
  });

  it("only reads prior files for the SAME year", async () => {
    const parsed = {
      file: "Stock Sales Analysis - Detail 31122025.xlsx",
      kind: "invoice", sp: null, year: 2025, rowCount: 1,
      rows: [{ date: "2025-12-31" }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    const sel = H.state.selects[0];
    expect(hasFilter(sel, "eq", "year", 2025)).toBe(true);
    expect(hasFilter(sel, "eq", "year", 2026)).toBe(false);
  });

  it("customer file (date-ranged export): keeps same-name replacement, never (kind, year)", async () => {
    // The "Sales Analysis by Customer" export is DATE-RANGED, not cumulative:
    // one file may cover "01/11/2026 To 13/11/2026" (November only) while an
    // earlier upload covered Jan–Sep. They must COEXIST (unioned month-by-month
    // via mergeMonthlyRowsByMonth), so a new upload must supersede only the
    // same-NAME copy — never other same-year period files, which would wipe the
    // months only they carry (this once emptied Jan–Oct 2026).
    const parsed = {
      file: "2026 Sales Analysis by customer 13112026.xlsx",
      kind: "customer",
      sp: "All",
      year: 2026,
      rowCount: 1,
      rows: [{ sp: "Alan", year: 2026, customer: "ACME", months: Array(12).fill(0), total: 0 }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    const s = supersede();
    expect(hasFilter(s, "eq", "name", "2026 Sales Analysis by customer 13112026.xlsx")).toBe(true);
    // Crucially NOT scoped by kind/year — that would trash other period files.
    expect(s.filters.some(([o, c]) => o === "eq" && (c === "kind" || c === "year"))).toBe(false);
  });

  it("invoice with no parseable year falls back to same-name replacement", async () => {
    const parsed = {
      file: "Customer Invoice Listing misc.xlsx",
      kind: "invoice",
      sp: null,
      year: null, // no year derivable → can't scope by year
      rowCount: 1,
      rows: [{ date: null, invoice: "INV-Z", amount: 3, sp: "Simon" }],
    };
    await uploadFile(fakeFile(parsed.file), parsed);
    const s = supersede();
    expect(hasFilter(s, "eq", "name", "Customer Invoice Listing misc.xlsx")).toBe(true);
    expect(s.filters.some(([o, c]) => o === "eq" && c === "kind")).toBe(false);
  });
});

describe("hydrateBatches", () => {
  it("keeps every file once, caps rows per read and puts a huge file on its own", () => {
    const f = (id, rowCount) => ({ id, rowCount });
    const files = [f("a", 4000), f("b", 5000), f("c", 5000), f("big", 72890), f("d", 10), f("e", 10), f("g", 10), f("h", 10), f("i", 10), f("j", 10)];
    expect(hydrateBatches(files).map((b) => b.map((x) => x.id))).toEqual([
      ["a", "b"], ["c"], ["big"], ["d", "e", "g", "h", "i"], ["j"],
    ]);
  });
});
