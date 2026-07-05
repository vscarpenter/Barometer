import { el } from "./dom.js";
import { isSafeHttpUrl } from "./url.js";
import type { Incident, ReadingScope } from "@barometer/types";

/**
 * An incident title that links to the upstream status page when the url is a
 * safe http(s) url, and falls back to plain text otherwise. Incident urls come
 * from third-party status feeds; a hostile/compromised feed could inject
 * `javascript:`/`data:`, so we allowlist at this render sink. Shared by the card
 * tile (non-interactive variant) and the drill-down dialog.
 */
export function incidentTitle(title: string, url: string): HTMLElement {
  if (isSafeHttpUrl(url)) {
    const link = el("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = title;
    return link;
  }
  const span = el("span");
  span.textContent = title;
  return span;
}

/** Context tag for incidents that carry region/relevance metadata. */
export function incidentTag(incident: Pick<Incident, "regions" | "relevance" | "relevanceReason">, counted: boolean, scope: ReadingScope): HTMLElement | null {
  if (incident.relevance === "limited") {
    const tag = el("span", "card__regions");
    tag.textContent = "Limited scope — not counted";
    tag.title = incident.relevanceReason ?? "This incident is visible but does not affect the public reading.";
    return tag;
  }

  const regions = incident.regions;
  if (!regions || regions.length === 0) return null;
  const tag = el("span", "card__regions");
  tag.textContent = counted || scope === "global" ? regions.join(", ") : `${regions.join(", ")} — outside US, not counted`;
  // Inline hint: the "not counted" wording is cryptic without the region rule.
  tag.title = counted || scope === "global"
    ? "Regions reported affected by this incident."
    : "Outside the US region this reading tracks, so it doesn't change the overall reading.";
  return tag;
}

/** Backward-compatible name used by older tests/callers. */
export function regionTag(regions: string[] | undefined, counted: boolean): HTMLElement | null {
  return incidentTag({ regions }, counted, "us");
}
