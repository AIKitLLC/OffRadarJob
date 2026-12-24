/**
 * Pure deterministic Weekly Digest generator (Issue #38).
 *
 * Produces LinkedIn Markdown, Telegram HTML (strictly escaped), Telegram
 * Markdown, and a structured hiring insight summary backed by rul-sqlite
 * market analytics when provided.
 *
 * Security & quality invariants:
 * - Only includes jobs with status === "open", non-broken linkStatus,
 *   non-aggregator domains, and passing decideJobQuality (ADR 0002).
 * - Caps roles per company (<= 2) so no single employer dominates.
 * - Zero user-identifiable data and zero personal email addresses.
 * - Handles empty windows gracefully without throwing or fabricating items.
 */

import type { Company, Job } from "../types/domain.js";
import type { MarketAnalyticsResult } from "../analytics/rul-job-analytics.js";
import { decideJobQuality } from "../quality/decide-job-quality.js";
import { isRoleBasedEmail } from "../quality/role-based-email.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { classifyRemoteWork, matchesRemoteScopeFilter, isValidRemoteScopeFilter } from "../utils/remote-classifier.js";

export const DEFAULT_DIGEST_DAYS = 7;
export const MIN_DIGEST_DAYS = 1;
export const MAX_DIGEST_DAYS = 30;
export const DEFAULT_DIGEST_LIMIT = 10;
export const MIN_DIGEST_LIMIT = 5;
export const MAX_DIGEST_LIMIT = 15;
export const MAX_ROLES_PER_COMPANY = 2;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const INVALID_LINK_STATUSES: ReadonlySet<string> = new Set([
  "invalid",
  "dead",
  "broken",
]);
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;
const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|gclid|fbclid|dclid|msclkid|mc_cid|mc_eid|yclid|twclid|_ga|_gl|igshid|gh_src)$/i;

export interface WeeklyDigestInput {
  jobs: readonly Job[];
  companiesMap?: ReadonlyMap<string, Company> | undefined;
  curatedListCounts?: Readonly<Record<string, number>> | undefined;
  analytics?: MarketAnalyticsResult | undefined;
  days?: number | undefined;
  limit?: number | undefined;
  nowMs?: number | undefined;
  baseUrl?: string | undefined;
  region?: string | undefined;
  remoteScope?: string | undefined;
}

export interface WeeklyDigestHighlight {
  id: string;
  title: string;
  companyName: string;
  companyId: string;
  locationLabel: string;
  remoteScope: string;
  employmentType: string;
  salaryLabel: string;
  usRegion: string;
  applyType: string;
  applyTarget: string | null;
  skills: string[];
  qualityScore: number;
  discoveredAt: string;
  isNewMidwest: boolean;
  isWorldwideRemote: boolean;
}

export interface WeeklyDigestHiringInsight {
  totalAnalyzed: number;
  qualifiedCount: number;
  selectedCount: number;
  disclosedSalaryCount: number;
  averageDisclosedSalaryUsd: number;
  remoteCount: number;
  topRegions: Array<{ key: string; count: number }>;
  topCategories: Array<{ key: string; count: number }>;
  topRemoteScopes: Array<{ key: string; count: number }>;
  topSkills: Array<{ skill: string; count: number }>;
  curatedListCounts: Record<string, number>;
  analyticsEngine: string;
  summaryLine: string;
}

export interface WeeklyDigestResult {
  windowDays: number;
  generatedAt: string;
  totalQualified: number;
  selectedCount: number;
  highlights: WeeklyDigestHighlight[];
  linkedinMarkdown: string;
  telegramHtml: string;
  telegramMarkdown: string;
  hiringInsight: WeeklyDigestHiringInsight;
}

interface RankedCandidate {
  job: Job;
  companyName: string;
  usRegion: string;
  remoteScope: string;
  isRemote: boolean;
  action: "keep" | "enrich";
  qualityScore: number;
  salaryRank: number;
  applyTarget: string | null;
}

