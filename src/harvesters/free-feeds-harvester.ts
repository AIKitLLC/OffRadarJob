/**
 * Free Public Feeds & First-Party Sitemap/JSON-LD Harvester (Channels #4, #5, #6).
 *
 * Channels:
 * - Channel #4: Jobicy Public Remote Jobs JSON Feed (`https://jobicy.com/api/v2/remote-jobs?count=50`)
 * - Channel #5: Himalayas Public Remote Jobs JSON API (`https://himalayas.app/jobs/api?limit=50`)
 * - Channel #6: First-Party Employer `sitemap.xml` + Schema.org `JobPosting` JSON-LD Direct Harvester
 *
 * Safety invariants:
 * - Bounded AbortController timeout (8s default, max 10s) and streaming response byte cap (2 MB max).
 * - Runtime Zod schema validation on every external feed and JSON-LD payload.
 * - Strict SSRF / URL / quality guards (`validateApplyUrl`, `isBlockedApplyHost`,
 *   `isIgnoredSourceDomain`, `nonJobReason`) on every outbound request, redirect hop, and posting.
 * - Hard per-company subrequest ceiling (max 5 subrequests, max 4 candidate job URLs) for Channel #6.
 */

import * as cheerio from "cheerio";
import { z } from "zod";
import type { ID1Database } from "../db/types.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
  LogRepository,
} from "../db/repositories.js";
import { isListingApplyUrl } from "../quality/apply-target-class.js";
import { nonJobPathSegment, nonJobReason } from "../quality/non-job-rules.js";
import { postedAtMillis } from "../quality/posted-at.js";
import { isBlockedApplyHost, validateApplyUrl } from "../services/apply-url-guard.js";
import type { FetchLike } from "../services/guarded-apply-fetch.js";
import type {
  CareerPageType,
  Company,
  EmploymentType,
  Job,
  SeniorityLevel,
  TechCategory,
} from "../types/domain.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import {
  decodeHtmlEntities,
  inferSeniority,
  inferTechCategory,
} from "./public-source-harvester.js";

export const FREE_FEED_TIMEOUT_MS = 8_000;
export const MAX_ALLOWED_TIMEOUT_MS = 10_000;
export const FREE_FEED_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_FEED_ITEMS = 100;
export const MAX_API_PAGE_SIZE = 50;
export const MAX_EMPLOYER_SUBREQUESTS = 5;
export const MAX_EMPLOYER_CANDIDATE_URLS = 4;
const MAX_REDIRECT_HOPS = 3;
const MAX_JSONLD_DEPTH = 8;

const USER_AGENT = "OffRadarJobFreeFeedsHarvester/1.0 (+https://jobs.ai-kit.net)";

const CANDIDATE_JOB_PATH_RE = /(?:^|\/)(?:careers?|jobs?|positions?|openings?|roles?)\/[^/?#]+/i;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const KNOWN_ATS_HOSTS = [
  "ashbyhq.com",
  "greenhouse.io",
  "lever.co",
  "smartrecruiters.com",
  "recruitee.com",
  "workable.com",
  "breezy.hr",
  "bamboohr.com",
  "applytojob.com",
  "jobvite.com",
  "pinpointhq.com",
  "teamtailor.com",
  "personio.com",
  "personio.de",
  "dover.com",
  "rippling.com",
  "polymer.co",
  "homerun.co",
  "comeet.com",
] as const;

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "or.jp",
  "ne.jp",
  "com.br",
  "com.sg",
  "co.in",
  "com.vn",
  "co.kr",
  "co.za",
  "com.mx",
  "com.ar",
  "com.tr",
  "com.tw",
  "com.hk",
  "co.il",
]);

const COMMON_SKILL_KEYWORDS = [
  "TypeScript",
  "JavaScript",
  "Python",
  "Rust",
  "Go",
  "Golang",
  "Java",
  "Kotlin",
  "Swift",
  "C++",
  "C#",
  "Ruby",
  "React",
  "Next.js",
  "Vue",
  "Svelte",
  "Node.js",
  "PostgreSQL",
  "SQLite",
  "MySQL",
  "Redis",
  "Kafka",
  "GraphQL",
  "Docker",
  "Kubernetes",
  "AWS",
  "GCP",
  "Azure",
  "Cloudflare",
  "Terraform",
  "PyTorch",
  "LLM",
] as const;

export type FreeFeedSource = "jobicy" | "himalayas" | "employer_jsonld";

export interface FreeFeedJob {
  source: FreeFeedSource;
  externalId: string;
  companyName: string;
  companyDomain: string;
  websiteUrl: string;
  careersUrl: string;
  title: string;
  department: string;
  location: string;
  isRemote: boolean;
  remoteScope: string;
  isAsyncFriendly: boolean;
  employmentType: EmploymentType;
  isTechRole: boolean;
  techCategory: TechCategory;
  seniorityLevel: SeniorityLevel;
  skills: string[];
  descriptionSummary: string;
  applyUrl: string;
  directApply?: boolean | undefined;
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  salaryCurrency?: string | undefined;
  postedAt?: number | undefined;
}

export interface FreeFeedRequestOptions {
  fetchFn?: FetchLike | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
}

export interface FetchJobicyOptions extends FreeFeedRequestOptions {
  count?: number | undefined;
  geo?: string | undefined;
  industry?: string | undefined;
  tag?: string | undefined;
}

export interface FetchHimalayasOptions extends FreeFeedRequestOptions {
  limit?: number | undefined;
}

export interface HarvestEmployerOptions extends FreeFeedRequestOptions {
  maxCandidateUrls?: number | undefined;
  maxSubrequests?: number | undefined;
}

export interface EmployerHarvestTarget {
  companyDomain: string;
  companyName: string;
  baseOrCareersUrl: string;
}

export interface HarvestAndPersistFreeFeedsOptions extends FreeFeedRequestOptions {
  limitPerFeed?: number | undefined;
  includeJobicy?: boolean | undefined;
  includeHimalayas?: boolean | undefined;
  employers?: readonly EmployerHarvestTarget[] | undefined;
  preharvestedJobs?: readonly FreeFeedJob[] | undefined;
}

export interface FreeFeedsPersistResult {
  totalHarvested: number;
  jobicyCount: number;
  himalayasCount: number;
  employerJsonLdCount: number;
  companiesUpserted: number;
  jobsImported: number;
  jobs: FreeFeedJob[];
}

// -----------------------------------------------------------------------------
// Zod Schemas (Boundary Validation)
// -----------------------------------------------------------------------------

const StringOrStringArraySchema = z.union([z.string(), z.array(z.string())]);
const NumberOrStringSchema = z.union([z.number(), z.string()]);

const JobicyEnvelopeSchema = z.object({
  jobs: z.array(z.unknown()).default([]),
});

const JobicyItemSchema = z.object({
  id: z.union([z.number(), z.string()]),
  url: z.string().min(1),
  jobSlug: z.string().nullable().optional(),
  jobTitle: z.string().min(1),
  companyName: z.string().min(1),
  companySlug: z.string().nullable().optional(),
  jobIndustry: StringOrStringArraySchema.nullable().optional(),
  jobType: StringOrStringArraySchema.nullable().optional(),
  jobGeo: StringOrStringArraySchema.nullable().optional(),
  jobLevel: StringOrStringArraySchema.nullable().optional(),
  jobExcerpt: z.string().nullable().optional(),
  jobDescription: z.string().nullable().optional(),
  pubDate: NumberOrStringSchema.nullable().optional(),
  annualSalaryMin: NumberOrStringSchema.nullable().optional(),
  annualSalaryMax: NumberOrStringSchema.nullable().optional(),
  salaryMin: NumberOrStringSchema.nullable().optional(),
  salaryMax: NumberOrStringSchema.nullable().optional(),
  salaryCurrency: z.string().nullable().optional(),
  salaryPeriod: z.string().nullable().optional(),
});

const HimalayasEnvelopeSchema = z.object({
  jobs: z.array(z.unknown()).default([]),
});

