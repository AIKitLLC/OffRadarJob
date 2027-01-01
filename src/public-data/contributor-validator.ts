/**
 * Validator, duplicate checker, slug generator, and GitHub Issue Form parser
 * for community contributions (jobs, companies, and GitHub data sources).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CompanySubmissionSchema,
  isPermissiveSpdxLicense,
  JobSubmissionSchema,
  MAX_PUBLISHED_BYTES,
  PERMISSIVE_SPDX_LICENSES,
  PublicCompanyRecordSchema,
  PublicDatasetManifestSchema,
  PublicJobRecordSchema,
  SOURCE_ADAPTER_TYPES,
  SOURCE_RECORD_KINDS,
  SourceRegistryEntrySchema,
  SourceRegistryFileSchema,
  type CompanySubmission,
  type JobSubmission,
  type SourceAdapterType,
  type SourceRecordKind,
  type SourceRegistryEntry,
} from "./schemas.js";
import {
  detectSecret,
  findPersonalEmails,
  findPhoneNumbers,
  hasTrackingParams,
  normalizeCanonicalUrlKey,
  sha256Hex,
  slugify,
  stableHash,
  validatePublicCompanyUrl,
  validatePublicJobApplyUrl,
} from "./sanitize.js";
import { normalizeDomain } from "../utils/source-policy.js";

export type SubmissionKind = "job" | "company" | "source";

export interface IssueEnvInput {
  title: string;
  body: string;
  labels: string[];
  author?: string | undefined;
  issueNumber?: number | undefined;
}

export interface ParsedIssueResult {
  ok: boolean;
  kind: SubmissionKind | null;
  slug: string | null;
  filePath: string | null;
  submission: JobSubmission | CompanySubmission | SourceRegistryEntry | null;
  errors: string[];
}

export interface RepoValidationResult {
  ok: boolean;
  checked: {
    jobSubmissions: number;
    companySubmissions: number;
    registrySources: number;
    publishedCompanies: number;
    publishedJobs: number;
  };
  errors: string[];
  warnings: string[];
}

export interface DuplicateIndex {
  companyDomains: Set<string>;
  jobApplyKeys: Set<string>;
  jobPostingKeys: Set<string>;
  sourceRepos: Set<string>;
  existingSlugs: Set<string>;
}

/**
 * Parse a GitHub Issue Form markdown body into heading -> value pairs.
 */
export function parseIssueFormBody(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (!currentHeading) return;
    const raw = buffer.join("\n").trim();
    if (raw && raw !== "_No response_") {
      fields.set(currentHeading.toLowerCase(), raw);
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^###\s+(.+?)\s*$/);
    if (headingMatch?.[1]) {
      flush();
      currentHeading = headingMatch[1].trim();
    } else if (currentHeading) {
      buffer.push(line);
    }
  }
  flush();
  return fields;
}

export function detectIssueKind(input: IssueEnvInput, fields: Map<string, string>): SubmissionKind | null {
  const labelsLower = input.labels.map((l) => l.toLowerCase().trim());
  if (labelsLower.includes("submission:job")) return "job";
  if (labelsLower.includes("submission:company")) return "company";
  if (labelsLower.includes("submission:source")) return "source";

  const titleLower = input.title.toLowerCase();
  if (titleLower.includes("[job]")) return "job";
  if (titleLower.includes("[company]")) return "company";
  if (titleLower.includes("[source]")) return "source";

  if (fields.has("direct apply url") || fields.has("job title")) return "job";
  if (fields.has("careers page url") || fields.has("remote-friendly")) return "company";
  if (fields.has("github repository") || fields.has("spdx license")) return "source";
  return null;
}

function isCheckboxChecked(raw: string | undefined): boolean {
  if (!raw) return false;
  return /^-\s*\[[xX]\]/m.test(raw);
}

function parseCommaList(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const items = raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  return items.length > 0 ? items : undefined;
}

function parseSalaryRange(raw: string | undefined): {
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
} {
  if (!raw) return {};
  const m = raw.match(/(\d[\d,]*)\s*(?:[-–—to]+)\s*(\d[\d,]*)(?:\s+([A-Za-z]{3}))?/i);
  if (!m?.[1] || !m[2]) return {};
  const min = Number(m[1].replace(/,/g, ""));
  const max = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= 0) return {};
  const out: { salaryMin?: number; salaryMax?: number; salaryCurrency?: string } = {
    salaryMin: Math.round(Math.min(min, max)),
    salaryMax: Math.round(Math.max(min, max)),
  };
  if (m[3] && /^[A-Za-z]{3}$/.test(m[3])) {
    out.salaryCurrency = m[3].toUpperCase();
  }
  return out;
}

