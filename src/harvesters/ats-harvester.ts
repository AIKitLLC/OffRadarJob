/**
 * Direct ATS Harvester for OffRadarJob
 * Direct, unauthenticated, ultra-fast JSON ingestion for startups and employers hosted on
 * Ashby, Greenhouse, Lever, SmartRecruiters, Recruitee, and Workable.
 *
 * Safety invariants (AGENTS.md):
 * - Bounded AbortController timeout (8s) and streaming response byte cap (2 MB).
 * - Outbound SSRF & per-hop manual redirect validation via isBlockedApplyHost / isIgnoredSourceDomain.
 * - Strict boardToken validation (including DNS-label validation for {token}.recruitee.com).
 * - Every harvested posting passes validateApplyUrl, !isIgnoredSourceDomain, and nonJobReason.
 */

import { z } from "zod";
import { inferSeniority, inferTechCategory } from "./public-source-harvester.js";
import { nonJobReason } from "../quality/non-job-rules.js";
import { postedAtMillis } from "../quality/posted-at.js";
import { isBlockedApplyHost, validateApplyUrl } from "../services/apply-url-guard.js";
import type { EmploymentType, SeniorityLevel, TechCategory } from "../types/domain.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain } from "../utils/source-policy.js";

const ATS_FETCH_TIMEOUT_MS = 8_000;
const ATS_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ATS_MAX_REDIRECT_HOPS = 2;
const SUMMARY_MAX_CHARS = 300;
const HTML_SCAN_MAX_CHARS = 32_768;

const PATH_BOARD_TOKEN_RE = /^(?=.*[a-zA-Z0-9])(?!.*\.\.)[a-zA-Z0-9._-]{1,80}$/;
const RECRUITEE_SUBDOMAIN_RE = /^[a-zA-Z0-9-]{1,63}$/;
const POSTING_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const RESERVED_PATH_SEGMENTS = new Set([
  "api",
  "v0",
  "v1",
  "v2",
  "v3",
  "j",
  "jobs",
  "careers",
  "posting-api",
  "postings",
  "boards",
  "widget",
  "accounts",
  "search",
  "embed",
  "oneclick-ui",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
]);

const RESERVED_RECRUITEE_SUBDOMAINS = new Set([
  "www",
  "app",
  "api",
  "auth",
  "help",
  "support",
  "docs",
  "blog",
  "status",
  "cdn",
  "static",
  "assets",
  "mail",
]);

const RESERVED_WORKABLE_SUBDOMAINS = new Set([
  "www",
  "apply",
  "api",
  "app",
  "help",
  "support",
  "resources",
  "blog",
  "status",
  "cdn",
  "static",
  "mail",
]);

export type AtsProvider =
  | "ashby"
  | "greenhouse"
  | "lever"
  | "smartrecruiters"
  | "recruitee"
  | "workable";

export interface DetectedAtsTarget {
  provider: AtsProvider;
  boardToken: string;
}

export interface AtsJobPosting {
  companyDomain: string;
  companyName: string;
  title: string;
  department: string;
  employmentType: EmploymentType;
  location: string;
  isRemote: boolean;
  remoteScope?: string;
  applyUrl: string;
  jobUrl: string;
  descriptionSummary: string;
  skills: string[];
  seniorityLevel: SeniorityLevel;
  techCategory: TechCategory;
  /** Epoch ms from the ATS. Absent when the payload has no posted date. */
  postedAt?: number | null;
}

