/**
 * Offline dataset loader for the local stdio MCP server and rul-sqlite WASM analytics.
 * Zero network calls, zero login required.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { InMemoryD1Database } from "../db/in-memory-db.js";
import {
  CompanyRepository,
  JobRepository,
  detectUsRegion,
} from "../db/repositories.js";
import { CURATED_SEEDS } from "../seeds/seed-catalogue.js";
import { directoryManifest, directoryTsv } from "../seeds/remote-directory-data.js";
import { verifyDirectorySnapshot } from "../seeds/remote-directory-snapshot.js";
import {
  RUL_SQLITE_ENGINE_HEADER,
  ensureRulSqliteReady,
} from "../analytics/rul-sqlite-runtime.js";
import {
  classifyRemoteWork,
  isValidEmploymentType,
} from "../utils/remote-classifier.js";
import { normalizeDomain } from "../utils/source-policy.js";
import type {
  ApplyType,
  Company,
  EmploymentType,
  Job,
  SeniorityLevel,
  TechCategory,
  UsRegion,
} from "../types/domain.js";

const MAX_SNAPSHOT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_CONTRIBUTION_FILE_BYTES = 1 * 1024 * 1024;
const MAX_SQLITE_COMPANIES = 5_000;
const MAX_SQLITE_JOBS = 10_000;

export interface OfflineDatasetOptions {
  snapshotPath?: string | undefined;
  sqlitePath?: string | undefined;
  includeBuiltInDirectory?: boolean | undefined;
  includeCuratedSeeds?: boolean | undefined;
  includePublishedData?: boolean | undefined;
  publishedDataDir?: string | undefined;
}

export interface OfflineDatasetStats {
  companiesLoaded: number;
  jobsLoaded: number;
  remoteDirectoryCount: number;
  curatedSeedCount: number;
  snapshotJobsLoaded: number;
  sqliteJobsLoaded: number;
  publishedCompaniesLoaded: number;
  publishedJobsLoaded: number;
  contributionsLoaded: number;
  rulSqliteReady: boolean;
  engine: string;
}

export interface OfflineDatasetResult {
  db: InMemoryD1Database;
  companyRepo: CompanyRepository;
  jobRepo: JobRepository;
  stats: OfflineDatasetStats;
}

function safeParseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === "string");
  if (typeof raw === "string" && raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function safeParseJsonRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function normalizeEmploymentType(raw: unknown): EmploymentType {
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase().replace(/_/g, "-");
    if (isValidEmploymentType(lower)) return lower;
    if (lower.includes("part")) return "part-time";
    if (lower.includes("contract") || lower.includes("freelance")) return "contract";
    if (/\b(?:intern|interns|internship|werkstudent|co-op)\b/.test(lower)) return "internship";
    if (lower.includes("full")) return "full-time";
  }
  return "full-time";
}

function normalizeSeniority(raw: unknown): SeniorityLevel {
  const valid: ReadonlySet<string> = new Set([
    "intern",
    "new_grad",
    "junior",
    "mid",
    "senior",
    "lead",
    "founding",
  ]);
  return typeof raw === "string" && valid.has(raw) ? (raw as SeniorityLevel) : "mid";
}

function normalizeTechCategory(raw: unknown): TechCategory {
  const valid: ReadonlySet<string> = new Set([
    "ai_ml",
    "backend_systems",
    "frontend_ui",
    "fullstack",
    "devops_cloud",
    "product_design",
    "other_tech",
  ]);
  return typeof raw === "string" && valid.has(raw) ? (raw as TechCategory) : "fullstack";
}

function normalizeApplyType(raw: unknown): ApplyType {
  const valid: ReadonlySet<string> = new Set(["email", "url", "form", "discord", "x_dm"]);
  return typeof raw === "string" && valid.has(raw) ? (raw as ApplyType) : "url";
}

function normalizeUsRegion(raw: unknown): UsRegion | undefined {
  const valid: ReadonlySet<string> = new Set([
    "midwest",
    "west",
    "northeast",
    "south",
    "mountain",
    "remote",
    "other",
  ]);
  return typeof raw === "string" && valid.has(raw) ? (raw as UsRegion) : undefined;
}

function toEpochMs(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return fallback;
}

function toSafeUrl(raw: unknown, fallbackHost?: string): string {
  if (typeof raw === "string" && /^https?:\/\//i.test(raw.trim())) {
    return raw.trim();
  }
  if (fallbackHost) return `https://${fallbackHost}`;
  return "https://example.invalid";
}

function sanitizeId(prefix: string, raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return `${prefix}_${slug || "item"}`;
}

function normalizeCompanyInput(raw: Record<string, unknown>, now: number): Company | null {
  const rawName = typeof raw["name"] === "string" ? raw["name"].trim() : "";
  const rawWebsite =
    typeof raw["websiteUrl"] === "string"
      ? raw["websiteUrl"]
      : typeof raw["website_url"] === "string"
        ? raw["website_url"]
        : "";
  const rawDomain = typeof raw["domain"] === "string" ? raw["domain"].trim() : "";
  let domain = rawDomain ? normalizeDomain(rawDomain) : "";
  if (!domain && rawWebsite) {
    try {
      domain = normalizeDomain(new URL(rawWebsite).hostname);
    } catch {
      domain = "";
    }
  }
  if (!domain && !rawName) return null;
  if (!domain) domain = `${sanitizeId("co", rawName)}.offline.local`;

  const id =
    typeof raw["id"] === "string" && raw["id"].trim().length > 0
      ? raw["id"].trim()
      : sanitizeId("comp", domain);
  const name = rawName || domain;
  const locationHint =
    typeof raw["locationHint"] === "string"
      ? raw["locationHint"]
      : typeof raw["location_hint"] === "string"
        ? raw["location_hint"]
        : null;
  const regionRaw = raw["usRegion"] ?? raw["us_region"];
  const detectedRegion = normalizeUsRegion(regionRaw) ?? (locationHint ? detectUsRegion(locationHint) : "other");
  const isMidwest =
    typeof raw["isMidwest"] === "boolean"
      ? raw["isMidwest"]
      : raw["is_midwest"] === 1 || raw["is_midwest"] === true || detectedRegion === "midwest";
  const remoteFriendly = raw["remoteFriendly"] === true;
  const resolvedRegion: UsRegion =
    normalizeUsRegion(regionRaw) ??
    (locationHint ? detectUsRegion(locationHint) : remoteFriendly ? "remote" : "other");

  return {
    id,
    domain,
    name,
    tagline:
      typeof raw["tagline"] === "string" ? raw["tagline"] : null,
    description:
      typeof raw["description"] === "string" ? raw["description"] : null,
    websiteUrl: toSafeUrl(rawWebsite, domain),
    industry: typeof raw["industry"] === "string" ? raw["industry"] : null,
    techStack: safeParseJsonArray(raw["techStack"] ?? raw["tech_stack"]),
    socialLinks: {},
    headcountEstimate:
      typeof raw["headcountEstimate"] === "string"
        ? raw["headcountEstimate"]
        : typeof raw["headcount_estimate"] === "string"
          ? raw["headcount_estimate"]
          : null,
    locationHint,
    discoverySource:
      typeof raw["discoverySource"] === "string"
        ? raw["discoverySource"]
        : typeof raw["discovery_source"] === "string"
          ? raw["discovery_source"]
          : typeof raw["sourceId"] === "string"
            ? raw["sourceId"]
            : raw["kind"] === "company"
              ? "community_contribution"
              : "offline_snapshot",
    isMidwest: isMidwest || resolvedRegion === "midwest",
    usRegion: resolvedRegion,
    fundingStage:
      typeof raw["fundingStage"] === "string"
        ? raw["fundingStage"]
        : typeof raw["funding_stage"] === "string"
          ? raw["funding_stage"]
          : null,
    totalFunding:
      typeof raw["totalFunding"] === "string"
        ? raw["totalFunding"]
        : typeof raw["total_funding"] === "string"
          ? raw["total_funding"]
          : null,
    valuationEstimate:
      typeof raw["valuationEstimate"] === "string"
        ? raw["valuationEstimate"]
        : typeof raw["valuation_estimate"] === "string"
          ? raw["valuation_estimate"]
          : null,
    companyTier:
      typeof raw["companyTier"] === "string"
        ? raw["companyTier"]
        : typeof raw["company_tier"] === "string"
          ? raw["company_tier"]
          : null,
    primaryDepartment:
      typeof raw["primaryDepartment"] === "string"
        ? raw["primaryDepartment"]
        : typeof raw["primary_department"] === "string"
          ? raw["primary_department"]
          : null,
    createdAt: toEpochMs(raw["createdAt"] ?? raw["created_at"] ?? raw["verifiedAt"] ?? raw["submittedAt"], now),
    updatedAt: toEpochMs(raw["updatedAt"] ?? raw["updated_at"] ?? raw["verifiedAt"] ?? raw["submittedAt"], now),
  };
}

function normalizeJobInput(
  raw: Record<string, unknown>,
  index: number,
  now: number
): Job | null {
  const title = typeof raw["title"] === "string" ? raw["title"].trim() : "";
  if (!title) return null;

  const companyDomain =
    typeof raw["companyDomain"] === "string" && raw["companyDomain"].trim().length > 0
      ? normalizeDomain(raw["companyDomain"].trim())
      : "";
  const companyName =
    typeof raw["companyName"] === "string"
      ? raw["companyName"]
      : typeof raw["company_name"] === "string"
        ? raw["company_name"]
        : null;
  const companyId =
    typeof raw["companyId"] === "string" && raw["companyId"].trim().length > 0
      ? raw["companyId"].trim()
      : typeof raw["company_id"] === "string" && raw["company_id"].trim().length > 0
        ? raw["company_id"].trim()
        : companyDomain
          ? sanitizeId("comp", companyDomain)
          : companyName
            ? sanitizeId("comp", companyName)
            : "comp_offline_unknown";
  const id =
    typeof raw["id"] === "string" && raw["id"].trim().length > 0
      ? raw["id"].trim()
      : sanitizeId("job_off", `${companyId}_${title}_${index}`);
  const location = typeof raw["location"] === "string" ? raw["location"] : null;
  const descriptionSummary =
    typeof raw["descriptionSummary"] === "string"
      ? raw["descriptionSummary"]
      : typeof raw["description_summary"] === "string"
        ? raw["description_summary"]
        : typeof raw["summary"] === "string"
          ? raw["summary"]
          : null;
  const rawContent =
    typeof raw["rawContent"] === "string"
      ? raw["rawContent"]
      : typeof raw["raw_content"] === "string"
        ? raw["raw_content"]
        : null;
  const rawIsRemote =
    raw["isRemote"] === true || raw["is_remote"] === 1 || raw["is_remote"] === true;
  const rawRemoteScope =
    typeof raw["remoteScope"] === "string"
      ? raw["remoteScope"]
      : typeof raw["remote_scope"] === "string"
        ? raw["remote_scope"]
        : undefined;

  const classification = classifyRemoteWork({
    title,
    location,
    description: descriptionSummary ?? rawContent ?? undefined,
    isRemote: rawIsRemote,
    remoteScope: rawRemoteScope,
  });

  const applyTarget =
    typeof raw["applyTarget"] === "string" && raw["applyTarget"].trim().length > 0
      ? raw["applyTarget"].trim()
      : typeof raw["apply_target"] === "string" && raw["apply_target"].trim().length > 0
        ? raw["apply_target"].trim()
        : typeof raw["applyUrl"] === "string" && raw["applyUrl"].trim().length > 0
          ? raw["applyUrl"].trim()
          : "https://example.invalid/apply";
  const firstSeenRaw = raw["firstSeenAt"] ?? raw["first_seen_at"] ?? raw["postedAt"] ?? raw["submittedAt"] ?? raw["verifiedAt"];
  const lastSeenRaw = raw["lastSeenAt"] ?? raw["last_seen_at"] ?? raw["verifiedAt"] ?? raw["submittedAt"];
  const firstSeenAt = toEpochMs(firstSeenRaw, now);
  const lastSeenAt = toEpochMs(lastSeenRaw, firstSeenAt);
  const postedAtRaw = raw["postedAt"] ?? raw["posted_at"];
  const postedAt = postedAtRaw != null ? toEpochMs(postedAtRaw, 0) || null : null;

  const salaryMinRaw = raw["salaryMin"] ?? raw["salary_min"];
  const salaryMaxRaw = raw["salaryMax"] ?? raw["salary_max"];
  const salaryMin =
    typeof salaryMinRaw === "number" && Number.isFinite(salaryMinRaw) && salaryMinRaw > 0
      ? salaryMinRaw
      : null;
  const salaryMax =
    typeof salaryMaxRaw === "number" && Number.isFinite(salaryMaxRaw) && salaryMaxRaw > 0
      ? salaryMaxRaw
      : null;
  const salaryCurrencyRaw = raw["salaryCurrency"] ?? raw["salary_currency"];
  const salaryCurrency =
    typeof salaryCurrencyRaw === "string" && salaryCurrencyRaw.length === 3
      ? salaryCurrencyRaw.toUpperCase()
      : salaryMin !== null || salaryMax !== null
        ? "USD"
        : null;

  const usRegion =
    normalizeUsRegion(raw["usRegion"] ?? raw["us_region"]) ??
    (location ? detectUsRegion(location) : classification.isRemote ? "remote" : "other");

  const isTechRole =
    typeof raw["isTechRole"] === "boolean"
      ? raw["isTechRole"]
      : raw["is_tech_role"] === 0
        ? false
        : true;

  return {
    id,
    companyId,
    careerPageId:
      typeof raw["careerPageId"] === "string"
        ? raw["careerPageId"]
        : typeof raw["career_page_id"] === "string"
          ? raw["career_page_id"]
          : `page_${companyId}`,
    title,
    department: typeof raw["department"] === "string" ? raw["department"] : null,
    seniorityLevel: normalizeSeniority(raw["seniorityLevel"] ?? raw["seniority_level"]),
    techCategory: normalizeTechCategory(raw["techCategory"] ?? raw["tech_category"]),
    isTechRole,
    employmentType: normalizeEmploymentType(raw["employmentType"] ?? raw["employment_type"]),
    location,
    isRemote: classification.isRemote,
    remoteScope: classification.remoteScope,
    remoteCategory: classification.remoteScope,
    isAsyncFriendly: classification.isAsyncFriendly,
    salaryMin,
    salaryMax,
    salaryCurrency,
    skills: safeParseJsonArray(raw["skills"]),
    descriptionSummary,
    rawContent,
    applyType: normalizeApplyType(raw["applyType"] ?? raw["apply_type"]),
    applyTarget,
    status: "open",
    contentHash:
      typeof raw["contentHash"] === "string" && raw["contentHash"].length > 0
        ? raw["contentHash"]
        : typeof raw["content_hash"] === "string" && raw["content_hash"].length > 0
          ? raw["content_hash"]
          : `hash_${id}`,
    companyName,
    companyWebsite:
      typeof raw["companyWebsite"] === "string"
        ? raw["companyWebsite"]
        : typeof raw["company_website"] === "string"
          ? raw["company_website"]
          : companyDomain
            ? `https://${companyDomain}`
            : null,
    firstSeenAt,
    lastSeenAt,
    postedAt,
    isMidwest:
      typeof raw["isMidwest"] === "boolean"
        ? raw["isMidwest"]
        : raw["is_midwest"] === 1 || usRegion === "midwest",
    usRegion,
  };
}

async function ensureCompanyForJob(
  companyRepo: CompanyRepository,
  knownCompanyIds: Set<string>,
  knownDomains: Set<string>,
  domainToCompanyId: Map<string, string>,
  job: Job,
  now: number
): Promise<boolean> {
  if (knownCompanyIds.has(job.companyId)) return false;
  let websiteDomain = "";
  if (job.companyWebsite) {
    try {
      websiteDomain = normalizeDomain(new URL(job.companyWebsite).hostname);
    } catch {
      websiteDomain = "";
    }
  }
  if (websiteDomain) {
    const existingId = domainToCompanyId.get(websiteDomain);
    if (existingId) {
      job.companyId = existingId;
      return false;
    }
  }
  const domainFallback = `${sanitizeId("co", job.companyId)}.offline.local`;
  let domain = websiteDomain || domainFallback;
  if (knownDomains.has(domain)) {
    const existingId = domainToCompanyId.get(domain);
    if (existingId) {
      job.companyId = existingId;
      return false;
    }
    domain = domainFallback;
  }
  await companyRepo.upsert({
    id: job.companyId,
    domain,
    name: job.companyName ?? job.companyId,
    websiteUrl: toSafeUrl(job.companyWebsite, domain),
    techStack: job.skills.slice(0, 8),
    socialLinks: {},
    discoverySource: "offline_snapshot",
    isMidwest: job.isMidwest ?? false,
    usRegion: job.usRegion ?? (job.isRemote ? "remote" : "other"),
    createdAt: now,
    updatedAt: now,
  });
  knownCompanyIds.add(job.companyId);
  knownDomains.add(domain);
  domainToCompanyId.set(domain, job.companyId);
  return true;
}

export async function loadOfflineDataset(
  opts: OfflineDatasetOptions = {}
): Promise<OfflineDatasetResult> {
  const db = new InMemoryD1Database();
  const companyRepo = new CompanyRepository(db);
  const jobRepo = new JobRepository(db);
  const now = Date.now();

  const knownCompanyIds = new Set<string>();
  const knownDomains = new Set<string>();
  const domainToCompanyId = new Map<string, string>();
  let remoteDirectoryCount = 0;
  let curatedSeedCount = 0;
  let snapshotJobsLoaded = 0;
  let sqliteJobsLoaded = 0;
  let publishedCompaniesLoaded = 0;
  let publishedJobsLoaded = 0;
  let contributionsLoaded = 0;

  // 1. Built-in verified remote-first directory snapshot (zero network)
  if (opts.includeBuiltInDirectory !== false) {
    const bytes = new TextEncoder().encode(directoryTsv);
    const verified = await verifyDirectorySnapshot(
      bytes,
      directoryManifest,
      directoryManifest.upstream_version,
      directoryManifest.sha256
    );
    for (const seed of verified.seeds) {
      if (seed.table !== "remote_companies" || !seed.hostHint) continue;
      const domain = normalizeDomain(seed.hostHint);
      if (!domain || knownDomains.has(domain)) continue;
      const id = sanitizeId("rdir", domain);
      await companyRepo.upsert({
        id,
        domain,
        name: seed.name,
        description: seed.description || null,
        websiteUrl: toSafeUrl(seed.rawUrl, domain),
        techStack: [],
        socialLinks: {},
        locationHint: "Remote (Global)",
        discoverySource: "remote_directory_offline",
        isMidwest: false,
        usRegion: "remote",
        companyTier: "remote_dna",
        createdAt: verified.retrievedAt,
        updatedAt: verified.retrievedAt,
      });
      knownCompanyIds.add(id);
      knownDomains.add(domain);
      domainToCompanyId.set(domain, id);
      remoteDirectoryCount += 1;
    }
  }

  // 2. Built-in curated SMB / Midwest / Remote seed catalogue (zero network)
  if (opts.includeCuratedSeeds !== false) {
    for (const seed of CURATED_SEEDS) {
      let domain = "";
      try {
        domain = normalizeDomain(new URL(seed.url).hostname);
      } catch {
        continue;
      }
      if (!domain || knownDomains.has(domain)) continue;
      const id = sanitizeId("seed", domain);
      const usRegion = detectUsRegion(seed.region);
      await companyRepo.upsert({
        id,
        domain,
        name: seed.name,
        description: seed.notes ?? null,
        websiteUrl: toSafeUrl(seed.url, domain),
        techStack: [],
        socialLinks: {},
        headcountEstimate: seed.headcount ?? null,
        locationHint: seed.region,
        discoverySource: "curated_seed_offline",
        isMidwest: usRegion === "midwest" || seed.category === "midwest_boutique",
        usRegion: seed.category === "remote_global" ? "remote" : usRegion,
        companyTier: seed.category,
        createdAt: now,
        updatedAt: now,
      });
      knownCompanyIds.add(id);
      knownDomains.add(domain);
      domainToCompanyId.set(domain, id);
      curatedSeedCount += 1;
    }
  }

  // 2b. Optional auto-discovered published Open Data NDJSON + community contributions
  if (opts.includePublishedData !== false) {
    const dataDir = opts.publishedDataDir ?? join(process.cwd(), "data");
    const pubCompaniesPath = join(dataDir, "published", "companies.ndjson");
    if (existsSync(pubCompaniesPath)) {
      const fileStat = statSync(pubCompaniesPath);
      if (fileStat.size <= MAX_SNAPSHOT_FILE_BYTES) {
        const lines = readFileSync(pubCompaniesPath, "utf8").split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const rec = safeParseJsonRecord(JSON.parse(trimmed));
            const company = normalizeCompanyInput(rec, now);
            if (!company) continue;
            if (knownDomains.has(company.domain) || knownCompanyIds.has(company.id)) continue;
            await companyRepo.upsert(company);
            knownCompanyIds.add(company.id);
            knownDomains.add(company.domain);
            domainToCompanyId.set(company.domain, company.id);
            publishedCompaniesLoaded += 1;
          } catch {
            // Skip malformed NDJSON line gracefully in offline loader.
          }
        }
      }
    }

    const pubJobsPath = join(dataDir, "published", "jobs.ndjson");
    if (existsSync(pubJobsPath)) {
      const fileStat = statSync(pubJobsPath);
      if (fileStat.size <= MAX_SNAPSHOT_FILE_BYTES) {
        const lines = readFileSync(pubJobsPath, "utf8").split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i]?.trim() ?? "";
          if (!trimmed) continue;
          try {
            const rec = safeParseJsonRecord(JSON.parse(trimmed));
            if (typeof rec["status"] === "string" && rec["status"] !== "open") continue;
            const job = normalizeJobInput(rec, i, now);
            if (!job) continue;
            await ensureCompanyForJob(companyRepo, knownCompanyIds, knownDomains, domainToCompanyId, job, now);
            await jobRepo.upsert(job);
            publishedJobsLoaded += 1;
          } catch {
            // Skip malformed NDJSON line gracefully in offline loader.
          }
        }
      }
    }

    const contribCompaniesDir = join(dataDir, "contributions", "companies");
    if (existsSync(contribCompaniesDir)) {
      const files = readdirSync(contribCompaniesDir)
        .filter((name) => name.endsWith(".json"))
        .sort();
      for (const file of files) {
        const fullPath = join(contribCompaniesDir, file);
        try {
          const fileStat = statSync(fullPath);
          if (!fileStat.isFile() || fileStat.size > MAX_CONTRIBUTION_FILE_BYTES) continue;
          const rec = safeParseJsonRecord(JSON.parse(readFileSync(fullPath, "utf8")));
          const company = normalizeCompanyInput(rec, now);
          if (!company) continue;
          if (knownDomains.has(company.domain) || knownCompanyIds.has(company.id)) continue;
          await companyRepo.upsert(company);
          knownCompanyIds.add(company.id);
          knownDomains.add(company.domain);
          domainToCompanyId.set(company.domain, company.id);
          contributionsLoaded += 1;
        } catch {
          // Skip invalid contribution JSON gracefully in offline loader.
        }
      }
    }

    const contribJobsDir = join(dataDir, "contributions", "jobs");
    if (existsSync(contribJobsDir)) {
      const files = readdirSync(contribJobsDir)
        .filter((name) => name.endsWith(".json"))
        .sort();
      for (let i = 0; i < files.length; i++) {
        const fullPath = join(contribJobsDir, files[i]!);
        try {
          const fileStat = statSync(fullPath);
          if (!fileStat.isFile() || fileStat.size > MAX_CONTRIBUTION_FILE_BYTES) continue;
          const rec = safeParseJsonRecord(JSON.parse(readFileSync(fullPath, "utf8")));
          const job = normalizeJobInput(rec, i, now);
          if (!job) continue;
          await ensureCompanyForJob(companyRepo, knownCompanyIds, knownDomains, domainToCompanyId, job, now);
          await jobRepo.upsert(job);
          contributionsLoaded += 1;
        } catch {
          // Skip invalid contribution JSON gracefully in offline loader.
        }
      }
    }
  }

  // 3. Optional JSON snapshot ({ companies?, jobs? }, { items: [...] }, or Job[])
  if (opts.snapshotPath) {
    const fileStat = statSync(opts.snapshotPath);
    if (fileStat.size > MAX_SNAPSHOT_FILE_BYTES) {
      throw new Error(`Snapshot exceeds max size (${MAX_SNAPSHOT_FILE_BYTES} bytes)`);
    }
    const rawText = readFileSync(opts.snapshotPath, "utf8");
    const parsed: unknown = JSON.parse(rawText);

    let rawCompanies: unknown[] = [];
    let rawJobs: unknown[] = [];
    if (Array.isArray(parsed)) {
      rawJobs = parsed;
    } else if (typeof parsed === "object" && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj["companies"])) rawCompanies = obj["companies"];
      if (Array.isArray(obj["jobs"])) rawJobs = obj["jobs"];
      else if (Array.isArray(obj["items"])) rawJobs = obj["items"];
    }

    for (const item of rawCompanies) {
      const rec = safeParseJsonRecord(item);
      const company = normalizeCompanyInput(rec, now);
      if (!company) continue;
      if (knownDomains.has(company.domain) || knownCompanyIds.has(company.id)) continue;
      await companyRepo.upsert(company);
      knownCompanyIds.add(company.id);
      knownDomains.add(company.domain);
      domainToCompanyId.set(company.domain, company.id);
    }

    for (let i = 0; i < rawJobs.length; i++) {
      const rec = safeParseJsonRecord(rawJobs[i]);
      const job = normalizeJobInput(rec, i, now);
      if (!job) continue;
      await ensureCompanyForJob(companyRepo, knownCompanyIds, knownDomains, domainToCompanyId, job, now);
      await jobRepo.upsert(job);
      snapshotJobsLoaded += 1;
    }
  }

  // 4. Optional local SQLite DB (read-only via node:sqlite DatabaseSync)
  if (opts.sqlitePath) {
    const sqliteMod = await import("node:sqlite");
    const sqliteDb = new sqliteMod.DatabaseSync(opts.sqlitePath, { readOnly: true });
    try {
      const tableRows = sqliteDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name?: string }>;
      const tables = new Set(tableRows.map((r) => String(r.name ?? "")));

      if (tables.has("companies")) {
        const rows = sqliteDb
          .prepare(`SELECT * FROM companies LIMIT ${MAX_SQLITE_COMPANIES}`)
          .all() as Array<Record<string, unknown>>;
        for (const row of rows) {
          const company = normalizeCompanyInput(row, now);
          if (!company) continue;
          if (knownDomains.has(company.domain) || knownCompanyIds.has(company.id)) continue;
          await companyRepo.upsert(company);
          knownCompanyIds.add(company.id);
          knownDomains.add(company.domain);
          domainToCompanyId.set(company.domain, company.id);
        }
      }

      if (tables.has("jobs")) {
        const rows = sqliteDb
          .prepare(`SELECT * FROM jobs WHERE status = 'open' LIMIT ${MAX_SQLITE_JOBS}`)
          .all() as Array<Record<string, unknown>>;
        for (let i = 0; i < rows.length; i++) {
          const job = normalizeJobInput(rows[i] ?? {}, i, now);
          if (!job) continue;
          await ensureCompanyForJob(companyRepo, knownCompanyIds, knownDomains, domainToCompanyId, job, now);
          await jobRepo.upsert(job);
          sqliteJobsLoaded += 1;
        }
      }
    } finally {
      sqliteDb.close();
    }
  }

  const rulSqliteReady = ensureRulSqliteReady();
  const [companiesLoaded, jobsLoaded] = await Promise.all([
    companyRepo.count(),
    jobRepo.count(),
  ]);

  return {
    db,
    companyRepo,
    jobRepo,
    stats: {
      companiesLoaded,
      jobsLoaded,
      remoteDirectoryCount,
      curatedSeedCount,
      snapshotJobsLoaded,
      sqliteJobsLoaded,
      publishedCompaniesLoaded,
      publishedJobsLoaded,
      contributionsLoaded,
      rulSqliteReady,
      engine: RUL_SQLITE_ENGINE_HEADER,
    },
  };
}
