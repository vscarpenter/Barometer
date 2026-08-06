import { describe, it, expect } from "vitest";
import type { RollupsFile } from "@barometer/types";
import {
  almanacDays,
  almanacStats,
  almanacLine,
  createAlmanac,
} from "../src/render/almanacCalendar.js";

/** A rollup day where every provider has `up` of 288 samples except overrides. */
function day(date: string, overrides: Record<string, { up: number; down: number }> = {}): RollupsFile["days"][number] {
  return {
    date,
    providers: {
      aws: { up: 288, down: 0 },
      github: { up: 288, down: 0 },
      ...overrides,
    },
  };
}

const NAMES = { github: "GitHub", aws: "AWS" };

describe("almanacDays", () => {
  it("buckets a day by its worst provider using the established thresholds", () => {
    const rollups: RollupsFile = {
      days: [
        day("2026-07-19"), // all 100% → fair
        day("2026-07-20", { github: { up: 280, down: 8 } }), // 97.2% → changeable
        day("2026-07-21", { github: { up: 259, down: 29 } }), // 89.9% → stormy
      ],
    };
    const days = almanacDays(rollups);
    expect(days.map((d) => d.weather)).toEqual(["fair", "changeable", "stormy"]);
    expect(days[1]?.worstId).toBe("github");
    expect(days[2]?.worstId).toBe("github");
    expect(days[2]?.worstUptime).toBeCloseTo(89.93, 1);
  });

  it("reads a day with no counted samples as nodata, never fair", () => {
    const rollups: RollupsFile = {
      days: [{ date: "2026-07-19", providers: { aws: { up: 0, down: 0 } } }],
    };
    expect(almanacDays(rollups)[0]).toMatchObject({ weather: "nodata", worstId: null, worstUptime: null });
  });
});

describe("almanacStats", () => {
  const mixed = almanacDays({
    days: [
      day("2026-07-18", { github: { up: 259, down: 29 } }), // storm
      day("2026-07-19", { github: { up: 280, down: 8 } }), // changeable
      day("2026-07-20"),
      day("2026-07-21"),
    ],
  });

  it("counts days since the last storm from the newest measured day", () => {
    const stats = almanacStats(mixed);
    expect(stats.daysSinceStorm).toBe(3);
    expect(stats.lastStorm?.date).toBe("2026-07-18");
    expect(stats.stormDays).toBe(1);
    expect(stats.changeableDays).toBe(1);
    expect(stats.measuredDays).toBe(4);
  });

  it("is zero when the newest day is itself a storm", () => {
    const days = almanacDays({ days: [day("2026-07-20"), day("2026-07-21", { aws: { up: 100, down: 188 } })] });
    expect(almanacStats(days).daysSinceStorm).toBe(0);
  });

  it("is null when no storm was measured", () => {
    const days = almanacDays({ days: [day("2026-07-20"), day("2026-07-21")] });
    expect(almanacStats(days).daysSinceStorm).toBeNull();
  });
});

describe("almanacLine", () => {
  it("leads with days-since-storm and names the worst provider", () => {
    const days = almanacDays({
      days: [day("2026-07-18", { github: { up: 259, down: 29 } }), day("2026-07-19"), day("2026-07-20")],
    });
    const line = almanacLine(almanacStats(days), NAMES);
    expect(line).toBe("2 days since the last storm — Jul 18, GitHub at 89.93%.");
  });

  it("says storm today when the newest day is stormy", () => {
    const days = almanacDays({ days: [day("2026-07-21", { github: { up: 0, down: 288 } })] });
    expect(almanacLine(almanacStats(days), NAMES)).toBe("Storm today — Jul 21, GitHub at 0%.");
  });

  it("celebrates quietly when there were no storms", () => {
    const days = almanacDays({ days: [day("2026-07-20"), day("2026-07-21")] });
    expect(almanacLine(almanacStats(days), NAMES)).toBe("No storms in the last 2 days.");
  });

  it("falls back to the provider id when no name is known", () => {
    const days = almanacDays({ days: [day("2026-07-21", { github: { up: 0, down: 288 } })] });
    expect(almanacLine(almanacStats(days), {})).toContain("github at 0%");
  });
});

describe("createAlmanac", () => {
  const rollups: RollupsFile = {
    days: [
      // 2026-07-01 is a Wednesday (UTC) → 3 leading pad cells (Sun-Tue).
      day("2026-07-01"),
      day("2026-07-02", { github: { up: 259, down: 29 } }),
      day("2026-07-03"),
    ],
  };

  it("hides itself without rollups and shows with them", () => {
    const almanac = createAlmanac();
    expect(almanac.element.hidden).toBe(true);
    almanac.update(rollups, NAMES);
    expect(almanac.element.hidden).toBe(false);
    almanac.update(null, NAMES);
    expect(almanac.element.hidden).toBe(true);
  });

  it("renders one cell per measured day plus leading weekday padding", () => {
    const almanac = createAlmanac();
    almanac.update(rollups, NAMES);
    expect(almanac.element.querySelectorAll(".almanac__day")).toHaveLength(3);
    expect(almanac.element.querySelectorAll(".almanac__day--pad")).toHaveLength(3);
    const cells = almanac.element.querySelectorAll<HTMLElement>(".almanac__day");
    expect(cells[0]?.dataset.weather).toBe("fair");
    expect(cells[1]?.dataset.weather).toBe("stormy");
  });

  it("labels every month even when it starts mid-week", () => {
    // Mar 29 2026 is a Sunday; Apr 1 lands mid-week inside the first column.
    // April's label must appear on its first full week, not vanish.
    const spanning: RollupsFile = {
      days: Array.from({ length: 10 }, (_, i) => {
        const date = new Date(Date.UTC(2026, 2, 29 + i)).toISOString().slice(0, 10);
        return day(date);
      }),
    };
    const almanac = createAlmanac();
    almanac.update(spanning, NAMES);
    const labels = [...almanac.element.querySelectorAll(".almanac__month")].map((m) => m.textContent);
    expect(labels).toEqual(["Mar", "Apr"]);
  });

  it("carries the story in visible text and an accessible summary", () => {
    const almanac = createAlmanac();
    almanac.update(rollups, NAMES);
    expect(almanac.element.querySelector(".almanac__line")?.textContent).toBe(
      "1 day since the last storm — Jul 2, GitHub at 89.93%.",
    );
    const grid = almanac.element.querySelector(".almanac__cal");
    expect(grid?.getAttribute("role")).toBe("img");
    expect(grid?.getAttribute("aria-label")).toContain("1 stormy");
    expect(almanac.element.querySelector(".almanac__month")?.textContent).toBe("Jul");
  });
});
