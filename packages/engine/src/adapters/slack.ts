import { z } from "zod";
import {
  extractRegions,
  incidentCountsForScope,
  type Incident,
  type ProviderSnapshot,
  type ProviderStatus,
  type ReadingScope,
} from "@barometer/types";
import { fetchConditionally } from "./conditional.js";
import type { ProviderAdapter, AdapterDeps, ProviderConfig, SnapshotFetchContext } from "./types.js";
import { relevanceFor, scopedStatuses } from "./relevance.js";

/**
 * Bespoke adapter for the Slack Status API v2.0.0 (SPEC §5.2) —
 * https://slack-status.com/api/v2.0.0/current. Slack is not on Statuspage; its
 * documented feed lists active items typed "outage" | "incident" | "notice".
 * Mapping: outage → major_outage, incident → degraded; notices are
 * informational (maintenance windows, advisories) and never move the status or
 * appear as incidents. No item type at all → operational.
 */

/** Structural fields (id/title/type) required; display fields optional so a
 *  missing url/date never degrades the whole provider to unknown. */
const SlackCurrentSchema = z.object({
  active_incidents: z
    .array(
      z.object({
        id: z.union([z.number(), z.string()]),
        title: z.string(),
        type: z.string(),
        status: z.string().nullish(),
        url: z.string().nullish(),
        date_created: z.string().nullish(),
        services: z.array(z.string()).nullish(),
      }),
    )
    .nullish(),
});

type SlackItem = NonNullable<z.infer<typeof SlackCurrentSchema>["active_incidents"]>[number];

const TYPE_STATUS: Record<string, ProviderStatus> = {
  outage: "major_outage",
  incident: "degraded",
};

const TYPE_IMPACT: Record<string, Incident["impact"]> = {
  outage: "critical",
  incident: "minor",
};

export class SlackAdapter implements ProviderAdapter {
  readonly id: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly deps: AdapterDeps,
  ) {
    this.id = config.id;
  }

  async fetchSnapshot(context?: SnapshotFetchContext): Promise<ProviderSnapshot> {
    try {
      const fetched = await fetchConditionally(this.deps, this.config.url, this.config, context);
      if (fetched.kind === "snapshot") return fetched.snapshot;
      if (fetched.kind === "unavailable") return this.unknown();

      const data = SlackCurrentSchema.parse(JSON.parse(fetched.body));
      const counted = (data.active_incidents ?? []).filter((item) => item.type in TYPE_STATUS);
      const activeIncidents = counted.map((item) => this.normalize(item));

      const usStatus = statusForScope(counted, activeIncidents, "us");
      const globalStatus = statusForScope(counted, activeIncidents, "global");

      return {
        id: this.config.id,
        displayName: this.config.displayName,
        status: usStatus,
        statusByScope: scopedStatuses(usStatus, globalStatus),
        activeIncidents,
        checkedAt: this.deps.now(),
        sourceUrl: this.config.url,
      };
    } catch {
      return this.unknown();
    }
  }

  private normalize(item: SlackItem): Incident {
    const services = item.services ?? [];
    const regions = extractRegions([item.title, ...services].join(" "));
    return {
      id: String(item.id),
      title: item.title,
      impact: TYPE_IMPACT[item.type] ?? "minor",
      status: item.status ?? "active",
      startedAt: item.date_created ?? this.deps.now(),
      url: item.url ?? "https://slack-status.com/",
      ...(regions.length > 0 ? { regions } : {}),
      ...relevanceFor(this.config, item.title, services),
    };
  }

  private unknown(): ProviderSnapshot {
    return {
      id: this.config.id,
      displayName: this.config.displayName,
      status: "unknown",
      statusByScope: scopedStatuses("unknown"),
      activeIncidents: [],
      checkedAt: this.deps.now(),
      sourceUrl: this.config.url,
    };
  }
}

/**
 * Worst mapped status among the items whose normalized incident counts for the
 * scope (same conservative rule as the Statuspage adapter: incidents we
 * positively identified as non-US never flip the US reading, fail-open
 * otherwise). No counted incident → operational.
 */
function statusForScope(items: SlackItem[], incidents: Incident[], scope: ReadingScope): ProviderStatus {
  let worst: ProviderStatus = "operational";
  items.forEach((item, index) => {
    const incident = incidents[index]!;
    if (!incidentCountsForScope(incident, scope)) return;
    const status = TYPE_STATUS[item.type]!;
    if (status === "major_outage" || (status === "degraded" && worst === "operational")) {
      worst = status;
    }
  });
  return worst;
}
