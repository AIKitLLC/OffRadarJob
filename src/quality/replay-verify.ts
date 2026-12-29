/**
 * CI-only live ATS apply-URL & title-drift replay-verify gate (#129).
 *
 * Implements explicit promotion semantics:
 *   candidate -> replayVerify -> promote | reject | hold_drift | hold_unverified
 *
 * Reuses existing SSRF/redirect guards (`validateApplyUrl`, `fetchValidatedApplyUrl`)
 * and deterministic non-job checks (`nonJobReason`).
 *
 * Strictly zero fabrication & zero anti-bot bypass:
 * - HTTP 403 / 429 / 401 / 999 -> RATE_LIMITED / hold_unverified
 * - Challenge pages / missing metadata -> UNATTESTED / hold_unverified
 * - Network error / timeout / 5xx -> UNKNOWN / hold_unverified
 * - Never mutates remote D1 and never runs inside rul-sqlite-wasm.
 */

import { nonJobReason } from "./non-job-rules.js";
import { validateApplyUrl } from "../services/apply-url-guard.js";
import {
  fetchValidatedApplyUrl,
  MAX_APPLY_REDIRECTS,
  type FetchLike,
} from "../services/guarded-apply-fetch.js";

export type ReplayStatus =
  | "PASS"
  | "FAIL"
  | "RATE_LIMITED"
  | "UNATTESTED"
  | "UNKNOWN";

export type ReplayDecision =
  | "promote"
  | "reject"
  | "hold_drift"
  | "hold_unverified";

export interface ReplayCandidate {
  id: string;
  title: string;
  companyName?: string | null | undefined;
  companyDomain?: string | null | undefined;
  applyTarget: string;
}

export interface ReplayVerifyOptions {
  fetchImpl: FetchLike;
  timeoutMs?: number | undefined;
  maxBodyBytes?: number | undefined;
  maxRedirects?: number | undefined;
}

export interface ReplayVerifyResult {
  id: string;
  applyTarget: string;
  finalUrl: string | null;
  status: ReplayStatus;
  decision: ReplayDecision;
  httpStatus: number | null;
  pageTitle: string | null;
  reason: string;
  subrequests: number;
}

export interface ReplayBatchSummary {
  total: number;
  promoted: number;
  rejected: number;
  holdDrift: number;
  rateLimited: number;
  unattested: number;
  unknown: number;
  results: ReplayVerifyResult[];
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const TOMBSTONE_PHRASES = [
  "404",
  "page not found",
  "job not found",
  "job closed",
  "this job is closed",
  "this job has closed",
  "position has been filled",
  "position is no longer available",
  "job is no longer available",
  "no longer accepting applications",
  "posting has expired",
  "this job posting is no longer",
  "role has been filled",
  "we couldn't find that job",
  "we could not find that job",
];

const CHALLENGE_TITLE_MARKERS = [
  "just a moment",
  "attention required",
  "access denied",
  "verify you are human",
  "security check",
  "checking your browser",
];

const STOP_WORDS = new Set([
  "a", "an", "and", "at", "by", "for", "from", "in", "into", "is", "of", "on", "or",
  "the", "to", "with", "job", "jobs", "career", "careers", "apply", "application",
  "open", "role", "roles", "position", "positions", "hiring", "greenhouse", "lever",
  "ashby", "workable", "rippling", "smartrecruiters", "workday", "bamboohr", "remote",
  "full", "time", "part", "inc", "llc", "corp", "com",
]);

function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

function isGenericOrRootPath(raw: string): boolean {
  try {
    const pathname = new URL(raw).pathname;
    return /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:careers?|jobs|open-positions|openings)?\/?$/i.test(pathname);
  } catch {
    return false;
  }
}

async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let received = 0;
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      received += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return text;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagText(html: string, tagName: "title" | "h1"): string | null {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = html.match(re);
  if (!match?.[1]) return null;
  const stripped = match[1].replace(/<[^>]+>/g, " ");
  const decoded = decodeHtmlEntities(stripped);
  return decoded.length > 0 ? decoded.slice(0, 240) : null;
}

function significantTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2) continue;
    if (STOP_WORDS.has(raw)) continue;
    tokens.add(raw);
  }
  return tokens;
}

function hasChallengeMarker(res: Response, pageTitle: string | null): boolean {
  const mitigated = res.headers.get("cf-mitigated")?.toLowerCase() ?? "";
  if (mitigated.includes("challenge")) return true;
  if (pageTitle) {
    const lower = pageTitle.toLowerCase();
    if (CHALLENGE_TITLE_MARKERS.some((m) => lower.includes(m))) return true;
  }
  return false;
}