const HimalayasItemSchema = z.object({
  guid: z.string().nullable().optional(),
  id: z.union([z.number(), z.string()]).nullable().optional(),
  title: z.string().min(1),
  excerpt: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  companyName: z.string().min(1),
  companySlug: z.string().nullable().optional(),
  employmentType: StringOrStringArraySchema.nullable().optional(),
  minSalary: NumberOrStringSchema.nullable().optional(),
  maxSalary: NumberOrStringSchema.nullable().optional(),
  currency: z.string().nullable().optional(),
  salaryPeriod: z.string().nullable().optional(),
  seniority: StringOrStringArraySchema.nullable().optional(),
  locationRestrictions: z.array(z.string()).nullable().optional(),
  timezoneRestrictions: z.array(z.union([z.number(), z.string()])).nullable().optional(),
  categories: z.array(z.string()).nullable().optional(),
  parentCategories: z.array(z.string()).nullable().optional(),
  pubDate: NumberOrStringSchema.nullable().optional(),
  applicationLink: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
});

const JsonLdJobPostingSchema = z
  .object({
    "@type": z.union([z.string(), z.array(z.string())]),
    identifier: z.unknown().optional(),
    title: z.string().optional(),
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    datePosted: NumberOrStringSchema.nullable().optional(),
    employmentType: StringOrStringArraySchema.nullable().optional(),
    jobLocationType: StringOrStringArraySchema.nullable().optional(),
    jobLocation: z.unknown().optional(),
    applicantLocationRequirements: z.unknown().optional(),
    baseSalary: z.unknown().optional(),
    estimatedSalary: z.unknown().optional(),
    directApply: z.boolean().nullable().optional(),
    url: z.string().nullable().optional(),
    applicationUrl: z.string().nullable().optional(),
    hiringOrganization: z.unknown().optional(),
    occupationalCategory: StringOrStringArraySchema.nullable().optional(),
    industry: StringOrStringArraySchema.nullable().optional(),
    skills: StringOrStringArraySchema.nullable().optional(),
  })
  .passthrough();

// -----------------------------------------------------------------------------
// Bounded Network & Domain Helpers
// -----------------------------------------------------------------------------

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return FREE_FEED_TIMEOUT_MS;
  }
  return Math.min(MAX_ALLOWED_TIMEOUT_MS, Math.max(250, Math.trunc(timeoutMs)));
}

function clampMaxBytes(maxBytes: number | undefined): number {
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes)) {
    return FREE_FEED_MAX_BYTES;
  }
  return Math.min(FREE_FEED_MAX_BYTES, Math.max(1024, Math.trunc(maxBytes)));
}

export function isKnownAtsHost(hostname: string): boolean {
  const host = normalizeDomain(hostname);
  if (!host) return false;
  return KNOWN_ATS_HOSTS.some((ats) => host === ats || host.endsWith(`.${ats}`));
}

export function getRegistrableDomain(hostnameOrUrl: string): string {
  const host = normalizeDomain(hostnameOrUrl);
  if (!host || isBlockedApplyHost(host)) return "";
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    return parts.length >= 3 ? parts.slice(-3).join(".") : "";
  }
  return lastTwo;
}

function isSafeHttpsUrlForFetch(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (isBlockedApplyHost(parsed.hostname)) return null;
  if (isIgnoredSourceDomain(parsed.hostname)) return null;
  if (
    parsed.pathname.toLowerCase().includes("/cdn-cgi/l/email-protection") ||
    parsed.pathname.toLowerCase().startsWith("/cdn-cgi/")
  ) {
    return null;
  }
  return parsed;
}

async function readResponseTextBounded(res: Response, maxBytes: number): Promise<string | null> {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (res.body) await res.body.cancel().catch(() => {});
      return null;
    }
  }

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return null;
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join("");
    } catch {
      await reader.cancel().catch(() => {});
      return null;
    }
  }

  const text = await res.text();
  const byteLength = new TextEncoder().encode(text).byteLength;
  return byteLength <= maxBytes ? text : null;
}

interface BoundedFetchOptions {
  fetchFn?: FetchLike | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
  acceptHeader: string;
  allowSubrequest?: (() => boolean) | undefined;
}

async function fetchTextBounded(
  startUrl: string,
  opts: BoundedFetchOptions
): Promise<{ text: string; finalUrl: string } | null> {
  const fetchImpl: FetchLike = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const timeoutMs = clampTimeoutMs(opts.timeoutMs);
  const maxBytes = clampMaxBytes(opts.maxBytes);

  let currentUrl = startUrl.trim();
  const visited = new Set<string>();

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const safeUrl = isSafeHttpsUrlForFetch(currentUrl);
    if (!safeUrl) return null;
    if (visited.has(safeUrl.href)) return null;
    visited.add(safeUrl.href);

    if (opts.allowSubrequest && !opts.allowSubrequest()) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(safeUrl.href, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: opts.acceptHeader,
        },
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }

    if (res.url && res.url !== safeUrl.href) {
      if (!isSafeHttpsUrlForFetch(res.url)) {
        if (res.body) await res.body.cancel().catch(() => {});
        return null;
      }
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get("location")?.trim() ?? "";
      if (res.body) await res.body.cancel().catch(() => {});
      if (!location || hop === MAX_REDIRECT_HOPS) return null;
      try {
        currentUrl = new URL(location, safeUrl.href).href;
      } catch {
        return null;
      }
      continue;
    }

    if (!res.ok) {
      if (res.body) await res.body.cancel().catch(() => {});
      return null;
    }

    const text = await readResponseTextBounded(res, maxBytes);
    if (text === null) return null;
    const finalUrl = res.url && isSafeHttpsUrlForFetch(res.url) ? res.url : safeUrl.href;
    return { text, finalUrl };
  }

  return null;
}