function sanitizeGithubHandle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^@/, "").trim();
  if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(clean)) {
    return clean;
  }
  return undefined;
}

export function buildDuplicateIndex(dataDir: string): DuplicateIndex {
  const index: DuplicateIndex = {
    companyDomains: new Set(),
    jobApplyKeys: new Set(),
    jobPostingKeys: new Set(),
    sourceRepos: new Set(),
    existingSlugs: new Set(),
  };

  // Published NDJSONs
  const pubCompanies = join(dataDir, "published", "companies.ndjson");
  if (existsSync(pubCompanies)) {
    for (const line of readFileSync(pubCompanies, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as { domain?: string };
        if (obj.domain) index.companyDomains.add(normalizeDomain(obj.domain));
      } catch {
        // Caught in full validation
      }
    }
  }

  const pubJobs = join(dataDir, "published", "jobs.ndjson");
  if (existsSync(pubJobs)) {
    for (const line of readFileSync(pubJobs, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as {
          companyDomain?: string;
          title?: string;
          location?: string;
          applyType?: string;
          applyTarget?: string;
        };
        if (obj.applyTarget) {
          index.jobApplyKeys.add(
            obj.applyType === "email"
              ? `email:${obj.applyTarget.toLowerCase()}`
              : `url:${normalizeCanonicalUrlKey(obj.applyTarget)}`
          );
        }
        if (obj.companyDomain && obj.title) {
          index.jobPostingKeys.add(
            `${normalizeDomain(obj.companyDomain)}|${obj.title.toLowerCase().trim()}|${(
              obj.location ?? ""
            )
              .toLowerCase()
              .trim()}`
          );
        }
      } catch {
        // Caught in full validation
      }
    }
  }

  // Existing contributions
  const contribCompanies = join(dataDir, "contributions", "companies");
  if (existsSync(contribCompanies)) {
    for (const file of readdirSync(contribCompanies).filter((f) => f.endsWith(".json"))) {
      index.existingSlugs.add(file.replace(/\.json$/, ""));
      try {
        const obj = JSON.parse(readFileSync(join(contribCompanies, file), "utf8")) as {
          websiteUrl?: string;
        };
        if (obj.websiteUrl) index.companyDomains.add(normalizeDomain(obj.websiteUrl));
      } catch {
        // ignore
      }
    }
  }

  const contribJobs = join(dataDir, "contributions", "jobs");
  if (existsSync(contribJobs)) {
    for (const file of readdirSync(contribJobs).filter((f) => f.endsWith(".json"))) {
      index.existingSlugs.add(file.replace(/\.json$/, ""));
      try {
        const obj = JSON.parse(readFileSync(join(contribJobs, file), "utf8")) as {
          companyWebsite?: string;
          title?: string;
          location?: string;
          applyUrl?: string;
        };
        if (obj.applyUrl) index.jobApplyKeys.add(`url:${normalizeCanonicalUrlKey(obj.applyUrl)}`);
        if (obj.companyWebsite && obj.title) {
          index.jobPostingKeys.add(
            `${normalizeDomain(obj.companyWebsite)}|${obj.title.toLowerCase().trim()}|${(
              obj.location ?? ""
            )
              .toLowerCase()
              .trim()}`
          );
        }
      } catch {
        // ignore
      }
    }
  }

  // Registry
  const registryPath = join(dataDir, "registry", "sources.json");
  if (existsSync(registryPath)) {
    try {
      const obj = JSON.parse(readFileSync(registryPath, "utf8")) as {
        sources?: Array<{ repo?: string }>;
      };
      for (const s of obj.sources ?? []) {
        if (s.repo) index.sourceRepos.add(s.repo.toLowerCase().trim());
      }
    } catch {
      // ignore
    }
  }

  return index;
}

