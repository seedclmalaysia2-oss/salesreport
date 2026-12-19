import { describe, it, expect } from "vitest";
import { classifyFileRoles, redundantFiles } from "./fileRoles.js";

it("brand files for the same salesperson in different capitals are one scope", () => {
  const r = classifyFileRoles([
    { id: "old", kind: "brand", sp: "SEED Malaysia", year: 2026, uploadedAt: 1 },
    { id: "new", kind: "brand", sp: "Seed Malaysia", year: 2026, uploadedAt: 2 },
  ]);
  expect([r.get("old"), r.get("new")]).toEqual(["redundant", "core"]);
});

// Shorthand builders. uploadedAt as a plain number = newer wins.
const inv = (id, year, up, months, extra = {}) =>
  ({ id, kind: "invoice", year, sp: null, uploadedAt: up, coveredMonths: months, ...extra });
const cust = (id, sp, year, up, months, extra = {}) =>
  ({ id, kind: "customer", sp, year, uploadedAt: up, coveredMonths: months, ...extra });
const brand = (id, sp, year, up) => ({ id, kind: "brand", sp, year, uploadedAt: up });

describe("classifyFileRoles — invoice (coverage by month, per year)", () => {
  it("keeps monthly period files; marks a daily copy a newer same-period file covers as redundant", () => {
    const files = [
      inv("aug", 2026, 100, [0, 1, 2, 3, 4, 5, 6, 7]), // Jan–Aug cumulative
      inv("sep", 2026, 200, [8]),                       // Sep
      inv("oct", 2026, 300, [9]),                       // Oct
      inv("nov13", 2026, 400, [10]),                    // Nov (older daily)
      inv("nov20", 2026, 500, [10]),                    // Nov (newer daily) — wins Nov
    ];
    const r = classifyFileRoles(files);
    expect(r.get("aug")).toBe("core");
    expect(r.get("sep")).toBe("core");
    expect(r.get("oct")).toBe("core");
    expect(r.get("nov20")).toBe("core");     // newest Nov
    expect(r.get("nov13")).toBe("redundant"); // superseded by nov20
    expect(redundantFiles(files).map(f => f.id)).toEqual(["nov13"]);
  });

  it("a newer cumulative file makes the slices it fully contains redundant", () => {
    const files = [
      inv("jan", 2026, 100, [0]),
      inv("feb", 2026, 200, [1]),
      inv("full", 2026, 300, [0, 1, 2]), // newest, covers Jan+Feb+Mar
    ];
    const r = classifyFileRoles(files);
    expect(r.get("full")).toBe("core");
    expect(r.get("jan")).toBe("redundant");
    expect(r.get("feb")).toBe("redundant");
  });

  it("different years are independent", () => {
    const files = [inv("a25", 2025, 100, [11]), inv("a26", 2026, 200, [10])];
    const r = classifyFileRoles(files);
    expect(r.get("a25")).toBe("core");
    expect(r.get("a26")).toBe("core");
  });

  it("a single file in a scope is always core", () => {
    expect(classifyFileRoles([inv("only", 2026, 1, [10])]).get("only")).toBe("core");
  });

  it("unknown coverage (null) is protected as core", () => {
    const files = [inv("known", 2026, 200, [10]), inv("unknown", 2026, 100, null)];
    const r = classifyFileRoles(files);
    expect(r.get("unknown")).toBe("core"); // can't prove it's covered → keep
    expect(r.get("known")).toBe("core");
  });
});

describe("classifyFileRoles — customer (coverage by month, per sp+year)", () => {
  it("the year-only All file and a per-rep file are different scopes (neither redundant)", () => {
    const files = [
      cust("all", "All", 2026, 100, [10]),
      cust("alan", "Alan", 2026, 50, [10]),
    ];
    const r = classifyFileRoles(files);
    expect(r.get("all")).toBe("core");
    expect(r.get("alan")).toBe("core");
  });

  it("an older All-2026 file fully covered by a newer one is redundant", () => {
    const files = [
      cust("old", "All", 2026, 100, [0, 1]),
      cust("new", "All", 2026, 200, [0, 1, 2]),
    ];
    const r = classifyFileRoles(files);
    expect(r.get("new")).toBe("core");
    expect(r.get("old")).toBe("redundant");
  });
});

describe("classifyFileRoles — brand (whole-scope, newest wins)", () => {
  it("older same (sp,year) brand file is redundant", () => {
    const files = [brand("b1", "Alan", 2026, 100), brand("b2", "Alan", 2026, 200)];
    const r = classifyFileRoles(files);
    expect(r.get("b2")).toBe("core");
    expect(r.get("b1")).toBe("redundant");
  });

  it("different reps are different scopes", () => {
    const files = [brand("a", "Alan", 2026, 100), brand("d", "Dino", 2026, 100)];
    const r = classifyFileRoles(files);
    expect(r.get("a")).toBe("core");
    expect(r.get("d")).toBe("core");
  });
});

it("trashed files are not classified", () => {
  const files = [inv("live", 2026, 2, [10]), { ...inv("dead", 2026, 1, [10]), deletedAt: 123 }];
  const r = classifyFileRoles(files);
  expect(r.has("live")).toBe(true);
  expect(r.has("dead")).toBe(false);
});

it("an all-salespeople brand file retires older per-rep files, not newer ones or other years", () => {
  const f = (id, sp, uploadedAt, year = 2026) => ({ id, kind: "brand", sp, year, uploadedAt });
  const r = classifyFileRoles([f("a", "Alan", 1), f("k25", "Khen", 1, 2025), f("all", "All", 2), f("d", "Dino", 3)]);
  expect(Object.fromEntries(r)).toEqual({ a: "redundant", k25: "core", all: "core", d: "core" });
});
