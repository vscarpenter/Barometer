import type { RollupsFile } from "@barometer/types";
import { el } from "./dom.js";
import { cellStatus } from "./uptimeBar.js";
import { safePct } from "./uptimeWindows.js";

/**
 * The Almanac calendar: 90 days of internet weather at the top of the archive.
 * Each day is bucketed by its WORST provider using the same thresholds as the
 * drill-down's 90-day bar (cellStatus), so the calendar can never disagree
 * with the per-provider bars. Fair days are quiet neutral cells; storms are
 * the only saturated thing on the field (calm by default, signal on change).
 */

export type DayWeather = "fair" | "changeable" | "stormy" | "nodata";

export interface AlmanacDay {
  date: string;
  weather: DayWeather;
  worstId: string | null;
  worstUptime: number | null;
}

const BUCKET_TO_WEATHER: Record<ReturnType<typeof cellStatus>, DayWeather> = {
  operational: "fair",
  degraded: "changeable",
  major_outage: "stormy",
  nodata: "nodata",
};

/** Per-day weather from rollups: the worst provider's uptime sets the bucket. */
export function almanacDays(rollups: RollupsFile): AlmanacDay[] {
  return rollups.days.map((day) => {
    let worstId: string | null = null;
    let worstUptime: number | null = null;
    for (const [id, counts] of Object.entries(day.providers)) {
      const total = counts.up + counts.down;
      if (total === 0) continue; // excluded all day → not measured for this provider
      const uptime = (counts.up / total) * 100;
      if (worstUptime === null || uptime < worstUptime) {
        worstUptime = uptime;
        worstId = id;
      }
    }
    return { date: day.date, weather: BUCKET_TO_WEATHER[cellStatus(worstUptime)], worstId, worstUptime };
  });
}

export interface AlmanacStats {
  measuredDays: number;
  stormDays: number;
  changeableDays: number;
  /** Whole days between the newest measured day and the last storm; null if none. */
  daysSinceStorm: number | null;
  lastStorm: AlmanacDay | null;
}

export function almanacStats(days: AlmanacDay[]): AlmanacStats {
  const measured = days.filter((day) => day.weather !== "nodata");
  let lastStormIndex = -1;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i]?.weather === "stormy") {
      lastStormIndex = i;
      break;
    }
  }
  return {
    measuredDays: measured.length,
    stormDays: days.filter((day) => day.weather === "stormy").length,
    changeableDays: days.filter((day) => day.weather === "changeable").length,
    daysSinceStorm: lastStormIndex === -1 ? null : days.length - 1 - lastStormIndex,
    lastStorm: lastStormIndex === -1 ? null : (days[lastStormIndex] ?? null),
  };
}

/** "2026-07-18" → UTC calendar date parts (rollup dates are timezone-free). */
function utcDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

function monthDay(date: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(utcDate(date));
}

function monthShort(date: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(utcDate(date));
}

/** The money line: days since the last storm, who caused it, how bad. */
export function almanacLine(stats: AlmanacStats, names: Record<string, string>): string {
  const storm = stats.lastStorm;
  if (!storm || stats.daysSinceStorm === null) return `No storms in the last ${stats.measuredDays} days.`;
  const name = storm.worstId ? (names[storm.worstId] ?? storm.worstId) : "a provider";
  const depth = storm.worstUptime === null ? "" : ` at ${safePct(storm.worstUptime)}%`;
  const lead =
    stats.daysSinceStorm === 0
      ? "Storm today"
      : `${stats.daysSinceStorm} day${stats.daysSinceStorm === 1 ? "" : "s"} since the last storm`;
  return `${lead} — ${monthDay(storm.date)}, ${name}${depth}.`;
}

export interface Almanac {
  element: HTMLElement;
  update(rollups: RollupsFile | null, names: Record<string, string>): void;
}

export function createAlmanac(): Almanac {
  const element = el("section", "almanac");
  element.hidden = true;

  const heading = el("h2", "almanac__title");
  heading.textContent = "The last 90 days";
  const line = el("p", "almanac__line");
  const cal = el("div", "almanac__cal");
  cal.setAttribute("role", "img");
  element.append(heading, line, cal);

  function update(rollups: RollupsFile | null, names: Record<string, string>): void {
    const days = rollups ? almanacDays(rollups) : [];
    if (days.length === 0) {
      element.hidden = true;
      return;
    }
    element.hidden = false;

    const stats = almanacStats(days);
    line.textContent = almanacLine(stats, names);
    cal.setAttribute(
      "aria-label",
      `${days.length}-day almanac: ${stats.stormDays} stormy, ${stats.changeableDays} changeable, ` +
        `${days.length - stats.stormDays - stats.changeableDays - (days.length - stats.measuredDays)} fair days.` +
        (stats.lastStorm ? ` Last storm ${monthDay(stats.lastStorm.date)}.` : ""),
    );

    // Week columns, Sunday-first, padded to the first day's weekday. Cells are
    // decorative under role=img; day detail rides on title for pointer users
    // while the line + aria-label carry the story for everyone.
    const months = el("div", "almanac__months");
    const weeks = el("div", "almanac__weeks");
    let week = el("div", "almanac__week");
    for (let i = 0; i < utcDate(days[0]!.date).getUTCDay(); i++) {
      week.appendChild(el("span", "almanac__day--pad"));
    }
    // Each week is labeled by its first day's month, emitted only when it
    // differs from the previous label — so a month starting mid-week gets its
    // label on its first full week instead of vanishing into a collision.
    let lastLabeledMonth = "";

    const flushWeek = (): void => {
      if (week.childElementCount === 0) return;
      weeks.appendChild(week);
      const label = el("span", "almanac__month");
      const month = week.dataset.firstDate ? monthShort(week.dataset.firstDate) : "";
      if (month && month !== lastLabeledMonth) {
        label.textContent = month;
        lastLabeledMonth = month;
      }
      months.appendChild(label);
      week = el("div", "almanac__week");
    };

    for (const day of days) {
      if (week.childElementCount === 7) flushWeek();
      week.dataset.firstDate ??= day.date;
      const cell = el("span", "almanac__day");
      cell.dataset.weather = day.weather;
      cell.title =
        day.weather === "nodata"
          ? `${monthDay(day.date)} — no data`
          : day.weather === "fair"
            ? `${monthDay(day.date)} — Fair`
            : `${monthDay(day.date)} — ${day.weather === "stormy" ? "Stormy" : "Changeable"} · ` +
              `${day.worstId ? (names[day.worstId] ?? day.worstId) : "worst"} at ${safePct(day.worstUptime ?? 0)}%`;
      week.appendChild(cell);
    }
    flushWeek();

    cal.replaceChildren(months, weeks);
  }

  return { element, update };
}
