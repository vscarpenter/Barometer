import {
  buildOverallReading,
  buildOverallReadings,
  detectStormFront,
  CurrentFileSchema,
  StateFileSchema,
  RecentFileSchema,
  RollupsFileSchema,
  IncidentsFileSchema,
  StormsFileSchema,
  ArchiveIndexFileSchema,
  type ProviderSnapshot,
  type RecentFile,
  type RollupsFile,
  type IncidentsFile,
  type StormsFile,
  type ArchiveIndexFile,
  type SummaryFile,
  type StateFile,
} from "@barometer/types";
import type { ProviderAdapter } from "./adapters/types.js";
import type { Store } from "./store/types.js";
import type { Notifier } from "./alerting/notifier.js";
import { appendRecent, updateRollups } from "./history.js";
import { updateIncidents } from "./incidents.js";
import { updateStorms } from "./storms.js";
import { buildMonthlyArchive, mergeArchiveIndex, monthsToWrite } from "./archive.js";
import { buildSummary } from "./summary.js";
import {
  renderBadgeSvg,
  renderIncidentsAtom,
  renderProviderIncidentsAtom,
  renderProviderBadgeSvg,
  shieldForOverall,
  shieldForProvider,
} from "./publicOutputs.js";
import { stepAlerts, type Notification } from "./alerting/machine.js";

const KEYS = {
  current: "status/current.json",
  summary: "status/summary.json",
  badge: "status/badge.svg",
  shield: "status/shield.json",
  state: "status/state.json",
  recent: "history/recent.json",
  rollups: "history/rollups.json",
  incidents: "history/incidents.json",
  incidentsAtom: "history/incidents.atom",
  storms: "history/storms.json",
  archiveIndex: "history/archive/index.json",
} as const;

const SHORT_CACHE = "max-age=60";
// Bump when provider badge/shield rendering changes in a way that should
// regenerate already-published objects even if their data inputs are stable.
const PROVIDER_EMBED_REVISION = 1;

export interface RunDeps {
  adapters: ProviderAdapter[];
  store: Store;
  notifier: Notifier;
  now: () => Date;
  concurrency?: number;
  retentionHours?: number;
  retentionDays?: number;
  historyMode?: "persist" | "current-only";
}

/**
 * One engine run (SPEC §7). The engine is stateless: it reads prior state and
 * history from the store, mutates them in memory, and writes them back. One
 * provider failing never fails the run — adapters degrade to "unknown" and a
 * contract-violating throw is caught here as a safety net.
 */
export async function runOnce(deps: RunDeps): Promise<SummaryFile> {
  const context = buildRunContext(deps);
  const inputs = await loadRunInputs(context.store, context.nowIso);
  const { snapshots, etags } = await fetchAllSnapshots(
    context.adapters,
    context.concurrency,
    context.nowIso,
    inputs.prevState,
    inputs.previousSnapshots,
  );

  await writeCurrent(context.store, snapshots, context.nowIso);
  const history = updateHistoryForMode(inputs, snapshots, context);
  await writeHistory(context.store, history);
  if (history.shouldWrite) {
    await writeMonthlyArchive(context.store, history.rollups, context.date, inputs.prevArchiveIndex);
  }

  const summary = buildSummary(snapshots, history.recent, history.rollups, context.nowMs, context.nowIso);
  await context.store.writeJson(KEYS.summary, summary, SHORT_CACHE);
  const embedSignatures = await writePublicOutputs(context.store, summary, history, inputs.prevState);

  const { state, notifications } = stepAlerts(inputs.prevState, snapshots, context.nowIso);
  mergeEtagsIntoState(state, etags);
  mergeEmbedSignaturesIntoState(state, embedSignatures);
  await sendNotifications(context.notifier, notifications);
  await context.store.writeJson(KEYS.state, state, SHORT_CACHE);

  // The storm episode log follows the DEBOUNCED state (post-stepAlerts), so it
  // can never disagree with what was alerted. History tier: skipped in dry-run.
  if (context.historyMode === "persist") {
    const storms = updateStorms(
      inputs.prevStorms,
      state.storm?.active ?? false,
      detectStormFront(snapshots),
      context.nowIso,
    );
    await context.store.writeJson(KEYS.storms, storms, SHORT_CACHE);
  }

  return summary;
}

interface RunContext {
  store: Store;
  notifier: Notifier;
  adapters: ProviderAdapter[];
  concurrency: number;
  retentionHours: number;
  retentionDays: number;
  historyMode: NonNullable<RunDeps["historyMode"]>;
  nowIso: string;
  nowMs: number;
  date: string;
}

