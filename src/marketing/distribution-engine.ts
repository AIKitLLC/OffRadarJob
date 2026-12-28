/**
 * Scripting-first deterministic marketing & distribution engine for OffRadarJob.
 *
 * Implements:
 * - CLEAN OPEN ROLE v1 quality scoreboard vs. Dec 4, 2026 baseline (KB 22 ds 1128).
 * - Strict direct-hire role filtering (status, verified links, dedup, non-job, SSRF, aggregator).
 * - Bounded SSRF-safe live HTTP apply-URL verifier (manual per-hop redirect guard).
 * - Ready-for-owner-GO DRAFT packs (3 LinkedIn hiring-list posts, 1 YouTube Shorts script,
 *   1 Developer/OSS/MCP launch pack) in Tony's short, simple English voice.
 * - Studio Checkpoint Contract JSON builder (AI Kit LLC Operating Doctrine v1.0 Section 9).
 *
 * Never posts externally, never spends money, never leaks PII or secrets.
 */

import { nonJobReason } from "../quality/non-job-rules.js";
import { validateApplyUrl } from "../services/apply-url-guard.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import type { Job } from "../types/domain.js";

export const BASELINE_2026_12_04 = {
  date: "2026-12-04",
  cleanPct: 47.3,
  duplicatePct: 17.2,
  nonJobPct: 6.5,
  unverified14dPct: 27.0,
  deadLinkPct: 6.8,
} as const;

export const TARGET_QUALITY_THRESHOLDS = {
  cleanPct: 70.0,
  duplicatePct: 3.0,
  nonJobPct: 1.0,
  unverified14dPct: 10.0,
  deadLinkPct: 1.0,
} as const;

export const THIRD_PARTY_DISCLAIMER =
  "These are openings at other employers, not AI Kit vacancies.";

const DAY_MS = 24 * 60 * 60 * 1000;
const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|gclid|fbclid|dclid|msclkid|mc_cid|mc_eid|yclid|twclid|_ga|_gl|igshid|ref|gh_src)$/i;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const TOMBSTONE_RE =
  /\b(job (?:is )?no longer available|position (?:has been )?filled|no longer accepting applications|this job has expired|role has been closed|posting not found|page not found|404 not found|sorry,\s*this job|job posting is closed)\b/i;
const TITLE_TOMBSTONE_RE =
  /\b(404|page not found|job not found|not found|error|expired|closed|no longer available)\b/i;
const BLOCKED_EXTRA_HOSTS = ["jobpostingtoday.com", "curriculo.me"] as const;
const NON_JOB_PATH_RE =
  /\/(side-projects|test[a-z0-9_-]*|blog|press|about|news)(?:\/|$)/i;
const REDIRECT_ERROR_QUERY_RE = /[?&]error=true(?:&|$)/i;

const TECH_ENG_TITLE_RE =
  /\b(software|systems?|backend|back-end|frontend|front-end|full[\s-]?stack|machine learning|ml|ai|data|devops|sre|site reliability|infrastructure|infra|platform|cloud|embedded|security|qa|quality assurance|test|mobile|ios|android|firmware|research|mlops|distributed|database|kernel|compiler|robotics|perception|network|automation|release|build)\b.*\b(engineer|developer|architect|sdet|intern(?:ship)?)\b|\b(software|systems?|backend|back-end|frontend|front-end|full[\s-]?stack|ml|ai|data|devops|sre|infrastructure|platform|cloud|embedded|security|qa|mobile|ios|android|firmware|research)\s+engineer\b/i;
const NON_TECH_TITLE_REJECT_RE =
  /\b(restaurant|retail|sales|account executive|regional sales|paralegal|legal|events?|accounting|accountant|operations supervisor|area manager|account manager|brand designer|graphic designer|paid growth|marketing|recruiter|talent|customer support|customer success|chef|barista|cashier|warehouse|driver|nurse|clinician)\b/i;

const WORLDWIDE_LOCATION_RE =
  /^(?:remote|worldwide|anywhere|global)(?:\s*[-–—(/].*)?$/i;
const WORLDWIDE_RESTRICTED_RE =
  /\b(San Francisco|New York|NYC|Seattle|Austin|Boston|Los Angeles|McLean|London|Berlin|Paris|Toronto|Vancouver|US\s*only|United States only|North America only)\b|Remote\s*\(\s*(?:US|USA|[A-Z]{2}|[^)]*,\s*[A-Z]{2})\s*\)/i;

