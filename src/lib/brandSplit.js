// FILE 3 can be one export for all salespeople ("2026 Stock Sales Analysis -
// Summary by Brand.xlsx", stored with sp "All") or one per salesperson. The
// report names customers but not who looks after them, so the single file is
// shared out using the customer file (FILE 1), which has one owner per account.

import { exactOf } from "./customerAnalysis.js";
import { linkCustomerName } from "./customerLinks.js";
import { UNASSIGNED_SP } from "./periods.js";

export const ALL_SP = "All";
const spKey = (sp) => String(sp ?? "").trim().toLowerCase();
export const isAllSp = (sp) => spKey(sp) === "all";
const custKey = (name) => exactOf(linkCustomerName(exactOf(name)));
const rm = (v) => `RM ${Math.round(v).toLocaleString("en-US")}`;

// The brand files actually in use: the newest per salesperson and year, less any
// salesperson's file that is older than that year's all-salespeople file. A
// salesperson's file uploaded after it still wins for that salesperson.
export function brandFilesInUse(files) {
  const newest = new Map();
  for (const f of files || []) {
    if (!f || f.kind !== "brand" || f.deletedAt) continue;
    const k = `${spKey(f.sp)}|${f.year}`;
    const cur = newest.get(k);
    if (!cur || (f.uploadedAt || 0) > (cur.uploadedAt || 0)) newest.set(k, f);
  }
  return [...newest.values()].filter((f) => {
    const all = newest.get(`all|${f.year}`);
    return !all || all === f || (f.uploadedAt || 0) > (all.uploadedAt || 0);
  });
}

// customers_data rows → (customer, year) → salesperson. An account found under
// two salespeople goes to the one with the larger sales.
export function customerOwners(customerRows) {
  const best = new Map();
  for (const c of customerRows || []) {
    if (!c?.customer || !c.sp || isAllSp(c.sp) || spKey(c.sp) === "unassigned") continue;
    const k = `${c.year}|${custKey(c.customer)}`;
    const total = Number(c.total) || 0;
    const cur = best.get(k);
    if (!cur || total > cur.total) best.set(k, { sp: c.sp, total });
  }
  return (customer, year) => best.get(`${year}|${custKey(customer)}`)?.sp || UNASSIGNED_SP;
}

// All-salespeople rows → Map(salesperson → rows).
export function splitBySalesperson(rows, year, ownerOf) {
  const out = new Map();
  for (const r of rows || []) {
    const sp = ownerOf(r.customer, year);
    if (!out.has(sp)) out.set(sp, []);
    out.get(sp).push(r);
  }
  return out;
}

// Compares a brand file's total with the customer file before it replaces a good
// one. Returns what is wrong, or null. Catches an export of page 1 only, one
// salesperson's export saved under the all-salespeople name, and the reverse.
export function brandTotalProblem(parsed, customerRows) {
  if (parsed?.kind !== "brand") return null;
  const year = parsed.year;
  const all = isAllSp(parsed.sp);
  const ofYear = (customerRows || []).filter((c) => c.year === year);
  const sum = (list) => list.reduce((a, c) => a + (Number(c.total) || 0), 0);
  const company = sum(ofYear);
  if (!(company > 0)) return null; // nothing to compare with yet
  const total = (parsed.rows || []).reduce((a, r) => a + (Number(r.amt) || 0), 0);
  if (all && total < company * 0.9) {
    return `This file has ${rm(total)} but ${year} sales are ${rm(company)}, so part of it is missing. ` +
      `Export again with all salespeople, all pages, from 1 January.`;
  }
  // Old files can exceed a salesperson's own total, since accounts change hands,
  // so only a file close to the whole company's sales is refused.
  const official = sum(ofYear.filter((c) => spKey(c.sp) === spKey(parsed.sp)));
  if (!all && total > company * 0.7 && total > official * 1.5) {
    return `This file has ${rm(total)} but ${parsed.sp}'s ${year} sales are ${rm(official)}. ` +
      `If it covers all salespeople, name it "${year} Stock Sales Analysis - Summary by Brand.xlsx".`;
  }
  return null;
}