export function clampDigestDays(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_DIGEST_DAYS;
  return Math.min(MAX_DIGEST_DAYS, Math.max(MIN_DIGEST_DAYS, Math.round(raw)));
}

export function clampDigestLimit(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_DIGEST_LIMIT;
  return Math.min(MAX_DIGEST_LIMIT, Math.max(MIN_DIGEST_LIMIT, Math.round(raw)));
}

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeTelegramMarkdown(text: string): string {
  return text.replace(/([_*[\]()~`>#+\-=|{}.!\\])/g, "\\$1");
}

function escapeLinkedinText(text: string): string {
  return text
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/([[\]()])/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function scrubPersonalPii(text: string): string {
  const withoutPersonalEmail = text.replace(EMAIL_RE, (match) => {
    const lower = match.toLowerCase();
    return isRoleBasedEmail(lower) ? lower : "";
  });
  return withoutPersonalEmail
    .replace(PHONE_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function sanitizeSafePublicUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    if (TRACKING_PARAM_RE.test(key)) keysToDelete.push(key);
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }
  return parsed.toString();
}

function sanitizeApplyTarget(job: Job): string | null {
  const raw = (job.applyTarget ?? "").trim();
  if (!raw) return null;
  if (job.applyType === "email") {
    const cleaned = raw.replace(/^mailto:/i, "").split("?")[0]?.trim().toLowerCase() ?? "";
    if (!cleaned || !isRoleBasedEmail(cleaned)) return null;
    return cleaned;
  }
  if (job.applyType === "url" || job.applyType === "form") {
    return sanitizeSafePublicUrl(raw);
  }
  return null;
}

function isAggregatorJob(job: Job, company?: Company): boolean {
  const companyDomain = normalizeDomain(company?.domain ?? job.companyWebsite ?? "");
  if (companyDomain && isIgnoredSourceDomain(companyDomain)) return true;
  if (job.applyType === "url" || job.applyType === "form") {
    try {
      const host = normalizeDomain(new URL(job.applyTarget).hostname);
      if (host && isIgnoredSourceDomain(host)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function formatSalaryLabel(job: Job): string {
  const currency = (job.salaryCurrency || "USD").toUpperCase();
  const hasMin = typeof job.salaryMin === "number" && Number.isFinite(job.salaryMin) && job.salaryMin > 0;
  const hasMax = typeof job.salaryMax === "number" && Number.isFinite(job.salaryMax) && job.salaryMax > 0;
  const symbol = currency === "USD" ? "$" : `${currency} `;
  const fmt = (val: number) => `${symbol}${Math.round(val / 1000)}k`;
  if (hasMin && hasMax) {
    const lo = Math.min(job.salaryMin!, job.salaryMax!);
    const hi = Math.max(job.salaryMin!, job.salaryMax!);
    return lo === hi ? fmt(lo) : `${fmt(lo)}-${fmt(hi)}`;
  }
  if (hasMin) return `${fmt(job.salaryMin!)}+`;
  if (hasMax) return `Up to ${fmt(job.salaryMax!)}`;
  return "Salary not disclosed";
}

function formatLocationLabel(job: Job, isRemote: boolean, remoteScope: string): string {
  if (isRemote) {
    switch (remoteScope) {
      case "worldwide":
        return "Remote (Worldwide)";
      case "us_only":
        return "Remote (US)";
      case "americas":
        return "Remote (Americas)";
      case "emea_eu":
        return "Remote (EMEA/EU)";
      case "apac":
        return "Remote (APAC)";
      case "timezone_bound":
        return "Remote (Timezone-bound)";
      case "hybrid":
        return job.location ? `Hybrid - ${scrubPersonalPii(job.location)}` : "Hybrid";
      default:
        return "Remote";
    }
  }
  const cleaned = scrubPersonalPii(job.location ?? "");
  return cleaned || "Location unlisted";
}

function computeTopSkills(candidates: readonly RankedCandidate[], maxSkills = 6): Array<{ skill: string; count: number }> {
  const counts = new Map<string, { display: string; count: number }>();
  for (const item of candidates) {
    const seen = new Set<string>();
    for (const rawSkill of item.job.skills) {
      const display = scrubPersonalPii(rawSkill).trim();
      if (!display) continue;
      const key = display.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const prev = counts.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(key, { display, count: 1 });
      }
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.display.toLowerCase().localeCompare(b.display.toLowerCase()))
    .slice(0, maxSkills)
    .map((entry) => ({ skill: entry.display, count: entry.count }));
}

function buildSortedCountsMap(input?: Readonly<Record<string, number>>): Record<string, number> {
  if (!input) return {};
  const entries = Object.entries(input)
    .filter(([, count]) => typeof count === "number" && Number.isFinite(count) && count >= 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const out: Record<string, number> = {};
  for (const [key, count] of entries) {
    out[key] = Math.round(count);
  }
  return out;
}

function buildHiringInsight(
  input: WeeklyDigestInput,
  qualified: readonly RankedCandidate[],
  selected: readonly WeeklyDigestHighlight[],
  windowDays: number
): WeeklyDigestHiringInsight {
  const analytics = input.analytics;
  const curatedListCounts = buildSortedCountsMap(input.curatedListCounts);

  const regionFallback = new Map<string, number>();
  const categoryFallback = new Map<string, number>();
  const remoteScopeFallback = new Map<string, number>();
  let disclosedSalaryCount = 0;
  let salarySum = 0;
  let remoteCount = 0;

  for (const item of qualified) {
    regionFallback.set(item.usRegion, (regionFallback.get(item.usRegion) ?? 0) + 1);
    const cat = item.job.techCategory || "other_tech";
    categoryFallback.set(cat, (categoryFallback.get(cat) ?? 0) + 1);
    remoteScopeFallback.set(item.remoteScope, (remoteScopeFallback.get(item.remoteScope) ?? 0) + 1);
    if (item.isRemote) remoteCount += 1;
    if (item.salaryRank > 0 && (item.job.salaryCurrency || "USD").toUpperCase() === "USD") {
      disclosedSalaryCount += 1;
      salarySum += item.salaryRank;
    }
  }

  const sortBuckets = (map: Map<string, number>) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([key, count]) => ({ key, count }));

  const topRegions = analytics
    ? analytics.byRegion.slice(0, 5).map((b) => ({ key: b.key, count: b.count }))
    : sortBuckets(regionFallback);
  const topCategories = analytics
    ? analytics.byTechCategory.slice(0, 5).map((b) => ({ key: b.key, count: b.count }))
    : sortBuckets(categoryFallback);
  const topRemoteScopes = analytics
    ? analytics.byRemoteScope.slice(0, 5).map((b) => ({ key: b.key, count: b.count }))
    : sortBuckets(remoteScopeFallback);
  const topSkills = computeTopSkills(qualified, 6);

  const finalDisclosedSalaryCount = analytics ? analytics.summary.salaryDisclosedCount : disclosedSalaryCount;
  const finalAvgSalaryUsd = analytics
    ? analytics.summary.averageDisclosedSalaryUsd
    : disclosedSalaryCount > 0
      ? Math.round(salarySum / disclosedSalaryCount)
      : 0;
  const finalRemoteCount = analytics ? analytics.summary.remoteCount : remoteCount;
  const analyticsEngine = analytics
    ? `${analytics.telemetry.engine}/${analytics.telemetry.version}`
    : "window-summary";

  let summaryLine: string;
  if (qualified.length === 0) {
    summaryLine = `No new verified openings matched the past ${windowDays} day${windowDays === 1 ? "" : "s"}.`;
  } else {
    const parts = [
      `${qualified.length} verified new opening${qualified.length === 1 ? "" : "s"} in the past ${windowDays} day${windowDays === 1 ? "" : "s"} (${selected.length} highlighted)`,
    ];
    if (finalRemoteCount > 0) parts.push(`${finalRemoteCount} remote-eligible`);
    if (finalDisclosedSalaryCount > 0 && finalAvgSalaryUsd > 0) {
      parts.push(`avg disclosed $${Math.round(finalAvgSalaryUsd / 1000)}k USD`);
    }
    if (topSkills.length > 0) {
      parts.push(`top skills: ${topSkills.slice(0, 3).map((s) => s.skill).join(", ")}`);
    }
    summaryLine = `${parts.join(" | ")}.`;
  }

  return {
    totalAnalyzed: input.jobs.length,
    qualifiedCount: qualified.length,
    selectedCount: selected.length,
    disclosedSalaryCount: finalDisclosedSalaryCount,
    averageDisclosedSalaryUsd: finalAvgSalaryUsd,
    remoteCount: finalRemoteCount,
    topRegions,
    topCategories,
    topRemoteScopes,
    topSkills,
    curatedListCounts,
    analyticsEngine,
    summaryLine,
  };
}

function renderLinkedinMarkdown(
  highlights: readonly WeeklyDigestHighlight[],
  insight: WeeklyDigestHiringInsight,
  windowDays: number,
  dateLabel: string,
  baseUrl: string
): string {
  const safeBase = sanitizeSafePublicUrl(baseUrl)?.replace(/\/+$/, "") ?? "https://jobs.ai-kit.net";
  if (highlights.length === 0) {
    return [
      `## OffRadarJob Weekly Digest (${dateLabel})`,
      "",
      `No new verified openings were published in the past ${windowDays} day${windowDays === 1 ? "" : "s"}.`,
      "We only feature open, verified, direct-employer roles that pass our automated quality checks.",
      "",
      `Browse the live directory or submit a direct company role at ${safeBase}.`,
    ].join("\n");
  }

  const lines: string[] = [
    `## OffRadarJob Weekly Digest - ${dateLabel} (Past ${windowDays} day${windowDays === 1 ? "" : "s"})`,
    "",
    `${highlights.length} curated off-radar tech role${highlights.length === 1 ? "" : "s"} straight from verified company career pages (max ${MAX_ROLES_PER_COMPANY} per employer):`,
    "",
  ];

  highlights.forEach((item, index) => {
    const title = escapeLinkedinText(item.title);
    const company = escapeLinkedinText(item.companyName);
    const location = escapeLinkedinText(item.locationLabel);
    const salary = escapeLinkedinText(item.salaryLabel);
    const skillText = item.skills.length > 0 ? ` | Stack: ${item.skills.slice(0, 4).map(escapeLinkedinText).join(", ")}` : "";
    lines.push(`${index + 1}. **${title}** at **${company}** - ${location} (${salary})${skillText}`);
    if (item.applyTarget && (item.applyType === "url" || item.applyType === "form")) {
      lines.push(`   Apply directly: ${item.applyTarget}`);
    } else if (item.applyTarget && item.applyType === "email") {
      lines.push(`   Role mailbox: ${item.applyTarget}`);
    } else {
      lines.push(`   Details: ${safeBase}/jobs/${encodeURIComponent(item.id)}`);
    }
  });

  lines.push("");
  lines.push(`**Market Snapshot:** ${escapeLinkedinText(insight.summaryLine)}`);
  const listEntries = Object.entries(insight.curatedListCounts);
  if (listEntries.length > 0) {
    lines.push(
      `Curated lists: ${listEntries.map(([slug, count]) => `${slug} (${count})`).join(" | ")}`
    );
  }
  lines.push("");
  lines.push(`Explore more: ${safeBase} | Open Data & MCP: ${safeBase}/agents.html`);
  lines.push("#RemoteJobs #TechJobs #Startups #Hiring #OffRadarJob");
  return lines.join("\n");
}

function renderTelegramHtml(
  highlights: readonly WeeklyDigestHighlight[],
  insight: WeeklyDigestHiringInsight,
  windowDays: number,
  dateLabel: string,
  baseUrl: string
): string {
  const safeBase = sanitizeSafePublicUrl(baseUrl)?.replace(/\/+$/, "") ?? "https://jobs.ai-kit.net";
  const escapedDate = escapeTelegramHtml(dateLabel);
  if (highlights.length === 0) {
    return [
      `<b>OffRadarJob Weekly Digest (${escapedDate})</b>`,
      "",
      `No new verified openings matched the past ${windowDays} day${windowDays === 1 ? "" : "s"}.`,
      `Browse active roles: <a href="${escapeTelegramHtml(safeBase)}">${escapeTelegramHtml(safeBase)}</a>`,
    ].join("\n");
  }

  const lines: string[] = [
    `<b>OffRadarJob Weekly Digest (${escapedDate})</b>`,
    `<i>${highlights.length} verified direct-employer role${highlights.length === 1 ? "" : "s"} from the past ${windowDays} day${windowDays === 1 ? "" : "s"}</i>`,
    "",
  ];

  highlights.forEach((item, index) => {
    const titleHtml = escapeTelegramHtml(item.title);
    const companyHtml = escapeTelegramHtml(item.companyName);
    const locationHtml = escapeTelegramHtml(item.locationLabel);
    const salaryHtml = escapeTelegramHtml(item.salaryLabel);
    const heading = `${index + 1}. <b>${titleHtml}</b> — ${companyHtml}`;
    const meta = `   ${locationHtml} | ${salaryHtml}`;
    lines.push(heading);
    lines.push(meta);
    if (item.applyTarget && (item.applyType === "url" || item.applyType === "form")) {
      const safeUrl = sanitizeSafePublicUrl(item.applyTarget);
      if (safeUrl) {
        const escapedUrl = escapeTelegramHtml(safeUrl);
        lines.push(`   <a href="${escapedUrl}">Apply directly</a>`);
      }
    } else if (item.applyTarget && item.applyType === "email") {
      lines.push(`   Apply via role mailbox: <code>${escapeTelegramHtml(item.applyTarget)}</code>`);
    } else {
      const detailsUrl = `${safeBase}/jobs/${encodeURIComponent(item.id)}`;
      const escapedDetails = escapeTelegramHtml(detailsUrl);
      lines.push(`   <a href="${escapedDetails}">View role</a>`);
    }
  });

  lines.push("");
  lines.push(`<b>Insight:</b> ${escapeTelegramHtml(insight.summaryLine)}`);
  lines.push(`Browse all: <a href="${escapeTelegramHtml(safeBase)}">OffRadarJob</a>`);
  return lines.join("\n");
}

function renderTelegramMarkdown(
  highlights: readonly WeeklyDigestHighlight[],
  insight: WeeklyDigestHiringInsight,
  windowDays: number,
  dateLabel: string,
  baseUrl: string
): string {
  const safeBase = sanitizeSafePublicUrl(baseUrl)?.replace(/\/+$/, "") ?? "https://jobs.ai-kit.net";
  if (highlights.length === 0) {
    return [
      `*OffRadarJob Weekly Digest \\(${escapeTelegramMarkdown(dateLabel)}\\)*`,
      "",
      escapeTelegramMarkdown(
        `No new verified openings matched the past ${windowDays} day${windowDays === 1 ? "" : "s"}.`
      ),
      `Browse active roles: ${escapeTelegramMarkdown(safeBase)}`,
    ].join("\n");
  }

  const lines: string[] = [
    `*OffRadarJob Weekly Digest \\(${escapeTelegramMarkdown(dateLabel)}\\)*`,
    escapeTelegramMarkdown(
      `${highlights.length} verified direct-employer role${highlights.length === 1 ? "" : "s"} from the past ${windowDays} day${windowDays === 1 ? "" : "s"}`
    ),
    "",
  ];

  highlights.forEach((item, index) => {
    lines.push(
      `${index + 1}\\. *${escapeTelegramMarkdown(item.title)}* \\- ${escapeTelegramMarkdown(item.companyName)}`
    );
    lines.push(
      `   ${escapeTelegramMarkdown(item.locationLabel)} \\| ${escapeTelegramMarkdown(item.salaryLabel)}`
    );
    if (item.applyTarget && (item.applyType === "url" || item.applyType === "form")) {
      const safeUrl = sanitizeSafePublicUrl(item.applyTarget);
      if (safeUrl) {
        lines.push(`   Apply: ${escapeTelegramMarkdown(safeUrl)}`);
      }
    } else if (item.applyTarget && item.applyType === "email") {
      lines.push(`   Mailbox: ${escapeTelegramMarkdown(item.applyTarget)}`);
    } else {
      lines.push(`   Details: ${escapeTelegramMarkdown(`${safeBase}/jobs/${encodeURIComponent(item.id)}`)}`);
    }
  });

  lines.push("");
  lines.push(`*Insight:* ${escapeTelegramMarkdown(insight.summaryLine)}`);
  return lines.join("\n");
}

function compareCandidates(a: RankedCandidate, b: RankedCandidate): number {
  if (a.action !== b.action) {
    return a.action === "keep" ? -1 : 1;
  }
  if (b.qualityScore !== a.qualityScore) {
    return b.qualityScore - a.qualityScore;
  }
  if (b.job.firstSeenAt !== a.job.firstSeenAt) {
    return b.job.firstSeenAt - a.job.firstSeenAt;
  }
  if (b.salaryRank !== a.salaryRank) {
    return b.salaryRank - a.salaryRank;
  }
  return a.job.id.localeCompare(b.job.id);
}

export async function buildWeeklyDigest(input: WeeklyDigestInput): Promise<WeeklyDigestResult> {
  const windowDays = clampDigestDays(input.days);
  const limit = clampDigestLimit(input.limit);
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) && input.nowMs > 0
      ? Math.floor(input.nowMs)
      : Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const dateLabel = generatedAt.slice(0, 10);
  const cutoffMs = nowMs - windowDays * MS_PER_DAY;
  const baseUrl = input.baseUrl ?? "https://jobs.ai-kit.net";
  const regionFilter = input.region && input.region !== "all" ? input.region.toLowerCase() : undefined;
  const remoteScopeFilter =
    input.remoteScope && isValidRemoteScopeFilter(input.remoteScope) ? input.remoteScope : undefined;

  // Step 1: Pre-filter window, status, linkStatus, aggregator, and optional filters.
  const prefiltered: Job[] = [];
  for (const job of input.jobs) {
    if (job.status !== "open") continue;
    const linkStatus = (job.linkStatus ?? "").trim().toLowerCase();
    if (linkStatus && INVALID_LINK_STATUSES.has(linkStatus)) continue;
    if (!Number.isFinite(job.firstSeenAt) || job.firstSeenAt < cutoffMs || job.firstSeenAt > nowMs + 60_000) {
      continue;
    }
    const company = input.companiesMap?.get(job.companyId);
    if (isAggregatorJob(job, company)) continue;

    const remoteInfo = classifyRemoteWork({
      title: job.title,
      location: job.location,
      remoteScope: job.remoteCategory ?? job.remoteScope,
      description: job.descriptionSummary,
      isRemote: job.isRemote,
    });
    const usRegion = job.usRegion ?? (job.isMidwest ? "midwest" : remoteInfo.isRemote ? "remote" : "other");

    if (regionFilter && usRegion !== regionFilter) continue;
    if (remoteScopeFilter && !matchesRemoteScopeFilter(remoteInfo, remoteScopeFilter)) continue;

    prefiltered.push(job);
  }

  // Step 2: Run deterministic ADR 0002 quality gate (no AI binding => pure rules).
  const qualified: RankedCandidate[] = [];
  for (const job of prefiltered) {
    const decision = await decideJobQuality({
      job,
      peers: prefiltered,
      nowMs,
    });
    if (decision.action === "drop") continue;

    const company = input.companiesMap?.get(job.companyId);
    const companyName = scrubPersonalPii(company?.name || job.companyName || job.companyId) || "Unknown Company";
    const remoteInfo = classifyRemoteWork({
      title: job.title,
      location: job.location,
      remoteScope: job.remoteCategory ?? job.remoteScope,
      description: job.descriptionSummary,
      isRemote: job.isRemote,
    });
    const usRegion = job.usRegion ?? (job.isMidwest ? "midwest" : remoteInfo.isRemote ? "remote" : "other");
    const salaryMin = typeof job.salaryMin === "number" && Number.isFinite(job.salaryMin) && job.salaryMin > 0 ? job.salaryMin : 0;
    const salaryMax = typeof job.salaryMax === "number" && Number.isFinite(job.salaryMax) && job.salaryMax > 0 ? job.salaryMax : 0;
    const salaryRank = salaryMin > 0 && salaryMax > 0 ? Math.round((salaryMin + salaryMax) / 2) : Math.max(salaryMin, salaryMax);

    qualified.push({
      job,
      companyName,
      usRegion,
      remoteScope: remoteInfo.remoteScope,
      isRemote: remoteInfo.isRemote,
      action: decision.action,
      qualityScore: decision.qualityScore,
      salaryRank,
      applyTarget: sanitizeApplyTarget(job),
    });
  }

  // Step 3: Deterministic sort + per-company diversity cap (<= 2 roles per company).
  qualified.sort(compareCandidates);

  const perCompanyCount = new Map<string, number>();
  const highlights: WeeklyDigestHighlight[] = [];

  for (const item of qualified) {
    if (highlights.length >= limit) break;
    const companyKey = (item.job.companyId || item.companyName).trim().toLowerCase();
    const seen = perCompanyCount.get(companyKey) ?? 0;
    if (seen >= MAX_ROLES_PER_COMPANY) continue;
    perCompanyCount.set(companyKey, seen + 1);

    highlights.push({
      id: item.job.id,
      title: scrubPersonalPii(item.job.title) || "Software Role",
      companyName: item.companyName,
      companyId: item.job.companyId,
      locationLabel: formatLocationLabel(item.job, item.isRemote, item.remoteScope),
      remoteScope: item.remoteScope,
      employmentType: item.job.employmentType,
      salaryLabel: formatSalaryLabel(item.job),
      usRegion: item.usRegion,
      applyType: item.job.applyType,
      applyTarget: item.applyTarget,
      skills: item.job.skills.map((s) => scrubPersonalPii(s)).filter(Boolean).slice(0, 6),
      qualityScore: item.qualityScore,
      discoveredAt: new Date(item.job.firstSeenAt).toISOString(),
      isNewMidwest: item.usRegion === "midwest" || item.job.isMidwest === true,
      isWorldwideRemote: item.remoteScope === "worldwide",
    });
  }

  const hiringInsight = buildHiringInsight(input, qualified, highlights, windowDays);
  const linkedinMarkdown = renderLinkedinMarkdown(highlights, hiringInsight, windowDays, dateLabel, baseUrl);
  const telegramHtml = renderTelegramHtml(highlights, hiringInsight, windowDays, dateLabel, baseUrl);
  const telegramMarkdown = renderTelegramMarkdown(highlights, hiringInsight, windowDays, dateLabel, baseUrl);

  return {
    windowDays,
    generatedAt,
    totalQualified: qualified.length,
    selectedCount: highlights.length,
    highlights,
    linkedinMarkdown,
    telegramHtml,
    telegramMarkdown,
    hiringInsight,
  };
}
