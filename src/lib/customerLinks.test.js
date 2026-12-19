import { describe, it, expect } from "vitest";
import { linkCustomers, linkSplitRows } from "./customerLinks.js";

const m = (v) => [v, ...new Array(11).fill(0)];

describe("linkCustomers", () => {
  it("adds an old code's sales to the current code", () => {
    const r = linkCustomers([
      { sp: "Alan", year: 2026, customer: "PRO EYE OPTIQUE PLT", months: m(100), total: 100 },
      { sp: "Alan", year: 2026, customer: "1.0 PROVISION", months: m(50), total: 50 },
      { sp: "Alan", year: 2025, customer: "PRO EYE OPTIQUE PLT", months: m(7), total: 7 },
    ]);
    expect(r.map((x) => [x.year, x.customer, x.total, x.months[0]])).toEqual([
      [2026, "1.0 PROVISION", 150, 150], [2025, "1.0 PROVISION", 7, 7],
    ]);
  });

  it("keeps similar but different accounts apart, and never drops money", () => {
    const rows = [
      { sp: "Dino", year: 2026, customer: "EYE VISION", months: m(5), total: 5 },
      { sp: "Dino", year: 2026, customer: "EYE VISIONVIEW", months: m(60), total: 60 },
    ];
    expect(linkCustomers(rows)).toEqual(rows);
  });
});

describe("linkSplitRows", () => {
  const cust = [
    { sp: "Seed Malaysia", year: 2026, customer: "GLODISA", total: 10 },
    { sp: "Khen", year: 2026, customer: "MOVED", total: 10 },
    { sp: "Alan", year: 2026, customer: "SHARED", total: 10 },
    { sp: "Khen", year: 2026, customer: "SHARED", total: 90 },
  ];
  const sp = (row) => linkSplitRows([{ year: 2026, ...row }], cust)[0].sp;
  it("uses the customer file's spelling and owner", () => {
    expect(sp({ sp: "SEED Malaysia", customer: "GLODISA" })).toBe("Seed Malaysia");
    expect(sp({ sp: "Simon", customer: "MOVED" })).toBe("Khen");
    expect(sp({ sp: "Alan", customer: "SHARED" })).toBe("Alan");
    expect(sp({ sp: "Dino", customer: "SHARED" })).toBe("Khen");
    expect(sp({ sp: "Dino", customer: "UNKNOWN" })).toBe("Dino");
  });
});
