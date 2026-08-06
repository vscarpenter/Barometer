import type { ProviderStatus, RecentFile } from "@barometer/types";
import { overallStatus, classify } from "@barometer/types";
import { el, svgEl } from "./dom.js";
import { statusLabel } from "./status.js";
import { severityRank } from "./order.js";
import { SPARK_HEIGHT } from "./sparkline.js";
import { secondsAgo } from "../poll.js";

/**
 * The barograph: a real barometer's companion instrument, the trace of where
 * the needle HAS been. One bar per 5-minute sample of the overall reading
 * (recent.json, already polled for the tile sparklines), scrubbable by
 * pointer or arrow keys with slider semantics so the announcement carries the
 * weather word and offenders. Statuses in recent.json are top-level (US), so
 * the label says "US reading" — honesty over silence.
 */

export interface BarographPoint {
  t: string;
  status: ProviderStatus;
}

/** Per-sample overall reading, using the engine's own worst-of rule. */
export function barographPoints(recent: RecentFile, stack: string[] | null): BarographPoint[] {
  const selected = stack && stack.length ? new Set(stack) : null;
  return recent.samples.map((sample) => {
    const statuses = Object.entries(sample.s)
      .filter(([id]) => !selected || selected.has(id))
      .map(([, status]) => status);
    return { t: sample.t, status: overallStatus(statuses) };
  });
}

export interface Episode {
  status: ProviderStatus;
  from: string;
  to: string;
  samples: number;
}

/** Consecutive same-status runs, oldest first. */
export function episodes(points: BarographPoint[]): Episode[] {
  const runs: Episode[] = [];
  for (const point of points) {
    const last = runs[runs.length - 1];
    if (last && last.status === point.status) {
      last.to = point.t;
      last.samples += 1;
    } else {
      runs.push({ status: point.status, from: point.t, to: point.t, samples: 1 });
    }
  }
  return runs;
}

// Short weather words for readouts (the headline's long labels don't fit a
// one-line trace caption). overallStatus never returns maintenance, but the
// map stays total so a future rule change can't render "undefined".
const WEATHER_WORD: Record<ProviderStatus, string> = {
  operational: "Fair",
  degraded: "Changeable",
  partial_outage: "Unsettled",
  major_outage: "Stormy",
  maintenance: "Maintenance",
  unknown: "No reading",
};

const MAX_OFFENDERS = 3;
const MAX_EPISODES = 3;
const HOUR_SAMPLES = 12; // PageUp/PageDown stride: one hour of 5-minute samples

function clockShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(date);
}

function clockWithDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  }).format(date);
}

function spanHours(points: BarographPoint[]): number {
  const first = Date.parse(points[0]?.t ?? "");
  const last = Date.parse(points[points.length - 1]?.t ?? "");
  if (Number.isNaN(first) || Number.isNaN(last)) return 0;
  return Math.max(1, Math.round((last - first) / 3_600_000));
}

/** "5:05 AM" for a single-sample blip; "5:05 AM–5:30 AM" for a real spell. */
function clockRange(run: Episode): string {
  return run.samples === 1 ? clockShort(run.from) : `${clockShort(run.from)}–${clockShort(run.to)}`;
}

/**
 * The resting caption: all-clear, the trouble episodes named with times, or —
 * when statuses flap into more episodes than a caption can hold — one calm
 * condensed line anchored on the worst spell.
 */
export function barographSummary(points: BarographPoint[]): string {
  if (points.length === 0) return "No history yet.";
  const span = `the last ${spanHours(points)}h`;
  const trouble = episodes(points).filter((run) => run.status !== "operational");
  if (trouble.length === 0) return `Fair for ${span}.`;
  if (trouble.length > MAX_EPISODES) {
    const worst = trouble.reduce((a, b) => (severityRank(b.status) < severityRank(a.status) ? b : a));
    return `${trouble.length} rough spells over ${span} — worst ${WEATHER_WORD[worst.status]} at ${clockShort(worst.from)}.`;
  }
  const shown = trouble.map((run) => `${WEATHER_WORD[run.status]} ${clockRange(run)}`);
  return `Over ${span}: ${shown.join(", ")} — otherwise Fair.`;
}

export interface Barograph {
  element: HTMLElement;
  update(recent: RecentFile | null, names: Record<string, string>, stack: string[] | null, nowMs: number): void;
}