function detectTombstone(pageTitle: string | null, heading: string | null, bodyText: string): string | null {
  const titleAndHeading = `${pageTitle ?? ""} ${heading ?? ""}`.toLowerCase();
  for (const phrase of TOMBSTONE_PHRASES) {
    if (phrase === "404") {
      if (/\b404\b/.test(titleAndHeading)) return "title_404_tombstone";
      continue;
    }
    if (titleAndHeading.includes(phrase)) return `tombstone:${phrase}`;
  }
  const lowerBody = bodyText.toLowerCase();
  for (const phrase of TOMBSTONE_PHRASES) {
    if (phrase === "404") continue;
    if (lowerBody.includes(phrase)) return `body_closed:${phrase}`;
  }
  return null;
}

export function detectTitleDrift(
  candidateTitle: string,
  companyName: string | null | undefined,
  pageTitle: string | null,
  heading: string | null
): { drifted: boolean; reason: string } {
  const expectedTokens = significantTokens(candidateTitle);
  if (expectedTokens.size === 0) {
    return { drifted: false, reason: "no_expected_tokens" };
  }
  const observedRaw = [pageTitle, heading].filter((v): v is string => Boolean(v && v.trim())).join(" ");
  if (!observedRaw) {
    return { drifted: false, reason: "no_page_title" };
  }
  const observedTokens = significantTokens(observedRaw);
  const companyTokens = companyName ? significantTokens(companyName) : new Set<string>();
  for (const ct of companyTokens) {
    observedTokens.delete(ct);
  }
  for (const tok of expectedTokens) {
    if (observedTokens.has(tok)) {
      return { drifted: false, reason: "title_token_match" };
    }
  }
  return { drifted: true, reason: "title_drift" };
}

