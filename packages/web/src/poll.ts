/**
 * Polling + freshness helpers (SPEC §8). Pure helpers take nowMs so they are
 * testable; createPoller injects fetchImpl for the same reason. The poller
 * refreshes on an interval and whenever the tab becomes visible again.
 */
import type { ZodType } from "zod";

export function secondsAgo(iso: string, nowMs: number): number {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return Infinity; // unparseable => infinitely old, so isStale fails safe
  return Math.max(0, Math.floor((nowMs - then) / 1000));
}

/** Stale guard: generatedAt older than thresholdMin minutes means the engine may be down. */
export function isStale(generatedAt: string, nowMs: number, thresholdMin = 15): boolean {
  return secondsAgo(generatedAt, nowMs) > thresholdMin * 60;
}

/**
 * Short Central-time date for durations too long to say in hours: "Jun 27",
 * or "Dec 30, 2025" when the year differs from now's. Unparseable input falls
 * back to the raw string (fail safe, same convention as formatBuildTime).
 */
export function formatDateShort(iso: string, nowMs: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yearOf = (d: Date): string =>
    new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/Chicago" }).format(d);
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "America/Chicago" };
  if (yearOf(date) !== yearOf(new Date(nowMs))) options.year = "numeric";
  return new Intl.DateTimeFormat("en-US", options).format(date);
}

/** Compact human duration: "12s", "4m", "1h 5m", "40d 23h" past 48 hours —
 *  never a runaway hour count. Non-finite (bad timestamp) -> "unknown". */
export function formatAgo(seconds: number): string {
  if (!Number.isFinite(seconds)) return "unknown";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export interface Poller {
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
}

export interface PollerOptions<T> {
  url: string;
  intervalMs: number;
  onData: (data: T) => void;
  onError: (err: unknown) => void;
  fetchImpl?: typeof fetch;
  /** Validate the response at the trust boundary; a wrong shape routes to onError. */
  schema?: ZodType<T>;
}

export function createPoller<T>(opts: PollerOptions<T>): Poller {
  const { url, intervalMs, onData, onError, fetchImpl = fetch, schema } = opts;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh(): Promise<void> {
    try {
      const res = await fetchImpl(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      onData(schema ? schema.parse(json) : (json as T));
    } catch (err) {
      onError(err);
    }
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === "visible") void refresh();
  }

  return {
    start() {
      void refresh();
      timer = setInterval(() => void refresh(), intervalMs);
      document.addEventListener("visibilitychange", onVisibilityChange);
    },
    stop() {
      if (timer !== undefined) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    },
    refresh,
  };
}
