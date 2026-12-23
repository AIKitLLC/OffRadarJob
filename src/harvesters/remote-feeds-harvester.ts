/**
 * Public Remote Job Feeds Harvester (Remotive & Arbeitnow).
 *
 * Covers ALL remote work types and disciplines:
 * - Worldwide / Anywhere, US-Remote, Americas, EMEA / Europe, APAC, Timezone-Bound, Hybrid
 * - Full-time, Part-time, Contract / Freelance, Internship
 * - Both Tech and Non-Tech remote categories (Engineering, AI/ML, Product, Design,
 *   Marketing, Sales, Customer Support, Finance, HR, Operations, Writing, QA)
 *
 * Safety invariants (AGENTS.md):
 * - Bounded AbortController timeout (8s) and response size cap (2 MB).
 * - Runtime Zod schema validation on every feed payload.
 * - Strict SSRF / URL validation (validateApplyUrl + isIgnoredSourceDomain) on every posting.
 */

import { z } from "zod";
import type { ID1Database } from "../db/types.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
  LogRepository,
} from "../db/repositories.js";
import type {
  Company,
  EmploymentType,
  Job,
  SeniorityLevel,
  TechCategory,
} from "../types/domain.js";
import { inferSeniority, inferTechCategory } from "./public-source-harvester.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain } from "../utils/source-policy.js";
import { validateApplyUrl } from "../services/apply-url-guard.js";

const FEED_TIMEOUT_MS = 8_000;
const FEED_MAX_BYTES = 2 * 1024 * 1024;
const MAX_FEED_ITEMS = 100;

export interface RemoteFeedJob {
  source: "remotive" | "arbeitnow";
  externalId: string;
  companyName: string;
  companyDomain: string;
  websiteUrl: string;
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
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  salaryCurrency?: string | undefined;
  postedAt?: number | undefined;
}

const RemotiveItemSchema = z.object({
  id: z.union([z.number(), z.string()]),
  url: z.string().min(1),
  title: z.string().min(1),
  company_name: z.string().min(1),
  company_logo: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  job_type: z.string().nullable().optional(),
  publication_date: z.string().nullable().optional(),
  candidate_required_location: z.string().nullable().optional(),
  salary: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
});

const RemotivePayloadSchema = z.object({
  jobs: z.array(RemotiveItemSchema).default([]),
});

const ArbeitnowItemSchema = z.object({
  slug: z.string().min(1),
  company_name: z.string().min(1),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  remote: z.boolean().optional(),
  url: z.string().min(1),
  tags: z.array(z.string()).optional(),
  job_types: z.array(z.string()).optional(),
  location: z.string().nullable().optional(),
  created_at: z.number().optional(),
});

const ArbeitnowPayloadSchema = z.object({
  data: z.array(ArbeitnowItemSchema).default([]),
});

function stripHtmlTags(raw: string | null | undefined, maxLen = 320): string {
  if (!raw) return "";
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function normalizeEmploymentType(raw: string | null | undefined): EmploymentType {
  const s = (raw ?? "").toLowerCase().trim();
  if (!s) return "full-time";
  if (s.includes("intern") || s.includes("werkstudent") || s.includes("co-op")) return "internship";
  if (s.includes("part")) return "part-time";
  if (s.includes("contract") || s.includes("freelance") || s.includes("temp") || s.includes("consult")) {
    return "contract";
  }
  if (s.includes("full")) return "full-time";
  return "other";
}

function isLikelyTechRole(title: string, category: string, tags: readonly string[]): boolean {
  const combined = `${title} ${category} ${tags.join(" ")}`.toLowerCase();
  if (
    /\b(software|engineer|developer|devops|sre|backend|frontend|fullstack|full-stack|data|machine learning|ai|ml|cloud|platform|security|cyber|qa|automation|product manager|designer|ux|ui|architect|embedded|ios|android|rust|golang|python|typescript|react|node|kubernetes|database|sql|analytics|it|sysadmin|support engineer|solutions engineer)\b/.test(
      combined
    )
  ) {
    return true;
  }
  if (
    /\b(marketing|sales|account executive|customer support|customer success|human resources|recruiter|finance|accounting|bookkeeper|legal|copywriter|content writer|social media|operations manager|virtual assistant|executive assistant|teaching|tutor|translator)\b/.test(
      combined
    )
  ) {
    return false;
  }
  return true;
}

function parseUsdSalaryRange(raw: string | null | undefined): {
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  salaryCurrency?: string | undefined;
} {
  if (!raw) return {};
  const text = raw.trim();
  if (!text || (!text.includes("$") && !/\busd\b/i.test(text))) return {};

  const matches = Array.from(text.matchAll(/\$?\s*(\d{2,3}(?:,\d{3})+(?:\.\d+)?|\d{2,3}\s*k)/gi));
  const values: number[] = [];
  for (const m of matches) {
    const token = (m[1] ?? "").toLowerCase().replace(/[\s,]/g, "");
    const num = token.endsWith("k") ? Number(token.slice(0, -1)) * 1000 : Number(token);
    if (Number.isFinite(num) && num >= 20_000 && num <= 1_500_000) {
      values.push(Math.round(num));
    }
  }
  if (values.length === 0) return {};
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return {
    salaryMin: lo,
    salaryMax: hi > lo ? hi : lo,
    salaryCurrency: "USD",
  };
}

function safeApplyUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const checked = validateApplyUrl(trimmed);
  if (!checked.ok) return null;
  if (isIgnoredSourceDomain(trimmed)) return null;
  return trimmed;
}

