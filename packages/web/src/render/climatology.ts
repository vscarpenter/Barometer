import type { IncidentsFile, MonthlyArchiveFile } from "@barometer/types";
import { el } from "./dom.js";
import { formatUptime } from "./uptimeWindows.js";
import { formatAgo } from "../poll.js";

/**
 * Climatology: the provider report cards over the PERMANENT monthly archive
 * (history/archive/*), the tier that outlives the 90-day almanac window. Pure
 * stats + a table component, same split as the almanac calendar. Incident
 * figures come from the bounded incident archive and are captioned as such —
 * the honest-instrument rule: never claim a span you haven't measured.
 */

export interface ProviderClimatology {
  id: string;
  name: string;
  measuredDays: number;
  uptime: number | null;
  downDays: number;
  worstDay: { date: string; uptime: number } | null;
  incidentCount: number;
  medianResolveMinutes: number | null;
}

export function providerClimatology(
  months: MonthlyArchiveFile[],
  incidents: IncidentsFile | null,
  names: Record<string, string>,
): ProviderClimatology[] {
  interface Tally {
    up: number;
    down: number;
    measuredDays: number;
    downDays: number;
    worstDay: { date: string; uptime: number } | null;
  }
  const tallies = new Map<string, Tally>();

  for (const month of months) {
    for (const day of month.days) {
      for (const [id, counts] of Object.entries(day.providers)) {
        const total = counts.up + counts.down;
        if (total === 0) continue; // excluded all day → not measured
        const tally = tallies.get(id) ?? { up: 0, down: 0, measuredDays: 0, downDays: 0, worstDay: null };
        tally.up += counts.up;
        tally.down += counts.down;
        tally.measuredDays += 1;
        if (counts.down > 0) tally.downDays += 1;
        const uptime = (counts.up / total) * 100;
        if (!tally.worstDay || uptime < tally.worstDay.uptime) tally.worstDay = { date: day.date, uptime };
        tallies.set(id, tally);
      }
    }
  }

  const rows = [...tallies.entries()].map(([id, tally]) => {
    const total = tally.up + tally.down;
    const records = (incidents?.incidents ?? []).filter((record) => record.providerId === id);
    return {
      id,
      name: names[id] ?? id,
      measuredDays: tally.measuredDays,
      uptime: total === 0 ? null : (tally.up / total) * 100,
      downDays: tally.downDays,
      worstDay: tally.worstDay,
      incidentCount: records.length,
      medianResolveMinutes: medianResolveMinutes(records),
    };
  });

  // Worst uptime floats to the top (the product rule); unmeasured last.
  return rows.sort((a, b) => {
    if (a.uptime === null && b.uptime === null) return a.name.localeCompare(b.name);
    if (a.uptime === null) return 1;
    if (b.uptime === null) return -1;
    return a.uptime - b.uptime || a.name.localeCompare(b.name);
  });
}

function medianResolveMinutes(records: IncidentsFile["incidents"]): number | null {
  const durations = records
    .filter((record) => record.resolvedAt !== null)
    .map((record) => (Date.parse(record.resolvedAt!) - Date.parse(record.firstSeen)) / 60_000)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 0)
    .sort((a, b) => a - b);
  if (durations.length === 0) return null;
  const mid = Math.floor(durations.length / 2);
  return durations.length % 2 === 1 ? durations[mid]! : (durations[mid - 1]! + durations[mid]!) / 2;
}

/** "2026-07-31" → "Jul 31, 2026" (UTC — rollup dates are timezone-free). */
function formatDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

export interface ClimatologySection {
  element: HTMLElement;
  update(months: MonthlyArchiveFile[] | null, incidents: IncidentsFile | null, names: Record<string, string>): void;
}

export function createClimatology(): ClimatologySection {
  const section = el("section", "climatology");
  section.hidden = true;
  section.setAttribute("aria-labelledby", "climatology-title");

  const title = el("h2", "climatology__title");
  title.id = "climatology-title";
  title.textContent = "Climatology";
  const lede = el("p", "climatology__lede");

  const scroll = el("div", "climatology__scroll");
  const table = el("table", "climatology__table");
  const head = el("thead");
  const headRow = el("tr");
  for (const label of ["Provider", "Record", "Uptime", "Down days", "Worst day", "Incidents", "Median resolve"]) {
    const th = el("th");
    th.scope = "col";
    th.textContent = label;
    headRow.appendChild(th);
  }
  head.appendChild(headRow);
  const body = el("tbody");
  table.append(head, body);
  scroll.appendChild(table);

  const note = el("p", "climatology__note");
  note.textContent =
    "Uptime figures come from the permanent monthly archive; incident counts and resolve times come from the bounded incident archive.";

  section.append(title, lede, scroll, note);

  function update(
    months: MonthlyArchiveFile[] | null,
    incidents: IncidentsFile | null,
    names: Record<string, string>,
  ): void {
    const rows = months ? providerClimatology(months, incidents, names) : [];
    if (rows.length === 0) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    const monthCount = months!.length;
    lede.textContent = `The permanent record — ${monthCount} ${monthCount === 1 ? "month" : "months"} of daily readings, kept beyond the 90-day almanac.`;

    body.replaceChildren(
      ...rows.map((row) => {
        const tr = el("tr");
        tr.append(
          cell(row.name, "th"),
          cell(`${row.measuredDays} ${row.measuredDays === 1 ? "day" : "days"}`),
          cell(formatUptime(row.uptime)),
          cell(String(row.downDays)),
          cell(row.worstDay ? `${formatDay(row.worstDay.date)} (${formatUptime(row.worstDay.uptime)})` : "—"),
          cell(String(row.incidentCount)),
          cell(row.medianResolveMinutes === null ? "—" : formatAgo(Math.round(row.medianResolveMinutes * 60))),
        );
        return tr;
      }),
    );
  }

  function cell(text: string, tag: "td" | "th" = "td"): HTMLElement {
    const node = el(tag);
    if (tag === "th") (node as HTMLTableCellElement).scope = "row";
    node.textContent = text;
    return node;
  }

  return { element: section, update };
}