function buildRunContext(deps: RunDeps): RunContext {
  const now = deps.now();
  const nowIso = now.toISOString();
  return {
    store: deps.store,
    notifier: deps.notifier,
    adapters: deps.adapters,
    concurrency: deps.concurrency ?? 10,
    retentionHours: deps.retentionHours ?? 48,
    retentionDays: deps.retentionDays ?? 90,
    historyMode: deps.historyMode ?? "persist",
    nowIso,
    nowMs: now.getTime(),
    date: nowIso.slice(0, 10),
  };
}

interface RunInputs {
  prevState: StateFile;
  prevRecent: RecentFile;
  prevRollups: RollupsFile;
  prevIncidents: IncidentsFile;
  prevStorms: StormsFile;
  prevArchiveIndex: ArchiveIndexFile;
  previousSnapshots: Map<string, ProviderSnapshot>;
}

async function loadRunInputs(store: Store, nowIso: string): Promise<RunInputs> {
  const [prevState, prevRecent, prevRollups, prevIncidents, prevStorms, prevArchiveIndex, prevCurrent] = await Promise.all([
    store.readJson(KEYS.state, StateFileSchema, { providers: {}, updatedAt: nowIso } as StateFile),
    store.readJson(KEYS.recent, RecentFileSchema, { samples: [] }),
    store.readJson(KEYS.rollups, RollupsFileSchema, { days: [] }),
    store.readJson(KEYS.incidents, IncidentsFileSchema, { incidents: [] }),
    store.readJson(KEYS.storms, StormsFileSchema, { episodes: [] }),
    store.readJson(KEYS.archiveIndex, ArchiveIndexFileSchema, { months: [] }),
    store.readJson(KEYS.current, CurrentFileSchema.nullable(), null),
  ]);
  return {
    prevState,
    prevRecent,
    prevRollups,
    prevIncidents,
    prevStorms,
    prevArchiveIndex,
    previousSnapshots: new Map((prevCurrent?.providers ?? []).map((snapshot) => [snapshot.id, snapshot])),
  };
}

interface HistoryUpdate {
  recent: RecentFile;
  rollups: RollupsFile;
  incidents: IncidentsFile;
  shouldWrite: boolean;
}

function updateHistoryForMode(
  inputs: RunInputs,
  snapshots: ProviderSnapshot[],
  context: RunContext,
): HistoryUpdate {
  if (context.historyMode === "current-only") {
    return {
      recent: inputs.prevRecent,
      rollups: inputs.prevRollups,
      incidents: inputs.prevIncidents,
      shouldWrite: false,
    };
  }

  const latencies = Object.fromEntries(
    snapshots.filter((s) => s.latencyMs !== undefined).map((s) => [s.id, s.latencyMs!]),
  );
  return {
    recent: appendRecent(
      inputs.prevRecent,
      {
        t: context.nowIso,
        s: Object.fromEntries(snapshots.map((s) => [s.id, s.status])),
        ...(Object.keys(latencies).length > 0 ? { l: latencies } : {}),
      },
      context.nowMs,
      context.retentionHours,
    ),
    rollups: updateRollups(inputs.prevRollups, snapshots, context.date, context.retentionDays),
    incidents: updateIncidents(inputs.prevIncidents, snapshots, context.nowIso),
    shouldWrite: true,
  };
}

async function writeCurrent(store: Store, snapshots: ProviderSnapshot[], nowIso: string): Promise<void> {
  const overall = buildOverallReading(snapshots, nowIso);
  await store.writeJson(
    KEYS.current,
    { generatedAt: nowIso, overall, overallByScope: buildOverallReadings(snapshots, nowIso), providers: snapshots },
    SHORT_CACHE,
  );
}

async function writeHistory(store: Store, history: HistoryUpdate): Promise<void> {
  if (!history.shouldWrite) return;
  await store.writeJson(KEYS.recent, history.recent, SHORT_CACHE);
  await store.writeJson(KEYS.rollups, history.rollups, SHORT_CACHE);
  await store.writeJson(KEYS.incidents, history.incidents, SHORT_CACHE);
}

/**
 * The permanent climatology tier: freeze this month's daily buckets (and the
 * just-ended month during its first two days) out of the bounded rollup
 * window. A month with no measured days is never written or indexed — a fresh
 * deployment must not claim empty history.
 */
