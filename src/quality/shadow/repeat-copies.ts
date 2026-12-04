import type { ShadowListing } from "./types.js";

/**
 * Repeat copies under the scoreboard funnel.
 * A later row is a copy when it shares a company, title, and location with an
 * earlier row, or when it shares a company and an http(s) apply URL.
 * The earliest firstSeenAt is the original. Id breaks a tie.
 * The same URL at two different companies is not one posting.
 */
export function repeatCopyIds(rows: readonly ShadowListing[]): Set<string> {
  const titleGroups = new Map<string, ShadowListing[]>();
  const urlGroups = new Map<string, ShadowListing[]>();
  for (const row of rows) {
    const titleKey = `${row.companyId}|${row.title.trim().toLowerCase()}|${(row.location ?? "").trim().toLowerCase()}`;
    push(titleGroups, titleKey, row);
    const url = row.applyTarget.trim();
    if (url.startsWith("http://") || url.startsWith("https://")) {
      push(urlGroups, `${row.companyId}|${url}`, row);
    }
  }
  const copies = new Set<string>();
  collectLosers(titleGroups, copies);
  collectLosers(urlGroups, copies);
  return copies;
}

function push(groups: Map<string, ShadowListing[]>, key: string, row: ShadowListing): void {
  const bucket = groups.get(key);
  if (bucket) bucket.push(row);
  else groups.set(key, [row]);
}

function collectLosers(groups: Map<string, ShadowListing[]>, copies: Set<string>): void {
  for (const bucket of groups.values()) {
    if (bucket.length < 2) continue;
    const sorted = [...bucket].sort((a, b) => a.firstSeenAt - b.firstSeenAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const loser of sorted.slice(1)) copies.add(loser.id);
  }
}
