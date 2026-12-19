import { describe, it, expect } from "vitest";
import { FILE_GUIDE, fileTitle, weeklyOverdueDays } from "./fileGuide.js";
import { parseFilename } from "./parseXlsx.js";

const now = new Date(2026, 11, 19, 12);

describe("file guide", () => {
  it("numbers the titles, daily files first", () => {
    expect(Object.keys(FILE_GUIDE).map(fileTitle)).toEqual([
      "FILE 1 · DAILY · Sales Analysis · Customer",
      "FILE 2 · DAILY · Stock Sales Analysis - Detail",
      "FILE 3 · WEEKLY · Stock Sales · Brand",
      "FILE 4 · WEEKLY · Stock Sales · Product Group",
      "FILE 5 · Customer List",
    ]);
  });

  it("shows sample names the upload really accepts, as the right type", () => {
    const kind = (k) => parseFilename(FILE_GUIDE[k].sample(now))?.kind;
    expect(FILE_GUIDE.customer.sample(now)).toBe("2026 Sales Analysis by customer 19122026.xlsx");
    expect(kind("customer")).toBe("Sales Analysis by customer");
    expect(kind("invoice")).toBe("Stock Sales Analysis - Detail");
    expect(kind("brand")).toMatch(/Summary by brand/i);
    expect(kind("group")).toBeTruthy();
    expect(kind("master")).toBeTruthy();
    expect(new Set(Object.keys(FILE_GUIDE).map(kind)).size).toBe(5);
  });
});

describe("weeklyOverdueDays", () => {
  const at = (d, sp = "Khen", year = 2026) => ({ sp, year, uploadedAt: new Date(2026, 11, d, 12).getTime() });
  it("goes by the salesperson furthest behind, current year only", () => {
    expect(weeklyOverdueDays("brand", [at(1), at(18), at(9, "Alan"), at(1, "Dino", 2025)], now)).toBe(10);
    expect(weeklyOverdueDays("brand", [at(18), at(12, "Alan")], now)).toBe(null);
    expect(weeklyOverdueDays("brand", [at(1), at(2, "Alan"), at(18, "All")], now)).toBe(null);
    expect(weeklyOverdueDays("customer", [at(1)], now)).toBe(null);
    expect(weeklyOverdueDays("group", [], now)).toBe(null);
  });
});