export async function replayVerifyCandidate(
  candidate: ReplayCandidate,
  opts: ReplayVerifyOptions
): Promise<ReplayVerifyResult> {
  const baseUrl = candidate.applyTarget.trim();
  const baseResult: Omit<ReplayVerifyResult, "status" | "decision" | "reason"> = {
    id: candidate.id,
    applyTarget: baseUrl,
    finalUrl: null,
    httpStatus: null,
    pageTitle: null,
    subrequests: 0,
  };

  // 1) Pre-flight HTTPS-only + SSRF + static policy checks (zero outbound calls on failure)
  if (!isHttpsUrl(baseUrl)) {
    return {
      ...baseResult,
      status: "FAIL",
      decision: "reject",
      reason: "non_https_url",
    };
  }

  const staticCheck = validateApplyUrl(baseUrl);
  if (!staticCheck.ok) {
    return {
      ...baseResult,
      status: "FAIL",
      decision: "reject",
      reason: staticCheck.reason ?? "invalid_url",
    };
  }

  const nonJob = nonJobReason({
    title: candidate.title,
    applyTarget: baseUrl,
    companyName: candidate.companyName ?? undefined,
    companyDomain: candidate.companyDomain ?? undefined,
  });
  if (nonJob) {
    return {
      ...baseResult,
      status: "FAIL",
      decision: "reject",
      reason: `non_job:${nonJob}`,
    };
  }

  // 2) Guarded fetch with manual redirect hop validation and loop detection
  const fetched = await fetchValidatedApplyUrl(baseUrl, opts.fetchImpl, "GET", {
    timeoutMs: opts.timeoutMs ?? 8_000,
    maxRedirects: opts.maxRedirects ?? MAX_APPLY_REDIRECTS,
  });

  if (fetched.outcome === "rejected") {
    return {
      ...baseResult,
      finalUrl: fetched.finalUrl,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "reject",
      reason: fetched.reason,
    };
  }
  if (fetched.outcome === "budget") {
    return {
      ...baseResult,
      finalUrl: fetched.finalUrl,
      subrequests: fetched.subrequests,
      status: "UNATTESTED",
      decision: "hold_unverified",
      reason: "subrequest_budget_exhausted",
    };
  }
  if (fetched.outcome === "network") {
    return {
      ...baseResult,
      finalUrl: fetched.finalUrl,
      subrequests: fetched.subrequests,
      status: "UNKNOWN",
      decision: "hold_unverified",
      reason: "network_or_redirect_loop",
    };
  }

  const res = fetched.response;
  const finalUrl = res.url || fetched.finalUrl || baseUrl;
  const httpStatus = res.status;

  if (!isHttpsUrl(finalUrl)) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "reject",
      reason: "redirected_to_non_https",
    };
  }

  // 3) Reject dangling redirects (e.g. 307 without Location header)
  if (REDIRECT_STATUSES.has(httpStatus)) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "reject",
      reason: `redirect_without_location_${httpStatus}`,
    };
  }

  // 4) Rate-limit / auth-gate / bot-block: honest RATE_LIMITED, never promoted & never deleted
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429 || httpStatus === 999) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      subrequests: fetched.subrequests,
      status: "RATE_LIMITED",
      decision: "hold_unverified",
      reason: `http_${httpStatus}`,
    };
  }

  // 5) Hard dead statuses
  if (httpStatus === 404 || httpStatus === 410 || (httpStatus >= 400 && httpStatus < 500)) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "reject",
      reason: `http_${httpStatus}`,
    };
  }

  // 6) Server errors / non-200
  if (httpStatus >= 500 || httpStatus !== 200) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      subrequests: fetched.subrequests,
      status: "UNKNOWN",
      decision: "hold_unverified",
      reason: `http_${httpStatus}`,
    };
  }

  // 7) Validate redirected final URL against error params / generic careers landings
  if (finalUrl !== baseUrl) {
    const finalVerdict = validateApplyUrl(finalUrl);
    if (!finalVerdict.ok) {
      if (finalVerdict.reason === "generic_careers_page") {
        return {
          ...baseResult,
          finalUrl,
          httpStatus,
          subrequests: fetched.subrequests,
          status: "FAIL",
          decision: "hold_drift",
          reason: "single_page_landing_drift",
        };
      }
      return {
        ...baseResult,
        finalUrl,
        httpStatus,
        subrequests: fetched.subrequests,
        status: "FAIL",
        decision: "reject",
        reason: finalVerdict.reason ?? "invalid_final_url",
      };
    }
  }

  // 8) Bounded HTML inspection for challenges, tombstones, and title/landing drift
  const rawHtml = await readCappedText(res, opts.maxBodyBytes ?? 64 * 1024);
  const pageTitle = extractTagText(rawHtml, "title");
  const heading = extractTagText(rawHtml, "h1");

  if (hasChallengeMarker(res, pageTitle)) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      pageTitle,
      subrequests: fetched.subrequests,
      status: "UNATTESTED",
      decision: "hold_unverified",
      reason: "anti_bot_challenge",
    };
  }

  const bodyText = rawHtml.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  const tombstone = detectTombstone(pageTitle, heading, bodyText);
  if (tombstone) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      pageTitle,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "reject",
      reason: tombstone,
    };
  }

  const drift = detectTitleDrift(candidate.title, candidate.companyName, pageTitle, heading);
  if (drift.drifted) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      pageTitle,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "hold_drift",
      reason: isGenericOrRootPath(finalUrl) ? "single_page_landing_drift" : drift.reason,
    };
  }

  if (isGenericOrRootPath(finalUrl) && !isGenericOrRootPath(baseUrl)) {
    return {
      ...baseResult,
      finalUrl,
      httpStatus,
      pageTitle,
      subrequests: fetched.subrequests,
      status: "FAIL",
      decision: "hold_drift",
      reason: "redirected_to_root_landing",
    };
  }

  return {
    ...baseResult,
    finalUrl,
    httpStatus,
    pageTitle,
    subrequests: fetched.subrequests,
    status: "PASS",
    decision: "promote",
    reason: "verified_open_posting",
  };
}

export async function runReplayVerifyBatch(
  candidates: readonly ReplayCandidate[],
  opts: ReplayVerifyOptions
): Promise<ReplayBatchSummary> {
  const summary: ReplayBatchSummary = {
    total: candidates.length,
    promoted: 0,
    rejected: 0,
    holdDrift: 0,
    rateLimited: 0,
    unattested: 0,
    unknown: 0,
    results: [],
  };

  for (const candidate of candidates) {
    const res = await replayVerifyCandidate(candidate, opts);
    summary.results.push(res);
    if (res.decision === "promote") summary.promoted += 1;
    else if (res.decision === "reject") summary.rejected += 1;
    else if (res.decision === "hold_drift") summary.holdDrift += 1;
    else if (res.status === "RATE_LIMITED") summary.rateLimited += 1;
    else if (res.status === "UNATTESTED") summary.unattested += 1;
    else summary.unknown += 1;
  }

  return summary;
}
