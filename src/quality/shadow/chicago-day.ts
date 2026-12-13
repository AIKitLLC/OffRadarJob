/** Calendar day in America/Chicago, as YYYY-MM-DD. */
export function chicagoDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ms);
}

/** Offset of America/Chicago at `ms`, in milliseconds west or east of UTC. */
export function chicagoOffsetMs(ms: number): number {
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(ms))
    .find((part) => part.type === "timeZoneName")?.value ?? "GMT-6";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(label);
  if (!match) return -6 * 60 * 60 * 1000;
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  return sign * (hours * 60 + minutes) * 60 * 1000;
}

/** UTC instant of 00:00 America/Chicago on the Chicago day that contains `ms`. */
export function chicagoDayStart(ms: number): number {
  const [year, month, day] = chicagoDate(ms).split("-").map(Number);
  const noonUtc = Date.UTC(year!, month! - 1, day!, 12);
  return Date.UTC(year!, month! - 1, day!) - chicagoOffsetMs(noonUtc);
}
