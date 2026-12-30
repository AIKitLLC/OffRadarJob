/**
 * Deterministic public dataset compiler.
 *
 * Merges gathered upstream records + community JSON contributions
 * (`data/contributions/{companies,jobs}/*.json`), applies license gate,
 * deduplication, staleness pruning, deterministic sorting, SHA-256 checksums,
 * and total size cap (< 3 MB).
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { normalizeDomain } from "../utils/source-policy.js";
import {
  CompanySubmissionSchema,
  DEFAULT_MAX_JOB_AGE_DAYS,
  isPermissiveSpdxLicense,
  JobSubmissionSchema,
  MAX_PUBLISHED_BYTES,
  MAX_SUMMARY_CHARS,
  PERMISSIVE_SPDX_LICENSES,
  PublicCompanyRecordSchema,
  PublicDatasetManifestSchema,
  PublicJobRecordSchema,
  type CompanySubmission,
  type JobSubmission,
  type PermissiveSpdxLicense,
  type PublicCompanyRecord,
  type PublicDatasetManifest,
  type PublicJobRecord,
} from "./schemas.js";
import {
  dedupeSortedStrings,
  inferIsTechRole,
  inferSeniorityLevel,
  inferTechCategory,
  inferUsRegion,
  normalizeCanonicalUrlKey,
  sha256Hex,
  slugify,
  stableHash,
  stripTrackingParams,
  truncateSummary,
  validatePublicCompanyUrl,
  validatePublicJobApplyUrl,
} from "./sanitize.js";

export interface BuildDatasetInput {
  companies: PublicCompanyRecord[];
  jobs: PublicJobRecord[];
  companySubmissions?: CompanySubmission[] | undefined;
  jobSubmissions?: JobSubmission[] | undefined;
  generatedAt?: string | undefined;
  maxJobAgeDays?: number | undefined;
  maxPublishedBytes?: number | undefined;
}

export interface BuildDatasetOutput {
  companies: PublicCompanyRecord[];
  jobs: PublicJobRecord[];
  companiesNdjson: string;
  jobsNdjson: string;
  manifest: PublicDatasetManifest;
}

export function convertCompanySubmissionToRecord(
  sub: CompanySubmission,
  fallbackNow: string
): PublicCompanyRecord | null {
  const siteCheck = validatePublicCompanyUrl(sub.websiteUrl);
  const careersCheck = validatePublicCompanyUrl(sub.careersUrl);
  if (!siteCheck.ok || !careersCheck.ok) return null;

  const id = `comp_${slugify(siteCheck.domain, 40)}_${stableHash(siteCheck.domain, 8)}`;
  const candidate: PublicCompanyRecord = {
    id,
    name: sub.name.trim(),
    domain: siteCheck.domain,
    websiteUrl: siteCheck.url,
    careersUrl: careersCheck.url,
    description: truncateSummary(sub.description),
    locationHint: truncateSummary(sub.locationHint, 160),
    techStack: dedupeSortedStrings(sub.techStack ?? [], 20),
    headcountEstimate: sub.headcountEstimate ? truncateSummary(sub.headcountEstimate, 40) : null,
    usRegion: inferUsRegion(sub.locationHint, sub.remoteFriendly),
    remoteFriendly: sub.remoteFriendly,
    sourceId: "community-contributions",
    sourceRepo: "AIKitLLC/OffRadarJob",
    sourceUrl: sub.issueNumber
      ? `https://github.com/AIKitLLC/OffRadarJob/issues/${sub.issueNumber}`
      : "https://github.com/AIKitLLC/OffRadarJob/tree/main/data/contributions/companies",
    license: "CC0-1.0",
    attribution: sub.contributor
      ? `Community contribution by @${sub.contributor} (CC0-1.0)`
      : "OffRadarJob Community Contributions (CC0-1.0)",
    contributor: sub.contributor ?? null,
    verifiedAt: sub.submittedAt || fallbackNow,
    updatedAt: sub.submittedAt || fallbackNow,
  };
  const parsed = PublicCompanyRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function convertJobSubmissionToRecord(
  sub: JobSubmission,
  fallbackNow: string
): PublicJobRecord | null {
  const applyCheck = validatePublicJobApplyUrl(sub.applyUrl);
  const siteCheck = validatePublicCompanyUrl(sub.companyWebsite);
  if (!applyCheck.ok || !siteCheck.ok) return null;

  const skills = dedupeSortedStrings(sub.skills ?? [], 20);
  const summary = truncateSummary(sub.summary);
  const classification = classifyRemoteWork({
    title: sub.title,
    location: sub.location,
    remoteScope: sub.remoteScope,
    description: summary ?? undefined,
  });
  const seniorityLevel = sub.seniorityLevel ?? inferSeniorityLevel(sub.title);
  const techCategory = sub.techCategory ?? inferTechCategory(sub.title, skills);
  const isTechRole = inferIsTechRole(sub.title);
  const usRegion = inferUsRegion(sub.location, classification.isRemote);

  const idKey = `${siteCheck.domain}|${sub.title.toLowerCase()}|${applyCheck.url.toLowerCase()}`;
  const id = `job_${slugify(sub.companyName, 18)}_${stableHash(idKey, 12)}`;

  const candidate: PublicJobRecord = {
    id,
    companyName: sub.companyName.trim(),
    companyDomain: siteCheck.domain,
    title: sub.title.trim(),
    location: sub.location.trim(),
    isRemote: classification.isRemote,
    remoteScope: classification.remoteScope,
    employmentType: sub.employmentType,
    seniorityLevel,
    techCategory,
    isTechRole,
    isAsyncFriendly: classification.isAsyncFriendly,
    usRegion,
    applyType: "url",
    applyTarget: applyCheck.url,
    summary,
    skills,
    salaryMin: sub.salaryMin ?? null,
    salaryMax: sub.salaryMax ?? null,
    salaryCurrency: sub.salaryCurrency ?? null,
    postedAt: sub.postedAt ?? null,
    sourceId: "community-contributions",
    sourceRepo: "AIKitLLC/OffRadarJob",
    sourceUrl: sub.sourceUrl
      ? stripTrackingParams(sub.sourceUrl)
      : sub.issueNumber
        ? `https://github.com/AIKitLLC/OffRadarJob/issues/${sub.issueNumber}`
        : "https://github.com/AIKitLLC/OffRadarJob/tree/main/data/contributions/jobs",
    license: "CC0-1.0",
    attribution: sub.contributor
      ? `Community contribution by @${sub.contributor} (CC0-1.0)`
      : "OffRadarJob Community Contributions (CC0-1.0)",
    contributor: sub.contributor ?? null,
    verifiedAt: sub.submittedAt || fallbackNow,
    status: "open",
  };
  const parsed = PublicJobRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function mergeCompanyRecords(
  existing: PublicCompanyRecord,
  incoming: PublicCompanyRecord
): PublicCompanyRecord {
  // Prefer richer metadata while preserving earlier verified attribution when incoming is sparse
  const mergedTech = dedupeSortedStrings([...existing.techStack, ...incoming.techStack], 20);
  const preferIncoming =
    incoming.sourceId === "community-contributions" ||
    (!existing.description && Boolean(incoming.description)) ||
    incoming.updatedAt > existing.updatedAt;

  return {
    ...existing,
    description:
      (incoming.description?.length ?? 0) > (existing.description?.length ?? 0)
        ? incoming.description
        : existing.description,
    careersUrl: existing.careersUrl ?? incoming.careersUrl,
    locationHint:
      existing.locationHint && existing.locationHint !== "Remote"
        ? existing.locationHint
        : incoming.locationHint ?? existing.locationHint,
    headcountEstimate: existing.headcountEstimate ?? incoming.headcountEstimate,
    techStack: mergedTech,
    usRegion: existing.usRegion !== "other" ? existing.usRegion : incoming.usRegion,
    contributor: existing.contributor ?? incoming.contributor,
    sourceId: preferIncoming ? incoming.sourceId : existing.sourceId,
    sourceRepo: preferIncoming ? incoming.sourceRepo : existing.sourceRepo,
    sourceUrl: preferIncoming ? incoming.sourceUrl : existing.sourceUrl,
    license: preferIncoming ? incoming.license : existing.license,
    attribution: preferIncoming ? incoming.attribution : existing.attribution,
    updatedAt: incoming.updatedAt > existing.updatedAt ? incoming.updatedAt : existing.updatedAt,
  };
}

function isJobStale(job: PublicJobRecord, referenceMs: number, maxAgeDays: number): boolean {
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  const dateStr = job.postedAt ?? job.verifiedAt;
  const parsedMs = Date.parse(dateStr);
  if (Number.isNaN(parsedMs)) return false;
  return referenceMs - parsedMs > maxAgeMs;
}

const SHARED_ATS_HOSTS: ReadonlySet<string> = new Set([
  "apply.workable.com",
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.ashbyhq.com",
  "jobs.lever.co",
  "jobs.smartrecruiters.com",
  "ats.rippling.com",
  "app.careerpuck.com",
]);

const GENERIC_ATS_SEGMENTS: ReadonlySet<string> = new Set([
  "j",
  "job",
  "jobs",
  "apply",
  "embed",
  "v1",
  "job-board",
]);

export function buildPostingEmployerKey(
  job: Pick<PublicJobRecord, "companyDomain" | "companyName" | "applyTarget">
): string {
  const domain = normalizeDomain(job.companyDomain);
  if (!SHARED_ATS_HOSTS.has(domain)) {
    return domain;
  }

  let slug = "";
  try {
    const parsed = new URL(job.applyTarget);
    const segments = parsed.pathname
      .split("/")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (domain === "app.careerpuck.com" && segments[0] === "job-board" && segments[1]) {
      slug = segments[1];
    } else if (segments[0] && !GENERIC_ATS_SEGMENTS.has(segments[0])) {
      slug = segments[0];
    }
  } catch {
    // Fall back to normalized companyName when applyTarget is not a full URL
  }

  if (!slug) {
    slug = job.companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  return slug ? `${domain}:${slug}` : domain;
}

export function buildPublicDataset(input: BuildDatasetInput): BuildDatasetOutput {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const referenceMs = Date.parse(generatedAt);
  const maxJobAgeDays = input.maxJobAgeDays ?? DEFAULT_MAX_JOB_AGE_DAYS;
  const maxPublishedBytes = input.maxPublishedBytes ?? MAX_PUBLISHED_BYTES;

  // 1) Collect & validate all companies
  const companyByDomain = new Map<string, PublicCompanyRecord>();
  let deduplicatedCompanies = 0;

  const allCompanyCandidates: PublicCompanyRecord[] = [];
  for (const c of input.companies) {
    if (!isPermissiveSpdxLicense(c.license)) {
      throw new Error(`Refusing company record "${c.id}" with non-permissive license "${c.license}"`);
    }
    const parsed = PublicCompanyRecordSchema.safeParse(c);
    if (parsed.success) allCompanyCandidates.push(parsed.data);
  }

  let contribCompanyCount = 0;
  for (const sub of input.companySubmissions ?? []) {
    const rec = convertCompanySubmissionToRecord(sub, generatedAt);
    if (rec) {
      allCompanyCandidates.push(rec);
      contribCompanyCount++;
    }
  }

  for (const rec of allCompanyCandidates) {
    const key = normalizeDomain(rec.domain);
    const existing = companyByDomain.get(key);
    if (existing) {
      deduplicatedCompanies++;
      companyByDomain.set(key, mergeCompanyRecords(existing, rec));
    } else {
      companyByDomain.set(key, rec);
    }
  }

  const companies = [...companyByDomain.values()].sort((a, b) =>
    a.domain === b.domain ? a.name.localeCompare(b.name) : a.domain.localeCompare(b.domain)
  );

  // 2) Collect, prune stale, & deduplicate jobs
  const jobByApplyKey = new Map<string, PublicJobRecord>();
  const jobByPostingKey = new Map<string, PublicJobRecord>();
  let deduplicatedJobs = 0;
  let prunedStaleJobs = 0;

  const allJobCandidates: PublicJobRecord[] = [];
  for (const j of input.jobs) {
    if (!isPermissiveSpdxLicense(j.license)) {
      throw new Error(`Refusing job record "${j.id}" with non-permissive license "${j.license}"`);
    }
    const parsed = PublicJobRecordSchema.safeParse(j);
    if (parsed.success) allJobCandidates.push(parsed.data);
  }

  let contribJobCount = 0;
  for (const sub of input.jobSubmissions ?? []) {
    const rec = convertJobSubmissionToRecord(sub, generatedAt);
    if (rec) {
      allJobCandidates.push(rec);
      contribJobCount++;
    }
  }

  for (const job of allJobCandidates) {
    if (Number.isFinite(referenceMs) && isJobStale(job, referenceMs, maxJobAgeDays)) {
      prunedStaleJobs++;
      continue;
    }

    const applyKey =
      job.applyType === "email"
        ? `email:${job.applyTarget.toLowerCase()}`
        : `url:${normalizeCanonicalUrlKey(job.applyTarget)}`;
    const postingKey = `${buildPostingEmployerKey(job)}|${job.title
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()}|${job.location.toLowerCase().replace(/\s+/g, " ").trim()}`;

    if (jobByApplyKey.has(applyKey) || jobByPostingKey.has(postingKey)) {
      deduplicatedJobs++;
      continue;
    }
    jobByApplyKey.set(applyKey, job);
    jobByPostingKey.set(postingKey, job);
  }

  const jobs = [...jobByApplyKey.values()].sort((a, b) => {
    const c = a.companyDomain.localeCompare(b.companyDomain);
    if (c !== 0) return c;
    const t = a.title.localeCompare(b.title);
    if (t !== 0) return t;
    return a.id.localeCompare(b.id);
  });

  // 3) Serialize canonical NDJSON (one object per line + trailing newline)
  const companiesNdjson =
    companies.length > 0 ? `${companies.map((c) => JSON.stringify(c)).join("\n")}\n` : "";
  const jobsNdjson =
    jobs.length > 0 ? `${jobs.map((j) => JSON.stringify(j)).join("\n")}\n` : "";

  const companiesBytes = Buffer.byteLength(companiesNdjson, "utf8");
  const jobsBytes = Buffer.byteLength(jobsNdjson, "utf8");
  if (companiesBytes + jobsBytes > maxPublishedBytes) {
    throw new Error(
      `Published dataset exceeds size budget: ${companiesBytes + jobsBytes} bytes > ${maxPublishedBytes} bytes`
    );
  }

  // 4) Compute deterministic breakdown counts
  const bySource: Record<string, { companies: number; jobs: number; license: PermissiveSpdxLicense }> = {};
  const byLicense: Record<string, { companies: number; jobs: number }> = {};
  const byRemoteScope: Record<string, number> = {};
  const byEmploymentType: Record<string, number> = {};

  for (const c of companies) {
    const s = bySource[c.sourceId] ?? { companies: 0, jobs: 0, license: c.license };
    s.companies++;
    bySource[c.sourceId] = s;

    const l = byLicense[c.license] ?? { companies: 0, jobs: 0 };
    l.companies++;
    byLicense[c.license] = l;
  }

  for (const j of jobs) {
    const s = bySource[j.sourceId] ?? { companies: 0, jobs: 0, license: j.license };
    s.jobs++;
    bySource[j.sourceId] = s;

    const l = byLicense[j.license] ?? { companies: 0, jobs: 0 };
    l.jobs++;
    byLicense[j.license] = l;

    byRemoteScope[j.remoteScope] = (byRemoteScope[j.remoteScope] ?? 0) + 1;
    byEmploymentType[j.employmentType] = (byEmploymentType[j.employmentType] ?? 0) + 1;
  }

  const sortRecord = <T>(obj: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const k of Object.keys(obj).sort()) {
      const val = obj[k];
      if (val !== undefined) out[k] = val;
    }
    return out;
  };

  const manifest: PublicDatasetManifest = {
    schemaVersion: 1,
    format: "offradar-open-data/v1",
    generatedAt,
    repository: "https://github.com/AIKitLLC/OffRadarJob",
    license: "Per-record permissive SPDX (CC0-1.0 / MIT / Apache-2.0 / BSD / ISC / Unlicense / CC-BY-4.0)",
    allowedLicenses: [...PERMISSIVE_SPDX_LICENSES],
    files: {
      companies: {
        path: "data/published/companies.ndjson",
        sha256: sha256Hex(companiesNdjson),
        bytes: companiesBytes,
        count: companies.length,
      },
      jobs: {
        path: "data/published/jobs.ndjson",
        sha256: sha256Hex(jobsNdjson),
        bytes: jobsBytes,
        count: jobs.length,
      },
    },
    counts: {
      companies: companies.length,
      jobs: jobs.length,
      contributions: {
        companies: contribCompanyCount,
        jobs: contribJobCount,
      },
      prunedStaleJobs,
      deduplicatedJobs,
      deduplicatedCompanies,
    },
    bySource: sortRecord(bySource),
    byLicense: sortRecord(byLicense),
    byRemoteScope: sortRecord(byRemoteScope),
    byEmploymentType: sortRecord(byEmploymentType),
    policy: {
      maxJobAgeDays,
      maxSummaryChars: MAX_SUMMARY_CHARS,
      maxPublishedBytes,
    },
  };

  PublicDatasetManifestSchema.parse(manifest);

  return {
    companies,
    jobs,
    companiesNdjson,
    jobsNdjson,
    manifest,
  };
}

export function loadContributionFiles(dataDir: string): {
  companySubmissions: CompanySubmission[];
  jobSubmissions: JobSubmission[];
  errors: string[];
} {
  const companySubmissions: CompanySubmission[] = [];
  const jobSubmissions: JobSubmission[] = [];
  const errors: string[] = [];

  const loadDir = (subdir: "companies" | "jobs") => {
    const dir = join(dataDir, "contributions", subdir);
    if (!existsSync(dir)) return;
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const file of files) {
      const fullPath = join(dir, file);
      try {
        const raw: unknown = JSON.parse(readFileSync(fullPath, "utf8"));
        if (subdir === "companies") {
          const parsed = CompanySubmissionSchema.safeParse(raw);
          if (parsed.success) companySubmissions.push(parsed.data);
          else errors.push(`${file}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
        } else {
          const parsed = JobSubmissionSchema.safeParse(raw);
          if (parsed.success) jobSubmissions.push(parsed.data);
          else errors.push(`${file}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
        }
      } catch (err) {
        errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

  loadDir("companies");
  loadDir("jobs");
  return { companySubmissions, jobSubmissions, errors };
}

export interface SourceGatherTelemetry {
  sourceId: string;
  companiesCount: number;
  jobsCount: number;
  skipped: number;
  warnings: string[];
}

export interface PreservedSourceReceipt {
  sourceId: string;
  preservedCompanies: number;
  preservedJobs: number;
  skipped: number;
  warningsCount: number;
  reason: "silent_empty_payload" | "warnings_with_zero_rows";
}

export interface PreserveEmptySourcesResult {
  companies: PublicCompanyRecord[];
  jobs: PublicJobRecord[];
  preservedSources: PreservedSourceReceipt[];
}

/**
 * Prevents transient empty upstream responses (e.g. HTTP 200 [], 401/403/404, 429,
 * or timeouts) from silently wiping a registered source's previously published
 * records during automated public dataset syncs.
 *
 * Only preserves sources that:
 * - appear in `snapshotSources` (so disabled/removed sources still retire cleanly),
 * - are not `community-contributions` (always loaded fresh from disk),
 * - returned 0 companies and 0 jobs in the gathered snapshot.
 *
 * Preserved records still flow through `buildPublicDataset` license, dedup,
 * staleness pruning (`maxJobAgeDays`), and byte-cap checks.
 */
