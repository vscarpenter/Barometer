import { el } from "./dom.js";
import { isSafeHttpUrl } from "./url.js";
import { createToggletip } from "./toggletip.js";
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

// Plain-language phrases for the vendor vocabulary that reaches the dialog
// meta line — raw enums ("major · monitoring") read as internals leaking.
const IMPACT_LABELS: Record<Incident["impact"], string> = {
  none: "No stated impact",
  minor: "Minor impact",
  major: "Major impact",
  critical: "Critical impact",
};

export function impactLabel(impact: Incident["impact"]): string {
  return IMPACT_LABELS[impact] ?? impact;
}

// Vendor lifecycle labels are free-form strings; map the common Statuspage
// vocabulary and pass anything else through untouched.
const STATUS_PHRASES: Record<string, string> = {
  investigating: "investigating",
  identified: "cause identified",
  monitoring: "monitoring the fix",
  resolved: "resolved",
  postmortem: "postmortem posted",
};

export function incidentStatusPhrase(status: string): string {
  return STATUS_PHRASES[status] ?? status;
}

/**
 * Context tag for incidents that carry region/relevance metadata. In
 * interactive contexts (the dialog) it is a disclosure button whose panel
 * carries the explanation, so "not counted" is decodable by keyboard and
 * touch. Card tiles keep the plain span + title, because the whole tile is a
 * role=button and may not nest another interactive element.
 */
export function incidentTag(
  incident: Pick<Incident, "regions" | "relevance" | "relevanceReason">,
  counted: boolean,
  scope: ReadingScope,
  interactive = false,
): HTMLElement | null {
  let text: string;
  let hint: string;
  if (incident.relevance === "limited") {
    text = "Limited scope — not counted";
    hint = incident.relevanceReason ?? "This incident is visible but does not affect the public reading.";
  } else {
    const regions = incident.regions;
    if (!regions || regions.length === 0) return null;
    text = counted || scope === "global" ? regions.join(", ") : `${regions.join(", ")} — outside US, not counted`;
    // Inline hint: the "not counted" wording is cryptic without the region rule.
    hint = counted || scope === "global"
      ? "Regions reported affected by this incident."
      : "Outside the US region this reading tracks, so it doesn't change the overall reading.";
  }

  if (interactive) {
    const tip = createToggletip("card__regions tip__trigger--tag");
    tip.trigger.textContent = text;
    tip.panel.textContent = hint;
    return tip.element;
  }
  const tag = el("span", "card__regions");
  tag.textContent = text;
  tag.title = hint;
  return tag;
}

/** Backward-compatible name used by older tests/callers. */
export function regionTag(regions: string[] | undefined, counted: boolean): HTMLElement | null {
  return incidentTag({ regions }, counted, "us");
}
