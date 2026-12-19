import { spInScope } from "./teamScope.js";
// Customer x Brand roll-up for one year and salesperson scope.
//
// rows: { year, sp, customer, brand, amt, qty } (brand may be a Product Group
// label — the tab is dimension-agnostic). `metric` is "amt" (revenue) or "qty"
// (units) and decides how everything is ranked and shared.
//
// Returns
//   customers: ranked { customer, total, share, brands: [{ brand, value, amt, qty, share }] }
//   brands:    ranked { brand, total, share, customers: [{ customer, value, amt, qty, share }] }
//   total:     sum of the ranked customers' values (shares are of this)
//   topBrands: the biggest brands' names, the ones that get a colour in the stacked bars
//   pair:      Map("customer\u0000brand" -> { amt, qty }) for grid lookups
// customerRows (optional): the customer file's { year, sp, customer, total } rows.
// That file is uploaded daily and is what every other tab shows, while the brand
// files arrive less often. When given, a customer's revenue total is the customer
// file's, and the part the brand rows don't account for is reported as
// `unsplit` (RM; negative when later returns aren't in the brand files yet), on each
// customer and in total. Units exist only in the brand rows, so "qty" ranks by those.
//
// Customers and brands whose net value is zero or negative (returns only) are
// left out of the rankings so every share is of real sales.

export const TOP_BRAND_COLOURS = 6;
export const pairKey = (customer, brand) => `${customer}\u0000${brand}`;

export function buildCustomerBrand(rows, year, sp, metric, customerRows = null) {
  const key = metric === "qty" ? "qty" : "amt";
  const pair = new Map();
  for (const r of rows || []) {
    if (!r || r.year !== year || !r.customer || !r.brand) continue;
    if (!spInScope(r.sp, sp)) continue;
    const k = pairKey(r.customer, r.brand);
    const e = pair.get(k) || { customer: r.customer, brand: r.brand, amt: 0, qty: 0 };
    e.amt += Number(r.amt) || 0;
    e.qty += Number(r.qty) || 0;
    pair.set(k, e);
  }

  const byCustomer = new Map();
  const byBrand = new Map();
  for (const e of pair.values()) {
    const value = e[key];
    if (!byCustomer.has(e.customer)) byCustomer.set(e.customer, { customer: e.customer, total: 0, brands: [] });
    if (!byBrand.has(e.brand)) byBrand.set(e.brand, { brand: e.brand, total: 0, customers: [] });
    byCustomer.get(e.customer).total += value;
    byBrand.get(e.brand).total += value;
    byCustomer.get(e.customer).brands.push({ brand: e.brand, value, amt: e.amt, qty: e.qty });
    byBrand.get(e.brand).customers.push({ customer: e.customer, value, amt: e.amt, qty: e.qty });
  }

  const official = new Map();
  for (const r of customerRows || []) {
    if (!r || r.year !== year || !r.customer || !spInScope(r.sp, sp)) continue;
    official.set(r.customer, (official.get(r.customer) || 0) + (Number(r.total) || 0));
  }
  if (official.size && key === "amt") {
    for (const name of official.keys()) {
      if (!byCustomer.has(name)) byCustomer.set(name, { customer: name, total: 0, brands: [] });
    }
  }
  for (const c of byCustomer.values()) {
    const split = c.brands.reduce((a, b) => a + b.amt, 0);
    const real = official.size ? official.get(c.customer) || 0 : split;
    // Under RM 1 is rounding between the two exports.
    c.unsplit = Math.abs(real - split) < 1 ? 0 : real - split;
    if (official.size && key === "amt") c.total = real;
  }

  const byValue = (a, b) => b.value - a.value;
  const customers = [...byCustomer.values()].filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const brands = [...byBrand.values()].filter((b) => b.total > 0).sort((a, b) => b.total - a.total);
  const total = customers.reduce((a, c) => a + c.total, 0);

  for (const c of customers) {
    c.brands = c.brands.filter((x) => x.value > 0).sort(byValue);
    // Returns can leave the brand lines above the net total; never show over 100%.
    const base = Math.max(c.total, c.brands.reduce((a, x) => a + x.value, 0));
    c.brands = c.brands.map((x) => ({ ...x, share: x.value / base }));
    c.unsplitShare = key === "amt" && c.unsplit > 0 ? Math.min(1, c.unsplit / base) : 0;
    c.share = total > 0 ? c.total / total : 0;
  }
  const brandTotal = brands.reduce((a, b) => a + b.total, 0);
  for (const b of brands) {
    b.customers = b.customers.filter((x) => x.value > 0).sort(byValue).map((x) => ({ ...x, share: x.value / b.total }));
    b.share = brandTotal > 0 ? b.total / brandTotal : 0;
  }

  return {
    metric: key,
    customers,
    brands,
    total,
    unsplit: customers.reduce((a, c) => a + c.unsplit, 0),
    topBrands: brands.slice(0, TOP_BRAND_COLOURS).map((b) => b.brand),
    pair,
  };
}
