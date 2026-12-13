/**
 * Deterministic text and URL normalization for posting identity.
 * Same input always yields the same key. No network and no model calls.
 */

const PUNCTUATION = /[^\p{L}\p{N}\s]+/gu;

/** Lowercase, strip punctuation, and collapse whitespace. */
export function normalizeListingText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(PUNCTUATION, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gh_src",
  "lever-source",
]);

/**
 * Identity of an apply URL: host without a leading www, path without a trailing
 * slash, and query params that are not campaign tracking. Non-HTTP targets
 * (email, handles) return an empty string so they are not URL keys.
 */
export function normalizeApplyUrl(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  let host = url.hostname.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.has(key.toLowerCase()))
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const query = params.map(([key, val]) => `${key}=${val}`).join("&");
  return query ? `${host}${path}?${query}` : `${host}${path}`;
}

/** Company + title + location. This is the canonical posting key. */
export function canonicalPostingKey(companyId: string, title: string, location: string | null | undefined): string {
  return [companyId.trim(), normalizeListingText(title), normalizeListingText(location)].join("|");
}
