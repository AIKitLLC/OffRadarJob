export interface PayTransparency {
  points: number;
  hasBothBounds: boolean;
  unitUnverified: boolean;
}

/** J3. Both bounds in a 2.5x band and a floor of 30,000 earn 15. A wide or low pair earns 8. */
export function payTransparency(salaryMin: number | null | undefined, salaryMax: number | null | undefined): PayTransparency {
  const min = positive(salaryMin);
  const max = positive(salaryMax);
  if (min != null && max != null) {
    const wide = max > 2.5 * min;
    const unitUnverified = min < 30_000;
    if (!wide && !unitUnverified) return { points: 15, hasBothBounds: true, unitUnverified: false };
    return { points: 8, hasBothBounds: true, unitUnverified };
  }
  if (min != null || max != null) return { points: 5, hasBothBounds: false, unitUnverified: false };
  return { points: 0, hasBothBounds: false, unitUnverified: false };
}

function positive(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}