const MIDWEST_CITY_STATE_RE =
  /\b(Chicago|Illinois|Columbus|Cleveland|Cincinnati|Ohio|Detroit|Ann Arbor|Grand Rapids|Michigan|Minneapolis|Saint Paul|St\.?\s*Paul|Minnesota|Madison|Milwaukee|Wisconsin|Indianapolis|Indiana|St\.?\s*Louis|Saint Louis|Kansas City|Missouri|Des Moines|Iowa|Wichita|Overland Park|Kansas|Omaha|Lincoln|Nebraska|Fargo|North Dakota|Sioux Falls|South Dakota)\b/i;
// Case-sensitive 2-letter US state codes so lowercase English "in" never false-matches Indiana.
const MIDWEST_STATE_CODE_RE = /\b(?:IL|OH|MI|MN|WI|IN|MO|IA|KS|NE|ND|SD)\b/;
const NON_MIDWEST_HUB_RE =
  /\b(San Francisco|California|New York|Seattle|Austin|Boston|Los Angeles|London|United Kingdom|Paris|Berlin|Toronto|Vancouver|Tokyo|Singapore|Bangalore|Bengaluru|Dublin|Sydney|Denver|Miami|Atlanta|San Diego|San Jose|Palo Alto|Mountain View|Menlo Park|Brooklyn)\b/i;
const NON_MIDWEST_STATE_CODE_RE = /\b(?:CA|NY|WA|TX|MA|UK|GB)\b/;

const NEW_GRAD_TITLE_RE =
  /\b(new grad|entry[\s-]?level|early[\s-]?career|junior|jr\.?|intern(?:ship)?|graduate|associate\s+(?:software|engineer|developer|data|ml|ai|qa|security))\b/i;
const SENIOR_OR_MGMT_TITLE_RE =
  /\b(senior|sr\.?|staff|principal|lead|director|vp|vice president|manager|head of)\b/i;

export interface QualityScoreboard {
  pullDate: string;
  totalJobs: number;
  cleanCount: number;
  cleanPct: number;
  duplicatePct: number;
  nonJobPct: number;
  unverified14dPct: number;
  deadLinkPct: number;
  deltaFromBaseline: {
    cleanPct: number;
    duplicatePct: number;
    nonJobPct: number;
    unverified14dPct: number;
    deadLinkPct: number;
  };
  csvRow: string;
}

export interface CleanRoleCandidate {
  id: string;
  title: string;
  companyId: string;
  companyName: string;
  location: string;
  isRemote: boolean;
  remoteScope: string;
  employmentType: string;
  seniorityLevel: string;
  techCategory: string;
  usRegion: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  applyTarget: string;
  lastVerifiedAt: number | null;
  skills: string[];
  summary: string | null;
}

export interface LiveVerificationResult {
  jobId: string;
  applyTarget: string;
  finalUrl: string | null;
  ok: boolean;
  httpStatus: number | null;
  reason: string;
  checkedAtUtc: string;
  redirects: number;
  pageTitle?: string | null;
  titleDriftWarning?: boolean;
}

export interface DistributionDraft {
  id: string;
  channel: "linkedin" | "youtube_shorts" | "show_hn" | "reddit" | "mcp_directory";
  cohort: string;
  title: string;
  body: string;
  ctaUrl: string;
  featuredJobIds: string[];
  status: "DRAFT_NEEDS_GO" | "SKIPPED_HONESTLY";
}

export interface WeightedCandidateScore {
  action: string;
  axis_scores: {
    l1_icp_fit: number;
    l1_customer_evidence: number;
    l1_market_intent: number;
    l2_qualified_acquisition: number;
    l2_channel_fit: number;
    l2_differentiation: number;
    l3_readiness: number;
    l3_reusability: number;
    l3_efficiency: number;
    l4_activation: number;
    l4_baseline_attribution: number;
    l5_trust: number;
  };
  weighted_score: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  evidence_refs: string[];
  hard_gates: {
    ownership_auth: "PASS" | "FAIL" | "BLOCKED";
    rights_privacy: "PASS" | "FAIL" | "BLOCKED";
    security_policy: "PASS" | "FAIL" | "BLOCKED";
    release_evidence: "PASS" | "FAIL" | "BLOCKED";
    no_regression: "PASS" | "FAIL" | "BLOCKED";
  };
}

export interface StudioCheckpoint {
  run_id: string;
  agent_role: string;
  org_id: string;
  project_id: string;
  work_item_id: string | null;
  timestamp_utc: string;
  objective: string;
  candidates: WeightedCandidateScore[];
  chosen_action: string;
  expected_outcome: string;
  execution_receipt: Record<string, unknown>;
  verification: {
    baseline: Record<string, unknown> | null;
    actual: Record<string, unknown> | null;
    tests: string[];
  };
  status: "DONE" | "IN_PROGRESS" | "WAITING" | "BLOCKED" | "NO_CHANGE";
  reflection: string;
  learning: string;
  next_action: string;
  owner: string;
  decision_needed: string | null;
}

