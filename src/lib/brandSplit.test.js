import { describe, it, expect } from "vitest";
import { brandTotalProblem, customerOwners } from "./brandSplit.js";

describe("customerOwners", () => {
  it("uses the right year, the larger share, and ignores spacing and old codes", () => {
    const own = customerOwners([
      { sp: "Wani", year: 2026, customer: "ASTANA OPTOMETRI", total: 145 },
      { sp: "Sakinah", year: 2026, customer: "ASTANA OPTOMETRI", total: 625 },
      { sp: "Alan", year: 2025, customer: "ASTANA OPTOMETRI", total: 9 },
      { sp: "Alan", year: 2026, customer: "1.0 PROVISION", total: 9 },
      { sp: "All", year: 2026, customer: "NO REP", total: 9 },
    ]);
    expect(own("Astana  Optometri", 2026)).toBe("Sakinah");
    expect(own("ASTANA OPTOMETRI", 2025)).toBe("Alan");
    expect(own("PRO EYE OPTIQUE PLT", 2026)).toBe("Alan");
    expect(own("NO REP", 2026)).toBe("Unassigned");
  });
});

describe("brandTotalProblem", () => {
  const customers = [{ sp: "Khen", year: 2026, total: 300 }, { sp: "Alan", year: 2026, total: 700 }];
  const file = (sp, amt, year = 2026) => ({ kind: "brand", sp, year, rows: [{ amt }] });
  it("refuses an incomplete file for everyone, and everyone's file under one name", () => {
    expect(brandTotalProblem(file("All", 990), customers)).toBe(null);
    expect(brandTotalProblem(file("All", 300), customers)).toMatch(/part of it is missing/);
    expect(brandTotalProblem(file("Khen", 290), customers)).toBe(null);
    expect(brandTotalProblem(file("Khen", 500), customers)).toBe(null); // accounts since moved
    expect(brandTotalProblem(file("Khen", 990), customers)).toMatch(/all salespeople/);
  });
  it("lets a file through when that year has no customer sales yet", () => {
    expect(brandTotalProblem(file("All", 5, 2027), customers)).toBe(null);
  });
});
