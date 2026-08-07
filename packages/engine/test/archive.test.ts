import { describe, it, expect } from "vitest";
import type { RollupsFile } from "@barometer/types";
import { monthOf, monthsToWrite, buildMonthlyArchive, mergeArchiveIndex } from "../src/archive.js";

const rollups: RollupsFile = {
  days: [
    { date: "2026-07-30", providers: { a: { up: 288, down: 0 } } },
    { date: "2026-07-31", providers: { a: { up: 280, down: 8 } } },
    { date: "2026-08-01", providers: { a: { up: 288, down: 0 } } },
    { date: "2026-08-02", providers: { a: { up: 288, down: 0 } } },
  ],
};

describe("monthOf", () => {
  it("extracts the month key", () => {
    expect(monthOf("2026-08-07")).toBe("2026-08");
  });
});

describe("monthsToWrite", () => {
  it("mid-month writes only the current month", () => {
    expect(monthsToWrite("2026-08-07")).toEqual(["2026-08"]);
  });

  it("re-freezes the previous month on days 1 and 2", () => {
    expect(monthsToWrite("2026-08-01")).toEqual(["2026-07", "2026-08"]);
    expect(monthsToWrite("2026-08-02")).toEqual(["2026-07", "2026-08"]);
    expect(monthsToWrite("2026-08-03")).toEqual(["2026-08"]);
  });

  it("crosses the year boundary in January", () => {
    expect(monthsToWrite("2027-01-01")).toEqual(["2026-12", "2027-01"]);
  });
});

describe("buildMonthlyArchive", () => {
  it("extracts exactly one month's days", () => {
    const july = buildMonthlyArchive(rollups, "2026-07");
    expect(july.month).toBe("2026-07");
    expect(july.days.map((d) => d.date)).toEqual(["2026-07-30", "2026-07-31"]);
  });

  it("returns an empty file for a month with no data", () => {
    expect(buildMonthlyArchive(rollups, "2026-05").days).toEqual([]);
  });
});

describe("mergeArchiveIndex", () => {
  it("unions, dedupes, and sorts", () => {
    const merged = mergeArchiveIndex({ months: ["2026-07", "2026-06"] }, ["2026-08", "2026-07"]);
    expect(merged.months).toEqual(["2026-06", "2026-07", "2026-08"]);
  });

  it("never loses an existing month", () => {
    expect(mergeArchiveIndex({ months: ["2025-01"] }, []).months).toEqual(["2025-01"]);
  });
});
