// Self-hosted fonts (Vite hashes + bundles these under the immutable /app
// prefix). Self-hosting — not the Google Fonts CDN — because the site's CSP is
// font-src 'self' / style-src 'self', and it keeps the page request-private.
// Only the weights the design actually uses are imported.
import "@fontsource/space-grotesk/600.css"; // display: wordmark, weather word, card names
import "@fontsource/hanken-grotesk/400.css"; // body default
import "@fontsource/hanken-grotesk/500.css"; // toggle, labels
import "@fontsource/hanken-grotesk/600.css"; // counts, status pills
import "@fontsource/jetbrains-mono/500.css"; // uptime figures
import "./styles.css";
import {
  SummaryFileSchema,
  RecentFileSchema,
  RollupsFileSchema,
  IncidentsFileSchema,
  type SummaryFile,
  type RecentFile,
  type RollupsFile,
  type IncidentsFile,
  type ProviderStatus,
  type SummaryProvider,
} from "@barometer/types";
import { createPoller, isStale, secondsAgo, formatAgo } from "./poll.js";
import { el, svgEl } from "./render/dom.js";
import { createHeadline } from "./render/headline.js";
import { createBarograph } from "./render/barograph.js";
import { createAmbient } from "./render/ambient.js";
import { renderCard } from "./render/card.js";
import { createBannerRegion, updateBannerRegion } from "./render/banner.js";
import { createProblemsFilter } from "./render/filter.js";
import { createViewControls } from "./render/viewControls.js";
import { pendingWindowLabels, scopeUptimeNote } from "./render/uptimeWindows.js";
import { sortProvidersBySeverity, offenders } from "./render/order.js";
import { needleAngleFor } from "./render/dial.js";
import { openProviderDialog, resolvedFor } from "./render/dialog.js";
import { buildThemeToggle } from "./render/theme.js";
import { buildFooter } from "./render/footer.js";
import { readViewPrefs, writeViewPrefs, syncViewPrefsUrl, type ViewPrefs } from "./viewPrefs.js";
import { overallForView, providerForScope, providersForView } from "./viewData.js";

const SUMMARY_URL = "/status/summary.json";
const RECENT_URL = "/history/recent.json";
const ROLLUPS_URL = "/history/rollups.json";
const INCIDENTS_URL = "/history/incidents.json";
const POLL_MS = 60_000;
// The drill-down history feeds (rollups ~64 KB, incidents) change at most ~once
// a day and are only read when a dialog opens — no need to re-pull them every
// 60s like the live status. Hourly keeps a long-lived tab fresh for ~1/60th the
// bandwidth.
const HISTORY_POLL_MS = 3_600_000;
const SPARK_SAMPLES = 40;

let summary: SummaryFile | null = null;
let recent: RecentFile | null = null;
let rollups: RollupsFile | null = null;
let incidents: IncidentsFile | null = null;
let failed = false;
let prefs: ViewPrefs = readViewPrefs();

const app = document.querySelector<HTMLDivElement>("#app")!;
app.replaceChildren();

const bannerSlot = createBannerRegion();
const readingSlot = el("div");
const gridSlot = el("div", "grid");
// One global note under the grid while the longer uptime windows are too young
// to show. Built once, hidden until the data says some are still pending.
const historyNote = el("p", "history-note");
historyNote.hidden = true;
// Scope honesty note: shown only in the Global view, where a tile's US-measured
// uptime can sit beside a global status (see scopeUptimeNote for the why).
const scopeNote = el("p", "history-note scope-note");
scopeNote.hidden = true;
const updatedText = el("span", "");
const statusDot = el("span", "masthead__dot");
statusDot.setAttribute("aria-hidden", "true");

// The masthead mini-dial needle, swung to the live reading (no longer hardcoded).
// Declared BEFORE buildMasthead() runs: buildMasthead assigns it, so the binding
// must be initialized first or the write lands in its Temporal Dead Zone and the
// whole module throws on load (blank page).
let mastheadNeedle: SVGElement | null = null;

// "Problems only" grid filter. Off by default (calm full view); toggling flips
// the state and re-renders. The control sits between the reading band and the
// grid, and hides itself when nothing is down.
let problemsOnly = false;
const filter = createProblemsFilter(() => {
  problemsOnly = !problemsOnly;
  render();
});
const viewControls = createViewControls({
  prefs,
  onChange: (next) => {
    prefs = next;
    writeViewPrefs(prefs);
    syncViewPrefsUrl(prefs);
    render();
  },
});

// The barograph — the trace of where the needle has been (48h of readings).
const barograph = createBarograph();
// Ambient presence: tab title + favicon mirror the reading (calm when fair).
const ambient = createAmbient();

app.append(
  buildMasthead(statusDot, updatedText),
  bannerSlot,
  readingSlot,
  barograph.element,
  viewControls.element,
  filter.element,
  gridSlot,
  historyNote,
  scopeNote,
  buildFooter("home"),
);

