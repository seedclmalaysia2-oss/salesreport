// Saving and loading contracts. A thin layer over Supabase so the tab can be
// exercised with a stub store, and so a database that hasn't had migration 0024
// applied yet produces a plain "run the migration" notice instead of a crash.

import { supabase } from "./supabase.js";

const MISSING = "The contracts tables aren't set up yet. Run migration 0024_sales_contracts.sql in Supabase Studio, then reload.";

// 42P01 = undefined table (Postgres); PGRST205 = table not in PostgREST's schema cache.
const isMissingTable = (e) => e?.code === "42P01" || e?.code === "PGRST205" || /relation .* does not exist|schema cache/i.test(e?.message || "");

function explain(error) {
  if (isMissingTable(error)) return { setup: true, message: MISSING };
  if (error?.code === "42501" || /row-level security|permission denied/i.test(error?.message || "")) {
    return { message: "You don't have permission to save this contract. Reps can only save drafts for their own customers; marking final and other customers are an admin's job." };
  }
  return { message: error?.message || "Something went wrong talking to the database." };
}

// Read columns deliberately omit sp: RLS (0028) scopes rows by owner server-side
// and the UI never shows the raw owner, so reads keep working even if a deploy
// lands before migration 0028 adds the column. Writes still set sp (below).
const COLS = "id,title,kind,base_year,contract_year,status,payload,updated_at";

const toRecord = (row) => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  baseYear: row.base_year,
  contractYear: row.contract_year,
  status: row.status,
  sp: row.sp ?? null,
  updatedAt: row.updated_at,
  payload: row.payload || {},
});

export const supabaseStore = {
  async list() {
    const { data, error } = await supabase
      .from("sales_contracts")
      .select(COLS)
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw explain(error);
    return (data || []).map(toRecord);
  },

  // Insert when there is no id, otherwise update. Returns the saved record.
  async save(c) {
    const row = {
      title: c.title,
      kind: c.kind,
      base_year: c.baseYear,
      contract_year: c.contractYear,
      status: c.status || "draft",
      sp: c.sp ?? null,
      payload: c.payload,
      updated_at: new Date().toISOString(),
    };
    const q = c.id
      ? supabase.from("sales_contracts").update(row).eq("id", c.id)
      : supabase.from("sales_contracts").insert(row);
    const { data, error } = await q.select(COLS).single();
    if (error) throw explain(error);
    return toRecord(data);
  },

  // Insert many contracts at once (the agreements import), in chunks.
  async saveMany(list) {
    const now = new Date().toISOString();
    const rows = list.map((c) => ({
      title: c.title,
      kind: c.kind,
      base_year: c.baseYear,
      contract_year: c.contractYear,
      status: c.status || "draft",
      sp: c.sp ?? null,
      payload: c.payload,
      updated_at: now,
    }));
    for (let i = 0; i < rows.length; i += 50) {
      const { error } = await supabase.from("sales_contracts").insert(rows.slice(i, i + 50));
      if (error) throw explain(error);
    }
    return rows.length;
  },

  async remove(id) {
    const { error } = await supabase.from("sales_contracts").delete().eq("id", id);
    if (error) throw explain(error);
  },

  async getTemplate() {
    const { data, error } = await supabase.from("contract_templates").select("clauses,source_file").eq("key", "default").maybeSingle();
    if (error) throw explain(error);
    return data ? { clauses: data.clauses, source: data.source_file } : null;
  },

  async saveTemplate({ clauses, source }) {
    const { error } = await supabase
      .from("contract_templates")
      .upsert({ key: "default", clauses, source_file: source || null, updated_at: new Date().toISOString() });
    if (error) throw explain(error);
  },
};
