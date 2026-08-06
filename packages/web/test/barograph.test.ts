import { describe, it, expect } from "vitest";
import type { RecentFile } from "@barometer/types";
import { barographPoints, episodes, barographSummary, createBarograph } from "../src/render/barograph.js";

// Five samples, 5 minutes apart: fair → github partial → github partial → fair → fair.
const recent: RecentFile = {
  samples: [
    { t: "2026-06-25T10:00:00.000Z", s: { aws: "operational", github: "operational" } },
    { t: "2026-06-25T10:05:00.000Z", s: { aws: "operational", github: "partial_outage" } },
    { t: "2026-06-25T10:10:00.000Z", s: { aws: "operational", github: "partial_outage" } },
    { t: "2026-06-25T10:15:00.000Z", s: { aws: "operational", github: "operational" } },
    { t: "2026-06-25T10:20:00.000Z", s: { aws: "maintenance", github: "operational" } },
  ],
};
const NOW = Date.parse("2026-06-25T10:20:00.000Z");
const NAMES = { aws: "AWS", github: "GitHub" };

describe("barographPoints", () => {
  it("derives each sample's overall reading with the engine's worst-of rule", () => {
    const points = barographPoints(recent, null);
    expect(points.map((p) => p.status)).toEqual([
      "operational",
      "partial_outage",
      "partial_outage",
      "operational",
      "operational", // maintenance is excluded, not a downgrade
    ]);
  });
  it("respects a personal stack by ignoring unselected providers", () => {
    const points = barographPoints(recent, ["aws"]);
    expect(points.every((p) => p.status === "operational" || p.status === "maintenance")).toBe(false);
    expect(points.map((p) => p.status)).toEqual([
      "operational",
      "operational",
      "operational",
      "operational",
      "unknown", // aws in maintenance only → all excluded → honest unknown
    ]);
  });
  it("reads a stack member missing from old samples as unknown, not up", () => {
    const points = barographPoints(recent, ["vercel"]);
    expect(points.every((p) => p.status === "unknown")).toBe(true);
  });
});

describe("episodes", () => {
  it("groups consecutive same-status samples into runs", () => {
    const runs = episodes(barographPoints(recent, null));
    expect(runs.map((r) => [r.status, r.samples])).toEqual([
      ["operational", 1],
      ["partial_outage", 2],
      ["operational", 2],
    ]);
  });
});

describe("barographSummary", () => {
  it("names the non-fair episodes with weather words and times", () => {
    const text = barographSummary(barographPoints(recent, null));
    expect(text).toContain("Unsettled");
    expect(text).toMatch(/otherwise fair/i);
  });
  it("is all-clear when every sample is fair", () => {
    const fair: RecentFile = { samples: recent.samples.map((s) => ({ ...s, s: { aws: "operational" } })) };
    expect(barographSummary(barographPoints(fair, null))).toMatch(/^Fair for the last/);
  });
  it("says so when there is no history", () => {
    expect(barographSummary([])).toBe("No history yet.");
  });
  it("names a single-sample episode with one time, not a same-time range", () => {
    const blip: RecentFile = {
      samples: [
        { t: "2026-06-25T10:00:00.000Z", s: { aws: "operational" } },
        { t: "2026-06-25T10:05:00.000Z", s: { aws: "major_outage" } },
        { t: "2026-06-25T10:10:00.000Z", s: { aws: "operational" } },
      ],
    };
    const text = barographSummary(barographPoints(blip, null));
    expect(text).toContain("Stormy 5:05 AM");
    expect(text).not.toContain("5:05 AM–5:05 AM");
  });
  it("condenses flapping data into a rough-spells line instead of a list", () => {
    const flappy: RecentFile = {
      samples: Array.from({ length: 12 }, (_, i) => ({
        t: `2026-06-25T10:${String(i * 5).padStart(2, "0")}:00.000Z`,
        s: { aws: (i % 2 ? "degraded" : "operational") as "degraded" | "operational" },
      })),
    };
    const text = barographSummary(barographPoints(flappy, null));
    expect(text).toMatch(/^6 rough spells/);
    expect(text).toContain("worst Changeable at");
    expect(text).not.toContain("+");
  });
});

describe("createBarograph", () => {
  function build() {
    const baro = createBarograph();
    baro.update(recent, NAMES, null, NOW);
    document.body.replaceChildren(baro.element);
    return baro;
  }

  it("hides itself without data and shows with it", () => {
    const baro = createBarograph();
    expect(baro.element.hidden).toBe(true);
    baro.update(recent, NAMES, null, NOW);
    expect(baro.element.hidden).toBe(false);
    baro.update(null, NAMES, null, NOW);
    expect(baro.element.hidden).toBe(true);
  });

  it("renders one bar per sample plus a cursor, with slider semantics", () => {
    const baro = build();
    const strip = baro.element.querySelector<HTMLElement>(".baro__strip")!;
    expect(strip.getAttribute("role")).toBe("slider");
    expect(strip.getAttribute("tabindex")).toBe("0");
    expect(strip.getAttribute("aria-valuemin")).toBe("0");
    expect(strip.getAttribute("aria-valuemax")).toBe("4");
    expect(strip.getAttribute("aria-valuenow")).toBe("4"); // starts at "now"
    expect(strip.getAttribute("aria-label")).toMatch(/US reading/);
    expect(baro.element.querySelectorAll(".baro__bar")).toHaveLength(5);
    expect(baro.element.querySelector(".baro__cursor")).not.toBeNull();
  });

  it("scrubs with arrow keys, announcing weather and offenders via valuetext", () => {
    const baro = build();
    const strip = baro.element.querySelector<HTMLElement>(".baro__strip")!;
    strip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    strip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(strip.getAttribute("aria-valuenow")).toBe("2");
    const valuetext = strip.getAttribute("aria-valuetext") ?? "";
    expect(valuetext).toContain("Unsettled");
    expect(valuetext).toContain("GitHub partial outage");
    // The visible readout mirrors the announcement for sighted users.
    expect(baro.element.querySelector(".baro__readout")?.textContent).toContain("Unsettled");
    strip.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(strip.getAttribute("aria-valuenow")).toBe("0");
    strip.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(strip.getAttribute("aria-valuenow")).toBe("4");
  });

  it("rests on the episode summary and returns to it when the pointer leaves", () => {
    const baro = build();
    const readout = baro.element.querySelector(".baro__readout")!;
    expect(readout.textContent).toContain("Unsettled"); // summary names the episode
    const strip = baro.element.querySelector<HTMLElement>(".baro__strip")!;
    strip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    strip.dispatchEvent(new Event("pointerleave", { bubbles: true }));
    expect(readout.textContent).toBe(barographSummary(barographPoints(recent, null)));
  });

  it("labels the window ends with the start clock time and Now", () => {
    const baro = build();
    const labels = baro.element.querySelectorAll(".baro__labels span");
    expect(labels[0]?.textContent).toMatch(/\d/); // "Wed 5:00 AM" — a real clock time
    expect(labels[labels.length - 1]?.textContent).toBe("Now");
  });
});