export function generateCollisionFreeSlug(
  parts: string[],
  existingSlugs: ReadonlySet<string>
): string {
  const base = slugify(parts.join("-"), 56);
  if (!existingSlugs.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}-${i}`;
    if (!existingSlugs.has(candidate)) return candidate;
  }
  return `${base}-${stableHash(parts.join("|") + Date.now(), 6)}`;
}

function validateTextSafety(text: string, label: string, errors: string[]): void {
  const secret = detectSecret(text);
  if (secret) {
    errors.push(`${label} appears to contain a secret/token (${secret})`);
  }
  const personalEmails = findPersonalEmails(text);
  if (personalEmails.length > 0) {
    errors.push(`${label} contains personal email address(es): ${personalEmails.join(", ")}`);
  }
  const phones = findPhoneNumbers(text);
  if (phones.length > 0) {
    errors.push(`${label} contains phone number(s); please remove PII`);
  }
}

export function validateJobSubmission(
  raw: unknown,
  dupes?: DuplicateIndex
): { ok: true; value: JobSubmission } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const parsed = JobSubmissionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    };
  }
  const sub = parsed.data;

  if (hasTrackingParams(sub.applyUrl)) {
    errors.push("applyUrl contains tracking query parameters (utm_*, gclid, fbclid, etc.)");
  }
  const applyCheck = validatePublicJobApplyUrl(sub.applyUrl);
  if (!applyCheck.ok) {
    errors.push(`applyUrl rejected (${applyCheck.reason})`);
  }

  if (hasTrackingParams(sub.companyWebsite)) {
    errors.push("companyWebsite contains tracking query parameters");
  }
  const siteCheck = validatePublicCompanyUrl(sub.companyWebsite);
  if (!siteCheck.ok) {
    errors.push(`companyWebsite rejected (${siteCheck.reason})`);
  }

  if (sub.sourceUrl) {
    if (hasTrackingParams(sub.sourceUrl)) {
      errors.push("sourceUrl contains tracking query parameters");
    }
    const srcCheck = validatePublicCompanyUrl(sub.sourceUrl);
    if (!srcCheck.ok) {
      errors.push(`sourceUrl rejected (${srcCheck.reason})`);
    }
  }

  validateTextSafety(`${sub.companyName} ${sub.title} ${sub.summary} ${sub.location}`, "submission", errors);

  if (dupes && applyCheck.ok && siteCheck.ok) {
    const applyKey = `url:${normalizeCanonicalUrlKey(applyCheck.url)}`;
    const postingKey = `${siteCheck.domain}|${sub.title.toLowerCase().trim()}|${sub.location
      .toLowerCase()
      .trim()}`;
    if (dupes.jobApplyKeys.has(applyKey)) {
      errors.push(`duplicate job apply URL already exists: ${applyCheck.url}`);
    } else if (dupes.jobPostingKeys.has(postingKey)) {
      errors.push(`duplicate job posting already exists for ${sub.companyName} - ${sub.title}`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: sub };
}

export function validateCompanySubmission(
  raw: unknown,
  dupes?: DuplicateIndex
): { ok: true; value: CompanySubmission } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const parsed = CompanySubmissionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    };
  }
  const sub = parsed.data;

  if (hasTrackingParams(sub.websiteUrl)) {
    errors.push("websiteUrl contains tracking query parameters");
  }
  const siteCheck = validatePublicCompanyUrl(sub.websiteUrl);
  if (!siteCheck.ok) {
    errors.push(`websiteUrl rejected (${siteCheck.reason})`);
  }

  if (hasTrackingParams(sub.careersUrl)) {
    errors.push("careersUrl contains tracking query parameters");
  }
  const careersCheck = validatePublicCompanyUrl(sub.careersUrl);
  if (!careersCheck.ok) {
    errors.push(`careersUrl rejected (${careersCheck.reason})`);
  }

  validateTextSafety(`${sub.name} ${sub.description} ${sub.locationHint}`, "submission", errors);

  if (dupes && siteCheck.ok && dupes.companyDomains.has(siteCheck.domain)) {
    errors.push(`duplicate company domain already exists: ${siteCheck.domain}`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: sub };
}

export function parseIssueSubmission(
  input: IssueEnvInput,
  dataDir?: string,
  now = new Date().toISOString()
): ParsedIssueResult {
  const fields = parseIssueFormBody(input.body);
  const kind = detectIssueKind(input, fields);
  if (!kind) {
    return {
      ok: false,
      kind: null,
      slug: null,
      filePath: null,
      submission: null,
      errors: [
        "Could not determine submission type. Use label submission:job, submission:company, or submission:source.",
      ],
    };
  }

  const dupes = dataDir ? buildDuplicateIndex(dataDir) : undefined;
  const contributor = sanitizeGithubHandle(input.author);
  const issueNumber =
    typeof input.issueNumber === "number" && Number.isInteger(input.issueNumber) && input.issueNumber > 0
      ? input.issueNumber
      : undefined;

  if (kind === "job") {
    const errors: string[] = [];
    if (!isCheckboxChecked(fields.get("public domain waiver (cc0-1.0)"))) {
      errors.push("Public Domain Waiver (CC0-1.0) checkbox must be checked.");
    }
    const salary = parseSalaryRange(fields.get("salary range (optional)"));
    const skills = parseCommaList(fields.get("skills"));
    const seniorityRaw = fields.get("seniority level")?.trim();
    const techCatRaw = fields.get("tech category")?.trim();
    const sourceUrlRaw = fields.get("source url (optional)")?.trim();

    const candidate: Record<string, unknown> = {
      schemaVersion: 1,
      kind: "job",
      companyName: fields.get("company name") ?? "",
      companyWebsite: fields.get("company website") ?? "",
      title: fields.get("job title") ?? "",
      location: fields.get("location") ?? "",
      remoteScope: (fields.get("remote scope") ?? "").trim().toLowerCase(),
      employmentType: (fields.get("employment type") ?? "").trim().toLowerCase(),
      applyUrl: fields.get("direct apply url") ?? "",
      summary: fields.get("short summary") ?? "",
      license: "CC0-1.0",
      submittedAt: now,
    };
    if (seniorityRaw) candidate["seniorityLevel"] = seniorityRaw.toLowerCase();
    if (techCatRaw) candidate["techCategory"] = techCatRaw.toLowerCase();
    if (skills) candidate["skills"] = skills;
    if (salary.salaryMin !== undefined) candidate["salaryMin"] = salary.salaryMin;
    if (salary.salaryMax !== undefined) candidate["salaryMax"] = salary.salaryMax;
    if (salary.salaryCurrency !== undefined) candidate["salaryCurrency"] = salary.salaryCurrency;
    if (sourceUrlRaw) candidate["sourceUrl"] = sourceUrlRaw;
    if (contributor) candidate["contributor"] = contributor;
    if (issueNumber) candidate["issueNumber"] = issueNumber;

    const check = validateJobSubmission(candidate, dupes);
    if (!check.ok) {
      return {
        ok: false,
        kind,
        slug: null,
        filePath: null,
        submission: null,
        errors: [...errors, ...check.errors],
      };
    }
    if (errors.length > 0) {
      return { ok: false, kind, slug: null, filePath: null, submission: null, errors };
    }
    const slug = generateCollisionFreeSlug(
      [check.value.companyName, check.value.title],
      dupes?.existingSlugs ?? new Set()
    );
    return {
      ok: true,
      kind,
      slug,
      filePath: `data/contributions/jobs/${slug}.json`,
      submission: check.value,
      errors: [],
    };
  }

  if (kind === "company") {
    const errors: string[] = [];
    if (!isCheckboxChecked(fields.get("public domain waiver (cc0-1.0)"))) {
      errors.push("Public Domain Waiver (CC0-1.0) checkbox must be checked.");
    }
    const remoteRaw = (fields.get("remote-friendly") ?? "").trim().toLowerCase();
    const techStack = parseCommaList(fields.get("tech stack"));
    const headcount = fields.get("team size estimate")?.trim();

    const candidate: Record<string, unknown> = {
      schemaVersion: 1,
      kind: "company",
      name: fields.get("company name") ?? "",
      websiteUrl: fields.get("website url") ?? "",
      careersUrl: fields.get("careers page url") ?? "",
      locationHint: fields.get("headquarters / location") ?? "",
      remoteFriendly: remoteRaw === "yes" || remoteRaw === "true",
      description: fields.get("short description") ?? "",
      license: "CC0-1.0",
      submittedAt: now,
    };
    if (techStack) candidate["techStack"] = techStack;
    if (headcount) candidate["headcountEstimate"] = headcount;
    if (contributor) candidate["contributor"] = contributor;
    if (issueNumber) candidate["issueNumber"] = issueNumber;

    const check = validateCompanySubmission(candidate, dupes);
    if (!check.ok) {
      return {
        ok: false,
        kind,
        slug: null,
        filePath: null,
        submission: null,
        errors: [...errors, ...check.errors],
      };
    }
    if (errors.length > 0) {
      return { ok: false, kind, slug: null, filePath: null, submission: null, errors };
    }
    const slug = generateCollisionFreeSlug(
      [check.value.name],
      dupes?.existingSlugs ?? new Set()
    );
    return {
      ok: true,
      kind,
      slug,
      filePath: `data/contributions/companies/${slug}.json`,
      submission: check.value,
      errors: [],
    };
  }

  // kind === "source"
  const errors: string[] = [];
  if (!isCheckboxChecked(fields.get("license verification"))) {
    errors.push("License Verification checkbox must be checked.");
  }
  const sourceName = fields.get("source name")?.trim() ?? "";
  const rawRepo = fields.get("github repository")?.trim() ?? "";
  const repoMatch = rawRepo
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
    .match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/);
  const repo = repoMatch?.[1] ?? "";
  if (!repo) {
    errors.push("GitHub Repository must be owner/repo or https://github.com/owner/repo.");
  }
  if (dupes && repo && dupes.sourceRepos.has(repo.toLowerCase())) {
    errors.push(`Source repository already exists in data/registry/sources.json: ${repo}`);
  }
  const spdx = fields.get("spdx license")?.trim() ?? "";
  if (!isPermissiveSpdxLicense(spdx)) {
    errors.push(
      `SPDX License "${spdx}" is not allowed. Must be one of: ${PERMISSIVE_SPDX_LICENSES.join(", ")}`
    );
  }
  const adapter = fields.get("data format / adapter")?.trim() ?? "";
  if (!(SOURCE_ADAPTER_TYPES as readonly string[]).includes(adapter)) {
    errors.push(`Unsupported adapter "${adapter}".`);
  }
  const recordKind = fields.get("record kind")?.trim().toLowerCase() ?? "";
  if (!(SOURCE_RECORD_KINDS as readonly string[]).includes(recordKind)) {
    errors.push(`Unsupported record kind "${recordKind}".`);
  }
  const pathOrEndpoint = fields.get("file path(s) or endpoint")?.trim() ?? "";
  const notes = fields.get("attribution / notes")?.trim() ?? "";
  validateTextSafety(`${sourceName} ${notes} ${pathOrEndpoint}`, "source submission", errors);

  if (errors.length > 0) {
    return { ok: false, kind, slug: null, filePath: null, submission: null, errors };
  }

  const slug = slugify(sourceName || repo, 48).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  const id = slug.length >= 3 ? slug : `src-${slugify(repo, 40)}`;
  const entry: Record<string, unknown> = {
    id,
    name: sourceName,
    repo,
    adapter: adapter as SourceAdapterType,
    kind: recordKind as SourceRecordKind,
    enabled: false, // Maintainer must verify license & commit SHA before enabling
    license: spdx,
    licenseUrl: `https://github.com/${repo}`,
    licenseVerifiedAt: now,
    attribution: notes.slice(0, 240) || `Source: https://github.com/${repo} (${spdx})`,
    homepageUrl: `https://github.com/${repo}`,
  };
  if (/^https:\/\//i.test(pathOrEndpoint)) {
    entry["endpoint"] = pathOrEndpoint;
  } else if (pathOrEndpoint) {
    entry["paths"] = pathOrEndpoint
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  const parsedEntry = SourceRegistryEntrySchema.safeParse(entry);
  if (!parsedEntry.success) {
    return {
      ok: false,
      kind,
      slug: null,
      filePath: null,
      submission: null,
      errors: parsedEntry.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }
  return {
    ok: true,
    kind,
    slug: id,
    filePath: null, // Proposed source entries require manual review in data/registry/sources.json
    submission: parsedEntry.data,
    errors: [],
  };
}

export function writeIssueSubmission(dataDir: string, parsed: ParsedIssueResult): string | null {
  if (!parsed.ok || !parsed.submission || !parsed.filePath) return null;
  const rel = parsed.filePath.replace(/^data\//, "");
  const fullPath = join(dataDir, rel);
  mkdirSync(join(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, `${JSON.stringify(parsed.submission, null, 2)}\n`, "utf8");
  return parsed.filePath;
}

export function validateRepositoryData(dataDir: string): RepoValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checked = {
    jobSubmissions: 0,
    companySubmissions: 0,
    registrySources: 0,
    publishedCompanies: 0,
    publishedJobs: 0,
  };

  // 1) Validate registry/sources.json
  const registryPath = join(dataDir, "registry", "sources.json");
  if (existsSync(registryPath)) {
    try {
      const raw: unknown = JSON.parse(readFileSync(registryPath, "utf8"));
      const parsed = SourceRegistryFileSchema.safeParse(raw);
      if (!parsed.success) {
        for (const i of parsed.error.issues) {
          errors.push(`registry/sources.json ${i.path.join(".")}: ${i.message}`);
        }
      } else {
        const seenIds = new Set<string>();
        for (const s of parsed.data.sources) {
          checked.registrySources++;
          if (seenIds.has(s.id)) {
            errors.push(`registry/sources.json duplicate source id: ${s.id}`);
          }
          seenIds.add(s.id);
          if (!isPermissiveSpdxLicense(s.license)) {
            errors.push(`registry/sources.json non-permissive license on ${s.id}: ${s.license}`);
          }
          if (s.endpoint) {
            const check = validatePublicCompanyUrl(s.endpoint);
            if (!check.ok && !s.endpoint.startsWith("https://api.github.com/") && !s.endpoint.startsWith("https://raw.githubusercontent.com/")) {
              errors.push(`registry/sources.json unsafe endpoint on ${s.id}: ${check.reason}`);
            }
          }
        }
      }
    } catch (err) {
      errors.push(`registry/sources.json parse error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    warnings.push("data/registry/sources.json not found");
  }

  // 2) Validate community contributions (jobs & companies)
  const seenCompanyDomains = new Set<string>();
  const companiesDir = join(dataDir, "contributions", "companies");
  if (existsSync(companiesDir)) {
    for (const file of readdirSync(companiesDir).filter((f) => f.endsWith(".json")).sort()) {
      checked.companySubmissions++;
      try {
        const raw: unknown = JSON.parse(readFileSync(join(companiesDir, file), "utf8"));
        const res = validateCompanySubmission(raw);
        if (!res.ok) {
          errors.push(...res.errors.map((e) => `contributions/companies/${file}: ${e}`));
        } else {
          const dom = normalizeDomain(res.value.websiteUrl);
          if (seenCompanyDomains.has(dom)) {
            errors.push(`contributions/companies/${file}: duplicate domain ${dom}`);
          }
          seenCompanyDomains.add(dom);
        }
      } catch (err) {
        errors.push(`contributions/companies/${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const seenApplyUrls = new Set<string>();
  const jobsDir = join(dataDir, "contributions", "jobs");
  if (existsSync(jobsDir)) {
    for (const file of readdirSync(jobsDir).filter((f) => f.endsWith(".json")).sort()) {
      checked.jobSubmissions++;
      try {
        const raw: unknown = JSON.parse(readFileSync(join(jobsDir, file), "utf8"));
        const res = validateJobSubmission(raw);
        if (!res.ok) {
          errors.push(...res.errors.map((e) => `contributions/jobs/${file}: ${e}`));
        } else {
          const key = normalizeCanonicalUrlKey(res.value.applyUrl);
          if (seenApplyUrls.has(key)) {
            errors.push(`contributions/jobs/${file}: duplicate applyUrl ${res.value.applyUrl}`);
          }
          seenApplyUrls.add(key);
        }
      } catch (err) {
        errors.push(`contributions/jobs/${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 3) Validate published dataset (NDJSON validity, SHA-256, size cap, license gate, PII/secrets)
  const manifestPath = join(dataDir, "published", "manifest.json");
  const pubCompaniesPath = join(dataDir, "published", "companies.ndjson");
  const pubJobsPath = join(dataDir, "published", "jobs.ndjson");
  if (existsSync(manifestPath)) {
    try {
      const manifestRaw: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
      const manifestParsed = PublicDatasetManifestSchema.safeParse(manifestRaw);
      if (!manifestParsed.success) {
        for (const i of manifestParsed.error.issues) {
          errors.push(`published/manifest.json ${i.path.join(".")}: ${i.message}`);
        }
      } else {
        const manifest = manifestParsed.data;
        const compText = existsSync(pubCompaniesPath) ? readFileSync(pubCompaniesPath, "utf8") : "";
        const jobsText = existsSync(pubJobsPath) ? readFileSync(pubJobsPath, "utf8") : "";

        if (sha256Hex(compText) !== manifest.files.companies.sha256) {
          errors.push("published/companies.ndjson SHA-256 does not match manifest.json");
        }
        if (sha256Hex(jobsText) !== manifest.files.jobs.sha256) {
          errors.push("published/jobs.ndjson SHA-256 does not match manifest.json");
        }
        const totalBytes = Buffer.byteLength(compText, "utf8") + Buffer.byteLength(jobsText, "utf8");
        if (totalBytes > MAX_PUBLISHED_BYTES) {
          errors.push(`published/ exceeds 4 MiB budget (${totalBytes} bytes)`);
        }

        const compLines = compText.split("\n").filter((l) => l.trim().length > 0);
        for (let i = 0; i < compLines.length; i++) {
          const line = compLines[i]!;
          const parsed = PublicCompanyRecordSchema.safeParse(JSON.parse(line));
          if (!parsed.success) {
            errors.push(`published/companies.ndjson line ${i + 1}: ${parsed.error.issues[0]?.message}`);
          } else {
            checked.publishedCompanies++;
            if (detectSecret(line)) {
              errors.push(`published/companies.ndjson line ${i + 1}: potential secret detected`);
            }
          }
        }
        if (compLines.length !== manifest.counts.companies) {
          errors.push(`published/companies.ndjson count mismatch (${compLines.length} vs ${manifest.counts.companies})`);
        }

        const jobLines = jobsText.split("\n").filter((l) => l.trim().length > 0);
        for (let i = 0; i < jobLines.length; i++) {
          const line = jobLines[i]!;
          const parsed = PublicJobRecordSchema.safeParse(JSON.parse(line));
          if (!parsed.success) {
            errors.push(`published/jobs.ndjson line ${i + 1}: ${parsed.error.issues[0]?.message}`);
          } else {
            checked.publishedJobs++;
            if (parsed.data.applyType === "url" && hasTrackingParams(parsed.data.applyTarget)) {
              errors.push(`published/jobs.ndjson line ${i + 1}: tracking param in applyTarget`);
            }
            if (detectSecret(line)) {
              errors.push(`published/jobs.ndjson line ${i + 1}: potential secret detected`);
            }
          }
        }
        if (jobLines.length !== manifest.counts.jobs) {
          errors.push(`published/jobs.ndjson count mismatch (${jobLines.length} vs ${manifest.counts.jobs})`);
        }
      }
    } catch (err) {
      errors.push(`published/ validation error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    warnings.push("data/published/manifest.json not found");
  }

  return {
    ok: errors.length === 0,
    checked,
    errors,
    warnings,
  };
}

export function buildScaffoldTemplate(kind: SubmissionKind): Record<string, unknown> {
  const now = new Date().toISOString();
  if (kind === "company") {
    return {
      schemaVersion: 1,
      kind: "company",
      name: "Example Studio",
      websiteUrl: "https://example-studio.com/",
      careersUrl: "https://example-studio.com/careers",
      locationHint: "Chicago, IL / Remote",
      remoteFriendly: true,
      description: "Small engineering studio building open-source developer tools.",
      techStack: ["TypeScript", "Rust", "PostgreSQL"],
      headcountEstimate: "10-25",
      license: "CC0-1.0",
      submittedAt: now,
    };
  }
  if (kind === "source") {
    return {
      id: "example-source",
      name: "Example Permissive Job List",
      repo: "owner/repo",
      adapter: "markdown_table_or_list",
      kind: "companies",
      enabled: false,
      license: "CC0-1.0",
      licenseUrl: "https://github.com/owner/repo/blob/main/LICENSE",
      licenseVerifiedAt: now,
      defaultBranch: "main",
      paths: ["README.md"],
      attribution: "Example Source (CC0-1.0) - https://github.com/owner/repo",
      homepageUrl: "https://github.com/owner/repo",
    };
  }
  return {
    schemaVersion: 1,
    kind: "job",
    companyName: "Example Studio",
    companyWebsite: "https://example-studio.com/",
    title: "Senior TypeScript Engineer",
    location: "Remote (Worldwide)",
    remoteScope: "worldwide",
    employmentType: "full-time",
    seniorityLevel: "senior",
    techCategory: "fullstack",
    applyUrl: "https://example-studio.com/jobs/senior-typescript-engineer",
    summary: "Build fast local-first developer tools with a small distributed team.",
    skills: ["TypeScript", "Node.js", "SQLite"],
    salaryMin: 130000,
    salaryMax: 165000,
    salaryCurrency: "USD",
    license: "CC0-1.0",
    submittedAt: now,
  };
}