// The reading band is built once and updated in place each poll so the dial
// needle can animate its sweep (a freshly-built needle would just snap).
const headline = createHeadline();

/** Tint the masthead dot + swing the mini-needle to the overall status. */
function setMastheadStatus(status: ProviderStatus): void {
  statusDot.style.background = `var(--status-${status})`;
  if (mastheadNeedle) mastheadNeedle.style.transform = `rotate(${needleAngleFor(status)}deg)`;
}

function recentFor(id: string): ProviderStatus[] {
  if (!recent) return [];
  return recent.samples
    .slice(-SPARK_SAMPLES)
    .map((sample) => sample.s[id])
    .filter((s): s is ProviderStatus => Boolean(s));
}

/** Probe answer times over the sparkline window (empty for status-page providers). */
function latencyFor(id: string): number[] {
  if (!recent) return [];
  return recent.samples
    .slice(-SPARK_SAMPLES)
    .map((sample) => sample.l?.[id])
    .filter((value): value is number => typeof value === "number");
}

function render(): void {
  if (!summary) {
    setMastheadStatus("unknown");
    bannerSlot.replaceChildren();
    gridSlot.replaceChildren();
    filter.update(0, false);
    viewControls.update([], prefs);
    historyNote.hidden = true;
    scopeNote.hidden = true;
    barograph.update(null, {}, null, Date.now());
    ambient.update(null);
    readingSlot.replaceChildren(
      stateMessage(failed ? "Couldn't reach the barometer. Retrying…" : "Reading the barometer…"),
    );
    return;
  }

  // Defense-in-depth: data is schema-validated at the poller, but a render bug
  // shouldn't blank the page — fall back to a visible error state.
  try {
    const nowMs = Date.now();
    const scopedProviders = summary.providers.map((provider) => providerForScope(provider, prefs.scope));
    const providers = providersForView(summary, prefs);
    const overall = overallForView(summary, providers, prefs);
    setMastheadStatus(overall.status);
    updateBannerRegion(bannerSlot, summary.generatedAt, nowMs, isStale(summary.generatedAt, nowMs));
    headline.update(overall, offenders(providers), prefs.scope);
    if (headline.element.parentNode !== readingSlot) readingSlot.replaceChildren(headline.element);
    const providerNames = Object.fromEntries(summary.providers.map((p) => [p.id, p.displayName]));
    barograph.update(recent, providerNames, prefs.stackMode === "stack" ? prefs.stack : null, nowMs);
    ambient.update(overall);
    viewControls.update(scopedProviders, prefs);
    const all = sortProvidersBySeverity(providers);
    const problems = offenders(providers); // the down set the headline names
    filter.update(problems.length, problemsOnly);
    // Show only the down providers when the filter is on and there's something to
    // show; otherwise the full worst-first grid.
    const visible = problemsOnly && problems.length ? problems : all;
    gridSlot.replaceChildren(
      ...(visible.length
        ? visible.map((p) => renderCard(p, recentFor(p.id), openDialogFor, prefs.scope, latencyFor(p.id)))
        : [stateMessage(prefs.stackMode === "stack" ? "No providers selected." : "No providers configured.")]),
    );
    const pending = pendingWindowLabels(summary.providers.map((p) => p.uptime));
    historyNote.hidden = pending.length === 0;
    if (pending.length) historyNote.textContent = historyNoteText(pending);
    const scopeText = scopeUptimeNote(prefs.scope);
    scopeNote.hidden = scopeText === null;
    if (scopeText) scopeNote.textContent = scopeText;
    updateAgo();
  } catch (err) {
    console.error("Barometer: render failed", err);
    setMastheadStatus("unknown");
    bannerSlot.replaceChildren();
    gridSlot.replaceChildren();
    filter.update(0, false);
    viewControls.update([], prefs);
    historyNote.hidden = true;
    scopeNote.hidden = true;
    barograph.update(null, {}, null, Date.now());
    ambient.update(null);
    readingSlot.replaceChildren(stateMessage("Something went wrong rendering the dashboard."));
  }
}

function openDialogFor(provider: SummaryFile["providers"][number]): void {
  const dialog = openProviderDialog({
    provider,
    rollups,
    resolvedIncidents: resolvedFor(incidents, provider.id),
    scope: prefs.scope,
  });
  // Return focus to the provider's CURRENT card on close — by id, so it still
  // works if a poll re-rendered the grid and replaced the tile that opened it.
  dialog.addEventListener(
    "close",
    () => gridSlot.querySelector<HTMLElement>(`[data-provider="${CSS.escape(provider.id)}"]`)?.focus(),
    { once: true },
  );
}

function updateAgo(): void {
  if (!summary) return;
  updatedText.textContent = `updated ${formatAgo(secondsAgo(summary.generatedAt, Date.now()))} ago`;
}

