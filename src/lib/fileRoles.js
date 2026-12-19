// Classify each LIVE uploaded file as "core" (the dashboard actually reads it)
// or "redundant" (a newer live file fully covers everything it contributes), so
// the Data tab can offer "Safe to delete" on redundant copies and protect the
// core ones with "Cannot delete".
//
// Scope = the bucket the sync merges/replaces within; a file is CORE when it is
// the NEWEST live file contributing a unit of its scope, REDUNDANT otherwise:
//   • invoice  → scope year,    unit = calendar month (coverage-aware, exactly
//                how loadStockDetailRows / the coverage-aware supersede merge)
//   • customer → scope sp|year, unit = calendar month (date-ranged exports union
//                month-by-month; a per-rep and the year-only "All" file are
//                different scopes and never redundant against each other)
//   • brand    → scope sp|year, newest file wins the whole scope; an
//                all-salespeople file also replaces the older per-rep files
//   • group    → scope year,    newest wins
//   • master   → one global scope, newest wins
//
// A coverage-based file whose covered_months is unknown (null — e.g. uploaded
// before migration 0027 and not yet backfilled) is treated as CORE: we never
// call something "safe to delete" unless a newer file provably covers all of it.

import { brandFilesInUse } from "./brandSplit.js";

const COVERAGE_KINDS = new Set(["invoice", "customer"]);

function scopeKey(f) {
  switch (f.kind) {
    case "invoice": return `invoice|${f.year}`;
    case "customer": return `customer|${f.sp}|${f.year}`;
    case "group": return `group|${f.year}`;
    case "master": return "master";
    default: return `${f.kind}|${f.name}`;
  }
}

// Returns a Map: file id -> "core" | "redundant". Only live (non-trashed) files
// are classified; trashed files are omitted.
export function classifyFileRoles(files) {
  const roles = new Map();
  const live = (files || []).filter((f) => f && f.id != null && !f.deletedAt);

  const brandInUse = new Set(brandFilesInUse(live).map((f) => f.id));
  const groups = new Map();
  for (const f of live) {
    if (f.kind === "brand") { roles.set(f.id, brandInUse.has(f.id) ? "core" : "redundant"); continue; }
    const k = scopeKey(f);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }

  for (const grp of groups.values()) {
    if (grp.length === 1) { roles.set(grp[0].id, "core"); continue; }
    const newestFirst = [...grp].sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));

    if (!COVERAGE_KINDS.has(grp[0].kind)) {
      // Whole-scope kinds (brand / group / master): only the newest is used.
      newestFirst.forEach((f, i) => roles.set(f.id, i === 0 ? "core" : "redundant"));
      continue;
    }

    // Coverage-based: a file is core if it is the newest covering at least one
    // month of the scope. Files with unknown coverage are protected (core).
    const owner = new Map(); // month -> winning file id
    for (const f of newestFirst) {
      if (!Array.isArray(f.coveredMonths)) continue;
      for (const m of f.coveredMonths) if (!owner.has(m)) owner.set(m, f.id);
    }
    const winners = new Set(owner.values());
    for (const f of grp) {
      if (!Array.isArray(f.coveredMonths)) roles.set(f.id, "core");
      else roles.set(f.id, winners.has(f.id) ? "core" : "redundant");
    }
  }

  // Defensive: anything unclassified is protected.
  for (const f of live) if (!roles.has(f.id)) roles.set(f.id, "core");
  return roles;
}

// Convenience: the live files that are safe to delete (redundant).
export function redundantFiles(files) {
  const roles = classifyFileRoles(files);
  return (files || []).filter((f) => f && !f.deletedAt && roles.get(f.id) === "redundant");
}
