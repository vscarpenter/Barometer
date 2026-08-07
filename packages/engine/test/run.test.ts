import { describe, it, expect, vi } from "vitest";
import {
  CurrentFileSchema,
  SummaryFileSchema,
  StateFileSchema,
  RecentFileSchema,
  RollupsFileSchema,
  IncidentsFileSchema,
  StormsFileSchema,
  ArchiveIndexFileSchema,
  MonthlyArchiveFileSchema,
  buildOverallReading,
  type ProviderSnapshot,
  type StateFile,
} from "@barometer/types";
import { runOnce, type RunDeps } from "../src/run.js";
import { MemoryStore } from "../src/store/memory.js";
import { ConsoleNotifier } from "../src/alerting/notifier.js";
import type { ProviderAdapter } from "../src/adapters/types.js";

const NOW = new Date("2026-06-25T12:00:00.000Z");

const okAdapter = (id: string, status: ProviderSnapshot["status"]): ProviderAdapter => ({
  id,
  fetchSnapshot: async () => ({
    id,
    displayName: id.toUpperCase(),
    status,
    activeIncidents:
      status === "operational"
        ? []
        : [{ id: "i", title: "down", impact: "major", status: "investigating", startedAt: NOW.toISOString(), url: "https://x" }],
    checkedAt: NOW.toISOString(),
    sourceUrl: `https://${id}`,
  }),
});

const throwingAdapter = (id: string): ProviderAdapter => ({
  id,
  fetchSnapshot: async () => {
    throw new Error("adapter contract violated");
  },
});

function baseDeps(adapters: ProviderAdapter[], store = new MemoryStore()): RunDeps {
  return { adapters, store, notifier: new ConsoleNotifier(), now: () => NOW };
}

