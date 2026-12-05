/**
 * Pure dedup plan for one canonical record per posting.
 *
 * A later row is a repeat copy when it shares a company, normalized title, and
 * normalized location with an earlier row, or when it is the same role (same
 * company and title) at another location under one apply URL. The earliest
 * firstSeenAt wins; id is the tie break.
 *
 * The same apply URL on different titles is a bad target, not a merge. Those
 * rows stay visible and are flagged for APPLY-URL-FIX.
 */

import { canonicalPostingKey, normalizeApplyUrl, normalizeListingText } from "./normalize-listing-text.js";

export interface DedupListing {
  id: string;
  companyId: string;
  title: string;
  location?: string | null;
  applyType: string;
  applyTarget: string;
  firstSeenAt: number;
  status: string;
}

export interface DuplicateMark {
  id: string;
  canonicalId: string;
  postingKey: string;
  reason: "title_location" | "multi_location";
}

export interface CanonicalStamp {
  id: string;
  postingKey: string;
  locations: string[];
  applyUrlConflict: boolean;
}

export interface ApplyUrlConflict {
  applyUrl: string;
  ids: string[];
}

export interface PostingDedupPlan {
  duplicates: DuplicateMark[];
  canonicals: CanonicalStamp[];
  conflicts: ApplyUrlConflict[];
  /** Repeat copies under the scoreboard rule (title+location, or any identical apply URL). */
  specRepeatCopyIds: string[];
}

export interface DedupMeasurement {
  listed: number;
  specRepeatCopies: number;
  specDupPct: number;
  titleLocationCopies: number;
  multiLocationCopies: number;
  hiddenCopies: number;
  sharedUrlsDifferentTitles: number;
  jobsSharingUrlAcrossTitles: number;
}

function byAge(rows: DedupListing[]): (a: string, b: string) => number {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (a, b) => {
    const left = byId.get(a)!;
    const right = byId.get(b)!;
    if (left.firstSeenAt !== right.firstSeenAt) return left.firstSeenAt - right.firstSeenAt;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  };
}

function httpUrl(row: DedupListing): string {
  if (row.applyType === "email" || row.applyType === "discord" || row.applyType === "x_dm") return "";
  return normalizeApplyUrl(row.applyTarget);
}

/** Consider open rows and rows already marked duplicate so a second run is stable. */
export function isDedupCandidate(status: string): boolean {
  return status === "open" || status === "duplicate";
}

export function planPostingDedup(rows: readonly DedupListing[]): PostingDedupPlan {
  const candidates = rows.filter((row) => isDedupCandidate(row.status));
  const order = byAge(candidates);
  const groups = new Map<string, DedupListing[]>();
  for (const row of candidates) {
    const key = canonicalPostingKey(row.companyId, row.title, row.location);
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }

  const duplicates: DuplicateMark[] = [];
  const winners = new Map<string, DedupListing>();
  for (const [key, bucket] of groups) {
    const sorted = [...bucket].sort((a, b) => order(a.id, b.id));
    const winner = sorted[0]!;
    winners.set(winner.id, winner);
    for (const loser of sorted.slice(1)) {
      duplicates.push({ id: loser.id, canonicalId: winner.id, postingKey: key, reason: "title_location" });
    }
  }

  const duplicateIds = new Set(duplicates.map((mark) => mark.id));
  const urlGroups = new Map<string, DedupListing[]>();
  for (const winner of winners.values()) {
    const url = httpUrl(winner);
    if (!url) continue;
    const groupKey = `${winner.companyId}|${normalizeListingText(winner.title)}|${url}`;
    const bucket = urlGroups.get(groupKey);
    if (bucket) bucket.push(winner);
    else urlGroups.set(groupKey, [winner]);
  }

  const locationsByCanonical = new Map<string, string[]>();
  for (const bucket of urlGroups.values()) {
    if (bucket.length < 2) continue;
    const sorted = [...bucket].sort((a, b) => order(a.id, b.id));
    const winner = sorted[0]!;
    const locations = uniqueLocations(sorted);
    locationsByCanonical.set(winner.id, locations);
    const key = canonicalPostingKey(winner.companyId, winner.title, winner.location);
    for (const loser of sorted.slice(1)) {
      if (duplicateIds.has(loser.id)) continue;
      duplicates.push({ id: loser.id, canonicalId: winner.id, postingKey: key, reason: "multi_location" });
      duplicateIds.add(loser.id);
      winners.delete(loser.id);
    }
  }

  const conflictByUrl = new Map<string, DedupListing[]>();
  for (const winner of winners.values()) {
    const url = httpUrl(winner);
    if (!url) continue;
    const bucket = conflictByUrl.get(url);
    if (bucket) bucket.push(winner);
    else conflictByUrl.set(url, [winner]);
  }
  const conflicts: ApplyUrlConflict[] = [];
  const conflictIds = new Set<string>();
  for (const [applyUrl, bucket] of conflictByUrl) {
    const titles = new Set(bucket.map((row) => normalizeListingText(row.title)));
    if (titles.size < 2) continue;
    const ids = bucket.map((row) => row.id).sort();
    conflicts.push({ applyUrl, ids });
    for (const id of ids) conflictIds.add(id);
  }

  const canonicals: CanonicalStamp[] = [...winners.values()]
    .sort((a, b) => order(a.id, b.id))
    .map((row) => ({
      id: row.id,
      postingKey: canonicalPostingKey(row.companyId, row.title, row.location),
      locations: locationsByCanonical.get(row.id) ?? uniqueLocations([row]),
      applyUrlConflict: conflictIds.has(row.id),
    }));

  const specRepeatCopyIds = specRepeatCopies(candidates).map((row) => row.id);

  return { duplicates, canonicals, conflicts, specRepeatCopyIds };
}

