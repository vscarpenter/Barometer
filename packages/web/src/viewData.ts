import {
  buildOverallReading,
  statusForScope,
  type SummaryFile,
  type SummaryProvider,
} from "@barometer/types";
import type { ViewPrefs } from "./viewPrefs.js";

/** The provider as the selected scope sees it (top-level status rewritten). */
export function providerForScope(provider: SummaryProvider, scope: ViewPrefs["scope"]): SummaryProvider {
  const status = statusForScope(provider, scope);
  return { ...provider, status };
}

export function providersForView(data: SummaryFile, view: ViewPrefs): SummaryProvider[] {
  const scoped = data.providers.map((provider) => providerForScope(provider, view.scope));
  if (view.stackMode !== "stack") return scoped;
  const selected = new Set(view.stack);
  return scoped.filter((provider) => selected.has(provider.id));
}

/**
 * The headline reading for the current view. Always passes the selected scope:
 * buildOverallReading reads each provider's statusByScope (not the rewritten
 * top-level status), so omitting the scope would silently recompute the US
 * reading and contradict the cards.
 */
export function overallForView(data: SummaryFile, providers: SummaryProvider[], view: ViewPrefs): SummaryFile["overall"] {
  if (view.stackMode === "stack") return buildOverallReading(providers, data.generatedAt, view.scope);
  return data.overallByScope?.[view.scope] ?? buildOverallReading(providers, data.generatedAt, view.scope);
}
