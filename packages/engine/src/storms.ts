import type { StormsFile, StormFront } from "@barometer/types";

const DEFAULT_CAP = 50;

/**
 * Storm episode log (pure + deterministic, like history.ts). Driven by the
 * DEBOUNCED storm alert state so the archive can never disagree with what was
 * alerted; the raw detection only enriches an open episode (peak simultaneous
 * count, union of providers seen in the front). Chronological; only the last
 * episode can be ongoing (endedAt null). Bounded to the most recent `cap`.
 */
export function updateStorms(
  prev: StormsFile,
  stormActive: boolean,
  detection: StormFront | null,
  nowIso: string,
  cap: number = DEFAULT_CAP,
): StormsFile {
  const episodes = prev.episodes.map((episode) => ({ ...episode, providerIds: [...episode.providerIds] }));
  const last = episodes[episodes.length - 1];
  const open = last && last.endedAt === null ? last : null;

  if (stormActive) {
    if (open) {
      // A momentary dip below the threshold (detection null) while the
      // debounced state holds active leaves the episode open, untouched.
      if (detection) {
        open.peakProvidersDown = Math.max(open.peakProvidersDown, detection.providersDown);
        open.providerIds = [...new Set([...open.providerIds, ...detection.providerIds])];
      }
    } else {
      episodes.push({
        startedAt: nowIso,
        endedAt: null,
        peakProvidersDown: detection?.providersDown ?? 0,
        providerIds: detection?.providerIds ?? [],
      });
    }
  } else if (open) {
    open.endedAt = nowIso;
  }

  return { episodes: episodes.slice(-cap) };
}
