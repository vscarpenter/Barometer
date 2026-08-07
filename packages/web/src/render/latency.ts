import { el, svgEl } from "./dom.js";

/**
 * The pressure trend: probe answer times over the recent window. A barometer
 * is a trend instrument — latency drifting up is the pressure falling before
 * the storm, visible before a hard failure. Honesty note carried on the
 * element: this is measured from Barometer's single vantage point (the
 * Lambda in AWS us-east-1), not a global figure.
 */

const P95_MIN_SAMPLES = 5;

export function p95(series: number[]): number | null {
  if (series.length < P95_MIN_SAMPLES) return null;
  const sorted = [...series].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}

/** Micro-trend polyline. Needs two points to draw a line; else null. */
function trendSvg(series: number[]): SVGElement | null {
  if (series.length < 2) return null;
  const max = Math.max(...series);
  if (max <= 0) return null;
  const svg = svgEl("svg");
  svg.classList.add("card__latency-trend");
  svg.setAttribute("viewBox", `0 0 ${series.length - 1} 1`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const line = svgEl("polyline");
  // 1.25× headroom keeps the line inside the box and off the ceiling when flat.
  line.setAttribute(
    "points",
    series.map((value, i) => `${i},${(1 - value / (max * 1.25)).toFixed(3)}`).join(" "),
  );
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "1.5");
  line.setAttribute("stroke-linejoin", "round");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.appendChild(line);
  return svg;
}

/** "▁▂▃ 24 ms now · p95 38 ms" — one quiet line under a probe tile. */
export function renderLatencyLine(series: number[]): HTMLElement | null {
  if (series.length === 0) return null;
  const latest = series[series.length - 1]!;
  const p95Value = p95(series);

  const line = el("p", "card__latency");
  line.title =
    "Answer time from Barometer's monitor (AWS us-east-1) — one vantage point, not a global figure.";
  const trend = trendSvg(series);
  if (trend) line.appendChild(trend);
  const text = el("span");
  text.textContent =
    `${Math.round(latest)} ms now` + (p95Value === null ? "" : ` · p95 ${Math.round(p95Value)} ms`);
  line.appendChild(text);
  return line;
}
