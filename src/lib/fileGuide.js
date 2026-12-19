// The five uploads the dashboard is fed from, numbered the way the team refers
// to them (agreed 2026-12-19). Drives the titles on the Data tab and the sample
// file name shown when you point at one.

import { brandFilesInUse } from "./brandSplit.js";

const pad = (n) => String(n).padStart(2, "0");
const stamp = (d) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}`;
const DAY = 24 * 60 * 60 * 1000;
export const WEEKLY_LIMIT_DAYS = 7;

export const FILE_GUIDE = {
  customer: {
    no: 1, every: "DAILY", name: "Sales Analysis · Customer",
    sample: (d) => `${d.getFullYear()} Sales Analysis by customer ${stamp(d)}.xlsx`,
    report: "Sales Analysis by Customer, all salespeople",
    dates: "1st of this month to today",
  },
  invoice: {
    no: 2, every: "DAILY", name: "Stock Sales Analysis - Detail",
    sample: (d) => `Stock Sales Analysis - Detail ${stamp(d)}.xlsx`,
    report: "Stock Sales Analysis - Detail, grouped by Brand, all salespeople",
    dates: "1st of this month to today",
  },
  brand: {
    no: 3, every: "WEEKLY", name: "Stock Sales · Brand",
    sample: (d) => `${d.getFullYear()} Stock Sales Analysis - Summary by Brand.xlsx`,
    report: "Stock Sales Analysis - Summary, grouped by Customer, Stock Brand across the top, all salespeople",
    dates: "1 January to today, always. Each upload replaces the whole year.",
    note: "One file for everyone, all pages. Upload FILE 1 first: it says which salesperson each customer belongs to.",
  },
  group: {
    no: 4, every: "WEEKLY", name: "Stock Sales · Product Group",
    sample: (d) => `Stock Sales Analysis - Summary ${d.getFullYear()}.xlsx`,
    report: "Stock Sales Analysis - Summary, by customer, Stock Group across the top, all salespeople",
    dates: "1 January to today, always. Each upload replaces the whole year.",
    note: "Keep this exact name, with no date. A second file for the same year counts sales twice.",
  },
  master: {
    no: 5, every: null, name: "Customer List",
    sample: (d) => `Customer Data ${d.getFullYear()}.xlsx`,
    report: "Customer master list",
    dates: "No dates. Upload only when customers change.",
  },
};

export const fileTitle = (kind) => {
  const g = FILE_GUIDE[kind];
  return g ? ["FILE " + g.no, g.every, g.name].filter(Boolean).join(" · ") : null;
};

// Whole days since a weekly file was last refreshed for the current year, or null
// when the kind isn't weekly or is still fresh. Brand files can come
// one per salesperson, so the one furthest behind decides.
export function weeklyOverdueDays(kind, entries, now = new Date()) {
  if (FILE_GUIDE[kind]?.every !== "WEEKLY") return null;
  const newest = new Map();
  const list = kind === "brand" ? brandFilesInUse((entries || []).map((e) => ({ ...e, kind }))) : entries || [];
  for (const e of list) {
    if (e.deletedAt || e.year !== now.getFullYear() || !e.uploadedAt) continue;
    const k = String(e.sp || "").toLowerCase();
    newest.set(k, Math.max(newest.get(k) || 0, e.uploadedAt));
  }
  if (!newest.size) return null;
  const days = Math.floor((now.getTime() - Math.min(...newest.values())) / DAY);
  return days > WEEKLY_LIMIT_DAYS ? days : null;
}