const WEIGHTS: Readonly<Record<keyof WeightedCandidateScore["axis_scores"], number>> = {
  l1_icp_fit: 12,
  l1_customer_evidence: 10,
  l1_market_intent: 8,
  l2_qualified_acquisition: 12,
  l2_channel_fit: 8,
  l2_differentiation: 5,
  l3_readiness: 10,
  l3_reusability: 6,
  l3_efficiency: 4,
  l4_activation: 8,
  l4_baseline_attribution: 7,
  l5_trust: 10,
};

export function computeWeightedScore(scores: WeightedCandidateScore["axis_scores"]): number {
  let total = 0;
  for (const key of Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>) {
    const clamped = Math.max(0, Math.min(5, scores[key]));
    total += (WEIGHTS[key] * clamped) / 5;
  }
  return round1(total);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return round1((part / total) * 100);
}

function normalizeKey(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripTrackingParams(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  for (const key of [...parsed.searchParams.keys()]) {
    if (TRACKING_PARAM_RE.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

function canonicalApplyKey(rawUrl: string): string {
  try {
    const parsed = new URL(stripTrackingParams(rawUrl));
    const host = normalizeDomain(parsed.hostname);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${host}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function isDeadLinkStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").toLowerCase();
  return s === "invalid" || s === "dead" || s === "broken" || s === "not_found" || s === "gone";
}

function hasEmailProtection(url: string): boolean {
  return url.toLowerCase().includes("/cdn-cgi/l/email-protection");
}

function isBlockedExtraHostOrPath(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }
  const host = normalizeDomain(parsed.hostname);
  if (BLOCKED_EXTRA_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) {
    return true;
  }
  if (NON_JOB_PATH_RE.test(parsed.pathname)) {
    return true;
  }
  return false;
}

function isSafeDirectApplyUrl(rawUrl: string): boolean {
  if (!rawUrl || hasEmailProtection(rawUrl)) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (isIgnoredSourceDomain(parsed.hostname)) return false;
  const check = validateApplyUrl(rawUrl);
  return check.ok;
}

/** Returns true only for software/engineering/technical roles, rejecting non-tech noise. */
export function isTechEngineeringTitle(title: string): boolean {
  const t = title.trim();
  if (!t || NON_TECH_TITLE_REJECT_RE.test(t)) return false;
  return TECH_ENG_TITLE_RE.test(t);
}

/** Strict worldwide-remote engineering predicate (ignores noisy US city/state restrictions). */
export function isStrictWorldwideRemoteRole(role: CleanRoleCandidate): boolean {
  if (role.remoteScope !== "worldwide" || !role.isRemote) return false;
  if (!isTechEngineeringTitle(role.title)) return false;
  const loc = (role.location ?? "").trim();
  if (!WORLDWIDE_LOCATION_RE.test(loc)) return false;
  if (WORLDWIDE_RESTRICTED_RE.test(loc)) return false;
  return true;
}

/** Strict US-Midwest engineering predicate requiring explicit Midwest location text. */
export function isStrictMidwestTechRole(role: CleanRoleCandidate): boolean {
  if (!isTechEngineeringTitle(role.title)) return false;
  const loc = (role.location ?? "").trim();
  if (!loc) return false;
  const hasMidwest = MIDWEST_CITY_STATE_RE.test(loc) || MIDWEST_STATE_CODE_RE.test(loc);
  if (!hasMidwest) return false;
  if (NON_MIDWEST_HUB_RE.test(loc) || NON_MIDWEST_STATE_CODE_RE.test(loc)) return false;
  return true;
}

/** Strict new-grad/early-career engineering predicate (ignores noisy DB seniority tags). */
export function isStrictNewGradTechRole(role: CleanRoleCandidate): boolean {
  if (!isTechEngineeringTitle(role.title)) return false;
  const t = role.title.trim();
  if (SENIOR_OR_MGMT_TITLE_RE.test(t)) return false;
  return NEW_GRAD_TITLE_RE.test(t);
}

function stripEmailsAndHtml(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw
    .replace(/<[^>]*>/g, " ")
    .replace(EMAIL_RE, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;
  return clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
}

function formatDateYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatShortSalary(role: CleanRoleCandidate): string {
  if (!role.salaryMin && !role.salaryMax) return "pay not posted";
  const cur = role.salaryCurrency ?? "USD";
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const prefix = cur === "USD" ? "$" : `${cur} `;
  if (role.salaryMin && role.salaryMax) return `${prefix}${fmt(role.salaryMin)}-${prefix}${fmt(role.salaryMax)}`;
  if (role.salaryMin) return `${prefix}${fmt(role.salaryMin)}+`;
  return `up to ${prefix}${fmt(role.salaryMax ?? 0)}`;
}

/**
 * Evaluates CLEAN OPEN ROLE v1 metrics across a snapshot of jobs.
 */
export function computeQualityScoreboard(
  jobs: readonly Job[],
  nowMs: number = Date.now()
): QualityScoreboard {
  const pullDate = formatDateYmd(nowMs);
  const totalJobs = jobs.length;
  if (totalJobs === 0) {
    return {
      pullDate,
      totalJobs: 0,
      cleanCount: 0,
      cleanPct: 0,
      duplicatePct: 0,
      nonJobPct: 0,
      unverified14dPct: 0,
      deadLinkPct: 0,
      deltaFromBaseline: {
        cleanPct: round1(0 - BASELINE_2026_12_04.cleanPct),
        duplicatePct: round1(0 - BASELINE_2026_12_04.duplicatePct),
        nonJobPct: round1(0 - BASELINE_2026_12_04.nonJobPct),
        unverified14dPct: round1(0 - BASELINE_2026_12_04.unverified14dPct),
        deadLinkPct: round1(0 - BASELINE_2026_12_04.deadLinkPct),
      },
      csvRow: `${pullDate},0.0,0.0,0.0,0.0,0.0`,
    };
  }

  const seenTitleKeys = new Set<string>();
  const seenUrlKeys = new Set<string>();
  let deadCount = 0;
  let nonJobCount = 0;
  let duplicateCount = 0;
  let unverified14dCount = 0;
  let cleanCount = 0;

  const sorted = [...jobs].sort((a, b) => (a.firstSeenAt ?? 0) - (b.firstSeenAt ?? 0));

  for (const job of sorted) {
    const applyTarget = job.applyTarget ?? "";
    const isDead =
      isDeadLinkStatus(job.linkStatus) ||
      hasEmailProtection(applyTarget) ||
      (job.applyType === "url" && !isSafeDirectApplyUrl(applyTarget));

    if (isDead) {
      deadCount += 1;
      continue;
    }

    const reason = nonJobReason({
      title: job.title,
      department: job.department ?? null,
      applyTarget,
    });
    if (reason !== null) {
      nonJobCount += 1;
      continue;
    }

    const titleKey = `${job.companyId}|${normalizeKey(job.title)}|${normalizeKey(job.location)}`;
    const urlKey = canonicalApplyKey(applyTarget);
    const isDup =
      job.status === "duplicate" || seenTitleKeys.has(titleKey) || seenUrlKeys.has(urlKey);
    if (isDup) {
      duplicateCount += 1;
      continue;
    }
    seenTitleKeys.add(titleKey);
    seenUrlKeys.add(urlKey);

    const lastVerified = job.lastVerifiedAt ?? null;
    const isUnverified =
      !lastVerified || nowMs - lastVerified > 14 * DAY_MS || job.linkStatus !== "ok";
    if (isUnverified) {
      unverified14dCount += 1;
      continue;
    }

    if (job.status === "open") {
      cleanCount += 1;
    }
  }

  const cleanPct = pct(cleanCount, totalJobs);
  const duplicatePct = pct(duplicateCount, totalJobs);
  const nonJobPct = pct(nonJobCount, totalJobs);
  const unverified14dPct = pct(unverified14dCount, totalJobs);
  const deadLinkPct = pct(deadCount, totalJobs);

  return {
    pullDate,
    totalJobs,
    cleanCount,
    cleanPct,
    duplicatePct,
    nonJobPct,
    unverified14dPct,
    deadLinkPct,
    deltaFromBaseline: {
      cleanPct: round1(cleanPct - BASELINE_2026_12_04.cleanPct),
      duplicatePct: round1(duplicatePct - BASELINE_2026_12_04.duplicatePct),
      nonJobPct: round1(nonJobPct - BASELINE_2026_12_04.nonJobPct),
      unverified14dPct: round1(unverified14dPct - BASELINE_2026_12_04.unverified14dPct),
      deadLinkPct: round1(deadLinkPct - BASELINE_2026_12_04.deadLinkPct),
    },
    csvRow: `${pullDate},${cleanPct.toFixed(1)},${duplicatePct.toFixed(1)},${nonJobPct.toFixed(1)},${unverified14dPct.toFixed(1)},${deadLinkPct.toFixed(1)}`,
  };
}

export interface SelectCleanRolesOptions {
  requireRecentVerification?: boolean | undefined;
  maxPerCompany?: number | undefined;
  limit?: number | undefined;
  predicate?: ((role: CleanRoleCandidate) => boolean) | undefined;
  excludeJobIds?: ReadonlySet<string> | undefined;
  excludeCompanyIds?: ReadonlySet<string> | undefined;
}

/**
 * Selects deduplicated, direct-hire, SSRF-safe clean open roles for distribution drafts.
 */
export function selectCleanOpenRoles(
  jobs: readonly Job[],
  nowMs: number = Date.now(),
  opts: SelectCleanRolesOptions = {}
): CleanRoleCandidate[] {
  const requireRecent = opts.requireRecentVerification ?? false;
  const maxPerCompany = Math.max(1, opts.maxPerCompany ?? 1);
  const limit = Math.max(1, opts.limit ?? 50);

  const seenTitleKeys = new Set<string>();
  const seenUrlKeys = new Set<string>();
  const perCompanyCount = new Map<string, number>();

  const candidates: CleanRoleCandidate[] = [];

  const sorted = [...jobs].sort((a, b) => {
    const payA = a.salaryMin && a.salaryMin > 0 ? 1 : 0;
    const payB = b.salaryMin && b.salaryMin > 0 ? 1 : 0;
    if (payB !== payA) return payB - payA;
    const verA = a.lastVerifiedAt ?? a.lastSeenAt ?? 0;
    const verB = b.lastVerifiedAt ?? b.lastSeenAt ?? 0;
    if (verB !== verA) return verB - verA;
    return a.id.localeCompare(b.id);
  });

  for (const job of sorted) {
    if (job.status !== "open") continue;
    if (opts.excludeJobIds?.has(job.id)) continue;
    if (opts.excludeCompanyIds?.has(job.companyId)) continue;
    if (isDeadLinkStatus(job.linkStatus)) continue;
    const rawApply = (job.applyTarget ?? "").trim();
    if (!isSafeDirectApplyUrl(rawApply) || isBlockedExtraHostOrPath(rawApply)) continue;
    const reason = nonJobReason({
      title: job.title,
      department: job.department ?? null,
      applyTarget: rawApply,
    });
    if (reason !== null) continue;

    if (requireRecent) {
      const lastVer = job.lastVerifiedAt ?? null;
      if (!lastVer || nowMs - lastVer > 14 * DAY_MS) continue;
    }

    const cleanUrl = stripTrackingParams(rawApply);
    const titleKey = `${job.companyId}|${normalizeKey(job.title)}|${normalizeKey(job.location)}`;
    const urlKey = canonicalApplyKey(cleanUrl);
    if (seenTitleKeys.has(titleKey) || seenUrlKeys.has(urlKey)) continue;

    const classification = classifyRemoteWork({
      title: job.title,
      location: job.location ?? null,
      remoteScope: job.remoteScope ?? null,
      description: job.descriptionSummary ?? null,
      isRemote: job.isRemote,
    });

    const role: CleanRoleCandidate = {
      id: job.id,
      title: job.title.trim(),
      companyId: job.companyId,
      companyName: (job.companyName ?? job.companyId).trim(),
      location: (job.location ?? (classification.isRemote ? "Remote" : "United States")).trim(),
      isRemote: classification.isRemote,
      remoteScope: classification.remoteScope,
      employmentType: job.employmentType,
      seniorityLevel: job.seniorityLevel,
      techCategory: job.techCategory,
      usRegion: job.usRegion ?? (job.isMidwest ? "midwest" : classification.isRemote ? "remote" : "other"),
      salaryMin: job.salaryMin && job.salaryMin > 0 ? Math.round(job.salaryMin) : null,
      salaryMax: job.salaryMax && job.salaryMax > 0 ? Math.round(job.salaryMax) : null,
      salaryCurrency: job.salaryCurrency ?? (job.salaryMin ? "USD" : null),
      applyTarget: cleanUrl,
      lastVerifiedAt: job.lastVerifiedAt ?? null,
      skills: (job.skills ?? []).slice(0, 6),
      summary: stripEmailsAndHtml(job.descriptionSummary),
    };

    if (opts.predicate && !opts.predicate(role)) continue;

    const count = perCompanyCount.get(role.companyId) ?? 0;
    if (count >= maxPerCompany) continue;

    seenTitleKeys.add(titleKey);
    seenUrlKeys.add(urlKey);
    perCompanyCount.set(role.companyId, count + 1);
    candidates.push(role);
    if (candidates.length >= limit) break;
  }

  return candidates;
}

export interface VerifyUrlsOptions {
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  maxRedirects?: number | undefined;
  maxBodyBytes?: number | undefined;
  nowMs?: number | undefined;
}

const TITLE_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "job", "jobs", "apply", "application",
  "careers", "career", "remote", "inc", "llc", "ltd", "corp", "com", "org",
  "role", "position", "opening", "open", "team", "hiring", "work", "new",
]);

/**
 * Removes quoted JSON i18n dictionary entries like `"Page Not Found":""` so
 * SSR translation bundles do not trigger false tombstone rejections.
 */
export function stripJsonI18nStubs(text: string): string {
  return text.replace(
    /"[^"\n]{0,60}(?:not[\s_-]*found|404|expired|closed|no[\s_-]*longer)[^"\n]{0,60}"\s*:\s*"[^"\n]{0,120}"/gi,
    " "
  );
}

/**
 * Detects severe mismatch between an expected job title and the live HTML <title>,
 * surfacing reused URLs or generic portal redirects without failing valid ATS pages.
 */
export function hasSevereTitleDrift(expectedTitle: string, pageTitle: string): boolean {
  const tokenize = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9+#]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !TITLE_STOPWORDS.has(t));

  const expectedTokens = Array.from(new Set(tokenize(expectedTitle)));
  if (expectedTokens.length < 2) return false;
  const pageTokenSet = new Set(tokenize(pageTitle));
  if (pageTokenSet.size === 0) return true;
  return !expectedTokens.some((tok) => pageTokenSet.has(tok));
}

/**
 * Verifies featured apply URLs live using manual per-hop redirect SSRF validation.
 * Only marks ok=true on HTTP 200 with non-empty, non-tombstone body content.
 */
export async function verifyApplyUrlsLive(
  candidates: readonly Pick<CleanRoleCandidate, "id" | "applyTarget" | "title">[] | readonly Pick<CleanRoleCandidate, "id" | "applyTarget">[],
  opts: VerifyUrlsOptions = {}
): Promise<LiveVerificationResult[]> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1_000, Math.min(opts.timeoutMs ?? 6_000, 15_000));
  const maxRedirects = Math.max(0, Math.min(opts.maxRedirects ?? 3, 5));
  const maxBodyBytes = Math.max(4_096, Math.min(opts.maxBodyBytes ?? 262_144, 524_288));
  const checkedAtUtc = new Date(opts.nowMs ?? Date.now()).toISOString();

  const results: LiveVerificationResult[] = [];

  for (const candidate of candidates) {
    let currentUrl = candidate.applyTarget;
    let redirects = 0;
    let finalResult: LiveVerificationResult | null = null;

    while (!finalResult) {
      if (!isSafeDirectApplyUrl(currentUrl)) {
        finalResult = {
          jobId: candidate.id,
          applyTarget: candidate.applyTarget,
          finalUrl: currentUrl,
          ok: false,
          httpStatus: null,
          reason: "blocked_ssrf_or_policy",
          checkedAtUtc,
          redirects,
        };
        break;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchFn(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": "OffRadarJob-LinkVerifier/1.0 (+https://jobs.ai-kit.net)",
            Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.1",
          },
        });

        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location || redirects >= maxRedirects) {
            finalResult = {
              jobId: candidate.id,
              applyTarget: candidate.applyTarget,
              finalUrl: currentUrl,
              ok: false,
              httpStatus: res.status,
              reason: redirects >= maxRedirects ? "too_many_redirects" : "redirect_without_location",
              checkedAtUtc,
              redirects,
            };
            break;
          }
          const nextUrl = new URL(location, currentUrl).toString();
          if (REDIRECT_ERROR_QUERY_RE.test(nextUrl)) {
            finalResult = {
              jobId: candidate.id,
              applyTarget: candidate.applyTarget,
              finalUrl: nextUrl,
              ok: false,
              httpStatus: res.status,
              reason: "redirect_error_page",
              checkedAtUtc,
              redirects: redirects + 1,
            };
            break;
          }
          currentUrl = nextUrl;
          redirects += 1;
          continue;
        }

        if (res.status !== 200) {
          finalResult = {
            jobId: candidate.id,
            applyTarget: candidate.applyTarget,
            finalUrl: currentUrl,
            ok: false,
            httpStatus: res.status,
            reason: `http_${res.status}`,
            checkedAtUtc,
            redirects,
          };
          break;
        }

        const rawBody = (await res.text()).slice(0, maxBodyBytes);
        const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch?.[1]
          ? titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 140)
          : null;
        if (pageTitle && TITLE_TOMBSTONE_RE.test(pageTitle)) {
          finalResult = {
            jobId: candidate.id,
            applyTarget: candidate.applyTarget,
            finalUrl: currentUrl,
            ok: false,
            httpStatus: 200,
            reason: "closed_tombstone_detected",
            checkedAtUtc,
            redirects,
            pageTitle,
          };
          break;
        }

        const textOnly = rawBody.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ");
        if (textOnly.trim().length < 40) {
          finalResult = {
            jobId: candidate.id,
            applyTarget: candidate.applyTarget,
            finalUrl: currentUrl,
            ok: false,
            httpStatus: 200,
            reason: "empty_body",
            checkedAtUtc,
            redirects,
            pageTitle,
          };
          break;
        }

        const tombstoneScanText = stripJsonI18nStubs(textOnly);
        if (TOMBSTONE_RE.test(tombstoneScanText)) {
          finalResult = {
            jobId: candidate.id,
            applyTarget: candidate.applyTarget,
            finalUrl: currentUrl,
            ok: false,
            httpStatus: 200,
            reason: "closed_tombstone_detected",
            checkedAtUtc,
            redirects,
            pageTitle,
          };
          break;
        }

        const expectedTitle = "title" in candidate && typeof candidate.title === "string"
          ? candidate.title
          : null;
        const titleDriftWarning =
          expectedTitle && pageTitle ? hasSevereTitleDrift(expectedTitle, pageTitle) : false;

        finalResult = {
          jobId: candidate.id,
          applyTarget: candidate.applyTarget,
          finalUrl: currentUrl,
          ok: true,
          httpStatus: 200,
          reason: "verified_open_200",
          checkedAtUtc,
          redirects,
          pageTitle,
          ...(titleDriftWarning ? { titleDriftWarning: true } : {}),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.name || err.message : "fetch_error";
        finalResult = {
          jobId: candidate.id,
          applyTarget: candidate.applyTarget,
          finalUrl: currentUrl,
          ok: false,
          httpStatus: null,
          reason: msg === "AbortError" ? "timeout" : `error:${msg.slice(0, 40)}`,
          checkedAtUtc,
          redirects,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    results.push(finalResult);
  }

  return results;
}