function uniqueLocations(rows: readonly DedupListing[]): string[] {
  const seen = new Set<string>();
  const locations: string[] = [];
  for (const row of rows) {
    const value = (row.location ?? "").trim();
    const key = normalizeListingText(value) || "unspecified";
    if (seen.has(key)) continue;
    seen.add(key);
    locations.push(value || "Unspecified");
  }
  return locations;
}

/** Scoreboard repeat-copy rule: not the earliest in a title+location group or an identical URL group. */
export function specRepeatCopies(rows: readonly DedupListing[]): DedupListing[] {
  const open = rows.filter((row) => row.status === "open");
  const copies = new Set<string>();
  const titleGroups = new Map<string, DedupListing[]>();
  const urlGroups = new Map<string, DedupListing[]>();
  for (const row of open) {
    const titleKey = `${row.companyId}|${(row.title ?? "").trim().toLowerCase()}|${(row.location ?? "").trim().toLowerCase()}`;
    pushGroup(titleGroups, titleKey, row);
    const url = (row.applyTarget ?? "").trim();
    if (url.startsWith("http://") || url.startsWith("https://")) pushGroup(urlGroups, url, row);
  }
  collectLosers(titleGroups, copies);
  collectLosers(urlGroups, copies);
  return open.filter((row) => copies.has(row.id));
}

function pushGroup(groups: Map<string, DedupListing[]>, key: string, row: DedupListing): void {
  const bucket = groups.get(key);
  if (bucket) bucket.push(row);
  else groups.set(key, [row]);
}

function collectLosers(groups: Map<string, DedupListing[]>, copies: Set<string>): void {
  for (const bucket of groups.values()) {
    if (bucket.length < 2) continue;
    const sorted = [...bucket].sort((a, b) => a.firstSeenAt - b.firstSeenAt || (a.id < b.id ? -1 : 1));
    for (const loser of sorted.slice(1)) copies.add(loser.id);
  }
}

export function measureDedup(rows: readonly DedupListing[], plan: PostingDedupPlan = planPostingDedup(rows)): DedupMeasurement {
  const listed = rows.filter((row) => row.status === "open").length;
  const specRepeatCopiesCount = plan.specRepeatCopyIds.length;
  const titleLocationCopies = plan.duplicates.filter((mark) => mark.reason === "title_location").length;
  const multiLocationCopies = plan.duplicates.filter((mark) => mark.reason === "multi_location").length;
  return {
    listed,
    specRepeatCopies: specRepeatCopiesCount,
    specDupPct: listed === 0 ? 0 : (specRepeatCopiesCount / listed) * 100,
    titleLocationCopies,
    multiLocationCopies,
    hiddenCopies: plan.duplicates.length,
    sharedUrlsDifferentTitles: plan.conflicts.length,
    jobsSharingUrlAcrossTitles: plan.conflicts.reduce((sum, conflict) => sum + conflict.ids.length, 0),
  };
}

/**
 * What ingest should do with one new row given the company's current rows.
 * A repeat copy is not inserted. The canonical row keeps the earliest firstSeenAt.
 */
export function decideIngestDedup(
  peers: readonly DedupListing[],
  incoming: DedupListing
): { action: "insert"; plan: PostingDedupPlan } | { action: "refresh"; canonicalId: string; plan: PostingDedupPlan } {
  const withoutIncoming = peers.filter((row) => row.id !== incoming.id);
  const plan = planPostingDedup([...withoutIncoming, { ...incoming, status: "open" }]);
  const duplicate = plan.duplicates.find((mark) => mark.id === incoming.id);
  if (duplicate) return { action: "refresh", canonicalId: duplicate.canonicalId, plan };
  return { action: "insert", plan };
}
