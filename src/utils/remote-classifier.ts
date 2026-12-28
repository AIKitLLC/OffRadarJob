/**
 * Canonical remote work taxonomy, classifier, and SQL/in-memory filter helpers.
 * Single source of truth shared across harvesters, repositories, analytics, MCP, and UI.
 */

export const REMOTE_SCOPE_KEYS = [
  "worldwide",
  "us_only",
  "americas",
  "emea_eu",
  "apac",
  "timezone_bound",
  "hybrid",
  "onsite",
] as const;

export type CanonicalRemoteScope = (typeof REMOTE_SCOPE_KEYS)[number];

export const REMOTE_SCOPE_FILTER_KEYS = ["all_remote", ...REMOTE_SCOPE_KEYS] as const;

export type RemoteScopeFilter = (typeof REMOTE_SCOPE_FILTER_KEYS)[number];

export const EMPLOYMENT_TYPE_KEYS = [
  "full-time",
  "part-time",
  "contract",
  "internship",
  "other",
] as const;

export type CanonicalEmploymentType = (typeof EMPLOYMENT_TYPE_KEYS)[number];

export interface RemoteScopeMeta {
  id: CanonicalRemoteScope;
  label: string;
  shortLabel: string;
  description: string;
}

export const REMOTE_SCOPE_META: Readonly<Record<CanonicalRemoteScope, RemoteScopeMeta>> = {
  worldwide: {
    id: "worldwide",
    label: "Worldwide / Anywhere",
    shortLabel: "Worldwide",
    description: "Fully remote roles open to candidates anywhere globally.",
  },
  us_only: {
    id: "us_only",
    label: "Remote US",
    shortLabel: "Remote US",
    description: "Fully remote roles limited to residents or work authorization in the United States.",
  },
  americas: {
    id: "americas",
    label: "Remote Americas",
    shortLabel: "Americas",
    description: "Remote roles open across North America, US & Canada, or Latin America.",
  },
  emea_eu: {
    id: "emea_eu",
    label: "Remote EMEA / Europe",
    shortLabel: "EMEA / EU",
    description: "Remote roles open across Europe, UK, Middle East, or Africa.",
  },
  apac: {
    id: "apac",
    label: "Remote APAC / Asia",
    shortLabel: "APAC",
    description: "Remote roles open across Asia-Pacific, Australia, Southeast Asia, or Vietnam.",
  },
  timezone_bound: {
    id: "timezone_bound",
    label: "Timezone-Bound Remote",
    shortLabel: "Timezone",
    description: "Remote roles requiring overlap with specific timezones (EST, PST, CST, UTC offsets).",
  },
  hybrid: {
    id: "hybrid",
    label: "Hybrid / Flexible",
    shortLabel: "Hybrid",
    description: "Flexible remote arrangements with periodic in-office days.",
  },
  onsite: {
    id: "onsite",
    label: "On-site / In-Office",
    shortLabel: "On-site",
    description: "Roles based primarily at a physical office location.",
  },
};

export interface RemoteClassificationInput {
  title?: string | null | undefined;
  location?: string | null | undefined;
  remoteScope?: string | null | undefined;
  description?: string | null | undefined;
  isRemote?: boolean | null | undefined;
}

export interface RemoteClassification {
  isRemote: boolean;
  remoteScope: CanonicalRemoteScope;
  isAsyncFriendly: boolean;
  isWorldwide: boolean;
}