function stateMessage(text: string): HTMLElement {
  const div = el("div", "state");
  div.textContent = text;
  return div;
}

/** e.g. "7-day, 30-day, and 90-day uptime fill in as history builds." — the
 *  early-life note shown until the longer windows have enough history. */
function historyNoteText(pending: string[]): string {
  const list = new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(pending);
  return `${list} uptime ${pending.length === 1 ? "fills" : "fill"} in as history builds.`;
}

function buildMasthead(dot: HTMLElement, updated: HTMLElement): HTMLElement {
  const header = el("header", "masthead");

  // Barometer dial: cyan instrument (ring + ticks inherit currentColor ←
  // --brand) with an ember --accent needle swung up-right toward "fair". The
  // needle uses var(--accent) so it re-tints with the theme without a re-render.
  const mark = svgEl("svg");
  mark.classList.add("masthead__mark");
  mark.setAttribute("viewBox", "0 0 24 24");
  mark.setAttribute("fill", "none");
  mark.setAttribute("stroke-linecap", "round");
  mark.setAttribute("stroke-linejoin", "round");
  mark.setAttribute("aria-hidden", "true");

  const ring = svgEl("circle");
  ring.setAttribute("cx", "12");
  ring.setAttribute("cy", "12");
  ring.setAttribute("r", "8.4");
  ring.setAttribute("stroke", "currentColor");
  ring.setAttribute("stroke-width", "1.7");
  mark.appendChild(ring);

  for (const d of ["M12 3.2V4.6", "M20.5 12H19.1", "M3.5 12H4.9"]) {
    const tick = svgEl("path");
    tick.setAttribute("d", d);
    tick.setAttribute("stroke", "currentColor");
    tick.setAttribute("stroke-width", "1.4");
    tick.setAttribute("opacity", "0.5");
    mark.appendChild(tick);
  }

  // Needle drawn pointing straight up, rotated to the reading by setMastheadStatus
  // (CSS transition on transform animates the swing; reduced-motion disables it).
  const needle = svgEl("path");
  needle.classList.add("masthead__needle");
  needle.setAttribute("d", "M12 12L12 4.8");
  needle.setAttribute("stroke", "var(--accent)");
  needle.setAttribute("stroke-width", "1.9");
  needle.style.transformOrigin = "12px 12px";
  // Start centered (unknown) — render() swings it to the live reading on first
  // data. Derived from the single angle table so it can't drift from the dial.
  needle.style.transform = `rotate(${needleAngleFor("unknown")}deg)`;
  mark.appendChild(needle);
  mastheadNeedle = needle;

  const hub = svgEl("circle");
  hub.setAttribute("cx", "12");
  hub.setAttribute("cy", "12");
  hub.setAttribute("r", "1.55");
  hub.setAttribute("fill", "currentColor");
  mark.appendChild(hub);

  const titles = el("div", "masthead__titles");
  const h1 = el("h1");
  h1.textContent = "Barometer";
  const tagline = el("p");
  tagline.textContent = "A weather station for the internet";
  titles.append(h1, tagline);

  const right = el("div", "masthead__right");
  const status = el("div", "masthead__status");
  status.append(dot, updated);
  const subscribe = el("a", "masthead__link");
  subscribe.href = "/subscribe.html";
  subscribe.textContent = "Alert subscriptions";
  right.append(status, subscribe, buildThemeToggle());

  header.append(mark, titles, right);
  return header;
}

const summaryPoller = createPoller<SummaryFile>({
  url: SUMMARY_URL,
  intervalMs: POLL_MS,
  schema: SummaryFileSchema,
  onData: (data) => {
    summary = data;
    failed = false;
    render();
  },
  onError: () => {
    failed = true;
    render();
  },
});

const recentPoller = createPoller<RecentFile>({
  url: RECENT_URL,
  intervalMs: POLL_MS,
  schema: RecentFileSchema,
  onData: (data) => {
    recent = data;
    render();
  },
  onError: () => {
    /* sparklines are non-critical; ignore */
  },
});

// History feeds for the provider drill-down (90-day bars + resolved incidents).
// Non-critical: a failure just leaves the dialog without that section.
const rollupsPoller = createPoller<RollupsFile>({
  url: ROLLUPS_URL,
  intervalMs: HISTORY_POLL_MS,
  schema: RollupsFileSchema,
  onData: (data) => {
    rollups = data;
  },
  onError: () => {},
});

const incidentsPoller = createPoller<IncidentsFile>({
  url: INCIDENTS_URL,
  intervalMs: HISTORY_POLL_MS,
  schema: IncidentsFileSchema,
  onData: (data) => {
    incidents = data;
  },
  onError: () => {},
});

render();
summaryPoller.start();
recentPoller.start();
rollupsPoller.start();
incidentsPoller.start();
setInterval(updateAgo, 1000);
