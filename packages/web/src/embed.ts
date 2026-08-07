// The embeddable strip (/embed.html): a one-glance Barometer for other pages'
// iframes — team wikis, dashboards, READMEs-with-iframes. Same-origin polling
// of summary.json; no controls, no depth, one link back to the full site.
// Served with a frame-friendly response-headers policy (all other pages stay
// frame-ancestors 'none' / X-Frame-Options DENY).
import "@fontsource/space-grotesk/600.css"; // display: the weather word
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/600.css";
import "./styles.css";
import { SummaryFileSchema, type SummaryFile } from "@barometer/types";
import { createPoller } from "./poll.js";
import { el } from "./render/dom.js";
import { statusLabel, makeStatusIcon } from "./render/status.js";

const POLL_MS = 60_000;

// Theme: no localStorage in a third-party iframe (partitioned/blocked), so the
// embedding page chooses via ?theme=light|dark|auto. Default light (the site
// is light-first); auto follows the visitor's prefers-color-scheme.
const theme = new URLSearchParams(location.search).get("theme");
if (theme === "dark" || theme === "light") {
  document.documentElement.setAttribute("data-theme", theme);
} else if (theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
  document.documentElement.setAttribute("data-theme", "dark");
}

/** "Fair — all clear (high pressure)" → "Fair" (the badge's short-label rule). */
function shortLabel(label: string): string {
  return label.replace(/\s*\(.+?\)\s*/g, "").replace(/ — .+$/, "");
}

const root = document.querySelector<HTMLDivElement>("#embed")!;
root.replaceChildren();

const row = el("div", "embed__row");
const icon = el("span", "embed__icon");
icon.setAttribute("aria-hidden", "true");
const word = el("span", "embed__word");
const count = el("span", "embed__count");
row.append(icon, word, count);

const storm = el("p", "embed__storm");
storm.hidden = true;

const dots = el("div", "embed__dots");

const link = el("a", "embed__link");
link.href = "https://barometer.vinny.dev/";
link.target = "_blank";
link.rel = "noopener noreferrer";
link.textContent = "barometer.vinny.dev";

root.append(row, storm, dots, link);

function render(summary: SummaryFile | null, failed: boolean): void {
  if (!summary) {
    root.style.removeProperty("--c");
    icon.replaceChildren();
    word.textContent = failed ? "Barometer unavailable" : "Reading…";
    count.textContent = "";
    storm.hidden = true;
    dots.replaceChildren();
    return;
  }
  const overall = summary.overall;
  root.style.setProperty("--c", `var(--status-${overall.status})`);
  root.setAttribute("data-status", overall.status);
  icon.replaceChildren(makeStatusIcon(overall.status, 18));
  word.textContent = shortLabel(overall.label);
  count.textContent = `${overall.providersOperational} of ${overall.providersTotal} operational`;

  const front = overall.stormFront;
  storm.hidden = !front;
  storm.textContent = front ? `Storm front: ${front.providersDown} providers down at once.` : "";

  dots.replaceChildren(
    ...summary.providers.map((provider) => {
      const dot = el("span", "embed__dot");
      dot.style.background = `var(--status-${provider.status})`;
      const text = `${provider.displayName}: ${statusLabel(provider.status)}`;
      dot.title = text;
      dot.setAttribute("role", "img");
      dot.setAttribute("aria-label", text);
      return dot;
    }),
  );
}

render(null, false);

createPoller<SummaryFile>({
  url: "/status/summary.json",
  intervalMs: POLL_MS,
  schema: SummaryFileSchema,
  onData: (data) => render(data, false),
  onError: () => render(null, true),
}).start();
