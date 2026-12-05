/**
 * Convert an ATS posted-date value to epoch milliseconds.
 * Accepts an ISO timestamp, epoch milliseconds, or epoch seconds.
 * Returns null for anything else. This function never reads the clock.
 */

export function postedAtMillis(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 1e12) return Math.trunc(value);
    if (value > 1e9) return Math.trunc(value * 1000);
    return null;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
