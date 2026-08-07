import { z } from "zod";
import {
  overallStatus,
  extractRegions,
  incidentCountsForScope,
  type ProviderSnapshot,
  type ProviderStatus,
  type Incident,
  type ReadingScope,
} from "@barometer/types";
import { fetchConditionally } from "./conditional.js";
import type { ProviderAdapter, AdapterDeps, ProviderConfig, SnapshotFetchContext } from "./types.js";
import { relevanceFor, scopedStatuses } from "./relevance.js";

/**
 * One parametrized adapter for every Atlassian Statuspage provider (Cloudflare,
 * GitHub, OpenAI, Anthropic, Vercel, DigitalOcean). Reads /api/v2/summary.json:
 * overall indicator + components + incidents + scheduled maintenances. SPEC §5.1.
 */

const INDICATOR_MAP: Record<string, ProviderStatus> = {
  none: "operational",
  minor: "degraded",
  major: "partial_outage",
  critical: "major_outage",
  // Page-level maintenance indicator. Without it the lookup falls through to
  // "unknown", which reads as an unreachable feed (and wakes the probe fallback)
  // when the vendor is simply doing planned work.
  maintenance: "maintenance",
};

const COMPONENT_MAP: Record<string, ProviderStatus> = {
  operational: "operational",
  degraded_performance: "degraded",
  partial_outage: "partial_outage",
  major_outage: "major_outage",
  under_maintenance: "maintenance",
};

const IMPACTS = ["none", "minor", "major", "critical"] as const;

const SummarySchema = z.object({
  status: z.object({ indicator: z.string() }).optional(),
  components: z
    .array(z.object({ id: z.string(), name: z.string(), status: z.string() }))
    .optional(),
  incidents: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        impact: z.string(),
        status: z.string(),
        started_at: z.string().optional(),
        created_at: z.string().optional(),
        resolved_at: z.string().nullable().optional(),
        shortlink: z.string().optional(),
        components: z
          .array(z.object({ name: z.string().optional(), status: z.string().optional() }))
          .optional(),
      }),
    )
    .optional(),
  scheduled_maintenances: z.array(z.object({ status: z.string() })).optional(),
});

function normalizeImpact(impact: string): Incident["impact"] {
  return (IMPACTS as readonly string[]).includes(impact) ? (impact as Incident["impact"]) : "minor";
}

export class StatuspageAdapter implements ProviderAdapter {
  readonly id: string;
  private readonly sourceUrl: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly deps: AdapterDeps,
  ) {
    this.id = config.id;
    this.sourceUrl = `${config.url}/api/v2/summary.json`;
  }

  async fetchSnapshot(context?: SnapshotFetchContext): Promise<ProviderSnapshot> {
    try {
      const fetched = await fetchConditionally(this.deps, this.sourceUrl, this.config, context);
      if (fetched.kind === "snapshot") return fetched.snapshot;
      if (fetched.kind === "unavailable") return this.unknown();

      const data = SummarySchema.parse(JSON.parse(fetched.body));

      const activeIncidents: Incident[] = (data.incidents ?? [])
        .filter((i) => i.resolved_at == null)
        .map((i) => {
          const componentNames = (i.components ?? []).map((component) => component.name).filter((name): name is string => Boolean(name));
          const regions = extractRegions([i.name, ...componentNames].join(" "));
          return {
            id: i.id,
            title: i.name,
            impact: normalizeImpact(i.impact),
            status: i.status,
            startedAt: i.started_at ?? i.created_at ?? this.deps.now(),
            url: i.shortlink ?? `${this.config.url}/incidents/${i.id}`,
            ...(regions.length > 0 ? { regions } : {}),
            ...relevanceFor(this.config, i.name, componentNames),
          };
        });
      const usStatus = this.deriveStatus(data, activeIncidents, "us");
      const globalStatus = this.deriveStatus(data, activeIncidents, "global");

      return {
        id: this.config.id,
        displayName: this.config.displayName,
        status: usStatus,
        statusByScope: scopedStatuses(usStatus, globalStatus),
        activeIncidents,
        checkedAt: this.deps.now(),
        sourceUrl: this.sourceUrl,
      };
    } catch {
      return this.unknown();
    }
  }

  private deriveStatus(
    data: z.infer<typeof SummarySchema>,
    activeIncidents: Incident[],
    scope: ReadingScope,
  ): ProviderStatus {
    const filtered = this.statusFromComponents(data.components ?? []);
    if (filtered) return filtered;

    let status = INDICATOR_MAP[data.status?.indicator ?? ""] ?? "unknown";
    const maintenanceInProgress = (data.scheduled_maintenances ?? []).some(
      (m) => m.status === "in_progress",
    );

    // US-region scope (conservative): if the page is elevated but every active
    // incident is non-US-only, the elevated indicator is attributable to those
    // non-US incidents — don't let them flip the US reading. Fail-open: when an
    // incident has no extractable region, isUsRelevant is true, so this only
    // fires when we positively identified ALL incidents as non-US. With no
    // incidents listed we trust the vendor indicator unchanged (v1 behavior).
    const isDown = status === "degraded" || status === "partial_outage" || status === "major_outage";
    if (isDown && activeIncidents.length > 0 && !activeIncidents.some((incident) => incidentCountsForScope(incident, scope))) {
      status = "operational";
    }

    if (status === "operational" && maintenanceInProgress) status = "maintenance";
    return status;
  }

  /** When componentFilter is set, derive status from the worst named component. */
  private statusFromComponents(
    components: { id: string; name: string; status: string }[],
  ): ProviderStatus | null {
    const filter = this.config.componentFilter;
    if (!filter || filter.length === 0) return null;
    const matched = components.filter((c) => filter.includes(c.name) || filter.includes(c.id));
    if (matched.length === 0) return null;

    const statuses = matched.map((c) => COMPONENT_MAP[c.status] ?? "unknown");
    const worst = overallStatus(statuses);
    if (worst !== "unknown") return worst;
    return statuses.some((s) => s === "maintenance") ? "maintenance" : "unknown";
  }

  private unknown(): ProviderSnapshot {
    return {
      id: this.config.id,
      displayName: this.config.displayName,
      status: "unknown",
      statusByScope: scopedStatuses("unknown"),
      activeIncidents: [],
      checkedAt: this.deps.now(),
      sourceUrl: this.sourceUrl,
    };
  }
}