describe("runOnce", () => {
  it("writes data files plus public outputs and survives a throwing adapter", async () => {
    const store = new MemoryStore();
    // "good" is down so there's an active incident to archive.
    const summary = await runOnce(baseDeps([okAdapter("good", "major_outage"), throwingAdapter("bad")], store));

    expect(summary.overall.providersTotal).toBe(2);
    expect(summary.providers.find((p) => p.id === "bad")!.status).toBe("unknown");

    // every data file persisted and is schema-valid
    expect((await store.readJson("status/current.json", CurrentFileSchema, null as never)).providers).toHaveLength(2);
    expect(await store.readJson("status/summary.json", SummaryFileSchema, null as never)).toBeTruthy();
    expect((await store.readJson("history/recent.json", RecentFileSchema, null as never)).samples).toHaveLength(1);
    expect((await store.readJson("history/rollups.json", RollupsFileSchema, null as never)).days).toHaveLength(1);
    expect(await store.readJson("status/state.json", StateFileSchema, null as never)).toBeTruthy();
    const incidents = await store.readJson("history/incidents.json", IncidentsFileSchema, null as never);
    expect(incidents.incidents).toHaveLength(1);
    expect(incidents.incidents[0]).toMatchObject({ key: "good:i", providerId: "good", resolvedAt: null });
    expect(store.readText("status/badge.svg")).toContain("<svg");
    expect(store.readText("history/incidents.atom")).toContain("<feed");
    // Per-provider feeds exist for every configured provider — even before any
    // incident — so a reader can subscribe on day one.
    expect(store.readText("history/incidents/good.atom")).toContain("Barometer incident archive — GOOD");
    expect(store.readText("history/incidents/bad.atom")).toContain("<feed");
  });

  it("fetches every adapter even when there are more adapters than the concurrency cap", async () => {
    // Guards the work-stealing drain: with a low cap the queue must spill into
    // later waves, never dropping an adapter. This is what lets the cap be a
    // pure latency knob (default fetches the 9 providers in one wave).
    const adapters = Array.from({ length: 7 }, (_, i) => okAdapter(`p${i}`, "operational"));
    const store = new MemoryStore();
    const summary = await runOnce({ ...baseDeps(adapters, store), concurrency: 3 });

    expect(summary.overall.providersTotal).toBe(7);
    expect(new Set(summary.providers.map((p) => p.id)).size).toBe(7);
    expect(summary.providers.every((p) => p.status === "operational")).toBe(true);
  });

  it("fires an alert through the notifier on a sustained outage (debounced)", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new MemoryStore();
    const notifier = new ConsoleNotifier();
    const deps: RunDeps = { adapters: [okAdapter("a", "major_outage")], store, notifier, now: () => NOW };

    await runOnce(deps); // run 1: down count = 1, no alert
    expect(notifier.sent).toHaveLength(0);

    await runOnce(deps); // run 2: down count = 2, outage fires
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]!.kind).toBe("outage");
    expect(notifier.sent[0]!.incidentTitle).toBe("down");
    spy.mockRestore();
  });

  it("passes prior ETag + current snapshot into adapters and persists the refreshed ETag", async () => {
    const store = new MemoryStore();
    const previous: ProviderSnapshot = {
      id: "a",
      displayName: "Provider A",
      status: "partial_outage",
      activeIncidents: [
        {
          id: "i",
          title: "Existing incident",
          impact: "major",
          status: "investigating",
          startedAt: "2026-06-25T11:00:00.000Z",
          url: "https://x/i",
        },
      ],
      checkedAt: "2026-06-25T11:55:00.000Z",
      sourceUrl: "https://a",
    };
    const seededState: StateFile = {
      providers: {
        a: {
          alertState: "operational",
          triggeringStatus: null,
          pendingStatus: null,
          consecutiveCount: 0,
          lastTransitionAt: "2026-06-25T11:55:00.000Z",
          etag: "\"v1\"",
        },
      },
      updatedAt: "2026-06-25T11:55:00.000Z",
    };
    await store.writeJson(
      "status/current.json",
      {
        generatedAt: previous.checkedAt,
        overall: buildOverallReading([previous], previous.checkedAt),
        providers: [previous],
      },
      "max-age=60",
    );
    await store.writeJson("status/state.json", seededState, "max-age=60");

    let seenEtag: string | null | undefined;
    let seenPrevious: ProviderSnapshot | null | undefined;
    const adapter: ProviderAdapter = {
      id: "a",
      fetchSnapshot: async (context) => {
        seenEtag = context?.etag;
        seenPrevious = context?.previousSnapshot;
        context?.recordEtag?.("\"v2\"");
        return { ...previous, checkedAt: NOW.toISOString() };
      },
    };

    await runOnce(baseDeps([adapter], store));

    expect(seenEtag).toBe("\"v1\"");
    expect(seenPrevious?.status).toBe("partial_outage");
    const state = await store.readJson("status/state.json", StateFileSchema, null as never);
    expect(state.providers["a"]!.etag).toBe("\"v2\"");
  });

  it("can run current-only without creating synthetic uptime history", async () => {
    const store = new MemoryStore();
    const summary = await runOnce({
      ...baseDeps([okAdapter("a", "major_outage")], store),
      historyMode: "current-only",
    });

    expect(summary.providers[0]!.uptime).toEqual({ "24h": null, "7d": null, "30d": null, "90d": null });
    expect(await store.readJson("history/recent.json", RecentFileSchema, null as never)).toBeNull();
    expect(await store.readJson("history/rollups.json", RollupsFileSchema, null as never)).toBeNull();
    expect(await store.readJson("history/incidents.json", IncidentsFileSchema, null as never)).toBeNull();
    expect(store.readText("status/badge.svg")).toContain("<svg");
    expect(store.readText("history/incidents.atom")).toBeNull();
    expect(store.readText("history/storms.json")).toBeNull();
  });

  it("records a storm episode once the debounced storm front opens, and closes it on recovery", async () => {
    const store = new MemoryStore();
    const stormy = [okAdapter("a", "major_outage"), okAdapter("b", "degraded"), okAdapter("c", "partial_outage")];
    const calm = ["a", "b", "c"].map((id) => okAdapter(id, "operational"));

    const deps = (adapters: ProviderAdapter[]): RunDeps => ({ ...baseDeps(adapters, store) });
    await runOnce(deps(stormy)); // detection 1 — debouncing
    let storms = await store.readJson("history/storms.json", StormsFileSchema, null as never);
    expect(storms.episodes).toEqual([]);

    await runOnce(deps(stormy)); // detection 2 — storm opens
    storms = await store.readJson("history/storms.json", StormsFileSchema, null as never);
    expect(storms.episodes).toHaveLength(1);
    expect(storms.episodes[0]).toMatchObject({
      endedAt: null,
      peakProvidersDown: 3,
      providerIds: ["a", "b", "c"],
    });
    const summary = await store.readJson("status/summary.json", SummaryFileSchema, null as never);
    expect(summary.overall.stormFront).toEqual({ providersDown: 3, providerIds: ["a", "b", "c"] });

    await runOnce(deps(calm)); // clear 1 — still open
    await runOnce(deps(calm)); // clear 2 — closes
    storms = await store.readJson("history/storms.json", StormsFileSchema, null as never);
    expect(storms.episodes[0]!.endedAt).toBe(NOW.toISOString());
  });

  it("freezes the current month into the climatology archive with an index", async () => {
    const store = new MemoryStore();
    await runOnce(baseDeps([okAdapter("a", "operational")], store));

    const index = await store.readJson("history/archive/index.json", ArchiveIndexFileSchema, null as never);
    expect(index.months).toEqual(["2026-06"]);
    const month = await store.readJson("history/archive/2026-06.json", MonthlyArchiveFileSchema, null as never);
    expect(month.month).toBe("2026-06");
    expect(month.days).toHaveLength(1);
    expect(month.days[0]!.date).toBe("2026-06-25");
    expect(month.days[0]!.providers["a"]).toEqual({ up: 1, down: 0 });
  });

  it("writes no climatology archive in current-only mode", async () => {
    const store = new MemoryStore();
    await runOnce({ ...baseDeps([okAdapter("a", "operational")], store), historyMode: "current-only" });
    expect(store.readText("history/archive/index.json")).toBeNull();
  });

  it("bootstraps provider embeds for an existing snapshot and refreshes them when their content changes", async () => {
    const store = new MemoryStore();
    let displayName = "Provider A";
    let status: ProviderSnapshot["status"] = "operational";
    const previous: ProviderSnapshot = {
      id: "a",
      displayName,
      status,
      activeIncidents: [],
      checkedAt: NOW.toISOString(),
      sourceUrl: "https://a",
    };
    await store.writeJson(
      "status/current.json",
      { generatedAt: previous.checkedAt, overall: buildOverallReading([previous], previous.checkedAt), providers: [previous] },
      "max-age=60",
    );
    const adapter: ProviderAdapter = {
      id: "a",
      fetchSnapshot: async () => ({ ...previous, displayName, status }),
    };

    // Upgrade case: current.json already knows the provider, but the newly
    // introduced badge and shield objects do not exist yet.
    await runOnce(baseDeps([adapter], store));
    expect(store.readText("status/shield.json")).toContain('"schemaVersion":1');
    expect(store.readText("status/badge/a.svg")).toContain('aria-label="Provider A: Operational"');
    expect(store.readText("status/shield/a.json")).toContain('"message":"Operational"');
    const bootstrappedState = await store.readJson("status/state.json", StateFileSchema, null as never);
    const firstSignature = bootstrappedState.providers["a"]!.embedSignature;
    expect(firstSignature).toEqual(expect.any(String));

    // Identical rendered inputs leave the provider objects untouched.
    const writeText = vi.spyOn(store, "writeText");
    const writeJson = vi.spyOn(store, "writeJson");
    await runOnce(baseDeps([adapter], store));
    expect(writeText.mock.calls.some(([key]) => key === "status/badge/a.svg")).toBe(false);
    expect(writeJson.mock.calls.some(([key]) => key === "status/shield/a.json")).toBe(false);

    // Display name is rendered content too, so a rename refreshes both files
    // even when status is unchanged.
    displayName = "Provider Alpha";
    await runOnce(baseDeps([adapter], store));
    expect(store.readText("status/badge/a.svg")).toContain('aria-label="Provider Alpha: Operational"');
    expect(store.readText("status/shield/a.json")).toContain('"label":"Provider Alpha"');
    const renamedState = await store.readJson("status/state.json", StateFileSchema, null as never);
    expect(renamedState.providers["a"]!.embedSignature).not.toBe(firstSignature);

    status = "major_outage";
    await runOnce(baseDeps([adapter], store));
    expect(store.readText("status/badge/a.svg")).toContain('aria-label="Provider Alpha: Major outage"');
    expect(store.readText("status/shield/a.json")).toContain('"color":"bf3d37"');
  });

  it("records probe latency into the recent sample's l map (pressure trend)", async () => {
    const probeAdapter: ProviderAdapter = {
      id: "dns",
      fetchSnapshot: async () => ({
        id: "dns",
        displayName: "DNS",
        status: "operational",
        activeIncidents: [],
        checkedAt: NOW.toISOString(),
        sourceUrl: "https://dns",
        latencyMs: 42,
      }),
    };
    const store = new MemoryStore();
    await runOnce(baseDeps([probeAdapter, okAdapter("a", "operational")], store));

    const recent = await store.readJson("history/recent.json", RecentFileSchema, null as never);
    expect(recent.samples[0]!.l).toEqual({ dns: 42 }); // status-page providers stay out of the map
  });
});