async function fetchJsonBounded(
  url: string,
  opts?: FreeFeedRequestOptions
): Promise<unknown | null> {
  const fetched = await fetchTextBounded(url, {
    fetchFn: opts?.fetchFn,
    timeoutMs: opts?.timeoutMs,
    maxBytes: opts?.maxBytes,
    acceptHeader: "application/json",
  });
  if (!fetched) return null;
  try {
    return JSON.parse(fetched.text) as unknown;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Normalization Helpers
// -----------------------------------------------------------------------------

function stripHtmlTags(raw: string | null | undefined, maxLen = 320): string {
  if (!raw) return "";
  const withoutTags = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withoutTags)
    .replace(/&nbsp;/gi, " ")
    .replace(/&hellip;/gi, "...")
    .replace(/&mdash;/gi, "-")
    .replace(/&ndash;/gi, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function cleanPlainText(raw: string | null | undefined): string {
  if (!raw) return "";
  return decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function toStringList(value: string | string[] | null | undefined): string[] {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr
    .map((item) => cleanPlainText(item))
    .filter((item) => item.length > 0);
}

function normalizeEmploymentType(
  raw: string | string[] | null | undefined
): EmploymentType {
  const s = toStringList(raw).join(" ").toLowerCase();
  if (!s) return "full-time";
  if (/\b(?:intern|interns|internship|werkstudent|co-op)\b/.test(s)) return "internship";
  if (s.includes("part") || s.includes("part_time")) return "part-time";
  if (
    s.includes("contract") ||
    s.includes("contractor") ||
    s.includes("freelance") ||
    s.includes("temp") ||
    s.includes("temporary") ||
    s.includes("consult")
  ) {
    return "contract";
  }
  if (s.includes("full") || s.includes("full_time") || s.includes("permanent")) {
    return "full-time";
  }
  return "other";
}

function isLikelyTechRole(title: string, categoryText: string, tags: readonly string[]): boolean {
  const combined = `${title} ${categoryText} ${tags.join(" ")}`.toLowerCase();
  if (
    /\b(software|engineer|developer|devops|sre|backend|frontend|fullstack|full-stack|data|machine learning|ai|ml|cloud|platform|security|cyber|qa|automation|product manager|designer|ux|ui|architect|embedded|ios|android|rust|golang|python|typescript|react|node|kubernetes|database|sql|analytics|it|sysadmin|support engineer|solutions engineer|java|kotlin|swift)\b/.test(
      combined
    )
  ) {
    return true;
  }
  if (
    /\b(marketing|sales|account executive|customer support|customer success|human resources|recruiter|finance|accounting|bookkeeper|legal|copywriter|content writer|social media|operations manager|virtual assistant|executive assistant|teaching|tutor|translator|physician|nurse|clinical|therapist)\b/.test(
      combined
    )
  ) {
    return false;
  }
  return true;
}

function inferDepartmentFromCategory(category: string, isTech: boolean): string {
  const c = category.toLowerCase();
  if (c.includes("design") || c.includes("product")) return "Product & Design";
  if (c.includes("marketing") || c.includes("writing") || c.includes("content")) {
    return "Growth & Marketing";
  }
  if (c.includes("sales") || c.includes("business")) return "Sales";
  if (c.includes("support") || c.includes("success") || c.includes("customer")) {
    return "Operations & Support";
  }
  if (c.includes("finance") || c.includes("legal") || c.includes("accounting")) {
    return "Finance & Legal";
  }
  if (c.includes("hr") || c.includes("human resources") || c.includes("people")) {
    return "People & HR";
  }
  if (c.includes("medical") || c.includes("healthcare") || c.includes("clinical")) {
    return isTech ? "Engineering" : "Clinical & Operations";
  }
  return isTech ? "Engineering" : "Operations & Support";
}

function extractSkillsFromText(text: string, seedTags: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const skills: string[] = [];

  for (const rawTag of seedTags) {
    const cleaned = rawTag.replace(/[-_]+/g, " ").trim();
    if (!cleaned || cleaned.length > 40) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      skills.push(cleaned);
    }
    if (skills.length >= 12) return skills;
  }

  const lower = text.toLowerCase();
  for (const kw of COMMON_SKILL_KEYWORDS) {
    const escaped = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = /^[a-z0-9]+$/i.test(kw) ? `\\b${escaped}\\b` : escaped;
    if (new RegExp(boundary, "i").test(lower)) {
      const key = kw.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        skills.push(kw);
      }
      if (skills.length >= 12) break;
    }
  }

  return skills;
}

function parsePositiveNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  if (typeof value === "string") {
    const cleaned = value.replace(/[$,\s]/g, "").trim();
    if (!cleaned) return undefined;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function normalizeCurrencyCode(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(trimmed)) return trimmed;
  if (trimmed === "$") return "USD";
  if (trimmed === "EUR" || trimmed === "\u20AC") return "EUR";
  if (trimmed === "GBP" || trimmed === "\u00A3") return "GBP";
  return undefined;
}

function normalizeSalaryFields(
  minRaw: unknown,
  maxRaw: unknown,
  currencyRaw: string | null | undefined,
  unitOrPeriod?: string | null | undefined
): {
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  salaryCurrency?: string | undefined;
} {
  let minVal = parsePositiveNumber(minRaw);
  let maxVal = parsePositiveNumber(maxRaw);
  if (minVal === undefined && maxVal === undefined) return {};

  const period = (unitOrPeriod ?? "").trim().toLowerCase();
  let multiplier = 1;
  if (period === "hour" || period === "hourly" || period === "hr") {
    multiplier = 2080;
  } else if (period === "month" || period === "monthly" || period === "mo") {
    multiplier = 12;
  } else if (period === "week" || period === "weekly" || period === "wk") {
    multiplier = 52;
  } else if (period === "day" || period === "daily") {
    multiplier = 260;
  }

  if (minVal !== undefined) minVal = Math.round(minVal * multiplier);
  if (maxVal !== undefined) maxVal = Math.round(maxVal * multiplier);

  if (minVal !== undefined && maxVal !== undefined && maxVal < minVal) {
    const swapped = minVal;
    minVal = maxVal;
    maxVal = swapped;
  }

  // Guard against implausible annual figures (e.g. $1 placeholder or overflow)
  if (minVal !== undefined && (minVal < 1_000 || minVal > 5_000_000)) minVal = undefined;
  if (maxVal !== undefined && (maxVal < 1_000 || maxVal > 5_000_000)) maxVal = undefined;
  if (minVal === undefined && maxVal === undefined) return {};

  const currency = normalizeCurrencyCode(currencyRaw) ?? "USD";
  return {
    ...(minVal !== undefined ? { salaryMin: minVal } : {}),
    ...(maxVal !== undefined ? { salaryMax: maxVal } : {}),
    salaryCurrency: currency,
  };
}

function safeValidatedApplyUrl(
  rawUrl: string | null | undefined,
  requireHttps = false
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (requireHttps && !/^https:\/\//i.test(trimmed)) return null;
  const verdict = validateApplyUrl(trimmed);
  if (!verdict.ok) return null;
  if (isIgnoredSourceDomain(trimmed)) return null;
  return trimmed;
}

const FEED_AGGREGATOR_HOSTS = new Set(["jobicy.com", "himalayas.app"]);

function deriveCompanyMetaFromFeed(
  companyName: string,
  companySlug: string | null | undefined,
  applyUrl: string,
  feedProfileBaseUrl?: string
): { companyDomain: string; websiteUrl: string } | null {
  try {
    const parsedApply = new URL(applyUrl);
    const applyHost = normalizeDomain(parsedApply.hostname);
    if (
      applyHost &&
      !FEED_AGGREGATOR_HOSTS.has(applyHost) &&
      !Array.from(FEED_AGGREGATOR_HOSTS).some((h) => applyHost.endsWith(`.${h}`)) &&
      !isKnownAtsHost(applyHost)
    ) {
      const reg = getRegistrableDomain(applyHost) || applyHost;
      if (isIgnoredSourceDomain(reg) || isBlockedApplyHost(reg)) {
        return null;
      }
      return {
        companyDomain: reg,
        websiteUrl: `https://${reg}`,
      };
    }
  } catch {
    // Fall back to slug-based synthetic remote-source domain below.
  }

  const slugSource = (companySlug && companySlug.trim()) || companyName;
  const cleanedSlug = slugSource
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  if (!cleanedSlug) return null;
  // Block obvious ignored aggregator names masquerading as slugs (e.g. "linkedin", "indeed")
  if (isIgnoredSourceDomain(`${cleanedSlug}.com`)) return null;

  const websiteUrl =
    feedProfileBaseUrl && safeValidatedApplyUrl(feedProfileBaseUrl, true)
      ? feedProfileBaseUrl
      : (() => {
          try {
            return new URL(applyUrl).origin;
          } catch {
            return `https://${cleanedSlug}.example`;
          }
        })();

  return {
    companyDomain: `${cleanedSlug}.remote-source`,
    websiteUrl,
  };
}

function inferSeniorityWithHint(title: string, levelHint: string): SeniorityLevel {
  const fromTitle = inferSeniority(title);
  if (fromTitle !== "mid" || !levelHint) return fromTitle;
  return inferSeniority(`${title} ${levelHint}`);
}

// -----------------------------------------------------------------------------
// Channel #4 -- Jobicy Public Remote Jobs JSON Feed
// -----------------------------------------------------------------------------

function formatJobicyLocation(rawGeo: string | string[] | null | undefined): string {
  const parts = toStringList(rawGeo);
  if (parts.length === 0) return "Worldwide";
  const joined = parts.join(", ");
  if (/^(?:anywhere|worldwide|global)$/i.test(joined.trim())) return "Worldwide";
  if (/\bremote\b/i.test(joined)) return joined;
  return `Remote (${joined})`;
}

/**
 * Pure Zod-validated parser for Jobicy `/api/v2/remote-jobs` JSON payloads.
 */
export function parseJobicyJobs(payload: unknown, limit = 50): FreeFeedJob[] {
  const envelope = JobicyEnvelopeSchema.safeParse(payload);
  if (!envelope.success) return [];

  const boundedLimit = Math.min(MAX_FEED_ITEMS, Math.max(1, Math.trunc(limit)));
  const results: FreeFeedJob[] = [];

  for (const rawItem of envelope.data.jobs) {
    if (results.length >= boundedLimit) break;
    const parsedItem = JobicyItemSchema.safeParse(rawItem);
    if (!parsedItem.success) continue;
    const item = parsedItem.data;

    const applyUrl = safeValidatedApplyUrl(item.url);
    if (!applyUrl) continue;

    const companyName = cleanPlainText(item.companyName);
    const title = cleanPlainText(item.jobTitle);
    if (!companyName || !title) continue;

    const profileUrl =
      item.companySlug && /^[a-z0-9-]+$/i.test(item.companySlug.trim())
        ? `https://jobicy.com/company/${item.companySlug.trim()}`
        : undefined;
    const companyMeta = deriveCompanyMetaFromFeed(
      companyName,
      item.companySlug,
      applyUrl,
      profileUrl
    );
    if (!companyMeta || isIgnoredSourceDomain(companyMeta.companyDomain)) continue;

    const industries = toStringList(item.jobIndustry);
    const categoryText = industries.join(", ");
    const description =
      stripHtmlTags(item.jobExcerpt, 320) || stripHtmlTags(item.jobDescription, 320);
    const fullPlainDescription = stripHtmlTags(item.jobDescription ?? item.jobExcerpt, 1200);
    const skills = extractSkillsFromText(`${title} ${fullPlainDescription}`, industries);
    const isTechRole = isLikelyTechRole(title, categoryText, skills);
    const department = inferDepartmentFromCategory(categoryText, isTechRole);

    if (
      nonJobReason({
        title,
        department,
        applyTarget: applyUrl,
        companyName,
        companyDomain: companyMeta.companyDomain,
      }) !== null
    ) {
      continue;
    }

    const location = formatJobicyLocation(item.jobGeo);
    const classified = classifyRemoteWork({
      title,
      location,
      description,
      isRemote: true,
    });
    const levelHint = toStringList(item.jobLevel).join(" ");
    const salary = normalizeSalaryFields(
      item.annualSalaryMin ?? item.salaryMin,
      item.annualSalaryMax ?? item.salaryMax,
      item.salaryCurrency,
      item.salaryPeriod
    );
    const postedMs = postedAtMillis(item.pubDate);

    results.push({
      source: "jobicy",
      externalId: String(item.id),
      companyName,
      companyDomain: companyMeta.companyDomain,
      websiteUrl: companyMeta.websiteUrl,
      careersUrl: applyUrl,
      title,
      department,
      location,
      isRemote: classified.isRemote,
      remoteScope: classified.remoteScope,
      isAsyncFriendly: classified.isAsyncFriendly,
      employmentType: normalizeEmploymentType(item.jobType),
      isTechRole,
      techCategory: isTechRole ? inferTechCategory(title, skills) : "other_tech",
      seniorityLevel: inferSeniorityWithHint(title, levelHint),
      skills,
      descriptionSummary:
        description || `${companyName} is hiring a remote ${title} (${location}).`,
      applyUrl,
      ...salary,
      ...(postedMs !== null ? { postedAt: postedMs } : {}),
    });
  }

  return results;
}

/**
 * Channel #4: Fetch and validate remote jobs from Jobicy's public unauthenticated JSON feed.
 */
export async function fetchJobicyJobs(opts?: FetchJobicyOptions): Promise<FreeFeedJob[]> {
  const requestedCount = opts?.count ?? 50;
  const apiCount = Math.min(MAX_API_PAGE_SIZE, Math.max(1, Math.trunc(requestedCount)));
  const url = new URL("https://jobicy.com/api/v2/remote-jobs");
  url.searchParams.set("count", String(apiCount));
  if (opts?.geo?.trim()) url.searchParams.set("geo", opts.geo.trim());
  if (opts?.industry?.trim()) url.searchParams.set("industry", opts.industry.trim());
  if (opts?.tag?.trim()) url.searchParams.set("tag", opts.tag.trim());

  const payload = await fetchJsonBounded(url.href, opts);
  if (!payload) return [];
  return parseJobicyJobs(payload, apiCount);
}

// -----------------------------------------------------------------------------
// Channel #5 -- Himalayas Public Remote Jobs JSON API
// -----------------------------------------------------------------------------

function formatHimalayasTimezoneToken(tz: number | string): string {
  if (typeof tz === "number" && Number.isFinite(tz)) {
    const sign = tz >= 0 ? "+" : "";
    return `UTC${sign}${tz}`;
  }
  const s = String(tz).trim();
  if (!s) return "";
  if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return `UTC${n >= 0 ? "+" : ""}${n}`;
  }
  return s;
}

function formatHimalayasLocation(
  locations: readonly string[] | null | undefined,
  timezones: ReadonlyArray<number | string> | null | undefined
): string {
  const cleanLocs = (locations ?? []).map((l) => cleanPlainText(l)).filter(Boolean);
  if (cleanLocs.length > 0) {
    const joined = cleanLocs.join(", ");
    if (/^(?:worldwide|anywhere|global)$/i.test(joined)) return "Worldwide";
    return /\bremote\b/i.test(joined) ? joined : `Remote (${joined})`;
  }
  const cleanTzs = (timezones ?? []).map(formatHimalayasTimezoneToken).filter(Boolean);
  if (cleanTzs.length > 0) {
    return `Remote (${cleanTzs.slice(0, 4).join(", ")})`;
  }
  return "Worldwide";
}

function resolveHimalayasApplyUrl(item: z.infer<typeof HimalayasItemSchema>): string | null {
  const direct = safeValidatedApplyUrl(item.applicationLink, false);
  if (direct) return direct;

  const fallbackGuid = safeValidatedApplyUrl(item.guid, true);
  if (fallbackGuid) return fallbackGuid;

  const fallbackUrl = safeValidatedApplyUrl(item.url, true);
  if (fallbackUrl) return fallbackUrl;

  return null;
}

/**
 * Pure Zod-validated parser for Himalayas `/jobs/api` JSON payloads.
 */
export function parseHimalayasJobs(payload: unknown, limit = 50): FreeFeedJob[] {
  const envelope = HimalayasEnvelopeSchema.safeParse(payload);
  if (!envelope.success) return [];

  const boundedLimit = Math.min(MAX_FEED_ITEMS, Math.max(1, Math.trunc(limit)));
  const results: FreeFeedJob[] = [];

  for (const rawItem of envelope.data.jobs) {
    if (results.length >= boundedLimit) break;
    const parsedItem = HimalayasItemSchema.safeParse(rawItem);
    if (!parsedItem.success) continue;
    const item = parsedItem.data;

    const rawExternalId =
      (item.guid && item.guid.trim()) ||
      (item.id !== null && item.id !== undefined ? String(item.id).trim() : "");
    if (!rawExternalId) continue;

    const applyUrl = resolveHimalayasApplyUrl(item);
    if (!applyUrl) continue;

    const companyName = cleanPlainText(item.companyName);
    const title = cleanPlainText(item.title);
    if (!companyName || !title) continue;

    const profileUrl =
      item.companySlug && /^[a-z0-9-]+$/i.test(item.companySlug.trim())
        ? `https://himalayas.app/companies/${item.companySlug.trim()}`
        : undefined;
    const companyMeta = deriveCompanyMetaFromFeed(
      companyName,
      item.companySlug,
      applyUrl,
      profileUrl
    );
    if (!companyMeta || isIgnoredSourceDomain(companyMeta.companyDomain)) continue;

    const parentCats = toStringList(item.parentCategories);
    const cats = toStringList(item.categories);
    const categoryText = [...parentCats, ...cats].join(", ");
    const description =
      stripHtmlTags(item.excerpt, 320) || stripHtmlTags(item.description, 320);
    const fullPlainDescription = stripHtmlTags(item.description ?? item.excerpt, 1200);
    const skills = extractSkillsFromText(`${title} ${fullPlainDescription}`, cats);
    const isTechRole = isLikelyTechRole(title, categoryText, skills);
    const department = inferDepartmentFromCategory(categoryText, isTechRole);

    if (
      nonJobReason({
        title,
        department,
        applyTarget: applyUrl,
        companyName,
        companyDomain: companyMeta.companyDomain,
      }) !== null
    ) {
      continue;
    }

    const location = formatHimalayasLocation(
      item.locationRestrictions,
      item.timezoneRestrictions
    );
    const classified = classifyRemoteWork({
      title,
      location,
      description,
      isRemote: true,
    });
    const seniorityHint = toStringList(item.seniority).join(" ");
    const salary = normalizeSalaryFields(
      item.minSalary,
      item.maxSalary,
      item.currency,
      item.salaryPeriod
    );
    const postedMs = postedAtMillis(item.pubDate);

    results.push({
      source: "himalayas",
      externalId: rawExternalId,
      companyName,
      companyDomain: companyMeta.companyDomain,
      websiteUrl: companyMeta.websiteUrl,
      careersUrl: profileUrl ?? applyUrl,
      title,
      department,
      location,
      isRemote: classified.isRemote,
      remoteScope: classified.remoteScope,
      isAsyncFriendly: classified.isAsyncFriendly,
      employmentType: normalizeEmploymentType(item.employmentType),
      isTechRole,
      techCategory: isTechRole ? inferTechCategory(title, skills) : "other_tech",
      seniorityLevel: inferSeniorityWithHint(title, seniorityHint),
      skills,
      descriptionSummary:
        description || `${companyName} is hiring a remote ${title} (${location}).`,
      applyUrl,
      ...salary,
      ...(postedMs !== null ? { postedAt: postedMs } : {}),
    });
  }

  return results;
}

/**
 * Channel #5: Fetch and validate remote jobs from Himalayas' public unauthenticated JSON API.
 */
export async function fetchHimalayasJobs(opts?: FetchHimalayasOptions): Promise<FreeFeedJob[]> {
  const requestedLimit = opts?.limit ?? 50;
  const apiLimit = Math.min(MAX_API_PAGE_SIZE, Math.max(1, Math.trunc(requestedLimit)));
  const url = `https://himalayas.app/jobs/api?limit=${apiLimit}`;
  const payload = await fetchJsonBounded(url, opts);
  if (!payload) return [];
  return parseHimalayasJobs(payload, apiLimit);
}

// -----------------------------------------------------------------------------
// Channel #6 -- First-Party Employer Sitemap + Schema.org JobPosting JSON-LD
// -----------------------------------------------------------------------------

function isAllowedCandidateJobUrl(
  candidateHref: string,
  allowedRegistrableDomains: ReadonlySet<string>
): string | null {
  const safeParsed = isSafeHttpsUrlForFetch(candidateHref);
  if (!safeParsed) return null;

  safeParsed.hash = "";
  const cleanHref = safeParsed.href;

  if (!validateApplyUrl(cleanHref).ok) return null;
  if (nonJobPathSegment(cleanHref) !== null) return null;

  const candidateRegDomain = getRegistrableDomain(safeParsed.hostname);
  const sameEmployerDomain =
    candidateRegDomain.length > 0 && allowedRegistrableDomains.has(candidateRegDomain);
  const knownAts = isKnownAtsHost(safeParsed.hostname);
  if (!sameEmployerDomain && !knownAts) {
    return null;
  }

  const matchesJobPath = CANDIDATE_JOB_PATH_RE.test(safeParsed.pathname);
  const pathSegments = safeParsed.pathname.split("/").filter(Boolean);
  const matchesAtsPosting = knownAts && pathSegments.length >= 2 && !isListingApplyUrl(cleanHref);
  if (!matchesJobPath && !matchesAtsPosting) return null;

  return cleanHref;
}

/**
 * Pure extractor for candidate job posting URLs from a `sitemap.xml` document.
 */
export function extractCandidateJobUrlsFromSitemap(
  sitemapXml: string,
  allowedRegistrableDomains: ReadonlySet<string>,
  maxUrls = MAX_EMPLOYER_CANDIDATE_URLS
): string[] {
  const cap = Math.min(MAX_EMPLOYER_CANDIDATE_URLS, Math.max(0, Math.trunc(maxUrls)));
  if (cap === 0 || !sitemapXml) return [];

  const results: string[] = [];
  const seen = new Set<string>();
  const locRegex = /<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/gi;

  let match: RegExpExecArray | null;
  while ((match = locRegex.exec(sitemapXml)) !== null) {
    const rawLoc = decodeHtmlEntities((match[1] ?? "").trim());
    if (!rawLoc) continue;
    const valid = isAllowedCandidateJobUrl(rawLoc, allowedRegistrableDomains);
    if (!valid || seen.has(valid)) continue;
    seen.add(valid);
    results.push(valid);
    if (results.length >= cap) break;
  }

  return results;
}

function extractCandidateJobUrlsFromHtml(
  html: string,
  pageUrl: string,
  allowedRegistrableDomains: ReadonlySet<string>,
  maxUrls = MAX_EMPLOYER_CANDIDATE_URLS
): string[] {
  const cap = Math.min(MAX_EMPLOYER_CANDIDATE_URLS, Math.max(0, Math.trunc(maxUrls)));
  if (cap === 0 || !html) return [];

  const $ = cheerio.load(html);
  const results: string[] = [];
  const seen = new Set<string>();

  $("a[href]").each((_, el) => {
    if (results.length >= cap) return false;
    const rawHref = $(el).attr("href")?.trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("javascript:")) {
      return;
    }
    let resolved: string;
    try {
      resolved = new URL(rawHref, pageUrl).href;
    } catch {
      return;
    }
    const valid = isAllowedCandidateJobUrl(resolved, allowedRegistrableDomains);
    if (!valid || seen.has(valid)) return;
    seen.add(valid);
    results.push(valid);
    return;
  });

  return results;
}

function isJobPostingType(typeValue: string | string[]): boolean {
  const list = Array.isArray(typeValue) ? typeValue : [typeValue];
  return list.some((t) => {
    const normalized = t.trim().toLowerCase();
    return (
      normalized === "jobposting" ||
      normalized === "https://schema.org/jobposting" ||
      normalized === "http://schema.org/jobposting" ||
      normalized.endsWith("/jobposting") ||
      normalized.endsWith(":jobposting")
    );
  });
}

function collectJsonLdJobPostingNodes(
  node: unknown,
  out: Array<z.infer<typeof JsonLdJobPostingSchema>>,
  depth = 0
): void {
  if (depth > MAX_JSONLD_DEPTH || node === null || node === undefined) return;

  if (Array.isArray(node)) {
    for (const child of node) {
      collectJsonLdJobPostingNodes(child, out, depth + 1);
    }
    return;
  }

  if (typeof node !== "object") return;
  const record = node as Record<string, unknown>;

  const rawType = record["@type"];
  if (
    (typeof rawType === "string" || Array.isArray(rawType)) &&
    rawType &&
    isJobPostingType(
      Array.isArray(rawType)
        ? rawType.filter((x): x is string => typeof x === "string")
        : rawType
    )
  ) {
    const parsed = JsonLdJobPostingSchema.safeParse(record);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }

  if (Array.isArray(record["@graph"])) {
    collectJsonLdJobPostingNodes(record["@graph"], out, depth + 1);
  }
  if (record["mainEntity"] !== undefined) {
    collectJsonLdJobPostingNodes(record["mainEntity"], out, depth + 1);
  }
  if (Array.isArray(record["itemListElement"])) {
    for (const elem of record["itemListElement"]) {
      if (elem && typeof elem === "object" && "item" in (elem as Record<string, unknown>)) {
        collectJsonLdJobPostingNodes((elem as Record<string, unknown>)["item"], out, depth + 1);
      } else {
        collectJsonLdJobPostingNodes(elem, out, depth + 1);
      }
    }
  }
}

function extractNamedString(val: unknown): string {
  if (typeof val === "string") return cleanPlainText(val);
  if (val && typeof val === "object") {
    const rec = val as Record<string, unknown>;
    if (typeof rec["name"] === "string") return cleanPlainText(rec["name"]);
    if (typeof rec["value"] === "string") return cleanPlainText(rec["value"]);
  }
  return "";
}

function extractPhysicalLocations(jobLocation: unknown): string[] {
  if (!jobLocation) return [];
  const items = Array.isArray(jobLocation) ? jobLocation : [jobLocation];
  const formatted: string[] = [];

  for (const loc of items) {
    if (typeof loc === "string") {
      const cleaned = cleanPlainText(loc);
      if (cleaned) formatted.push(cleaned);
      continue;
    }
    if (!loc || typeof loc !== "object") continue;
    const rec = loc as Record<string, unknown>;
    const addr = rec["address"];
    if (typeof addr === "string") {
      const cleaned = cleanPlainText(addr);
      if (cleaned) formatted.push(cleaned);
      continue;
    }
    if (addr && typeof addr === "object") {
      const addrRec = addr as Record<string, unknown>;
      const locality = extractNamedString(addrRec["addressLocality"]);
      const region = extractNamedString(addrRec["addressRegion"]);
      const country = extractNamedString(addrRec["addressCountry"]);
      const parts = [locality, region, country].filter(Boolean);
      if (parts.length > 0) {
        formatted.push(parts.join(", "));
        continue;
      }
    }
    const placeName = extractNamedString(rec["name"]);
    if (placeName) formatted.push(placeName);
  }

  return Array.from(new Set(formatted));
}

function extractApplicantRequirements(reqRaw: unknown): string[] {
  if (!reqRaw) return [];
  const items = Array.isArray(reqRaw) ? reqRaw : [reqRaw];
  const names = items.map(extractNamedString).filter(Boolean);
  return Array.from(new Set(names));
}

function extractJsonLdSalary(salaryNode: unknown): {
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  salaryCurrency?: string | undefined;
} {
  if (!salaryNode) return {};
  const node = Array.isArray(salaryNode) ? salaryNode[0] : salaryNode;
  if (typeof node === "number" || typeof node === "string") {
    return normalizeSalaryFields(node, node, "USD");
  }
  if (!node || typeof node !== "object") return {};
  const rec = node as Record<string, unknown>;
  const currency =
    typeof rec["currency"] === "string"
      ? rec["currency"]
      : typeof rec["salaryCurrency"] === "string"
        ? rec["salaryCurrency"]
        : undefined;

  const val = rec["value"];
  if (typeof val === "number" || typeof val === "string") {
    const unitText = typeof rec["unitText"] === "string" ? rec["unitText"] : undefined;
    return normalizeSalaryFields(val, val, currency, unitText);
  }
  if (val && typeof val === "object") {
    const valRec = val as Record<string, unknown>;
    const minValue = valRec["minValue"] ?? valRec["value"];
    const maxValue = valRec["maxValue"] ?? valRec["value"];
    const unitText =
      typeof valRec["unitText"] === "string"
        ? valRec["unitText"]
        : typeof rec["unitText"] === "string"
          ? rec["unitText"]
          : undefined;
    return normalizeSalaryFields(minValue, maxValue, currency, unitText);
  }

  return normalizeSalaryFields(rec["minValue"], rec["maxValue"], currency);
}

function extractJsonLdIdentifier(identifier: unknown): string {
  if (typeof identifier === "string" || typeof identifier === "number") {
    return String(identifier).trim();
  }
  if (identifier && typeof identifier === "object") {
    const rec = identifier as Record<string, unknown>;
    if (typeof rec["value"] === "string" || typeof rec["value"] === "number") {
      return String(rec["value"]).trim();
    }
    if (typeof rec["name"] === "string") return rec["name"].trim();
  }
  return "";
}

function sanitizeJsonLdScriptText(raw: string): string {
  return raw
    .trim()
    .replace(/^<!--\s*/, "")
    .replace(/\s*-->$/, "")
    .replace(/^<!\[CDATA\[\s*/i, "")
    .replace(/\s*\]\]>$/i, "")
    .trim();
}

function resolveJsonLdApplyUrl(
  node: z.infer<typeof JsonLdJobPostingSchema>,
  pageUrl: string
): string | null {
  const candidates: string[] = [];
  for (const raw of [node.url, node.applicationUrl]) {
    if (raw && raw.trim()) {
      try {
        candidates.push(new URL(raw.trim(), pageUrl).href);
      } catch {
        // Ignore malformed relative URL and try next candidate
      }
    }
  }
  candidates.push(pageUrl);

  for (const candidate of candidates) {
    const checked = safeValidatedApplyUrl(candidate, true);
    if (checked) return checked;
  }
  return null;
}

/**
 * Pure Schema.org `JobPosting` JSON-LD parser for an employer HTML document.
 * Supports single JSON-LD object, top-level Array, and `@graph` arrays.
 */
export function extractJsonLdJobPostings(
  html: string,
  pageUrl: string,
  companyDomain: string,
  companyName: string,
  careersUrl?: string
): FreeFeedJob[] {
  const normalizedDomain = normalizeDomain(companyDomain) || normalizeDomain(pageUrl);
  if (
    !normalizedDomain ||
    isBlockedApplyHost(normalizedDomain) ||
    isIgnoredSourceDomain(normalizedDomain)
  ) {
    return [];
  }

  const $ = cheerio.load(html);
  const nodes: Array<z.infer<typeof JsonLdJobPostingSchema>> = [];

  $("script[type]").each((_, el) => {
    const typeAttr = ($(el).attr("type") ?? "").trim().toLowerCase();
    if (!typeAttr.startsWith("application/ld+json")) return;
    const cleaned = sanitizeJsonLdScriptText($(el).text());
    if (!cleaned) return;
    try {
      const parsed = JSON.parse(cleaned) as unknown;
      collectJsonLdJobPostingNodes(parsed, nodes, 0);
    } catch {
      // Ignore malformed JSON-LD blocks without dropping sibling blocks
    }
  });

  if (nodes.length === 0) return [];

  const websiteUrl = `https://${normalizedDomain}`;
  const effectiveCareersUrl = careersUrl ?? pageUrl;
  const results: FreeFeedJob[] = [];
  const seenKeys = new Set<string>();

  for (const node of nodes) {
    const title = cleanPlainText(node.title ?? node.name);
    if (!title) continue;

    const orgName =
      cleanPlainText(companyName) ||
      extractNamedString(node.hiringOrganization) ||
      normalizedDomain;

    const applyUrl = resolveJsonLdApplyUrl(node, pageUrl);
    if (!applyUrl) continue;

    const dedupKey = `${applyUrl.toLowerCase()}::${title.toLowerCase()}`;
    if (seenKeys.has(dedupKey)) continue;

    const categoryHints = [
      ...toStringList(node.occupationalCategory),
      ...toStringList(node.industry),
    ];
    const seedSkills = toStringList(node.skills).flatMap((s) =>
      s
        .split(/[,;|]/)
        .map((tok) => tok.trim())
        .filter(Boolean)
    );
    const description = stripHtmlTags(node.description, 320);
    const fullPlainDescription = stripHtmlTags(node.description, 1500);
    const skills = extractSkillsFromText(`${title} ${fullPlainDescription}`, seedSkills);
    const isTechRole = isLikelyTechRole(title, categoryHints.join(", "), skills);
    const department = inferDepartmentFromCategory(categoryHints.join(", "), isTechRole);

    if (
      nonJobReason({
        title,
        department,
        applyTarget: applyUrl,
        companyName: orgName,
        companyDomain: normalizedDomain,
      }) !== null
    ) {
      continue;
    }

    const locTypeText = toStringList(node.jobLocationType).join(" ");
    const isTelecommute = /\b(?:telecommute|remote)\b/i.test(locTypeText);
    const physicalLocations = extractPhysicalLocations(node.jobLocation);
    const applicantReqs = extractApplicantRequirements(node.applicantLocationRequirements);

    let location: string;
    if (isTelecommute) {
      if (applicantReqs.length > 0) {
        const joinedReqs = applicantReqs.join(", ");
        location = /^(?:worldwide|anywhere|global)$/i.test(joinedReqs)
          ? "Worldwide"
          : `Remote (${joinedReqs})`;
      } else if (physicalLocations.length > 0) {
        const joinedPhys = physicalLocations.join(" / ");
        location = /\bremote\b/i.test(joinedPhys) ? joinedPhys : `Remote (${joinedPhys})`;
      } else {
        location = "Worldwide";
      }
    } else if (physicalLocations.length > 0) {
      location = physicalLocations.join(" / ");
    } else if (applicantReqs.length > 0) {
      location = `Remote (${applicantReqs.join(", ")})`;
    } else {
      location = "Remote";
    }

    const classified = classifyRemoteWork({
      title,
      location,
      description,
      isRemote: isTelecommute ? true : undefined,
    });

    const salary = extractJsonLdSalary(node.baseSalary ?? node.estimatedSalary);
    const postedMs = postedAtMillis(node.datePosted);
    const rawId = extractJsonLdIdentifier(node.identifier);
    const externalId =
      rawId || `${normalizedDomain}_${applyUrl.replace(/^https?:\/\//i, "")}`.slice(0, 96);

    seenKeys.add(dedupKey);
    results.push({
      source: "employer_jsonld",
      externalId,
      companyName: orgName,
      companyDomain: normalizedDomain,
      websiteUrl,
      careersUrl: effectiveCareersUrl,
      title,
      department,
      location,
      isRemote: classified.isRemote,
      remoteScope: classified.remoteScope,
      isAsyncFriendly: classified.isAsyncFriendly,
      employmentType: normalizeEmploymentType(node.employmentType),
      isTechRole,
      techCategory: isTechRole ? inferTechCategory(title, skills) : "other_tech",
      seniorityLevel: inferSeniority(title),
      skills,
      descriptionSummary:
        description || `${orgName} is hiring for ${title} (${location}).`,
      applyUrl,
      ...(typeof node.directApply === "boolean" ? { directApply: node.directApply } : {}),
      ...salary,
      ...(postedMs !== null ? { postedAt: postedMs } : {}),
    });
  }

  return results;
}

/**
 * Channel #6: Zero-cost, zero-LLM first-party harvester directly from an employer domain's
 * careers page HTML and/or `sitemap.xml` Schema.org `JobPosting` JSON-LD blocks.
 *
 * Strictly enforces:
 * - HTTPS-only + `!isBlockedApplyHost` + `!isIgnoredSourceDomain` SSRF protection (Step A)
 * - Bounded candidate job URLs (<= 4) on same registrable domain or known ATS hosts,
 *   and max 5 total subrequests per company including redirect hops (Step B)
 * - Single object, Array, and `@graph` Schema.org `JobPosting` JSON-LD extraction (Step C)
 */
export async function harvestEmployerSitemapAndJsonLd(
  companyDomain: string,
  companyName: string,
  baseOrCareersUrl: string,
  opts?: HarvestEmployerOptions
): Promise<FreeFeedJob[]> {
  // Step A: SSRF & source-policy gate before any network I/O
  const safeBaseUrl = isSafeHttpsUrlForFetch(baseOrCareersUrl);
  if (!safeBaseUrl) return [];

  const normalizedCompanyDomain =
    normalizeDomain(companyDomain) || normalizeDomain(safeBaseUrl.hostname);
  if (
    !normalizedCompanyDomain ||
    isBlockedApplyHost(normalizedCompanyDomain) ||
    isIgnoredSourceDomain(normalizedCompanyDomain)
  ) {
    return [];
  }

  const allowedRegistrableDomains = new Set<string>();
  const companyReg = getRegistrableDomain(normalizedCompanyDomain);
  const urlReg = getRegistrableDomain(safeBaseUrl.hostname);
  if (companyReg) allowedRegistrableDomains.add(companyReg);
  if (urlReg) allowedRegistrableDomains.add(urlReg);

  const maxSubrequests = Math.min(
    MAX_EMPLOYER_SUBREQUESTS,
    Math.max(1, Math.trunc(opts?.maxSubrequests ?? MAX_EMPLOYER_SUBREQUESTS))
  );
  const maxCandidateUrls = Math.min(
    MAX_EMPLOYER_CANDIDATE_URLS,
    Math.max(0, Math.trunc(opts?.maxCandidateUrls ?? MAX_EMPLOYER_CANDIDATE_URLS))
  );

  let subrequestsUsed = 0;
  const allowSubrequest = (): boolean => {
    if (subrequestsUsed >= maxSubrequests) return false;
    subrequestsUsed += 1;
    return true;
  };

  const fetchDoc = (targetUrl: string) =>
    fetchTextBounded(targetUrl, {
      fetchFn: opts?.fetchFn,
      timeoutMs: opts?.timeoutMs,
      maxBytes: opts?.maxBytes,
      acceptHeader: "text/html, application/xhtml+xml, application/xml;q=0.9, text/xml;q=0.8",
      allowSubrequest,
    });

  const collectedJobs: FreeFeedJob[] = [];
  const seenJobKeys = new Set<string>();
  const addJobs = (items: readonly FreeFeedJob[]) => {
    for (const job of items) {
      const key = `${job.applyUrl.toLowerCase()}::${job.title.toLowerCase()}`;
      if (!seenJobKeys.has(key)) {
        seenJobKeys.add(key);
        collectedJobs.push(job);
      }
    }
  };

  const candidateQueue: string[] = [];
  const queuedCandidates = new Set<string>();
  const enqueueCandidates = (urls: readonly string[]) => {
    for (const u of urls) {
      if (candidateQueue.length >= maxCandidateUrls) break;
      if (!queuedCandidates.has(u)) {
        queuedCandidates.add(u);
        candidateQueue.push(u);
      }
    }
  };

  const fetchedPages = new Set<string>();
  const sitemapUrl = `${safeBaseUrl.origin}/sitemap.xml`;
  const isDirectSitemapInput = /\.xml$/i.test(safeBaseUrl.pathname);
  const isRootHomepage = safeBaseUrl.pathname === "/" || safeBaseUrl.pathname === "";
  const isDirectJobDetailInput =
    !isDirectSitemapInput && CANDIDATE_JOB_PATH_RE.test(safeBaseUrl.pathname);
  const recordedCareersUrl = isDirectSitemapInput
    ? `${safeBaseUrl.origin}/careers`
    : safeBaseUrl.href;

  // Step B: Fetch careersUrl HTML directly and/or ${origin}/sitemap.xml within budget
  let htmlFallbackLinks: string[] = [];

  if (!isDirectSitemapInput && !isRootHomepage) {
    fetchedPages.add(safeBaseUrl.href);
    const pageDoc = await fetchDoc(safeBaseUrl.href);
    if (pageDoc) {
      fetchedPages.add(pageDoc.finalUrl);
      const directPostings = extractJsonLdJobPostings(
        pageDoc.text,
        pageDoc.finalUrl,
        normalizedCompanyDomain,
        companyName,
        recordedCareersUrl
      );
      addJobs(directPostings);
      htmlFallbackLinks = extractCandidateJobUrlsFromHtml(
        pageDoc.text,
        pageDoc.finalUrl,
        allowedRegistrableDomains,
        maxCandidateUrls
      );

      // If caller passed a specific job detail page and we already extracted its JobPosting, skip extra requests
      if (isDirectJobDetailInput && collectedJobs.length > 0) {
        return collectedJobs;
      }
    }
  }

  const targetSitemap = isDirectSitemapInput ? safeBaseUrl.href : sitemapUrl;
  if (!fetchedPages.has(targetSitemap) && subrequestsUsed < maxSubrequests) {
    fetchedPages.add(targetSitemap);
    const sitemapDoc = await fetchDoc(targetSitemap);
    if (sitemapDoc) {
      fetchedPages.add(sitemapDoc.finalUrl);
      const sitemapCandidates = extractCandidateJobUrlsFromSitemap(
        sitemapDoc.text,
        allowedRegistrableDomains,
        maxCandidateUrls
      );
      enqueueCandidates(sitemapCandidates);
    }
  }

  enqueueCandidates(htmlFallbackLinks);

  // If input was root homepage and sitemap yielded nothing, probe ${origin}/careers if budget remains
  if (isRootHomepage && candidateQueue.length === 0 && subrequestsUsed < maxSubrequests) {
    const careersProbeUrl = `${safeBaseUrl.origin}/careers`;
    if (!fetchedPages.has(careersProbeUrl)) {
      fetchedPages.add(careersProbeUrl);
      const careersDoc = await fetchDoc(careersProbeUrl);
      if (careersDoc) {
        fetchedPages.add(careersDoc.finalUrl);
        addJobs(
          extractJsonLdJobPostings(
            careersDoc.text,
            careersDoc.finalUrl,
            normalizedCompanyDomain,
            companyName,
            careersDoc.finalUrl
          )
        );
        enqueueCandidates(
          extractCandidateJobUrlsFromHtml(
            careersDoc.text,
            careersDoc.finalUrl,
            allowedRegistrableDomains,
            maxCandidateUrls
          )
        );
      }
    }
  }

  // Step C: Fetch up to 4 candidate job pages (strictly bounded by remaining 5-subrequest budget)
  let candidatePagesFetched = 0;
  for (const candidateUrl of candidateQueue) {
    if (candidatePagesFetched >= maxCandidateUrls) break;
    if (subrequestsUsed >= maxSubrequests) break;
    if (fetchedPages.has(candidateUrl)) continue;

    fetchedPages.add(candidateUrl);
    candidatePagesFetched += 1;
    const jobDoc = await fetchDoc(candidateUrl);
    if (!jobDoc) continue;
    fetchedPages.add(jobDoc.finalUrl);

    const postings = extractJsonLdJobPostings(
      jobDoc.text,
      jobDoc.finalUrl,
      normalizedCompanyDomain,
      companyName,
      recordedCareersUrl
    );
    addJobs(postings);
  }

  return collectedJobs;
}

// -----------------------------------------------------------------------------
// Harvester Class & D1 Persistence Helper
// -----------------------------------------------------------------------------

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: cap }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  });

  await Promise.all(runners);
  return results;
}

