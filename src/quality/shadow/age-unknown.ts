import { chicagoDate, chicagoDayStart } from "./chicago-day.js";
import type { ShadowListing } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A Chicago day with at least this many first-seen rows is an ingest burst. */
export const INGEST_BURST_MIN = 150;
/** Burst days older than this keep a known age and the age caps. */
export const AGE_UNKNOWN_WINDOW_DAYS = 60;

/**
 * Jobs first seen on an ingest-burst day that is still inside the last 60 days.
 * Their age points are withheld. Older burst days are not in this set.
 */
export function ageUnknownIds(rows: readonly ShadowListing[], now: number): Set<string> {
  const byDay = new Map<string, string[]>();
  for (const row of rows) {
    const day = chicagoDate(row.firstSeenAt);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(row.id);
    else byDay.set(day, [row.id]);
  }
  const unknown = new Set<string>();
  for (const [day, ids] of byDay) {
    if (ids.length < INGEST_BURST_MIN) continue;
    const sample = rows.find((row) => chicagoDate(row.firstSeenAt) === day);
    if (!sample) continue;
    const start = chicagoDayStart(sample.firstSeenAt);
    if (now - start > AGE_UNKNOWN_WINDOW_DAYS * DAY_MS) continue;
    for (const id of ids) unknown.add(id);
  }
  return unknown;
}
