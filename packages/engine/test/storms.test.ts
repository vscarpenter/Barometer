import { describe, it, expect } from "vitest";
import type { StormsFile } from "@barometer/types";
import { updateStorms } from "../src/storms.js";

const NOW = "2026-08-07T12:00:00.000Z";
const LATER = "2026-08-07T13:00:00.000Z";

const EMPTY: StormsFile = { episodes: [] };

describe("updateStorms", () => {
  it("does nothing while no storm is active and none is open", () => {
    expect(updateStorms(EMPTY, false, null, NOW)).toEqual({ episodes: [] });
  });

  it("opens an episode when the debounced storm becomes active", () => {
    const out = updateStorms(EMPTY, true, { providersDown: 3, providerIds: ["a", "b", "c"] }, NOW);
    expect(out.episodes).toEqual([
      { startedAt: NOW, endedAt: null, peakProvidersDown: 3, providerIds: ["a", "b", "c"] },
    ]);
  });

  it("tracks peak count and unions providers while the episode stays open", () => {
    let file = updateStorms(EMPTY, true, { providersDown: 3, providerIds: ["a", "b", "c"] }, NOW);
    file = updateStorms(file, true, { providersDown: 5, providerIds: ["a", "b", "c", "d", "e"] }, LATER);
    file = updateStorms(file, true, { providersDown: 3, providerIds: ["a", "d", "e"] }, LATER);
    expect(file.episodes).toHaveLength(1);
    expect(file.episodes[0]!.peakProvidersDown).toBe(5);
    expect(file.episodes[0]!.providerIds).toEqual(["a", "b", "c", "d", "e"]);
    expect(file.episodes[0]!.endedAt).toBeNull();
  });

  it("a momentary dip below threshold (null detection) leaves the open episode untouched", () => {
    let file = updateStorms(EMPTY, true, { providersDown: 3, providerIds: ["a", "b", "c"] }, NOW);
    file = updateStorms(file, true, null, LATER);
    expect(file.episodes[0]!.endedAt).toBeNull();
    expect(file.episodes[0]!.peakProvidersDown).toBe(3);
  });

  it("closes the open episode when the storm clears", () => {
    let file = updateStorms(EMPTY, true, { providersDown: 3, providerIds: ["a", "b", "c"] }, NOW);
    file = updateStorms(file, false, null, LATER);
    expect(file.episodes[0]!.endedAt).toBe(LATER);
  });

  it("a new storm after a closed one appends a second episode", () => {
    let file = updateStorms(EMPTY, true, { providersDown: 3, providerIds: ["a", "b", "c"] }, NOW);
    file = updateStorms(file, false, null, NOW);
    file = updateStorms(file, true, { providersDown: 4, providerIds: ["x", "y", "z", "w"] }, LATER);
    expect(file.episodes).toHaveLength(2);
    expect(file.episodes[1]!.startedAt).toBe(LATER);
  });

  it("caps the log to the most recent episodes", () => {
    let file = EMPTY;
    for (let i = 0; i < 4; i++) {
      file = updateStorms(file, true, { providersDown: 3, providerIds: [`p${i}`] }, `2026-08-0${i + 1}T00:00:00.000Z`);
      file = updateStorms(file, false, null, `2026-08-0${i + 1}T01:00:00.000Z`);
    }
    const capped = updateStorms(file, false, null, LATER, 2);
    expect(capped.episodes).toHaveLength(2);
    expect(capped.episodes[0]!.providerIds).toEqual(["p2"]);
  });

  it("does not mutate its input", () => {
    const prev: StormsFile = {
      episodes: [{ startedAt: NOW, endedAt: null, peakProvidersDown: 3, providerIds: ["a"] }],
    };
    updateStorms(prev, true, { providersDown: 4, providerIds: ["a", "b", "c", "d"] }, LATER);
    expect(prev.episodes[0]!.peakProvidersDown).toBe(3);
    expect(prev.episodes[0]!.providerIds).toEqual(["a"]);
  });
});