const AshbyJobItemSchema = z
  .object({
    title: z.string().min(1),
    descriptionPlain: z.string().nullable().optional(),
    location: z.string().nullable().optional(),
    workplaceType: z.string().nullable().optional(),
    isRemote: z.boolean().nullable().optional(),
    employmentType: z.string().nullable().optional(),
    department: z.string().nullable().optional(),
    team: z.string().nullable().optional(),
    applyUrl: z.string().nullable().optional(),
    jobUrl: z.string().nullable().optional(),
    publishedAt: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

const GreenhouseJobItemSchema = z
  .object({
    title: z.string().min(1),
    absolute_url: z.string().nullable().optional(),
    location: z
      .object({
        name: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    departments: z
      .array(
        z
          .object({
            name: z.string().nullable().optional(),
          })
          .passthrough()
      )
      .nullable()
      .optional(),
    first_published: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

const LeverJobItemSchema = z
  .object({
    text: z.string().min(1),
    descriptionPlain: z.string().nullable().optional(),
    workplaceType: z.string().nullable().optional(),
    categories: z
      .object({
        location: z.string().nullable().optional(),
        commitment: z.string().nullable().optional(),
        department: z.string().nullable().optional(),
        team: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    applyUrl: z.string().nullable().optional(),
    hostedUrl: z.string().nullable().optional(),
    createdAt: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

const SmartRecruitersItemSchema = z
  .object({
    id: z.union([z.string(), z.number()]).nullable().optional(),
    uuid: z.string().nullable().optional(),
    name: z.string().min(1),
    department: z
      .union([
        z.object({ label: z.string().nullable().optional() }).passthrough(),
        z.string(),
      ])
      .nullable()
      .optional(),
    function: z
      .object({ label: z.string().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    location: z
      .object({
        city: z.string().nullable().optional(),
        region: z.string().nullable().optional(),
        country: z.string().nullable().optional(),
        fullLocation: z.string().nullable().optional(),
        remote: z.boolean().nullable().optional(),
        hybrid: z.boolean().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    typeOfEmployment: z
      .union([
        z
          .object({
            id: z.string().nullable().optional(),
            label: z.string().nullable().optional(),
          })
          .passthrough(),
        z.string(),
      ])
      .nullable()
      .optional(),
    releasedDate: z.union([z.string(), z.number()]).nullable().optional(),
    ref: z.string().nullable().optional(),
    applyUrl: z.string().nullable().optional(),
    postingUrl: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
  })
  .passthrough();

const RecruiteeOfferItemSchema = z
  .object({
    id: z.union([z.number(), z.string()]).nullable().optional(),
    slug: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    title: z.string().min(1),
    department: z.string().nullable().optional(),
    location: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    state_name: z.string().nullable().optional(),
    state: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    remote: z.boolean().nullable().optional(),
    hybrid: z.boolean().nullable().optional(),
    on_site: z.boolean().nullable().optional(),
    employment_type_code: z.string().nullable().optional(),
    employment_type: z.string().nullable().optional(),
    careers_url: z.string().nullable().optional(),
    careers_apply_url: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    sharing_description: z.string().nullable().optional(),
    tags: z.array(z.string()).nullable().optional(),
    published_at: z.union([z.string(), z.number()]).nullable().optional(),
    created_at: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

const WorkableJobItemSchema = z
  .object({
    title: z.string().min(1),
    shortcode: z.string().nullable().optional(),
    department: z.union([z.string(), z.array(z.string())]).nullable().optional(),
    function: z.string().nullable().optional(),
    employment_type: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    state: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    telecommuting: z.boolean().nullable().optional(),
    locations: z
      .array(
        z
          .object({
            city: z.string().nullable().optional(),
            region: z.string().nullable().optional(),
            country: z.string().nullable().optional(),
            hidden: z.boolean().nullable().optional(),
          })
          .passthrough()
      )
      .nullable()
      .optional(),
    url: z.string().nullable().optional(),
    shortlink: z.string().nullable().optional(),
    application_url: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    published_on: z.union([z.string(), z.number()]).nullable().optional(),
    created_at: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

function stripHtmlToSummary(raw: string | null | undefined, maxLen = SUMMARY_MAX_CHARS): string {
  if (!raw) return "";
  return raw
    .slice(0, HTML_SCAN_MAX_CHARS)
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
}

export function normalizeAtsEmploymentType(
  raw: string | null | undefined,
  seniority: SeniorityLevel
): EmploymentType {
  const s = (raw ?? "").toLowerCase().trim().replace(/_/g, "-");
  if (/\b(?:intern|interns|internship|werkstudent|co-op)\b/.test(s)) {
    return "internship";
  }
  if (s.includes("part")) return "part-time";
  if (s.includes("contract") || s.includes("freelance") || s.includes("temp") || s.includes("consult")) {
    return "contract";
  }
  if (s.includes("full") || s.includes("permanent")) return "full-time";
  if (seniority === "intern") return "internship";
  if (!s) return "full-time";
  return "other";
}

function validatePostingUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return null;
  if (!validateApplyUrl(trimmed).ok) return null;
  if (isIgnoredSourceDomain(trimmed)) return null;
  return trimmed;
}

function isValidRecruiteeSubdomainToken(raw: string): boolean {
  if (!RECRUITEE_SUBDOMAIN_RE.test(raw)) return false;
  if (raw.startsWith("-") || raw.endsWith("-")) return false;
  return true;
}

function isValidPathBoardToken(raw: string): boolean {
  return PATH_BOARD_TOKEN_RE.test(raw);
}

function decodeSegmentSafe(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return "";
  }
}

function dedupeJoinLocationParts(parts: ReadonlyArray<string | null | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const cleaned = (part ?? "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out.join(", ");
}

function isSmartRecruitersApiUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.hostname.toLowerCase() === "api.smartrecruiters.com";
  } catch {
    return false;
  }
}

/**
 * Pure URL detector mapping an employer's public ATS careers/job URL to `{ provider, boardToken }`.
 * Returns `null` for non-ATS URLs, malformed inputs, embedded credentials, or blocked hosts.
 */
export function detectAtsProvider(careersUrl: string): DetectedAtsTarget | null {
  const trimmed = careersUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || isBlockedApplyHost(host)) return null;

  const segments = parsed.pathname
    .split("/")
    .map((seg) => decodeSegmentSafe(seg))
    .filter((seg) => seg.length > 0);

  // 1. Ashby: jobs.ashbyhq.com/{tok} or api.ashbyhq.com/posting-api/job-board/{tok}
  if (host === "jobs.ashbyhq.com") {
    const tok = segments[0] ?? "";
    if (!tok || RESERVED_PATH_SEGMENTS.has(tok.toLowerCase()) || !isValidPathBoardToken(tok)) {
      return null;
    }
    return { provider: "ashby", boardToken: tok };
  }
  if (host === "api.ashbyhq.com" && segments[0] === "posting-api" && segments[1] === "job-board") {
    const tok = segments[2] ?? "";
    return isValidPathBoardToken(tok) ? { provider: "ashby", boardToken: tok } : null;
  }

  // 2. Greenhouse: boards.greenhouse.io/{tok}, job-boards.greenhouse.io/{tok}, eu variants, embed?for={tok}
  if (
    host === "boards.greenhouse.io" ||
    host === "job-boards.greenhouse.io" ||
    host === "boards.eu.greenhouse.io" ||
    host === "job-boards.eu.greenhouse.io"
  ) {
    const first = segments[0] ?? "";
    const tok =
      first.toLowerCase() === "embed"
        ? (parsed.searchParams.get("for") ?? "").trim()
        : first;
    if (!tok || RESERVED_PATH_SEGMENTS.has(tok.toLowerCase()) || !isValidPathBoardToken(tok)) {
      return null;
    }
    return { provider: "greenhouse", boardToken: tok };
  }
  if (host === "boards-api.greenhouse.io" && segments[0] === "v1" && segments[1] === "boards") {
    const tok = segments[2] ?? "";
    return isValidPathBoardToken(tok) ? { provider: "greenhouse", boardToken: tok } : null;
  }

  // 3. Lever: jobs.lever.co/{tok}, jobs.eu.lever.co/{tok}, api.lever.co/v0/postings/{tok}
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const tok = segments[0] ?? "";
    if (!tok || RESERVED_PATH_SEGMENTS.has(tok.toLowerCase()) || !isValidPathBoardToken(tok)) {
      return null;
    }
    return { provider: "lever", boardToken: tok };
  }
  if (host === "api.lever.co" && segments[0] === "v0" && segments[1] === "postings") {
    const tok = segments[2] ?? "";
    return isValidPathBoardToken(tok) ? { provider: "lever", boardToken: tok } : null;
  }

  // 4. SmartRecruiters: jobs.smartrecruiters.com/{tok}, careers.smartrecruiters.com/{tok}, api
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") {
    const first = segments[0] ?? "";
    const tok =
      first.toLowerCase() === "oneclick-ui" && (segments[1] ?? "").toLowerCase() === "company"
        ? (segments[2] ?? "")
        : first;
    if (!tok || RESERVED_PATH_SEGMENTS.has(tok.toLowerCase()) || !isValidPathBoardToken(tok)) {
      return null;
    }
    return { provider: "smartrecruiters", boardToken: tok };
  }
  if (
    host === "api.smartrecruiters.com" &&
    segments[0] === "v1" &&
    segments[1] === "companies"
  ) {
    const tok = segments[2] ?? "";
    return isValidPathBoardToken(tok) ? { provider: "smartrecruiters", boardToken: tok } : null;
  }

  // 5. Recruitee: {tok}.recruitee.com
  if (host.endsWith(".recruitee.com")) {
    const sub = host.slice(0, -".recruitee.com".length);
    if (
      !sub ||
      RESERVED_RECRUITEE_SUBDOMAINS.has(sub) ||
      !isValidRecruiteeSubdomainToken(sub)
    ) {
      return null;
    }
    return { provider: "recruitee", boardToken: sub.toLowerCase() };
  }

  // 6. Workable: apply.workable.com/{tok} or apply.workable.com/api/v1/widget/accounts/{tok} or {tok}.workable.com
  if (host === "apply.workable.com") {
    if (
      segments[0] === "api" &&
      segments[1] === "v1" &&
      segments[2] === "widget" &&
      segments[3] === "accounts"
    ) {
      const tok = segments[4] ?? "";
      return isValidPathBoardToken(tok) ? { provider: "workable", boardToken: tok } : null;
    }
    const tok = segments[0] ?? "";
    if (!tok || RESERVED_PATH_SEGMENTS.has(tok.toLowerCase()) || !isValidPathBoardToken(tok)) {
      return null;
    }
    return { provider: "workable", boardToken: tok };
  }
  if (host.endsWith(".workable.com")) {
    const sub = host.slice(0, -".workable.com".length);
    if (
      !sub ||
      RESERVED_WORKABLE_SUBDOMAINS.has(sub) ||
      !isValidRecruiteeSubdomainToken(sub)
    ) {
      return null;
    }
    return { provider: "workable", boardToken: sub.toLowerCase() };
  }

  return null;
}

export class AtsHarvester {
  private normalizeBoardToken(boardToken: string): string | null {
    const trimmed = boardToken.trim();
    if (!isValidPathBoardToken(trimmed)) return null;
    return encodeURIComponent(trimmed);
  }

  private normalizeRecruiteeBoardToken(boardToken: string): string | null {
    const trimmed = boardToken.trim();
    if (!isValidRecruiteeSubdomainToken(trimmed)) return null;
    return trimmed.toLowerCase();
  }

  private isSafeAtsEndpointUrl(rawUrl: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (isBlockedApplyHost(parsed.hostname)) return false;
    if (isIgnoredSourceDomain(parsed.hostname)) return false;
    return true;
  }

  private async readBoundedUtf8Body(res: Response): Promise<string | null> {
    const declaredLen = res.headers.get("content-length");
    if (declaredLen !== null) {
      const parsedLen = Number.parseInt(declaredLen, 10);
      if (Number.isFinite(parsedLen) && parsedLen > ATS_MAX_RESPONSE_BYTES) {
        try {
          await res.body?.cancel();
        } catch {
          // Ignore cancellation errors on oversized bodies.
        }
        return null;
      }
    }

    if (!res.body) {
      const text = await res.text();
      return Buffer.byteLength(text, "utf8") <= ATS_MAX_RESPONSE_BYTES ? text : null;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    const parts: string[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > ATS_MAX_RESPONSE_BYTES) {
          try {
            await reader.cancel();
          } catch {
            // Ignore stream cancellation failures.
          }
          return null;
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
    parts.push(decoder.decode());
    return parts.join("");
  }

  private async fetchAtsJson<T>(url: string, label: string): Promise<T | null> {
    if (!this.isSafeAtsEndpointUrl(url)) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ATS_FETCH_TIMEOUT_MS);
    try {
      let currentUrl = url;
      for (let hop = 0; hop <= ATS_MAX_REDIRECT_HOPS; hop += 1) {
        if (!this.isSafeAtsEndpointUrl(currentUrl)) return null;
        const res = await fetch(currentUrl, {
          signal: controller.signal,
          redirect: "manual",
          headers: {
            "User-Agent": "OffRadarJob/1.0",
            Accept: "application/json",
          },
        });

        if (res.status >= 300 && res.status < 400) {
          const locationHeader = res.headers.get("location");
          try {
            await res.body?.cancel();
          } catch {
            // Ignore body cancellation on redirect response.
          }
          if (!locationHeader || hop === ATS_MAX_REDIRECT_HOPS) return null;
          try {
            currentUrl = new URL(locationHeader, currentUrl).toString();
          } catch {
            return null;
          }
          continue;
        }

        if (!res.ok) return null;
        const text = await this.readBoundedUtf8Body(res);
        if (text === null) return null;
        return JSON.parse(text) as T;
      }
      return null;
    } catch (err) {
      console.error(`[AtsHarvester] Error fetching ${label}:`, err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private finalizePosting(input: {
    companyDomain: string;
    companyName: string;
    title: string;
    department: string;
    employmentType: EmploymentType;
    location: string;
    isRemote: boolean;
    remoteScope: string;
    rawApplyUrl: string | null | undefined;
    rawJobUrl: string | null | undefined;
    descriptionSummary: string;
    skills: string[];
    seniorityLevel: SeniorityLevel;
    techCategory: TechCategory;
    postedAt: number | null;
  }): AtsJobPosting | null {
    const title = input.title.trim();
    if (!title) return null;

    const validApplyUrl = validatePostingUrl(input.rawApplyUrl);
    if (!validApplyUrl) return null;

    const validJobUrl = validatePostingUrl(input.rawJobUrl) ?? validApplyUrl;

    if (
      nonJobReason({
        title,
        department: input.department,
        applyTarget: validApplyUrl,
        companyName: input.companyName,
        companyDomain: input.companyDomain,
      }) !== null
    ) {
      return null;
    }

    if (
      validJobUrl !== validApplyUrl &&
      nonJobReason({
        title,
        department: input.department,
        applyTarget: validJobUrl,
        companyName: input.companyName,
        companyDomain: input.companyDomain,
      }) !== null
    ) {
      return null;
    }

    return {
      companyDomain: input.companyDomain,
      companyName: input.companyName,
      title,
      department: input.department,
      employmentType: input.employmentType,
      location: input.location,
      isRemote: input.isRemote,
      remoteScope: input.remoteScope,
      applyUrl: validApplyUrl,
      jobUrl: validJobUrl,
      descriptionSummary: input.descriptionSummary,
      skills: input.skills,
      seniorityLevel: input.seniorityLevel,
      techCategory: input.techCategory,
      postedAt: input.postedAt,
    };
  }

  /**
   * Detect ATS provider and boardToken from an employer careers URL.
   */
  public detectAtsProvider(careersUrl: string): DetectedAtsTarget | null {
    return detectAtsProvider(careersUrl);
  }

  /**
   * Unified Auto-Router: detects `{ provider, boardToken }` from `careersUrl`
   * and dispatches directly to the matching unauthenticated public JSON harvester.
   */
  public async harvestFromCareersUrl(
    companyDomain: string,
    companyName: string,
    careersUrl: string
  ): Promise<AtsJobPosting[]> {
    const detected = this.detectAtsProvider(careersUrl);
    if (!detected) return [];

    switch (detected.provider) {
      case "ashby":
        return this.fetchAshbyJobs(companyDomain, companyName, detected.boardToken);
      case "greenhouse":
        return this.fetchGreenhouseJobs(companyDomain, companyName, detected.boardToken);
      case "lever":
        return this.fetchLeverJobs(companyDomain, companyName, detected.boardToken);
      case "smartrecruiters":
        return this.fetchSmartRecruitersJobs(companyDomain, companyName, detected.boardToken);
      case "recruitee":
        return this.fetchRecruiteeJobs(companyDomain, companyName, detected.boardToken);
      case "workable":
        return this.fetchWorkableJobs(companyDomain, companyName, detected.boardToken);
      default: {
        const exhaustiveCheck: never = detected.provider;
        return exhaustiveCheck;
      }
    }
  }

  /**
   * Fetch all open positions from Ashby job board JSON API
   */
  public async fetchAshbyJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeBoardToken(boardToken);
    if (!safeToken) return [];

    const data = await this.fetchAtsJson<{ jobs?: unknown[] }>(
      `https://api.ashbyhq.com/posting-api/job-board/${safeToken}`,
      `Ashby for ${boardToken}`
    );
    if (!data || !Array.isArray(data.jobs)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawJob of data.jobs) {
      const parsed = AshbyJobItemSchema.safeParse(rawJob);
      if (!parsed.success) continue;
      const j = parsed.data;

      const title = j.title.trim();
      if (!title) continue;
      const desc = j.descriptionPlain ?? "";
      const skills = this.detectSkills(`${title} ${desc}`);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);

      const locationName = (j.location ?? "").trim() || "Remote";
      const workplaceHint = typeof j.workplaceType === "string" ? j.workplaceType : "";
      const classified = classifyRemoteWork({
        title,
        location: `${locationName} ${workplaceHint}`.trim(),
        description: desc,
        isRemote: typeof j.isRemote === "boolean" ? j.isRemote : undefined,
      });
      const employmentType: EmploymentType =
        j.employmentType === "PartTime"
          ? "part-time"
          : j.employmentType === "Contract"
            ? "contract"
            : j.employmentType === "Intern" || j.employmentType === "Internship"
              ? "internship"
              : "full-time";

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department: (j.department ?? j.team ?? "").trim() || "Engineering",
        employmentType,
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl: j.applyUrl || j.jobUrl,
        rawJobUrl: j.jobUrl || j.applyUrl,
        descriptionSummary:
          desc.substring(0, SUMMARY_MAX_CHARS).replace(/\s+/g, " ").trim() ||
          `${companyName} is hiring a ${title}`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(j.publishedAt),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  /**
   * Fetch all open positions from Greenhouse job board JSON API
   */
  public async fetchGreenhouseJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeBoardToken(boardToken);
    if (!safeToken) return [];

    const data = await this.fetchAtsJson<{ jobs?: unknown[] }>(
      `https://boards-api.greenhouse.io/v1/boards/${safeToken}/jobs`,
      `Greenhouse for ${boardToken}`
    );
    if (!data || !Array.isArray(data.jobs)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawJob of data.jobs) {
      const parsed = GreenhouseJobItemSchema.safeParse(rawJob);
      if (!parsed.success) continue;
      const j = parsed.data;

      const title = j.title.trim();
      if (!title) continue;
      const locationName = (j.location?.name ?? "").trim() || "Remote";
      const classified = classifyRemoteWork({ title, location: locationName });
      const skills = this.detectSkills(title);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department: (j.departments?.[0]?.name ?? "").trim() || "Engineering",
        employmentType: seniority === "intern" ? "internship" : "full-time",
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl: j.absolute_url,
        rawJobUrl: j.absolute_url,
        descriptionSummary: `${companyName} is hiring a ${title} in ${locationName}.`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(j.first_published),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  /**
   * Fetch all open positions from Lever job postings JSON API
   */
  public async fetchLeverJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeBoardToken(boardToken);
    if (!safeToken) return [];

    const jobs = await this.fetchAtsJson<unknown[]>(
      `https://api.lever.co/v0/postings/${safeToken}`,
      `Lever for ${boardToken}`
    );
    if (!Array.isArray(jobs)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawJob of jobs) {
      const parsed = LeverJobItemSchema.safeParse(rawJob);
      if (!parsed.success) continue;
      const j = parsed.data;

      const title = j.text.trim();
      if (!title) continue;
      const locationName = (j.categories?.location ?? "").trim() || "Remote";
      const workplaceType = typeof j.workplaceType === "string" ? j.workplaceType : "";
      const desc = j.descriptionPlain ?? "";
      const classified = classifyRemoteWork({
        title,
        location: `${locationName} ${workplaceType}`.trim(),
        description: desc,
        isRemote:
          workplaceType.toLowerCase() === "remote"
            ? true
            : workplaceType.toLowerCase() === "onsite"
              ? false
              : undefined,
      });
      const skills = this.detectSkills(`${title} ${desc}`);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);
      const commitment = String(j.categories?.commitment ?? "").toLowerCase().replace(/_/g, "-");
      const employmentType: EmploymentType =
        commitment.includes("contract") || commitment.includes("freelance")
          ? "contract"
          : commitment.includes("part")
            ? "part-time"
            : /\b(?:intern|interns|internship|werkstudent|co-op)\b/.test(commitment) || seniority === "intern"
              ? "internship"
              : "full-time";

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department:
          (j.categories?.department ?? j.categories?.team ?? "").trim() || "Engineering",
        employmentType,
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl: j.applyUrl || j.hostedUrl,
        rawJobUrl: j.hostedUrl || j.applyUrl,
        descriptionSummary:
          desc.substring(0, SUMMARY_MAX_CHARS).replace(/\s+/g, " ").trim() ||
          `${companyName} is hiring a ${title}`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(j.createdAt),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  /**
   * Channel #1: Fetch all open positions from SmartRecruiters Public Postings API
   */
  public async fetchSmartRecruitersJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeBoardToken(boardToken);
    if (!safeToken) return [];

    const data = await this.fetchAtsJson<{ content?: unknown[] }>(
      `https://api.smartrecruiters.com/v1/companies/${safeToken}/postings?limit=100`,
      `SmartRecruiters for ${boardToken}`
    );
    if (!data || !Array.isArray(data.content)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawItem of data.content) {
      const parsed = SmartRecruitersItemSchema.safeParse(rawItem);
      if (!parsed.success) continue;
      const item = parsed.data;

      const title = item.name.trim();
      if (!title) continue;

      const rawIdFromField =
        item.id !== undefined && item.id !== null && String(item.id).trim().length > 0
          ? String(item.id).trim()
          : (item.uuid ?? "").trim();
      const rawIdFromRef =
        !rawIdFromField && item.ref
          ? (item.ref.match(/\/postings\/([a-zA-Z0-9_-]+)\/?$/)?.[1] ?? "")
          : "";
      const postingId = rawIdFromField || rawIdFromRef;
      const canonicalPublicUrl =
        postingId && POSTING_ID_RE.test(postingId)
          ? `https://jobs.smartrecruiters.com/${safeToken}/${encodeURIComponent(postingId)}`
          : null;

      const explicitApply = (item.applyUrl ?? item.postingUrl ?? "").trim();
      const refTrimmed = (item.ref ?? "").trim();
      const rawApplyUrl = explicitApply
        ? explicitApply
        : refTrimmed && !isSmartRecruitersApiUrl(refTrimmed)
          ? refTrimmed
          : canonicalPublicUrl;
      const rawJobUrl =
        (item.postingUrl ?? "").trim() || canonicalPublicUrl || rawApplyUrl;

      const rawDepartment =
        typeof item.department === "string"
          ? item.department
          : (item.department?.label ?? item.function?.label ?? "");
      const department = rawDepartment.trim() || "Engineering";

      const loc = item.location;
      const joinedParts = dedupeJoinLocationParts([
        loc?.city,
        loc?.region,
        loc?.country,
      ]);
      const baseLoc = joinedParts || (loc?.fullLocation ?? "").trim();
      let locationName = baseLoc;
      if (loc?.hybrid === true && !/\bhybrid\b/i.test(locationName)) {
        locationName = locationName ? `${locationName} (Hybrid)` : "Hybrid";
      } else if (loc?.remote === true && !/\bremote\b/i.test(locationName)) {
        locationName = locationName ? `${locationName} (Remote)` : "Remote";
      }
      if (!locationName) {
        locationName = loc?.remote === false ? "Onsite" : "Remote";
      }

      const plainDesc = stripHtmlToSummary(item.description, SUMMARY_MAX_CHARS);
      const remoteFlag =
        loc?.hybrid === true || loc?.remote === true
          ? true
          : typeof loc?.remote === "boolean"
            ? loc.remote
            : undefined;
      const classified = classifyRemoteWork({
        title,
        location: locationName,
        description: plainDesc,
        isRemote: remoteFlag,
      });

      const skills = this.detectSkills(`${title} ${plainDesc}`);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);
      const rawEmpType =
        typeof item.typeOfEmployment === "string"
          ? item.typeOfEmployment
          : `${item.typeOfEmployment?.label ?? ""} ${item.typeOfEmployment?.id ?? ""}`;
      const employmentType = normalizeAtsEmploymentType(rawEmpType, seniority);

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department,
        employmentType,
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl,
        rawJobUrl,
        descriptionSummary:
          plainDesc || `${companyName} is hiring a ${title} in ${locationName}.`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(item.releasedDate),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  /**
   * Channel #2: Fetch all open positions from Recruitee Public Offers API
   */
  public async fetchRecruiteeJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeRecruiteeBoardToken(boardToken);
    if (!safeToken) return [];

    const data = await this.fetchAtsJson<{ offers?: unknown[] }>(
      `https://${safeToken}.recruitee.com/api/offers`,
      `Recruitee for ${boardToken}`
    );
    if (!data || !Array.isArray(data.offers)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawItem of data.offers) {
      const parsed = RecruiteeOfferItemSchema.safeParse(rawItem);
      if (!parsed.success) continue;
      const item = parsed.data;

      if (typeof item.status === "string" && item.status.trim().length > 0) {
        if (item.status.trim().toLowerCase() !== "published") continue;
      }

      const title = item.title.trim();
      if (!title) continue;

      const department = (item.department ?? "").trim() || "Engineering";
      const slug = (item.slug ?? "").trim();
      const fallbackSlugUrl =
        slug && POSTING_ID_RE.test(slug)
          ? `https://${safeToken}.recruitee.com/o/${encodeURIComponent(slug)}`
          : null;

      const rawApplyUrl =
        (item.careers_apply_url ?? "").trim() ||
        (item.careers_url ?? "").trim() ||
        fallbackSlugUrl;
      const rawJobUrl =
        (item.careers_url ?? "").trim() ||
        (item.careers_apply_url ?? "").trim() ||
        fallbackSlugUrl;

      const geoParts = dedupeJoinLocationParts([
        item.city,
        item.state_name ?? item.state,
        item.country,
      ]);
      const rawLoc = (item.location ?? "").trim();
      let locationName =
        !rawLoc || /^remote(?:\s+job)?$/i.test(rawLoc) ? geoParts || rawLoc : rawLoc;
      if (item.hybrid === true && !/\bhybrid\b/i.test(locationName)) {
        locationName = locationName ? `${locationName} (Hybrid)` : "Hybrid";
      } else if (item.remote === true && !/\bremote\b/i.test(locationName)) {
        locationName = locationName ? `${locationName} (Remote)` : "Remote";
      }
      if (!locationName) {
        locationName = item.remote === false || item.on_site === true ? "Onsite" : "Remote";
      }

      const plainDesc = stripHtmlToSummary(
        item.description || item.sharing_description,
        SUMMARY_MAX_CHARS
      );
      const remoteFlag =
        item.hybrid === true || item.remote === true
          ? true
          : item.remote === false
            ? false
            : undefined;
      const classified = classifyRemoteWork({
        title,
        location: locationName,
        description: plainDesc,
        isRemote: remoteFlag,
      });

      const tagText = Array.isArray(item.tags) ? item.tags.join(" ") : "";
      const skills = this.detectSkills(`${title} ${plainDesc} ${tagText}`);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);
      const employmentType = normalizeAtsEmploymentType(
        item.employment_type_code ?? item.employment_type,
        seniority
      );

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department,
        employmentType,
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl,
        rawJobUrl,
        descriptionSummary: plainDesc || `${companyName} is hiring a ${title}`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(item.published_at) ?? postedAtMillis(item.created_at),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  /**
   * Channel #3: Fetch all open positions from Workable Public Widget API
   */
  public async fetchWorkableJobs(
    companyDomain: string,
    companyName: string,
    boardToken: string
  ): Promise<AtsJobPosting[]> {
    const safeToken = this.normalizeBoardToken(boardToken);
    if (!safeToken) return [];

    const data = await this.fetchAtsJson<{ jobs?: unknown[] }>(
      `https://apply.workable.com/api/v1/widget/accounts/${safeToken}?details=true`,
      `Workable for ${boardToken}`
    );
    if (!data || !Array.isArray(data.jobs)) return [];

    const results: AtsJobPosting[] = [];

    for (const rawItem of data.jobs) {
      const parsed = WorkableJobItemSchema.safeParse(rawItem);
      if (!parsed.success) continue;
      const item = parsed.data;

      const title = item.title.trim();
      if (!title) continue;

      const shortcode = (item.shortcode ?? "").trim();
      const canonicalShortcodeUrl =
        shortcode && POSTING_ID_RE.test(shortcode)
          ? `https://apply.workable.com/${safeToken}/j/${encodeURIComponent(shortcode)}/`
          : null;

      const rawApplyUrl =
        (item.url ?? "").trim() ||
        (item.shortlink ?? "").trim() ||
        (item.application_url ?? "").trim() ||
        canonicalShortcodeUrl;
      const rawJobUrl =
        (item.shortlink ?? "").trim() ||
        (item.url ?? "").trim() ||
        canonicalShortcodeUrl;

      const rawDept = Array.isArray(item.department)
        ? (item.department[0] ?? "")
        : (item.department ?? item.function ?? "");
      const department = rawDept.trim() || "Engineering";

      const firstVisibleLoc = item.locations?.find((loc) => loc.hidden !== true);
      const baseLoc =
        dedupeJoinLocationParts([item.city, item.state, item.country]) ||
        dedupeJoinLocationParts([
          firstVisibleLoc?.city,
          firstVisibleLoc?.region,
          firstVisibleLoc?.country,
        ]);

      let locationName = baseLoc;
      if (item.telecommuting === true && !/\bremote\b/i.test(locationName)) {
        locationName = locationName ? `${locationName} (Remote)` : "Remote";
      }
      if (!locationName) {
        locationName = item.telecommuting === false ? "Onsite" : "Remote";
      }

      const plainDesc = stripHtmlToSummary(item.description, SUMMARY_MAX_CHARS);
      const classified = classifyRemoteWork({
        title,
        location: locationName,
        description: plainDesc,
        isRemote: typeof item.telecommuting === "boolean" ? item.telecommuting : undefined,
      });

      const skills = this.detectSkills(`${title} ${plainDesc}`);
      const seniority = inferSeniority(title);
      const techCategory = inferTechCategory(title, skills);
      const employmentType = normalizeAtsEmploymentType(item.employment_type, seniority);

      const posting = this.finalizePosting({
        companyDomain,
        companyName,
        title,
        department,
        employmentType,
        location: locationName,
        isRemote: classified.isRemote,
        remoteScope: classified.remoteScope,
        rawApplyUrl,
        rawJobUrl,
        descriptionSummary: plainDesc || `${companyName} is hiring a ${title}`,
        skills,
        seniorityLevel: seniority,
        techCategory,
        postedAt: postedAtMillis(item.published_on) ?? postedAtMillis(item.created_at),
      });
      if (posting) results.push(posting);
    }

    return results;
  }

  private detectSkills(text: string): string[] {
    const keywords = [
      "TypeScript", "JavaScript", "Python", "Rust", "Go", "Golang", "C++",
      "React", "Next.js", "Vue", "Node.js", "Ruby", "Rails", "PostgreSQL",
      "SQLite", "ClickHouse", "AWS", "Kubernetes", "Docker", "GraphQL", "LLM", "AI"
    ];
    const found = new Set<string>();
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const boundaryStart = /^\w/.test(kw) ? "\\b" : "";
      const boundaryEnd = /\w$/.test(kw) ? "\\b" : "";
      if (new RegExp(`${boundaryStart}${escaped}${boundaryEnd}`, "i").test(text)) {
        found.add(kw);
      }
    }
    return Array.from(found);
  }
}