export function preserveEmptySourcesFromExisting(input: {
  incomingCompanies: PublicCompanyRecord[];
  incomingJobs: PublicJobRecord[];
  snapshotSources?: readonly SourceGatherTelemetry[] | undefined;
  existingCompanies: PublicCompanyRecord[];
  existingJobs: PublicJobRecord[];
  allowEmptySources?: boolean | undefined;
}): PreserveEmptySourcesResult {
  if (input.allowEmptySources || !input.snapshotSources || input.snapshotSources.length === 0) {
    return {
      companies: [...input.incomingCompanies],
      jobs: [...input.incomingJobs],
      preservedSources: [],
    };
  }

  const telemetryBySource = new Map<string, SourceGatherTelemetry>();
  for (const s of input.snapshotSources) {
    telemetryBySource.set(s.sourceId, s);
  }

  const incomingCompanyCount = new Map<string, number>();
  for (const c of input.incomingCompanies) {
    incomingCompanyCount.set(c.sourceId, (incomingCompanyCount.get(c.sourceId) ?? 0) + 1);
  }
  const incomingJobCount = new Map<string, number>();
  for (const j of input.incomingJobs) {
    incomingJobCount.set(j.sourceId, (incomingJobCount.get(j.sourceId) ?? 0) + 1);
  }

  const existingCompaniesBySource = new Map<string, PublicCompanyRecord[]>();
  for (const c of input.existingCompanies) {
    if (c.sourceId === "community-contributions") continue;
    const list = existingCompaniesBySource.get(c.sourceId);
    if (list) list.push(c);
    else existingCompaniesBySource.set(c.sourceId, [c]);
  }
  const existingJobsBySource = new Map<string, PublicJobRecord[]>();
  for (const j of input.existingJobs) {
    if (j.sourceId === "community-contributions") continue;
    const list = existingJobsBySource.get(j.sourceId);
    if (list) list.push(j);
    else existingJobsBySource.set(j.sourceId, [j]);
  }

  const candidateSourceIds = new Set<string>([
    ...existingCompaniesBySource.keys(),
    ...existingJobsBySource.keys(),
  ]);

  const companies = [...input.incomingCompanies];
  const jobs = [...input.incomingJobs];
  const preservedSources: PreservedSourceReceipt[] = [];

  for (const sourceId of [...candidateSourceIds].sort()) {
    const telemetry = telemetryBySource.get(sourceId);
    if (!telemetry) continue;
    if (telemetry.companiesCount > 0 || telemetry.jobsCount > 0) continue;
    if ((incomingCompanyCount.get(sourceId) ?? 0) > 0 || (incomingJobCount.get(sourceId) ?? 0) > 0) {
      continue;
    }

    const prevCompanies = existingCompaniesBySource.get(sourceId) ?? [];
    const prevJobs = existingJobsBySource.get(sourceId) ?? [];
    if (prevCompanies.length === 0 && prevJobs.length === 0) continue;

    companies.push(...prevCompanies);
    jobs.push(...prevJobs);
    preservedSources.push({
      sourceId,
      preservedCompanies: prevCompanies.length,
      preservedJobs: prevJobs.length,
      skipped: telemetry.skipped,
      warningsCount: telemetry.warnings.length,
      reason: telemetry.warnings.length > 0 ? "warnings_with_zero_rows" : "silent_empty_payload",
    });
  }

  return { companies, jobs, preservedSources };
}

export function writePublishedDataset(dataDir: string, output: BuildDatasetOutput): void {
  const pubDir = join(dataDir, "published");
  mkdirSync(pubDir, { recursive: true });
  writeFileSync(join(pubDir, "companies.ndjson"), output.companiesNdjson, "utf8");
  writeFileSync(join(pubDir, "jobs.ndjson"), output.jobsNdjson, "utf8");
  writeFileSync(join(pubDir, "manifest.json"), `${JSON.stringify(output.manifest, null, 2)}\n`, "utf8");
}
