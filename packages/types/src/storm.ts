import { classify } from "./availability.js";
import { statusForScope } from "./readings.js";
import type { ProviderSnapshot, ReadingScope, StormFront } from "./status.js";

/**
 * Storm-front rule (sibling knob to availability.ts). The headline is worst-
 * case across providers, which answers "is some provider sick?" — this rule
 * answers the product's actual question: "is the internet itself having a
 * day?" When at least STORM_FRONT_THRESHOLD providers are down *at the same
 * time*, that's almost never coincidence — it's one shared-infrastructure
 * event (a DNS/CDN/cloud-region day), and it deserves its own earned signal.
 *
 * Counting uses the same availability classes as everything else: only "down"
 * statuses count; maintenance/unknown are excluded, so our own fetch failures
 * can never manufacture a storm.
 */
export const STORM_FRONT_THRESHOLD = 3;

export function detectStormFront(
  snapshots: Pick<ProviderSnapshot, "id" | "status" | "statusByScope">[],
  scope: ReadingScope = "us",
  threshold: number = STORM_FRONT_THRESHOLD,
): StormFront | null {
  const down = snapshots.filter((snap) => classify(statusForScope(snap, scope)) === "down");
  if (down.length < threshold) return null;
  return { providersDown: down.length, providerIds: down.map((snap) => snap.id) };
}