export function createBarograph(): Barograph {
  const element = el("section", "baro");
  element.hidden = true;

  const strip = el("div", "baro__strip");
  strip.setAttribute("role", "slider");
  strip.setAttribute("tabindex", "0");
  strip.setAttribute("aria-orientation", "horizontal");
  strip.setAttribute("aria-label", "Reading history, last 48 hours (US reading) — arrow keys scrub");

  const svg = svgEl("svg");
  svg.classList.add("baro__svg");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  strip.appendChild(svg);

  const labels = el("div", "baro__labels");
  const startLabel = el("span");
  const readout = el("span", "baro__readout");
  readout.setAttribute("aria-hidden", "true"); // aria-valuetext is the announced copy
  const endLabel = el("span");
  labels.append(startLabel, readout, endLabel);
  element.append(strip, labels);

  let points: BarographPoint[] = [];
  let samples: RecentFile["samples"] = [];
  let names: Record<string, string> = {};
  let stackIds: string[] | null = null;
  let summaryText = "";
  let cursor: SVGElement | null = null;
  let index = 0;

  function offendersAt(i: number): string {
    const sample = samples[i];
    if (!sample) return "";
    const selected = stackIds && stackIds.length ? new Set(stackIds) : null;
    const down = Object.entries(sample.s)
      .filter(([id]) => !selected || selected.has(id))
      .filter(([, status]) => classify(status) === "down")
      .sort((a, b) => severityRank(a[1]) - severityRank(b[1]))
      .map(([id, status]) => `${names[id] ?? id} ${statusLabel(status).toLowerCase()}`);
    const shown = down.slice(0, MAX_OFFENDERS);
    const extra = down.length - shown.length;
    return shown.join(", ") + (extra > 0 ? `, +${extra} more` : "");
  }

  function valuetextAt(i: number): string {
    const point = points[i];
    if (!point) return "";
    const offenders = offendersAt(i);
    return `${clockWithDay(point.t)} — ${WEATHER_WORD[point.status]}${offenders ? ` · ${offenders}` : ""}`;
  }

  /** Move the scrub position; `resting` shows the episode summary instead. */
  function setIndex(i: number, resting = false): void {
    index = Math.max(0, Math.min(points.length - 1, i));
    strip.setAttribute("aria-valuenow", String(index));
    strip.setAttribute("aria-valuetext", valuetextAt(index));
    cursor?.setAttribute("x", String(index));
    readout.textContent = resting ? summaryText : valuetextAt(index);
  }

  strip.addEventListener("keydown", (event) => {
    const last = points.length - 1;
    const jump: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      PageDown: index - HOUR_SAMPLES,
      PageUp: index + HOUR_SAMPLES,
      Home: 0,
      End: last,
    };
    const next = jump[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setIndex(next);
  });

  function indexFromPointer(event: PointerEvent): number | null {
    const rect = strip.getBoundingClientRect();
    if (rect.width <= 0 || points.length === 0) return null;
    const ratio = (event.clientX - rect.left) / rect.width;
    return Math.floor(ratio * points.length);
  }
  function onPointer(event: PointerEvent): void {
    const i = indexFromPointer(event);
    if (i !== null) setIndex(i);
  }
  strip.addEventListener("pointermove", onPointer);
  strip.addEventListener("pointerdown", onPointer);
  strip.addEventListener("pointerleave", () => setIndex(index, true));

  function rebuild(): void {
    const n = points.length;
    svg.setAttribute("viewBox", `0 0 ${Math.max(n, 1)} 1`);
    svg.replaceChildren();
    points.forEach((point, i) => {
      const h = SPARK_HEIGHT[point.status];
      const bar = svgEl("rect");
      bar.classList.add("baro__bar");
      bar.setAttribute("x", String(i + 0.15));
      bar.setAttribute("width", "0.7");
      bar.setAttribute("y", String(1 - h));
      bar.setAttribute("height", String(h));
      bar.setAttribute("rx", "0.05");
      bar.style.fill = `var(--status-${point.status})`;
      svg.appendChild(bar);
    });
    cursor = svgEl("rect");
    cursor.classList.add("baro__cursor");
    cursor.setAttribute("y", "0");
    cursor.setAttribute("width", "1");
    cursor.setAttribute("height", "1");
    cursor.style.fill = "color-mix(in oklab, var(--brand) 22%, transparent)";
    svg.appendChild(cursor);
  }

  function update(recent: RecentFile | null, nextNames: Record<string, string>, stack: string[] | null, nowMs: number): void {
    names = nextNames;
    stackIds = stack;
    samples = recent?.samples ?? [];
    points = recent ? barographPoints(recent, stack) : [];
    if (points.length === 0) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    summaryText = barographSummary(points);
    startLabel.textContent = clockWithDay(points[0]!.t);
    // "Now" only while the newest sample is fresh; a stalled feed shows its
    // real last time instead of claiming the present.
    const last = points[points.length - 1]!;
    endLabel.textContent = secondsAgo(last.t, nowMs) > 900 ? clockShort(last.t) : "Now";
    rebuild();
    strip.setAttribute("aria-valuemin", "0");
    strip.setAttribute("aria-valuemax", String(points.length - 1));
    setIndex(points.length - 1, true);
  }

  return { element, update };
}