export interface GenerateDistributionBatchInput {
  worldwideRoles: readonly CleanRoleCandidate[];
  midwestRoles: readonly CleanRoleCandidate[];
  newGradRoles: readonly CleanRoleCandidate[];
  verifiedDateYmd: string;
  offlineCompaniesCount?: number | undefined;
  offlineJobsCount?: number | undefined;
  baseUrl?: string | undefined;
}

function formatRoleLine(role: CleanRoleCandidate): string {
  const pay = formatShortSalary(role);
  const meta = [role.location, pay].filter(Boolean).join(" | ");
  return `- ${role.companyName} | ${role.title} | ${meta}\n  Apply: ${role.applyTarget}`;
}

/**
 * Generates DRAFTS ONLY in Tony's short, simple English voice.
 * Never makes headcount-growth claims; always includes the third-party disclaimer & check date.
 */
export function generateDistributionBatch(
  input: GenerateDistributionBatchInput
): DistributionDraft[] {
  const base = (input.baseUrl ?? "https://jobs.ai-kit.net").replace(/\/+$/, "");
  const offlineCo = (input.offlineCompaniesCount ?? 1827).toLocaleString("en-US");
  const offlineJobs = (input.offlineJobsCount ?? 1495).toLocaleString("en-US");
  const d = input.verifiedDateYmd;

  const ww = input.worldwideRoles.slice(0, 5);
  const mw = input.midwestRoles.slice(0, 5);
  const ng = input.newGradRoles.slice(0, 5);

  const drafts: DistributionDraft[] = [
    {
      id: `li-worldwide-${d}`,
      channel: "linkedin",
      cohort: "worldwide-remote",
      title: `Worldwide Remote Tech Roles (checked ${d})`,
      ctaUrl: `${base}/lists/worldwide-remote`,
      featuredJobIds: ww.map((r) => r.id),
      status: ww.length > 0 ? "DRAFT_NEEDS_GO" : "SKIPPED_HONESTLY",
      body: ww.length > 0
        ? [
            `Here are ${ww.length} direct-hire worldwide remote tech roles with live apply links:`,
            "",
            ...ww.map(formatRoleLine),
            "",
            `${THIRD_PARTY_DISCLAIMER} Apply pages checked ${d}.`,
            `Full list + RSS: ${base}/lists/worldwide-remote`,
          ].join("\n")
        : `No verified worldwide remote roles passed live HTTP 200 checks on ${d}. Skipping post.`,
    },
    {
      id: `li-midwest-${d}`,
      channel: "linkedin",
      cohort: "midwest-gems",
      title: `US-Midwest Direct-Hire Tech Roles (checked ${d})`,
      ctaUrl: `${base}/lists/midwest-gems`,
      featuredJobIds: mw.map((r) => r.id),
      status: mw.length > 0 ? "DRAFT_NEEDS_GO" : "SKIPPED_HONESTLY",
      body: mw.length > 0
        ? [
            `${mw.length} direct-hire tech roles at US-Midwest teams:`,
            "",
            ...mw.map(formatRoleLine),
            "",
            `${THIRD_PARTY_DISCLAIMER} Apply pages checked ${d}.`,
            `Full list + RSS: ${base}/lists/midwest-gems`,
          ].join("\n")
        : `No verified Midwest roles passed live HTTP 200 checks on ${d}. Skipping post.`,
    },
    {
      id: `li-newgrad-${d}`,
      channel: "linkedin",
      cohort: "new-grad-off-radar",
      title: `New Grad & Early-Career Direct ATS Roles (checked ${d})`,
      ctaUrl: `${base}/lists/new-grad-off-radar`,
      featuredJobIds: ng.map((r) => r.id),
      status: ng.length > 0 ? "DRAFT_NEEDS_GO" : "SKIPPED_HONESTLY",
      body: ng.length > 0
        ? [
            `${ng.length} new grad and early-career roles with direct employer apply links:`,
            "",
            ...ng.map(formatRoleLine),
            "",
            `${THIRD_PARTY_DISCLAIMER} Apply pages checked ${d}.`,
            `Full list + RSS: ${base}/lists/new-grad-off-radar`,
          ].join("\n")
        : `No verified new grad roles passed live HTTP 200 checks on ${d}. Skipping post.`,
    },
    {
      id: `yt-short-open-mcp-${d}`,
      channel: "youtube_shorts",
      cohort: "all-remote",
      title: "Find Direct-Hire Remote Tech Jobs (Free, No Login, Open Data)",
      ctaUrl: `${base}/lists/worldwide-remote`,
      featuredJobIds: ww.slice(0, 3).map((r) => r.id),
      status: "DRAFT_NEEDS_GO",
      body: [
        "Title: Skip Ghost Jobs — Free Direct-Hire Remote Tech Job Board + Open MCP",
        "Duration: 40-45 seconds (vertical 9:16)",
        "",
        "[0-4s HOOK] Screen: scrolling noisy aggregator -> switch to jobs.ai-kit.net",
        "Voice: Tired of dead links and recruiter spam when hunting remote tech jobs?",
        "",
        "[4-18s BEAT 1] Screen: click Worldwide Remote filter + show live direct ATS apply button",
        "Voice: OffRadarJob pulls direct employer career pages only. Filter worldwide, US remote, hybrid, or contract. Zero ads, zero login to search.",
        "",
        "[18-32s BEAT 2] Screen: terminal running `npm run mcp:offline -- --info`",
        `Voice: Even better — it ships an open GitHub dataset with ${offlineCo} companies and ${offlineJobs} jobs, plus a free MCP server your AI agent can query with no API key.`,
        "",
        "[32-42s CTA] Screen: jobs.ai-kit.net/lists/worldwide-remote + RSS icon",
        "Voice: Bookmark the worldwide remote list or grab the RSS feed in the description.",
        "",
        `Description: Free direct-hire remote tech jobs and open data (CC0/MIT). Browse worldwide remote roles: ${base}/lists/worldwide-remote | Open Data & GitHub: https://github.com/AIKitLLC/OffRadarJob`,
        "Tags: remote jobs, software engineer jobs, mcp, open data, tech careers, ai agents",
      ].join("\n"),
    },
    {
      id: `oss-mcp-launch-${d}`,
      channel: "show_hn",
      cohort: "developer-oss-mcp",
      title: `Show HN: OffRadarJob – Open CC0/MIT remote job dataset + no-login MCP on WASM SQLite`,
      ctaUrl: "https://github.com/AIKitLLC/OffRadarJob",
      featuredJobIds: [],
      status: "DRAFT_NEEDS_GO",
      body: [
        `Title: Show HN: OffRadarJob – Open job dataset (${offlineCo} companies, ${offlineJobs} jobs) + no-login MCP`,
        "",
        "I built OffRadarJob to skip aggregator spam and give developers both a clean direct-hire job board and an open, agent-ready dataset.",
        "",
        "What is free and open with no login:",
        `- Live site: ${base} (Midwest + all remote scopes: worldwide, US-only, Americas, EMEA, APAC, hybrid, contract)`,
        `- No-login MCP 2026-07-28 endpoint: POST ${base}/mcp (public read-only tools work without a bearer token)`,
        `- 100% offline local stdio MCP: \`npm run mcp:offline\` loads ${offlineCo} companies and ${offlineJobs} jobs into a vendored rul-sqlite v0.3.0 WASM engine`,
        "- Open dataset on GitHub (permissive CC0-1.0 / MIT only, SHA-256 manifest, zero personal emails or tracking params): https://github.com/AIKitLLC/OffRadarJob/tree/main/data/lists",
        "- 1-click GitHub Issue Forms + PR JSON validator so anyone can add verified direct-hire roles or permissive job repos",
        "",
        "Feedback welcome on data quality, remote-scope classification, and MCP ergonomics.",
        `${THIRD_PARTY_DISCLAIMER}`,
      ].join("\n"),
    },
  ];

  return drafts;
}

export function buildStudioCheckpoint(input: StudioCheckpoint): StudioCheckpoint {
  return input;
}
