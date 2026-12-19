// One identity per customer, applied once when the data loads so every tab sees
// the same names, owners and totals.
//
// The sales, brand and product-group figures come from separate Autocount
// exports, and they disagree in three ways:
//   - an account whose code changed is booked under the old and the new code
//     (SALES_ALIASES, confirmed by the owner);
//   - the house account is spelt "SEED Malaysia" in some files and
//     "Seed Malaysia" in others;
//   - brand files are exported per salesperson, so an account that has since
//     moved still sits under its old one. The customer file says who owns it.

import { SALES_ALIASES, exactOf } from "./customerAnalysis.js";

export const linkCustomerName = (name) => SALES_ALIASES[exactOf(name)] || name;

const spKey = (sp) => String(sp ?? "").trim().toLowerCase();

// customers_data rows { sp, year, customer, months[12], total }: old codes are
// renamed, and rows that become the same account, salesperson and year are added up.
export function linkCustomers(rows) {
  const out = new Map();
  for (const r of rows || []) {
    const customer = linkCustomerName(r.customer);
    const k = `${r.sp}\u0000${r.year}\u0000${customer}`;
    const e = out.get(k);
    if (!e) { out.set(k, { ...r, customer }); continue; }
    e.months = Array.from({ length: 12 }, (_, i) => (Number(e.months?.[i]) || 0) + (Number(r.months?.[i]) || 0));
    e.total = (Number(e.total) || 0) + (Number(r.total) || 0);
  }
  return [...out.values()];
}

// Brand or product-group rows { sp, year, customer, ... } renamed the same way and
// booked under the salesperson the linked customer rows give for that year. Rows
// for an account the customer file doesn't have keep their own salesperson.
export function linkSplitRows(rows, linkedCustomers) {
  const spelling = new Map();
  const owners = new Map(); // "year\0customer" -> Map(sp -> total)
  for (const c of linkedCustomers || []) {
    if (!spelling.has(spKey(c.sp))) spelling.set(spKey(c.sp), c.sp);
    const k = `${c.year}\u0000${c.customer}`;
    if (!owners.has(k)) owners.set(k, new Map());
    const m = owners.get(k);
    m.set(c.sp, (m.get(c.sp) || 0) + (Number(c.total) || 0));
  }
  return (rows || []).map((r) => {
    const customer = linkCustomerName(r.customer);
    let sp = spelling.get(spKey(r.sp)) || r.sp;
    const own = owners.get(`${r.year}\u0000${customer}`);
    if (own && !own.has(sp)) sp = [...own].sort((a, b) => b[1] - a[1])[0][0];
    return { ...r, customer, sp };
  });
}