const HYBRID_RE = /\b(hybrid|remote[- ]?flexible|flexible office|partially remote|[1-4]\s*days?\s*(?:a|per)?\s*(?:week|wk)?\s*(?:in[- ]?office|onsite|on-site))\b/i;
const WORLDWIDE_RE = /\b(worldwide|work from anywhere|anywhere in the world|anywhere|global remote|remote\s*[-–—/(]*\s*global|location[- ]independent|100%\s*distributed|fully distributed|all countries|no location restriction)\b/i;
const AMERICAS_RE = /\b(americas|north america|us\s*(?:&|and|\/)\s*canada|canada\s*(?:&|and|\/)\s*us|latam|latin america|south america|us,\s*canada)\b/i;
const EMEA_RE = /\b(emea|eu_only|eu[- ]only|european union|\beurope\b|\beu\b|uk\s*(?:&|and|\/)\s*eu|eu\s*(?:&|and|\/)\s*uk|cet\s*hours|gmt\s*\/\s*cet|europe[- ]remote|remote\s*[-–—/(]*\s*(?:uk|eu|europe|emea))\b/i;
const APAC_RE = /\b(apac|vietnam_only|vietnam[- ]only|\bvietnam\b|southeast asia|\bsea\b|\basia\b|australia|new zealand|aest|singapore|japan|india[- ]remote|remote\s*[-–—/(]*\s*(?:apac|asia|australia|vietnam|india|singapore|japan))\b/i;
const EXPLICIT_US_ONLY_RE = /\b(us_only|us[- ]only|us_midwest|us[- ]midwest|usa[- ]only|united states only|us[- ]based(?:\s+applicants)?\s+only|all\s+50\s+states|50\s+states|within\s+(?:the\s+)?(?:us|usa|united states))\b/i;
const US_ONLY_RE = /\b(us_only|us[- ]only|us_midwest|us[- ]midwest|usa[- ]only|united states only|us[- ]based(?:\s+applicants)?\s+only|all\s+50\s+states|50\s+states|within\s+(?:the\s+)?(?:us|usa|united states)|remote\s*[-–—/(,:;]*\s*(?:within\s+)?(?:the\s+)?(?:us|usa|u\.s\.|u\.s\.a\.|united states)|(?:us|usa|u\.s\.|u\.s\.a\.|united states)\s*[-–—/(,:;]*\s*remote|remote\s+in\s+(?:the\s+)?(?:us|usa|united states)|u\.s\.\s+remote|midwest\s+remote|anywhere,?\s+(?:in\s+)?(?:the\s+)?(?:us|usa|united states))\b/i;
const TIMEZONE_RE = /\b(timezone|time[- ]zone|overlap\s+with|us\s+hours|est\s*[-–/]\s*pst|pst\s*[-–/]\s*est|\b(?:est|edt|cst|cdt|mst|mdt|pst|pdt)\b(?:\s*(?:timezone|time|hours|only|overlap))?|utc\s*[+-]\s*\d{1,2}|gmt\s*[+-]\s*\d{1,2})\b/i;
const REMOTE_GENERIC_RE = /\b(remote|work from home|wfh|telecommute|distributed team|remote-first|remote first)\b/i;
const ONSITE_RE = /\b(on[- ]?site|in[- ]?office|in[- ]?person)\b/i;
const ASYNC_RE = /\b(async|asynchronous|written[- ]first|remote[- ]first|distributed team|low[- ]meeting|no[- ]meeting)\b/i;

export function isValidRemoteScopeFilter(value: string): value is RemoteScopeFilter {
  return (REMOTE_SCOPE_FILTER_KEYS as readonly string[]).includes(value);
}

export function isValidEmploymentType(value: string): value is CanonicalEmploymentType {
  return (EMPLOYMENT_TYPE_KEYS as readonly string[]).includes(value);
}

/**
 * Classifies a job posting into one of the canonical remote work categories
 * along with async-friendliness and worldwide eligibility flags.
 */
export function classifyRemoteWork(input: RemoteClassificationInput): RemoteClassification {
  const title = input.title ?? "";
  const location = input.location ?? "";
  const rawScope = (input.remoteScope ?? "").trim().toLowerCase();
  const description = input.description ?? "";

  const primary = `${rawScope} ${location} ${title}`.toLowerCase();
  const combined = `${primary} ${description}`.toLowerCase();
  const isAsyncFriendly = ASYNC_RE.test(combined);

  // Explicit canonical/legacy scope values first when unambiguous
  if (rawScope === "hybrid") {
    return { isRemote: true, remoteScope: "hybrid", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "onsite" || rawScope === "in_office" || rawScope === "in-office") {
    return { isRemote: false, remoteScope: "onsite", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "vietnam_only" || rawScope === "apac" || rawScope === "apac_only") {
    return { isRemote: true, remoteScope: "apac", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "eu_only" || rawScope === "emea" || rawScope === "emea_eu" || rawScope === "europe") {
    return { isRemote: true, remoteScope: "emea_eu", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "americas" || rawScope === "north_america" || rawScope === "latam" || rawScope === "us_canada") {
    return { isRemote: true, remoteScope: "americas", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "timezone_bound" || rawScope === "timezone") {
    return { isRemote: true, remoteScope: "timezone_bound", isAsyncFriendly, isWorldwide: false };
  }
  if (rawScope === "us_only" || rawScope === "us-only" || rawScope === "us_midwest" || rawScope === "us-midwest") {
    return { isRemote: true, remoteScope: "us_only", isAsyncFriendly, isWorldwide: false };
  }

  // Detect hybrid before generic remote/onsite
  if (HYBRID_RE.test(primary)) {
    return { isRemote: true, remoteScope: "hybrid", isAsyncFriendly, isWorldwide: false };
  }

  const hasRemoteSignal =
    input.isRemote === true ||
    REMOTE_GENERIC_RE.test(primary) ||
    WORLDWIDE_RE.test(primary) ||
    AMERICAS_RE.test(primary) ||
    EMEA_RE.test(primary) ||
    APAC_RE.test(primary) ||
    US_ONLY_RE.test(primary) ||
    TIMEZONE_RE.test(primary);

  // Explicit non-remote without remote/hybrid indicators
  if (input.isRemote === false && !hasRemoteSignal) {
    return { isRemote: false, remoteScope: "onsite", isAsyncFriendly, isWorldwide: false };
  }
  if (ONSITE_RE.test(primary) && !REMOTE_GENERIC_RE.test(primary) && !WORLDWIDE_RE.test(primary)) {
    return { isRemote: false, remoteScope: "onsite", isAsyncFriendly, isWorldwide: false };
  }

  if (EXPLICIT_US_ONLY_RE.test(primary)) {
    return { isRemote: true, remoteScope: "us_only", isAsyncFriendly, isWorldwide: false };
  }
  if (WORLDWIDE_RE.test(primary)) {
    return { isRemote: true, remoteScope: "worldwide", isAsyncFriendly, isWorldwide: true };
  }
  if (AMERICAS_RE.test(primary)) {
    return { isRemote: true, remoteScope: "americas", isAsyncFriendly, isWorldwide: false };
  }
  if (EMEA_RE.test(primary)) {
    return { isRemote: true, remoteScope: "emea_eu", isAsyncFriendly, isWorldwide: false };
  }
  if (APAC_RE.test(primary)) {
    return { isRemote: true, remoteScope: "apac", isAsyncFriendly, isWorldwide: false };
  }
  if (US_ONLY_RE.test(primary)) {
    return { isRemote: true, remoteScope: "us_only", isAsyncFriendly, isWorldwide: false };
  }
  if (TIMEZONE_RE.test(primary)) {
    return { isRemote: true, remoteScope: "timezone_bound", isAsyncFriendly, isWorldwide: false };
  }

  if (rawScope === "worldwide" || rawScope === "anywhere" || rawScope === "global") {
    if (input.isRemote === false) {
      return { isRemote: false, remoteScope: "onsite", isAsyncFriendly, isWorldwide: false };
    }
    return { isRemote: true, remoteScope: "worldwide", isAsyncFriendly, isWorldwide: true };
  }

  if (hasRemoteSignal || input.isRemote === true) {
    // Check description for narrower eligibility hints before defaulting to worldwide
    if (HYBRID_RE.test(description)) {
      return { isRemote: true, remoteScope: "hybrid", isAsyncFriendly, isWorldwide: false };
    }
    if (US_ONLY_RE.test(description) && !AMERICAS_RE.test(description)) {
      return { isRemote: true, remoteScope: "us_only", isAsyncFriendly, isWorldwide: false };
    }
    if (AMERICAS_RE.test(description)) {
      return { isRemote: true, remoteScope: "americas", isAsyncFriendly, isWorldwide: false };
    }
    if (EMEA_RE.test(description)) {
      return { isRemote: true, remoteScope: "emea_eu", isAsyncFriendly, isWorldwide: false };
    }
    if (APAC_RE.test(description)) {
      return { isRemote: true, remoteScope: "apac", isAsyncFriendly, isWorldwide: false };
    }
    if (TIMEZONE_RE.test(description)) {
      return { isRemote: true, remoteScope: "timezone_bound", isAsyncFriendly, isWorldwide: false };
    }
    return { isRemote: true, remoteScope: "worldwide", isAsyncFriendly, isWorldwide: true };
  }

  return { isRemote: false, remoteScope: "onsite", isAsyncFriendly, isWorldwide: false };
}

/**
 * Deterministic in-memory matcher used by InMemoryD1Database and tests.
 */
export function matchesRemoteScopeFilter(
  job: {
    isRemote: boolean;
    remoteScope?: string | null | undefined;
    location?: string | null | undefined;
    title?: string | null | undefined;
    descriptionSummary?: string | null | undefined;
  },
  filter: RemoteScopeFilter
): boolean {
  const classified = classifyRemoteWork({
    isRemote: job.isRemote,
    remoteScope: job.remoteScope,
    location: job.location,
    title: job.title,
    description: job.descriptionSummary,
  });

  if (filter === "all_remote") return classified.isRemote;
  if (filter === "onsite") return !classified.isRemote || classified.remoteScope === "onsite";
  return classified.isRemote && classified.remoteScope === filter;
}

/**
 * Builds a SQLite / Cloudflare D1 WHERE predicate matching a canonical RemoteScopeFilter,
 * including compatibility with legacy stored `remote_scope` strings.
 */
export function buildRemoteScopeSqlCondition(filter: RemoteScopeFilter): string {
  const scopeExpr = "LOWER(COALESCE(j.remote_scope, ''))";
  const locExpr = "LOWER(COALESCE(j.location, ''))";
  const combinedExpr = `(${scopeExpr} || ' ' || ${locExpr} || ' ' || LOWER(COALESCE(j.title, '')))`;

  switch (filter) {
    case "all_remote":
      return `(j.is_remote = 1 OR ${combinedExpr} LIKE '%remote%' OR ${combinedExpr} LIKE '%hybrid%')`;
    case "onsite":
      return `(j.is_remote = 0 AND ${scopeExpr} != 'hybrid' AND ${combinedExpr} NOT LIKE '%hybrid%' AND ${combinedExpr} NOT LIKE '%remote%')`;
    case "hybrid":
      return `(${scopeExpr} = 'hybrid' OR ${combinedExpr} LIKE '%hybrid%' OR ${combinedExpr} LIKE '%remote-flexible%' OR ${combinedExpr} LIKE '%flexible office%')`;
    case "us_only":
      return `(j.is_remote = 1 AND (${scopeExpr} IN ('us_only', 'us-only', 'us_midwest', 'us-midwest') OR ${locExpr} LIKE '%remote (us)%' OR ${locExpr} LIKE '%remote - us%' OR ${locExpr} LIKE '%remote, united states%' OR ${locExpr} LIKE '%remote (united states)%' OR ${locExpr} LIKE '%united states (remote)%' OR ${locExpr} LIKE '%united states only%' OR ${locExpr} LIKE '%us only%' OR ${locExpr} LIKE '%us-only%' OR ${locExpr} LIKE '%us-based%' OR ${locExpr} LIKE '%anywhere, united states%' OR ${locExpr} LIKE '%remote within united states%' OR ${locExpr} LIKE '%usa only%' OR ${locExpr} LIKE '%50 states%'))`;
    case "americas":
      return `(j.is_remote = 1 AND (${scopeExpr} IN ('americas', 'north_america', 'latam', 'us_canada') OR ${combinedExpr} LIKE '%americas%' OR ${combinedExpr} LIKE '%north america%' OR ${combinedExpr} LIKE '%latam%' OR ${combinedExpr} LIKE '%latin america%' OR ${combinedExpr} LIKE '%us & canada%' OR ${combinedExpr} LIKE '%us/canada%'))`;
    case "emea_eu":
      return `(j.is_remote = 1 AND (${scopeExpr} IN ('emea', 'emea_eu', 'eu_only', 'europe') OR ${combinedExpr} LIKE '%emea%' OR ${combinedExpr} LIKE '%europe%' OR ${combinedExpr} LIKE '%eu only%' OR ${combinedExpr} LIKE '%uk & eu%'))`;
    case "apac":
      return `(j.is_remote = 1 AND (${scopeExpr} IN ('apac', 'apac_only', 'vietnam_only', 'asia') OR ${combinedExpr} LIKE '%apac%' OR ${combinedExpr} LIKE '%asia%' OR ${combinedExpr} LIKE '%vietnam%' OR ${combinedExpr} LIKE '%australia%' OR ${combinedExpr} LIKE '%singapore%' OR ${combinedExpr} LIKE '%japan%'))`;
    case "timezone_bound":
      return `(j.is_remote = 1 AND (${scopeExpr} IN ('timezone_bound', 'timezone') OR ${combinedExpr} LIKE '%timezone%' OR ${combinedExpr} LIKE '%time zone%' OR ${combinedExpr} LIKE '%utc+%' OR ${combinedExpr} LIKE '%utc-%' OR ${combinedExpr} LIKE '%us hours%'))`;
    case "worldwide":
      return `(j.is_remote = 1 AND ${scopeExpr} IN ('', 'worldwide', 'anywhere', 'global') AND ${locExpr} NOT LIKE '%remote (us)%' AND ${locExpr} NOT LIKE '%remote - us%' AND ${locExpr} NOT LIKE '%remote, united states%' AND ${locExpr} NOT LIKE '%remote (united states)%' AND ${locExpr} NOT LIKE '%united states (remote)%' AND ${locExpr} NOT LIKE '%united states only%' AND ${locExpr} NOT LIKE '%us only%' AND ${locExpr} NOT LIKE '%us-only%' AND ${locExpr} NOT LIKE '%us-based%' AND ${locExpr} NOT LIKE '%anywhere, united states%' AND ${locExpr} NOT LIKE '%remote within united states%' AND ${locExpr} NOT LIKE '%usa only%' AND ${combinedExpr} NOT LIKE '%hybrid%' AND ${combinedExpr} NOT LIKE '%americas%' AND ${combinedExpr} NOT LIKE '%north america%' AND ${combinedExpr} NOT LIKE '%latam%' AND ${combinedExpr} NOT LIKE '%emea%' AND ${combinedExpr} NOT LIKE '%europe%' AND ${combinedExpr} NOT LIKE '%apac%' AND ${combinedExpr} NOT LIKE '%vietnam%' AND ${combinedExpr} NOT LIKE '%timezone%' AND ${combinedExpr} NOT LIKE '%time zone%')`;
  }
}
