import { describe, it, expect } from "vitest";
import type { ProviderSnapshot } from "../src/status.js";
import { overallStatus, weatherLabel, buildOverallReading, buildOverallReadings } from "../src/aggregate.js";
import { incidentCountsForScope, statusForScope } from "../src/readings.js";

const snap = (id: string, status: ProviderSnapshot["status"]): ProviderSnapshot => ({
  id,
  displayName: id.toUpperCase(),
  status,
  activeIncidents: [],
  checkedAt: "2026-06-25T00:00:00.000Z",
  sourceUrl: `https://${id}`,
});

describe("overallStatus (worst-case aggregate, SPEC §4)", () => {
  it("ignores maintenance/unknown when something is operational", () => {
    expect(overallStatus(["operational", "maintenance", "unknown"])).toBe("operational");
  });

  it("returns the worst down status present", () => {
    expect(overallStatus(["operational", "degraded"])).toBe("degraded");
    expect(overallStatus(["degraded", "partial_outage"])).toBe("partial_outage");
    expect(overallStatus(["partial_outage", "major_outage"])).toBe("major_outage");
  });

  it("is unknown only when every provider is excluded", () => {
    expect(overallStatus(["maintenance", "unknown"])).toBe("unknown");
    expect(overallStatus([])).toBe("unknown");
  });
});

describe("weatherLabel (SPEC §9)", () => {
  it("maps each status to a barometer label", () => {
    expect(weatherLabel("operational")).toMatch(/Fair/);
    expect(weatherLabel("degraded")).toBe("Changeable");
    expect(weatherLabel("partial_outage")).toBe("Unsettled");
    expect(weatherLabel("major_outage")).toBe("Stormy");
    expect(weatherLabel("maintenance")).toMatch(/maintenance/i);
    expect(weatherLabel("unknown")).toMatch(/unavailable/i);
  });
});

describe("buildOverallReading", () => {
  it("composes status, label, and operational counts", () => {
    const r = buildOverallReading(
      [snap("a", "operational"), snap("b", "degraded"), snap("c", "maintenance")],
      "2026-06-25T00:00:00.000Z",
    );
    expect(r.status).toBe("degraded");
    expect(r.label).toBe(weatherLabel("degraded"));
    expect(r.providersOperational).toBe(1);
    expect(r.providersTotal).toBe(3);
    expect(r.generatedAt).toBe("2026-06-25T00:00:00.000Z");
  });

  it("can build scoped readings from statusByScope", () => {
    const r = buildOverallReadings(
      [
        {
          ...snap("a", "operational"),
          statusByScope: { us: "operational", global: "partial_outage" },
        },
      ],
      "2026-06-25T00:00:00.000Z",
    );
    expect(r.us.status).toBe("operational");
    expect(r.global.status).toBe("partial_outage");
  });
});

describe("reading helpers", () => {
  it("falls back to snapshot.status when a scoped status is absent", () => {
    expect(statusForScope(snap("a", "degraded"), "global")).toBe("degraded");
  });

  it("counts only core incidents and applies US scope", () => {
    const base = {
      id: "i",
      title: "t",
      impact: "major" as const,
      status: "active",
      startedAt: "2026-06-25T00:00:00.000Z",
      url: "https://x",
    };
    expect(incidentCountsForScope({ ...base, regions: ["eu-west-1"] }, "us")).toBe(false);
    expect(incidentCountsForScope({ ...base, regions: ["eu-west-1"] }, "global")).toBe(true);
    expect(incidentCountsForScope({ ...base, relevance: "limited" }, "global")).toBe(false);
  });
});
