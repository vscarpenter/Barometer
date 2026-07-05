import { isUsRelevant } from "./region.js";
import type { Incident, ProviderSnapshot, ProviderStatus, ReadingScope } from "./status.js";

/** Omitted relevance is core for backward compatibility with existing JSON. */
export function isCoreIncident(incident: Incident): boolean {
  return incident.relevance !== "limited";
}

/** Does this incident count toward the selected public reading? */
export function incidentCountsForScope(incident: Incident, scope: ReadingScope): boolean {
  if (!isCoreIncident(incident)) return false;
  return scope === "global" || isUsRelevant(incident);
}

/** Current provider status for a selected scope; falls back to legacy `status`. */
export function statusForScope(snapshot: Pick<ProviderSnapshot, "status" | "statusByScope">, scope: ReadingScope): ProviderStatus {
  return snapshot.statusByScope?.[scope] ?? snapshot.status;
}
