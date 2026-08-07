import { z } from "zod";

/**
 * Normalized provider status. Ordered operational -> unknown; the "down"
 * severity (degraded < partial_outage < major_outage) is contiguous so the
 * aggregation rank in aggregate.ts reads naturally. See SPEC.md §3-4.
 */
export const PROVIDER_STATUSES = [
  "operational",
  "degraded",
  "partial_outage",
  "major_outage",
  "maintenance",
  "unknown",
] as const;

export const ProviderStatusSchema = z.enum(PROVIDER_STATUSES);
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

export const ReadingScopeSchema = z.enum(["us", "global"]);
export type ReadingScope = z.infer<typeof ReadingScopeSchema>;

export const StatusByScopeSchema = z.object({
  us: ProviderStatusSchema,
  global: ProviderStatusSchema,
});
export type StatusByScope = z.infer<typeof StatusByScopeSchema>;

export const IncidentRelevanceSchema = z.enum(["core", "limited"]);
export type IncidentRelevance = z.infer<typeof IncidentRelevanceSchema>;

export const IncidentSchema = z.object({
  id: z.string(),
  title: z.string(),
  impact: z.enum(["none", "minor", "major", "critical"]),
  status: z.string(), // provider's lifecycle label, e.g. "investigating"
  startedAt: z.string(), // ISO 8601
  url: z.string(),
  regions: z.array(z.string()).optional(), // affected region ids; absent = unknown (fail-open)
  relevance: IncidentRelevanceSchema.optional(), // omitted = core; limited remains visible but not counted
  relevanceReason: z.string().optional(),
  components: z.array(z.string()).optional(),
});
export type Incident = z.infer<typeof IncidentSchema>;

export const ProviderSnapshotSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  status: ProviderStatusSchema,
  statusByScope: StatusByScopeSchema.optional(), // status remains the default US/core view
  activeIncidents: z.array(IncidentSchema),
  checkedAt: z.string(), // ISO 8601, when we fetched it
  sourceUrl: z.string(),
  latencyMs: z.number().optional(), // active probes only: answer time from our single vantage point
});
export type ProviderSnapshot = z.infer<typeof ProviderSnapshotSchema>;

/**
 * A storm front: several providers down at once — usually one shared-
 * infrastructure event, not coincidence. Detection lives in storm.ts; the
 * shape lives here because OverallReading carries it. Absent = no storm.
 */
export const StormFrontSchema = z.object({
  providersDown: z.number(),
  providerIds: z.array(z.string()),
});
export type StormFront = z.infer<typeof StormFrontSchema>;

export const OverallReadingSchema = z.object({
  status: ProviderStatusSchema,
  label: z.string(), // barometer-themed presentation label
  providersOperational: z.number(),
  providersTotal: z.number(),
  generatedAt: z.string(), // ISO 8601
  stormFront: StormFrontSchema.optional(), // present only while detected (see storm.ts)
});
export type OverallReading = z.infer<typeof OverallReadingSchema>;