function inferCareerPageType(url: string, source: FreeFeedSource): CareerPageType {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (isKnownAtsHost(host)) return "ats_embed";
  } catch {
    // Ignore URL parse error
  }
  return source === "employer_jsonld" ? "internal_page" : "custom";
}

export class FreeFeedsHarvester {
  public async fetchJobicyJobs(opts?: FetchJobicyOptions): Promise<FreeFeedJob[]> {
    return fetchJobicyJobs(opts);
  }

  public async fetchHimalayasJobs(opts?: FetchHimalayasOptions): Promise<FreeFeedJob[]> {
    return fetchHimalayasJobs(opts);
  }

  public async harvestEmployerSitemapAndJsonLd(
    companyDomain: string,
    companyName: string,
    baseOrCareersUrl: string,
    opts?: HarvestEmployerOptions
  ): Promise<FreeFeedJob[]> {
    return harvestEmployerSitemapAndJsonLd(companyDomain, companyName, baseOrCareersUrl, opts);
  }

  public async ingestIntoDatabase(
    db: ID1Database,
    jobs: readonly FreeFeedJob[]
  ): Promise<{ companiesUpserted: number; jobsImported: number }> {
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const logRepo = new LogRepository(db);
    const startedAt = Date.now();

    const companyIdByDomain = new Map<string, string>();
    const careerPageIdByUrl = new Map<string, string>();
    let companiesUpserted = 0;
    let jobsImported = 0;

    for (const item of jobs) {
      if (!safeValidatedApplyUrl(item.applyUrl) || isIgnoredSourceDomain(item.companyDomain)) {
        continue;
      }
      if (
        nonJobReason({
          title: item.title,
          department: item.department,
          applyTarget: item.applyUrl,
          companyName: item.companyName,
          companyDomain: item.companyDomain,
        }) !== null
      ) {
        continue;
      }

      const safeDomainSlug = item.companyDomain.replace(/[^a-z0-9]/g, "_").slice(0, 60);
      let companyId = companyIdByDomain.get(item.companyDomain);
      if (!companyId) {
        const existingCompany = await companyRepo.findByDomain(item.companyDomain);
        companyId = existingCompany?.id ?? `comp_ff_${safeDomainSlug}`;
        const company: Company = {
          id: companyId,
          domain: item.companyDomain,
          name: item.companyName,
          websiteUrl: item.websiteUrl,
          techStack: item.skills.slice(0, 10),
          socialLinks: {},
          locationHint: item.location,
          discoverySource: `free_feed_${item.source}`,
          createdAt: existingCompany?.createdAt ?? startedAt,
          updatedAt: startedAt,
        };
        await companyRepo.upsert(company);
        companyIdByDomain.set(item.companyDomain, companyId);
        companiesUpserted += 1;
      }

      const targetCareerUrl = item.careersUrl || item.applyUrl;
      let careerPageId = careerPageIdByUrl.get(targetCareerUrl);
      if (!careerPageId) {
        const existingPage = await careerPageRepo.findByUrl(targetCareerUrl);
        careerPageId = existingPage?.id ?? `page_ff_${item.source}_${safeDomainSlug}`;
        await careerPageRepo.upsert({
          id: careerPageId,
          companyId: existingPage?.companyId ?? companyId,
          url: targetCareerUrl,
          pageType: inferCareerPageType(targetCareerUrl, item.source),
          status: "active",
          lastCheckedAt: startedAt,
          createdAt: existingPage?.createdAt ?? startedAt,
        });
        careerPageIdByUrl.set(targetCareerUrl, careerPageId);
      }

      const safeExtId = item.externalId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
      const contentHash = `ff_${item.source}_${safeExtId}`;
      const job: Job = {
        id: `job_${contentHash}`,
        companyId,
        careerPageId,
        title: item.title,
        department: item.department,
        seniorityLevel: item.seniorityLevel,
        techCategory: item.techCategory,
        isTechRole: item.isTechRole,
        employmentType: item.employmentType,
        location: item.location,
        isRemote: item.isRemote,
        remoteScope: item.remoteScope,
        isAsyncFriendly: item.isAsyncFriendly,
        skills: item.skills,
        descriptionSummary: item.descriptionSummary,
        applyType: "url",
        applyTarget: item.applyUrl,
        status: "open",
        contentHash,
        firstSeenAt: startedAt,
        lastSeenAt: startedAt,
        ...(item.salaryMin !== undefined ? { salaryMin: item.salaryMin } : {}),
        ...(item.salaryMax !== undefined ? { salaryMax: item.salaryMax } : {}),
        ...(item.salaryCurrency !== undefined ? { salaryCurrency: item.salaryCurrency } : {}),
        ...(item.postedAt !== undefined ? { postedAt: item.postedAt } : {}),
      };

      if (await jobRepo.upsert(job)) {
        jobsImported += 1;
      }
    }

    await logRepo.log({
      id: `log_free_feeds_${Date.now()}`,
      agentName: "free_feeds_harvester",
      targetUrl: "harvest://free-feeds",
      status: "success",
      durationMs: Math.max(0, Date.now() - startedAt),
      message: `Free feeds harvested ${jobs.length} postings (${companiesUpserted} companies, ${jobsImported} jobs ingested).`,
      metadata: {
        total: jobs.length,
        companiesUpserted,
        jobsImported,
      },
      createdAt: Date.now(),
    });

    return { companiesUpserted, jobsImported };
  }
}

