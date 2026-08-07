import type { IncidentsFile, IncidentRecord, SummaryFile } from "@barometer/types";

const STATUS_COLOR = {
  operational: "#15885c",
  degraded: "#9a6c12",
  partial_outage: "#b4551f",
  major_outage: "#bf3d37",
  maintenance: "#2a6fb8",
  unknown: "#646f82",
} as const;

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : "https://barometer.vinny.dev/archive.html";
}

export function renderBadgeSvg(summary: SummaryFile): string {
  const label = summary.overall.label.replace(/\s*\(.+?\)\s*/g, "").replace(/ — .+$/, "");
  const count = `${summary.overall.providersOperational}/${summary.overall.providersTotal}`;
  const color = STATUS_COLOR[summary.overall.status];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="190" height="28" role="img" aria-label="Barometer: ${esc(label)} ${esc(count)}">
  <rect width="190" height="28" rx="14" fill="#f6f8fb"/>
  <rect x="0.5" y="0.5" width="189" height="27" rx="13.5" fill="none" stroke="#e6eaf0"/>
  <circle cx="15" cy="14" r="5" fill="${color}"/>
  <text x="28" y="18" fill="#18212e" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" font-weight="600">Barometer</text>
  <text x="105" y="18" fill="#586478" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12">${esc(label)} ${esc(count)}</text>
</svg>`;
}

function entry(record: IncidentRecord): string {
  const state = record.resolvedAt === null ? "Active" : "Resolved";
  const updated = record.resolvedAt ?? record.lastSeen;
  const regions = record.regions?.length ? ` Regions: ${record.regions.join(", ")}.` : "";
  const relevance = record.relevance === "limited" ? " Limited scope; not counted in the public reading." : "";
  const content = `${state}. Impact: ${record.impact}.${regions}${relevance}`;
  return `  <entry>
    <id>barometer:${esc(record.key)}</id>
    <title>${esc(`${state}: ${record.providerName} - ${record.title}`)}</title>
    <updated>${esc(updated)}</updated>
    <link href="${esc(safeUrl(record.url))}"/>
    <content type="text">${esc(content)}</content>
  </entry>`;
}

function recentFirst(records: IncidentRecord[]): IncidentRecord[] {
  return [...records]
    .sort((a, b) => {
      const aDate = a.resolvedAt ?? a.lastSeen;
      const bDate = b.resolvedAt ?? b.lastSeen;
      return aDate < bDate ? 1 : aDate > bDate ? -1 : 0;
    })
    .slice(0, 50);
}

function atomFeed(feedUrl: string, title: string, generatedAt: string, records: IncidentRecord[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${esc(feedUrl)}</id>
  <title>${esc(title)}</title>
  <updated>${esc(generatedAt)}</updated>
  <link href="${esc(feedUrl)}" rel="self"/>
  <link href="https://barometer.vinny.dev/archive.html"/>
${records.map(entry).join("\n")}
</feed>`;
}

export function renderIncidentsAtom(incidents: IncidentsFile, generatedAt: string): string {
  return atomFeed(
    "https://barometer.vinny.dev/history/incidents.atom",
    "Barometer incident archive",
    generatedAt,
    recentFirst(incidents.incidents),
  );
}

/** One provider's slice of the archive, for feed readers watching a single vendor. */
export function renderProviderIncidentsAtom(
  incidents: IncidentsFile,
  providerId: string,
  providerName: string,
  generatedAt: string,
): string {
  return atomFeed(
    `https://barometer.vinny.dev/history/incidents/${providerId}.atom`,
    `Barometer incident archive — ${providerName}`,
    generatedAt,
    recentFirst(incidents.incidents.filter((record) => record.providerId === providerId)),
  );
}