function domainSlugFromCompany(name: string, fallbackUrl: string): { domain: string; websiteUrl: string } {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (cleaned.length > 0) {
    try {
      const parsed = new URL(fallbackUrl);
      return {
        domain: `${cleaned}.remote-source`,
        websiteUrl: parsed.origin,
      };
    } catch {
      return {
        domain: `${cleaned}.remote-source`,
        websiteUrl: `https://${cleaned}.example`,
      };
    }
  }
  return { domain: "unknown.remote-source", websiteUrl: fallbackUrl };
}

function inferDepartmentFromCategory(category: string, isTech: boolean): string {
  const c = category.toLowerCase();
  if (c.includes("design") || c.includes("product")) return "Product & Design";
  if (c.includes("marketing") || c.includes("writing") || c.includes("content")) return "Growth & Marketing";
  if (c.includes("sales") || c.includes("business")) return "Sales";
  if (c.includes("support") || c.includes("success") || c.includes("customer")) return "Operations & Support";
  if (c.includes("finance") || c.includes("legal")) return "Finance & Legal";
  if (c.includes("hr") || c.includes("human resources") || c.includes("people")) return "People & HR";
  return isTech ? "Engineering" : "Operations & Support";
}

function parseIsoTimestamp(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/**
 * Pure parser for Remotive public JSON API payloads.
 */
export function parseRemotiveJobs(payload: unknown, limit = 50): RemoteFeedJob[] {
  const parsed = RemotivePayloadSchema.safeParse(payload);
  if (!parsed.success) return [];

  const boundedLimit = Math.min(MAX_FEED_ITEMS, Math.max(1, limit));
  const results: RemoteFeedJob[] = [];

  for (const item of parsed.data.jobs) {
    if (results.length >= boundedLimit) break;
    const applyUrl = safeApplyUrl(item.url);
    if (!applyUrl) continue;

    const location = (item.candidate_required_location ?? "Worldwide").trim() || "Worldwide";
    const description = stripHtmlTags(item.description, 320);
    const category = (item.category ?? "").trim();
    const tags = (item.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0).slice(0, 12);
    const classified = classifyRemoteWork({
      title: item.title,
      location,
      description,
      isRemote: true,
    });
    const isTechRole = isLikelyTechRole(item.title, category, tags);
    const salary = parseUsdSalaryRange(item.salary);
    const companyMeta = domainSlugFromCompany(item.company_name, applyUrl);
    const postedAt = parseIsoTimestamp(item.publication_date);

    results.push({
      source: "remotive",
      externalId: String(item.id),
      companyName: item.company_name.trim(),
      companyDomain: companyMeta.domain,
      websiteUrl: companyMeta.websiteUrl,
      title: item.title.trim(),
      department: inferDepartmentFromCategory(category, isTechRole),
      location,
      isRemote: classified.isRemote,
      remoteScope: classified.remoteScope,
      isAsyncFriendly: classified.isAsyncFriendly,
      employmentType: normalizeEmploymentType(item.job_type),
      isTechRole,
      techCategory: isTechRole ? inferTechCategory(item.title, tags) : "other_tech",
      seniorityLevel: inferSeniority(item.title),
      skills: tags,
      descriptionSummary: description || `${item.company_name} is hiring a remote ${item.title} (${location}).`,
      applyUrl,
      ...salary,
      ...(postedAt !== undefined ? { postedAt } : {}),
    });
  }

  return results;
}

/**
 * Pure parser for Arbeitnow public JSON API payloads.
 */
export function parseArbeitnowJobs(payload: unknown, limit = 50): RemoteFeedJob[] {
  const parsed = ArbeitnowPayloadSchema.safeParse(payload);
  if (!parsed.success) return [];

  const boundedLimit = Math.min(MAX_FEED_ITEMS, Math.max(1, limit));
  const results: RemoteFeedJob[] = [];

  for (const item of parsed.data.data) {
    if (results.length >= boundedLimit) break;
    const applyUrl = safeApplyUrl(item.url);
    if (!applyUrl) continue;

    const location = (item.location ?? (item.remote ? "Remote" : "Europe")).trim() || "Remote";
    const description = stripHtmlTags(item.description, 320);
    const tags = (item.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0).slice(0, 12);
    const jobTypesJoined = (item.job_types ?? []).join(" ");
    const classified = classifyRemoteWork({
      title: item.title,
      location,
      description,
      isRemote: item.remote === true ? true : undefined,
    });
    const isTechRole = isLikelyTechRole(item.title, tags.join(" "), tags);
    const companyMeta = domainSlugFromCompany(item.company_name, applyUrl);
    const postedAt =
      typeof item.created_at === "number" && Number.isFinite(item.created_at) && item.created_at > 0
        ? item.created_at * 1000
        : undefined;

    results.push({
      source: "arbeitnow",
      externalId: item.slug,
      companyName: item.company_name.trim(),
      companyDomain: companyMeta.domain,
      websiteUrl: companyMeta.websiteUrl,
      title: item.title.trim(),
      department: inferDepartmentFromCategory(tags.join(" "), isTechRole),
      location,
      isRemote: classified.isRemote,
      remoteScope: classified.remoteScope,
      isAsyncFriendly: classified.isAsyncFriendly,
      employmentType: normalizeEmploymentType(jobTypesJoined),
      isTechRole,
      techCategory: isTechRole ? inferTechCategory(item.title, tags) : "other_tech",
      seniorityLevel: inferSeniority(item.title),
      skills: tags,
      descriptionSummary: description || `${item.company_name} is hiring for ${item.title} (${location}).`,
      applyUrl,
      ...(postedAt !== undefined ? { postedAt } : {}),
    });
  }

  return results;
}

async function fetchJsonBounded(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "OffRadarJobRemoteHarvester/1.0 (+https://jobs.ai-kit.net)",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > FEED_MAX_BYTES) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class RemoteFeedsHarvester {
  public async harvestRemotive(limit = 50): Promise<RemoteFeedJob[]> {
    const bounded = Math.min(MAX_FEED_ITEMS, Math.max(1, limit));
    const payload = await fetchJsonBounded(`https://remotive.com/api/remote-jobs?limit=${bounded}`);
    if (!payload) return [];
    return parseRemotiveJobs(payload, bounded);
  }

  public async harvestArbeitnow(limit = 50): Promise<RemoteFeedJob[]> {
    const bounded = Math.min(MAX_FEED_ITEMS, Math.max(1, limit));
    const payload = await fetchJsonBounded("https://www.arbeitnow.com/api/job-board-api");
    if (!payload) return [];
    return parseArbeitnowJobs(payload, bounded);
  }

  public async harvestAll(limitPerFeed = 40): Promise<RemoteFeedJob[]> {
    const [remotive, arbeitnow] = await Promise.all([
      this.harvestRemotive(limitPerFeed),
      this.harvestArbeitnow(limitPerFeed),
    ]);
    return [...remotive, ...arbeitnow];
  }

  public async ingestIntoDatabase(
    db: ID1Database,
    jobs: readonly RemoteFeedJob[]
  ): Promise<{ companiesUpserted: number; jobsImported: number }> {
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const logRepo = new LogRepository(db);
    const startedAt = Date.now();

    const seenCompanies = new Set<string>();
    let companiesUpserted = 0;
    let jobsImported = 0;

    for (const item of jobs) {
      const safeId = item.companyDomain.replace(/[^a-z0-9]/g, "_").slice(0, 60);
      const companyId = `comp_rf_${safeId}`;
      const careerPageId = `page_rf_${item.source}_${safeId}`;

      if (!seenCompanies.has(companyId)) {
        seenCompanies.add(companyId);
        const company: Company = {
          id: companyId,
          domain: item.companyDomain,
          name: item.companyName,
          websiteUrl: item.websiteUrl,
          techStack: item.skills.slice(0, 10),
          socialLinks: {},
          locationHint: item.location,
          discoverySource: `remote_feed_${item.source}`,
          createdAt: startedAt,
          updatedAt: startedAt,
        };
        await companyRepo.upsert(company);
        await careerPageRepo.upsert({
          id: careerPageId,
          companyId,
          url: item.applyUrl,
          pageType: "custom",
          status: "active",
          lastCheckedAt: startedAt,
          createdAt: startedAt,
        });
        companiesUpserted += 1;
      }

      const contentHash = `rf_${item.source}_${item.externalId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)}`;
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
      id: `log_remote_feeds_${Date.now()}`,
      agentName: "remote_feeds_harvester",
      targetUrl: "harvest://remote-feeds",
      status: "success",
      durationMs: Date.now() - startedAt,
      message: `Remote feeds harvested ${jobs.length} postings (${companiesUpserted} companies, ${jobsImported} jobs ingested).`,
      metadata: { total: jobs.length, companiesUpserted, jobsImported },
      createdAt: Date.now(),
    });

    return { companiesUpserted, jobsImported };
  }
}
