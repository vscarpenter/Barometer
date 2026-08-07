import { z } from "zod";
import { ProviderStatusSchema, ProviderSnapshotSchema, OverallReadingSchema } from "./status.js";

/** Uptime over the four windows; null means "no data" (denominator 0). SPEC §4. */
export const UptimeWindowsSchema = z.object({
  "24h": z.number().nullable(),
  "7d": z.number().nullable(),
  "30d": z.number().nullable(),
  "90d": z.number().nullable(),
});
export type UptimeWindows = z.infer<typeof UptimeWindowsSchema>;

// /status/current.json — latest raw snapshot
export const CurrentFileSchema = z.object({
  generatedAt: z.string(),
  overall: OverallReadingSchema,
  overallByScope: z.object({ us: OverallReadingSchema, global: OverallReadingSchema }).optional(),
  providers: z.array(ProviderSnapshotSchema),
});
export type CurrentFile = z.infer<typeof CurrentFileSchema>;

// /status/summary.json — headline + per-provider current + uptime windows (polled by the UI)
export const SummaryProviderSchema = ProviderSnapshotSchema.extend({
  uptime: UptimeWindowsSchema,
});
export type SummaryProvider = z.infer<typeof SummaryProviderSchema>;

export const SummaryFileSchema = z.object({
  overall: OverallReadingSchema,
  overallByScope: z.object({ us: OverallReadingSchema, global: OverallReadingSchema }).optional(),
  providers: z.array(SummaryProviderSchema),
  generatedAt: z.string(),
});
export type SummaryFile = z.infer<typeof SummaryFileSchema>;

// /status/state.json — alert state machine (internal; never served to the UI)
export const ProviderAlertStateSchema = z.object({
  alertState: z.enum(["operational", "alerting"]),
  triggeringStatus: ProviderStatusSchema.nullable(),
  pendingStatus: ProviderStatusSchema.nullable(),
  consecutiveCount: z.number(),
  lastTransitionAt: z.string(),
  etag: z.string().nullable(),
  /** Inputs used to render this provider's public badge + shield. Optional so
   *  state files written before the embed feature trigger a safe bootstrap. */
  embedSignature: z.string().optional(),
});
export type ProviderAlertState = z.infer<typeof ProviderAlertStateSchema>;

/** Storm-front debounce state — the same 2-sample symmetric rule as providers,
 *  applied to "≥ threshold providers down at once" (storm.ts). Optional so
 *  state.json written before this feature still validates. */
export const StormAlertStateSchema = z.object({
  active: z.boolean(),
  pendingActive: z.boolean().nullable(), // the state the current streak argues for
  consecutiveCount: z.number(),
  lastTransitionAt: z.string(),
});
export type StormAlertState = z.infer<typeof StormAlertStateSchema>;

export const StateFileSchema = z.object({
  providers: z.record(z.string(), ProviderAlertStateSchema),
  storm: StormAlertStateSchema.optional(),
  updatedAt: z.string(),
});
export type StateFile = z.infer<typeof StateFileSchema>;

// /history/recent.json — last 48h @ 5-min, trimmed every run
export const RecentSampleSchema = z.object({
  t: z.string(), // ISO 8601
  s: z.record(z.string(), ProviderStatusSchema),
  l: z.record(z.string(), z.number()).optional(), // probe latency ms (pressure trend), by provider id
});
export type RecentSample = z.infer<typeof RecentSampleSchema>;

export const RecentFileSchema = z.object({
  samples: z.array(RecentSampleSchema),
});
export type RecentFile = z.infer<typeof RecentFileSchema>;

// /history/rollups.json — last 90 daily buckets
export const DayBucketSchema = z.object({
  date: z.string(), // YYYY-MM-DD
  providers: z.record(z.string(), z.object({ up: z.number(), down: z.number() })),
});
export type DayBucket = z.infer<typeof DayBucketSchema>;

export const RollupsFileSchema = z.object({
  days: z.array(DayBucketSchema),
});
export type RollupsFile = z.infer<typeof RollupsFileSchema>;

// /history/storms.json — bounded log of storm-front episodes (chronological;
// the last entry may be ongoing). Driven by the debounced storm alert state,
// so the log can never disagree with what was alerted.
export const StormEpisodeSchema = z.object({
  startedAt: z.string(), // ISO — when the debounced storm became active
  endedAt: z.string().nullable(), // ISO when it cleared; null = ongoing
  peakProvidersDown: z.number(), // most providers seen down at once during the episode
  providerIds: z.array(z.string()), // every provider that was part of the front
});
export type StormEpisode = z.infer<typeof StormEpisodeSchema>;

export const StormsFileSchema = z.object({
  episodes: z.array(StormEpisodeSchema),
});
export type StormsFile = z.infer<typeof StormsFileSchema>;

// /history/archive/YYYY-MM.json — one frozen month of daily buckets (the
// permanent climatology tier; rollups.json stays the bounded fast tier).
export const MonthlyArchiveFileSchema = z.object({
  month: z.string(), // YYYY-MM
  days: z.array(DayBucketSchema),
});
export type MonthlyArchiveFile = z.infer<typeof MonthlyArchiveFileSchema>;

// /history/archive/index.json — which months exist, oldest first.
export const ArchiveIndexFileSchema = z.object({
  months: z.array(z.string()),
});
export type ArchiveIndexFile = z.infer<typeof ArchiveIndexFileSchema>;