async function writeMonthlyArchive(
  store: Store,
  rollups: RollupsFile,
  date: string,
  prevIndex: ArchiveIndexFile,
): Promise<void> {
  const written: string[] = [];
  for (const month of monthsToWrite(date)) {
    const file = buildMonthlyArchive(rollups, month);
    if (file.days.length === 0) continue;
    await store.writeJson(`history/archive/${month}.json`, file, SHORT_CACHE);
    written.push(month);
  }
  const index = mergeArchiveIndex(prevIndex, written);
  if (index.months.length !== prevIndex.months.length) {
    await store.writeJson(KEYS.archiveIndex, index, SHORT_CACHE);
  }
}

async function writePublicOutputs(
  store: Store,
  summary: SummaryFile,
  history: HistoryUpdate,
  previousState: StateFile,
): Promise<Record<string, string>> {
  const embedSignatures: Record<string, string> = {};
  await store.writeText(KEYS.badge, renderBadgeSvg(summary), "image/svg+xml", SHORT_CACHE);
  await store.writeJson(KEYS.shield, shieldForOverall(summary), SHORT_CACHE);
  // state.json records the inputs that produced both objects. A deployment
  // from before this marker has no signature, so every provider bootstraps
  // once even when current.json already contains an unchanged snapshot.
  for (const provider of summary.providers) {
    const signature = providerEmbedSignature(provider);
    embedSignatures[provider.id] = signature;
    if (previousState.providers[provider.id]?.embedSignature === signature) continue;
    await store.writeText(
      `status/badge/${provider.id}.svg`,
      renderProviderBadgeSvg(provider.displayName, provider.status),
      "image/svg+xml",
      SHORT_CACHE,
    );
    await store.writeJson(`status/shield/${provider.id}.json`, shieldForProvider(provider.displayName, provider.status), SHORT_CACHE);
  }
  if (history.shouldWrite) {
    await store.writeText(
      KEYS.incidentsAtom,
      renderIncidentsAtom(history.incidents, summary.generatedAt),
      "application/atom+xml",
      SHORT_CACHE,
    );
    // Per-provider feeds, written every run like the global one, so a feed URL
    // exists (even empty) the moment a provider is configured — a reader can
    // subscribe before the first incident. ~17 tiny PUTs per run: cents/month.
    for (const provider of summary.providers) {
      await store.writeText(
        `history/incidents/${provider.id}.atom`,
        renderProviderIncidentsAtom(history.incidents, provider.id, provider.displayName, summary.generatedAt),
        "application/atom+xml",
        SHORT_CACHE,
      );
    }
  }
  return embedSignatures;
}

function providerEmbedSignature(provider: SummaryFile["providers"][number]): string {
  return JSON.stringify([PROVIDER_EMBED_REVISION, provider.displayName, provider.status]);
}

function mergeEtagsIntoState(state: StateFile, etags: Record<string, string | null>): void {
  for (const [providerId, etag] of Object.entries(etags)) {
    const provider = state.providers[providerId];
    if (provider) provider.etag = etag;
  }
}

function mergeEmbedSignaturesIntoState(state: StateFile, signatures: Record<string, string>): void {
  for (const [providerId, signature] of Object.entries(signatures)) {
    const provider = state.providers[providerId];
    if (provider) provider.embedSignature = signature;
  }
}

async function sendNotifications(notifier: Notifier, notifications: Notification[]): Promise<void> {
  for (const note of notifications) await notifier.send(note);
}

/** Fetch every adapter with a concurrency cap; a thrown adapter degrades to "unknown". */
async function fetchAllSnapshots(
  adapters: ProviderAdapter[],
  cap: number,
  nowIso: string,
  prevState: StateFile,
  previousSnapshots: Map<string, ProviderSnapshot>,
): Promise<{ snapshots: ProviderSnapshot[]; etags: Record<string, string | null> }> {
  const results: ProviderSnapshot[] = new Array(adapters.length);
  const etags: Record<string, string | null> = {};
  let next = 0;

  async function worker(): Promise<void> {
    while (next < adapters.length) {
      const index = next++;
      const adapter = adapters[index]!;
      try {
        results[index] = await adapter.fetchSnapshot({
          etag: prevState.providers[adapter.id]?.etag ?? null,
          previousSnapshot: previousSnapshots.get(adapter.id) ?? null,
          recordEtag: (etag) => {
            etags[adapter.id] = etag;
          },
        });
      } catch {
        results[index] = {
          id: adapter.id,
          displayName: adapter.id,
          status: "unknown",
          statusByScope: { us: "unknown", global: "unknown" },
          activeIncidents: [],
          checkedAt: nowIso,
          sourceUrl: "",
        };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(cap, adapters.length) }, worker));
  return { snapshots: results, etags };
}
