// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { IncidentsFile, MonthlyArchiveFile } from "@barometer/types";
import { providerClimatology, createClimatology } from "../src/render/climatology.js";

const months: MonthlyArchiveFile[] = [
  {
    month: "2026-07",
    days: [
      { date: "2026-07-30", providers: { aws: { up: 288, down: 0 }, github: { up: 200, down: 88 } } },
      { date: "2026-07-31", providers: { aws: { up: 280, down: 8 }, github: { up: 288, down: 0 } } },
    ],
  },
  {
    month: "2026-08",
    days: [
      { date: "2026-08-01", providers: { aws: { up: 288, down: 0 }, github: { up: 288, down: 0 }, idle: { up: 0, down: 0 } } },
    ],
  },
];

const incidents: IncidentsFile = {
  incidents: [
    {
      key: "github:1",
      providerId: "github",
      providerName: "GitHub",
      title: "Actions degraded",
      impact: "major",
      url: "https://x/1",
      firstSeen: "2026-07-30T10:00:00.000Z",
      lastSeen: "2026-07-30T11:00:00.000Z",
      resolvedAt: "2026-07-30T11:00:00.000Z", // 60 minutes
    },
    {
      key: "github:2",
      providerId: "github",
      providerName: "GitHub",
      title: "API errors",
      impact: "minor",
      url: "https://x/2",
      firstSeen: "2026-07-31T10:00:00.000Z",
      lastSeen: "2026-07-31T10:20:00.000Z",
      resolvedAt: "2026-07-31T10:20:00.000Z", // 20 minutes
    },
    {
      key: "github:3",
      providerId: "github",
      providerName: "GitHub",
      title: "Ongoing incident",
      impact: "minor",
      url: "https://x/3",
      firstSeen: "2026-08-01T00:00:00.000Z",
      lastSeen: "2026-08-01T00:05:00.000Z",
      resolvedAt: null, // ongoing — excluded from resolve-time median
    },
  ],
};

const names = { aws: "AWS", github: "GitHub" };

describe("providerClimatology", () => {
  const rows = providerClimatology(months, incidents, names);

  it("aggregates uptime across every archived month", () => {
    const aws = rows.find((row) => row.id === "aws")!;
    expect(aws.measuredDays).toBe(3);
    expect(aws.uptime).toBeCloseTo(((288 + 280 + 288) / (288 + 280 + 288 + 8)) * 100, 5);
    expect(aws.downDays).toBe(1);
  });

  it("finds each provider's worst day", () => {
    const github = rows.find((row) => row.id === "github")!;
    expect(github.worstDay).toEqual({ date: "2026-07-30", uptime: (200 / 288) * 100 });
  });

  it("counts incidents and takes the median resolve time over resolved records only", () => {
    const github = rows.find((row) => row.id === "github")!;
    expect(github.incidentCount).toBe(3);
    expect(github.medianResolveMinutes).toBe(40); // median of 60 and 20
  });

  it("sorts the worst uptime first and leaves never-measured providers out", () => {
    expect(rows[0]!.id).toBe("github"); // worse overall than aws
    expect(rows.find((row) => row.id === "idle")).toBeUndefined(); // 0/0 every day → not measured
  });

  it("falls back to the provider id when no display name is known", () => {
    const anonymous = providerClimatology(months, null, {});
    expect(anonymous.find((row) => row.id === "aws")!.name).toBe("aws");
  });
});

describe("createClimatology", () => {
  it("stays hidden until months arrive, then renders one row per measured provider", () => {
    const section = createClimatology();
    expect(section.element.hidden).toBe(true);

    section.update(months, incidents, names);
    expect(section.element.hidden).toBe(false);
    expect(section.element.querySelectorAll("tbody tr")).toHaveLength(2);
    const text = section.element.textContent ?? "";
    expect(text).toContain("2 months of daily readings");
    expect(text).toContain("GitHub");
    expect(text).toContain("Jul 30, 2026");
  });

  it("hides itself again when the archive goes away", () => {
    const section = createClimatology();
    section.update(months, incidents, names);
    section.update(null, incidents, names);
    expect(section.element.hidden).toBe(true);
  });

  it("row headers carry scope=row for screen readers", () => {
    const section = createClimatology();
    section.update(months, incidents, names);
    const rowHeader = section.element.querySelector<HTMLTableCellElement>("tbody th");
    expect(rowHeader?.scope).toBe("row");
  });
});