/**
 * Orchestrates Channels #4 (Jobicy), #5 (Himalayas), and #6 (Employer Sitemap/JSON-LD)
 * and persists discovered companies, career pages, open jobs, and crawl summary logs into D1.
 */
export async function harvestAndPersistFreeFeeds(
  db: ID1Database,
  opts?: HarvestAndPersistFreeFeedsOptions
): Promise<FreeFeedsPersistResult> {
  const harvester = new FreeFeedsHarvester();
  const limitPerFeed = Math.min(
    MAX_API_PAGE_SIZE,
    Math.max(1, Math.trunc(opts?.limitPerFeed ?? 50))
  );
  const sharedReqOpts: FreeFeedRequestOptions = {
    fetchFn: opts?.fetchFn,
    timeoutMs: opts?.timeoutMs,
    maxBytes: opts?.maxBytes,
  };

  const [jobicyJobs, himalayasJobs, employerBatches] = await Promise.all([
    opts?.includeJobicy === false
      ? Promise.resolve<FreeFeedJob[]>([])
      : harvester.fetchJobicyJobs({ ...sharedReqOpts, count: limitPerFeed }),
    opts?.includeHimalayas === false
      ? Promise.resolve<FreeFeedJob[]>([])
      : harvester.fetchHimalayasJobs({ ...sharedReqOpts, limit: limitPerFeed }),
    opts?.employers && opts.employers.length > 0
      ? mapWithConcurrency(opts.employers, 3, (target) =>
          harvester.harvestEmployerSitemapAndJsonLd(
            target.companyDomain,
            target.companyName,
            target.baseOrCareersUrl,
            sharedReqOpts
          )
        )
      : Promise.resolve<FreeFeedJob[][]>([]),
  ]);

  const employerJobs = employerBatches.flat();
  const preharvested = opts?.preharvestedJobs ?? [];

  const combined: FreeFeedJob[] = [];
  const seenPostingKeys = new Set<string>();
  for (const job of [...jobicyJobs, ...himalayasJobs, ...employerJobs, ...preharvested]) {
    const dedupKey = `${job.applyUrl.toLowerCase()}::${job.title.toLowerCase()}`;
    if (seenPostingKeys.has(dedupKey)) continue;
    seenPostingKeys.add(dedupKey);
    combined.push(job);
  }

  const persisted = await harvester.ingestIntoDatabase(db, combined);

  return {
    totalHarvested: combined.length,
    jobicyCount: jobicyJobs.length,
    himalayasCount: himalayasJobs.length,
    employerJsonLdCount: employerJobs.length,
    companiesUpserted: persisted.companiesUpserted,
    jobsImported: persisted.jobsImported,
    jobs: combined,
  };
}
