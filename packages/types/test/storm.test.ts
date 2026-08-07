import { describe, it, expect } from "vitest";
import {
  detectStormFront,
  buildOverallReading,
  STORM_FRONT_THRESHOLD,
  type ProviderSnapshot,
  type ProviderStatus,
} from "../src/index.js";

const NOW = "2026-08-07T12:00:00.000Z";

const snap = (id: string, status: ProviderStatus, global?: ProviderStatus): ProviderSnapshot => ({
  id,
  displayName: id.toUpperCase(),
  status,
  statusByScope: { us: status, global: global ?? status },
  activeIncidents: [],
  checkedAt: NOW,
  sourceUrl: `https://${id}`,
});

describe("detectStormFront", () => {
  it("is null below the threshold", () => {
    const snapshots = [snap("a", "major_outage"), snap("b", "degraded"), snap("c", "operational")];
    expect(detectStormFront(snapshots)).toBeNull();
  });

  it("fires at the threshold and names every down provider", () => {
    const snapshots = [
      snap("a", "major_outage"),
      snap("b", "degraded"),
      snap("c", "partial_outage"),
      snap("d", "operational"),
    ];
    expect(detectStormFront(snapshots)).toEqual({
      providersDown: 3,
      providerIds: ["a", "b", "c"],
    });
  });

  it("never counts maintenance or unknown toward a storm (our own fetch failures can't manufacture one)", () => {
    const snapshots = [
      snap("a", "unknown"),
      snap("b", "unknown"),
      snap("c", "maintenance"),
      snap("d", "major_outage"),
    ];
    expect(detectStormFront(snapshots)).toBeNull();
  });

  it("respects the selected scope", () => {
    // Down only in the global view: no US storm, but a global one.
    const snapshots = [
      snap("a", "operational", "major_outage"),
      snap("b", "operational", "major_outage"),
      snap("c", "operational", "degraded"),
    ];
    expect(detectStormFront(snapshots, "us")).toBeNull();
    expect(detectStormFront(snapshots, "global")).toEqual({
      providersDown: 3,
      providerIds: ["a", "b", "c"],
    });
  });

  it("honors a custom threshold", () => {
    const snapshots = [snap("a", "degraded"), snap("b", "degraded")];
    expect(detectStormFront(snapshots, "us", 2)).toEqual({ providersDown: 2, providerIds: ["a", "b"] });
  });

  it("ships a threshold of three", () => {
    expect(STORM_FRONT_THRESHOLD).toBe(3);
  });
});

describe("buildOverallReading stormFront", () => {
  it("attaches the storm front to the reading when detected", () => {
    const snapshots = [snap("a", "major_outage"), snap("b", "degraded"), snap("c", "degraded")];
    const reading = buildOverallReading(snapshots, NOW);
    expect(reading.stormFront).toEqual({ providersDown: 3, providerIds: ["a", "b", "c"] });
    expect(reading.status).toBe("major_outage");
  });

  it("omits the field entirely when there is no storm", () => {
    const reading = buildOverallReading([snap("a", "major_outage")], NOW);
    expect("stormFront" in reading).toBe(false);
  });
});
