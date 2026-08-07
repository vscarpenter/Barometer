import type { RollupsFile, MonthlyArchiveFile, ArchiveIndexFile } from "@barometer/types";

/**
 * The permanent climatology tier (pure, like history.ts). rollups.json is a
 * bounded 90-day window — anything older used to be deleted forever, which is
 * the wrong property for an almanac. Each run freezes the current month's
 * daily buckets to history/archive/YYYY-MM.json (and re-freezes the previous
 * month during the first two days of a new month, capturing its final late
 * buckets). Month files are never deleted; the index lists what exists.
 */

/** "2026-08-07" → "2026-08" */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/**
 * Months to (re)write for this run's date: always the current month; plus the
 * previous month while the new month is 1-2 days old, so the old month's file
 * gets a final complete freeze (rollups still holds all of its days).
 */
export function monthsToWrite(date: string): string[] {
  const current = monthOf(date);
  const day = Number(date.slice(8, 10));
  if (day > 2) return [current];
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const previous = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
  return [previous, current];
}

/** Extract one month's days from the rollup window. */
export function buildMonthlyArchive(rollups: RollupsFile, month: string): MonthlyArchiveFile {
  return { month, days: rollups.days.filter((dayBucket) => monthOf(dayBucket.date) === month) };
}

/** Union + sort — the index only ever grows. */
export function mergeArchiveIndex(prev: ArchiveIndexFile, months: string[]): ArchiveIndexFile {
  return { months: [...new Set([...prev.months, ...months])].sort() };
}
