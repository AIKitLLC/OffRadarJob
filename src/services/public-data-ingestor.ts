/**
 * Safe, bounded GitHub Public Data -> D1 ingestor.
 *
 * Allows merged data/published/ records (PublicCompanyRecord[] and
 * PublicJobRecord[]) to be synced idempotently into D1 with:
 * - Fail-closed SPDX permissive license validation.
 * - Strict SSRF host blocking via validateApplyUrl / isBlockedApplyHost.
 * - Aggregator domain rejection via isIgnoredSourceDomain.
 * - Role-based email enforcement (never stores personal email addresses).
 * - Remote work normalization via classifyRemoteWork.
 * - Hard per-invocation D1 statement cap via statementBudget.
 *
 * Zero Node-only imports: safe for both Cloudflare Workers and Node CLI/tests.
 */

import type { ID1Database } from "../db/types.js";
import { statementBudget } from "../db/statement-budget.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
} from "../db/repositories.js";
import { sha256Hex } from "../matching/stable-hash.js";
import { isRoleBasedEmail } from "../quality/role-based-email.js";
import type { CareerPage, Company, Job } from "../types/domain.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { isBlockedApplyHost, validateApplyUrl } from "./apply-url-guard.js";
import {
  isPermissiveSpdxLicense,
  PERMISSIVE_SPDX_LICENSES,
  PublicCompanyRecordSchema,
  PublicJobRecordSchema,
  type PermissiveSpdxLicense,
  type PublicCompanyRecord,
  type PublicJobRecord,
} from "../public-data/schemas.js";

export const DEFAULT_STATEMENT_BUDGET = 250;
export const MIN_STATEMENT_BUDGET = 1;
export const MAX_STATEMENT_BUDGET = 2_000;
export const MAX_INGEST_BATCH_SIZE = 500;

const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|gclid|fbclid|dclid|msclkid|mc_cid|mc_eid|yclid|twclid|_ga|_gl|igshid|gh_src)$/i;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;

export interface PublicDataRejection {
  kind: "company" | "job";
  id: string;
  reason: string;
  detail?: string | undefined;
}

export interface PublicDataIngestInput {
  db: ID1Database;
  companies?: readonly PublicCompanyRecord[] | undefined;
  jobs?: readonly PublicJobRecord[] | undefined;
  statementBudgetLimit?: number | undefined;
  nowMs?: number | undefined;
  dryRun?: boolean | undefined;
  allowGenericApplyPath?: boolean | undefined;
}

export interface PublicDataIngestResult {
  dryRun: boolean;
  companiesReceived: number;
  companiesAccepted: number;
  companiesUpserted: number;
  jobsReceived: number;
  jobsAccepted: number;
  jobsUpserted: number;
  rejected: PublicDataRejection[];
  licenseRejections: number;
  ssrfRejections: number;
  aggregatorRejections: number;
  piiRejections: number;
  schemaRejections: number;
  skippedDueToBudget: number;
  budgetLimit: number;
  statementsUsed: number;
  statementsRemaining: number;
  budgetExhausted: boolean;
  durationMs: number;
}

interface ValidatedCompany {
  record: PublicCompanyRecord;
  domain: string;
  websiteUrl: string;
  careersUrl: string | null;
  description: string | null;
}

interface ValidatedJob {
  record: PublicJobRecord;
  companyDomain: string;
  applyType: "url" | "form" | "email";
  applyTarget: string;
  sourceUrl: string;
  summary: string | null;
  isRemote: boolean;
  remoteScope: Job["remoteScope"];
  remoteCategory: NonNullable<Job["remoteCategory"]>;
  isAsyncFriendly: boolean;
}

export function assertPermissiveLicense(
  license: unknown,
  contextLabel = "record"
): asserts license is PermissiveSpdxLicense {
  if (!isPermissiveSpdxLicense(license)) {
    throw new Error(
      `Public data ${contextLabel} rejected by fail-closed SPDX license gate: "${String(
        license
      )}" is not in [${PERMISSIVE_SPDX_LICENSES.join(", ")}]`
    );
  }
}

function clampBudgetLimit(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_STATEMENT_BUDGET;
  return Math.min(MAX_STATEMENT_BUDGET, Math.max(MIN_STATEMENT_BUDGET, Math.floor(raw)));
}

function stripTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const toDelete: string[] = [];
    for (const key of parsed.searchParams.keys()) {
      if (TRACKING_PARAM_RE.test(key)) toDelete.push(key);
    }
    for (const key of toDelete) parsed.searchParams.delete(key);
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

function scrubTextPii(text: string | null | undefined): string | null {
  if (!text) return null;
  const cleaned = text
    .replace(EMAIL_RE, (match) => {
      const lower = match.toLowerCase();
      return isRoleBasedEmail(lower) ? lower : "";
    })
    .replace(PHONE_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || null;
}

function slugifyId(input: string, maxLen = 48): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (slug.slice(0, maxLen).replace(/_+$/g, "") || "item");
}

function parseTimestamp(iso: string | null | undefined, fallbackMs: number): number {
  if (!iso) return fallbackMs;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackMs;
  return Math.floor(parsed);
}

function isBudgetError(err: unknown): boolean {
  return err instanceof Error && err.message.includes("statement budget exhausted");
}

function extractRawId(raw: unknown, fallback: string): string {
  if (raw && typeof raw === "object" && "id" in raw) {
    const val = (raw as { id?: unknown }).id;
    if (typeof val === "string" && val.trim().length > 0) return val.trim().slice(0, 120);
  }
  return fallback;
}

function validateCompanyEndpoint(
  rawUrl: string
): { ok: true; url: string; domain: string } | { ok: false; category: "ssrf" | "aggregator" | "schema"; reason: string } {
  const cleaned = stripTrackingParams(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, category: "schema", reason: "malformed_url" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, category: "ssrf", reason: "not_http" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, category: "ssrf", reason: "embedded_credentials" };
  }
  if (isBlockedApplyHost(parsed.hostname)) {
    return { ok: false, category: "ssrf", reason: "ssrf_blocked_host" };
  }
  if (parsed.pathname.toLowerCase().includes("/cdn-cgi/")) {
    return { ok: false, category: "schema", reason: "email_protection" };
  }
  const domain = normalizeDomain(parsed.hostname);
  if (!domain || isIgnoredSourceDomain(domain)) {
    return { ok: false, category: "aggregator", reason: "aggregator_domain" };
  }
  return { ok: true, url: parsed.toString(), domain };
}

function validateJobTarget(
  applyType: "url" | "form" | "email",
  rawTarget: string,
  allowGenericApplyPath: boolean
): { ok: true; target: string } | { ok: false; category: "ssrf" | "aggregator" | "pii" | "schema"; reason: string } {
  if (applyType === "email") {
    const email = rawTarget.trim().replace(/^mailto:/i, "").split("?")[0]?.trim().toLowerCase() ?? "";
    if (!email || !email.includes("@")) {
      return { ok: false, category: "schema", reason: "invalid_email_target" };
    }
    if (!isRoleBasedEmail(email)) {
      return { ok: false, category: "pii", reason: "personal_email_rejected" };
    }
    return { ok: true, target: email };
  }

  const cleaned = stripTrackingParams(rawTarget);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, category: "schema", reason: "malformed_apply_url" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, category: "ssrf", reason: "not_http" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, category: "ssrf", reason: "embedded_credentials" };
  }
  if (isBlockedApplyHost(parsed.hostname)) {
    return { ok: false, category: "ssrf", reason: "ssrf_blocked_host" };
  }
  const domain = normalizeDomain(parsed.hostname);
  if (!domain || isIgnoredSourceDomain(domain)) {
    return { ok: false, category: "aggregator", reason: "aggregator_domain" };
  }
  const check = validateApplyUrl(cleaned);
  if (!check.ok) {
    if (check.reason === "generic_careers_page" && allowGenericApplyPath) {
      return { ok: true, target: parsed.toString() };
    }
    if (check.reason === "blocked_host" || check.reason === "not_http") {
      return { ok: false, category: "ssrf", reason: check.reason };
    }
    if (check.reason === "linkedin") {
      return { ok: false, category: "aggregator", reason: "aggregator_domain" };
    }
    return { ok: false, category: "schema", reason: check.reason ?? "invalid_apply_url" };
  }
  return { ok: true, target: parsed.toString() };
}

function validateSourceUrl(rawUrl: string): { ok: true; url: string } | { ok: false; category: "ssrf" | "schema"; reason: string } {
  const cleaned = stripTrackingParams(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, category: "schema", reason: "malformed_source_url" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, category: "ssrf", reason: "not_http" };
  }
  if (parsed.username || parsed.password || isBlockedApplyHost(parsed.hostname)) {
    return { ok: false, category: "ssrf", reason: "ssrf_blocked_host" };
  }
  return { ok: true, url: parsed.toString() };
}

export async function ingestPublicDataRecords(
  input: PublicDataIngestInput
): Promise<PublicDataIngestResult> {
  const startedAt = Date.now();
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) && input.nowMs > 0
      ? Math.floor(input.nowMs)
      : startedAt;
  const dryRun = input.dryRun === true;
  const allowGenericApplyPath = input.allowGenericApplyPath === true;
  const budgetLimit = clampBudgetLimit(input.statementBudgetLimit);

  const rawCompanies = (input.companies ?? []).slice(0, MAX_INGEST_BATCH_SIZE);
  const rawJobs = (input.jobs ?? []).slice(0, MAX_INGEST_BATCH_SIZE);

  const rejected: PublicDataRejection[] = [];
  let licenseRejections = 0;
  let ssrfRejections = 0;
  let aggregatorRejections = 0;
  let piiRejections = 0;
  let schemaRejections = 0;

  const bumpCategory = (category: "license" | "ssrf" | "aggregator" | "pii" | "schema") => {
    if (category === "license") licenseRejections += 1;
    else if (category === "ssrf") ssrfRejections += 1;
    else if (category === "aggregator") aggregatorRejections += 1;
    else if (category === "pii") piiRejections += 1;
    else schemaRejections += 1;
  };

  // Phase 1: Validate all records BEFORE consuming any D1 statements.
  const acceptedCompanies: ValidatedCompany[] = [];
  for (let i = 0; i < rawCompanies.length; i++) {
    const raw = rawCompanies[i] as unknown;
    const rawId = extractRawId(raw, `company_${i}`);
    const rawLicense =
      raw && typeof raw === "object" && "license" in raw
        ? (raw as { license?: unknown }).license
        : undefined;
    try {
      assertPermissiveLicense(rawLicense, `company:${rawId}`);
    } catch (err) {
      bumpCategory("license");
      rejected.push({
        kind: "company",
        id: rawId,
        reason: "non_permissive_license",
        detail: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    const parsed = PublicCompanyRecordSchema.safeParse(raw);
    if (!parsed.success) {
      bumpCategory("schema");
      rejected.push({
        kind: "company",
        id: rawId,
        reason: "schema_invalid",
        detail: parsed.error.issues[0]?.message,
      });
      continue;
    }
    const record = parsed.data;
    const domain = normalizeDomain(record.domain);
    if (!domain || isBlockedApplyHost(domain)) {
      bumpCategory("ssrf");
      rejected.push({ kind: "company", id: record.id, reason: "ssrf_blocked_host" });
      continue;
    }
    if (isIgnoredSourceDomain(domain)) {
      bumpCategory("aggregator");
      rejected.push({ kind: "company", id: record.id, reason: "aggregator_domain" });
      continue;
    }

    const websiteCheck = validateCompanyEndpoint(record.websiteUrl);
    if (!websiteCheck.ok) {
      bumpCategory(websiteCheck.category);
      rejected.push({ kind: "company", id: record.id, reason: websiteCheck.reason });
      continue;
    }

    let careersUrl: string | null = null;
    if (record.careersUrl) {
      const careersCheck = validateCompanyEndpoint(record.careersUrl);
      if (!careersCheck.ok) {
        bumpCategory(careersCheck.category);
        rejected.push({ kind: "company", id: record.id, reason: careersCheck.reason });
        continue;
      }
      careersUrl = careersCheck.url;
    }

    acceptedCompanies.push({
      record,
      domain,
      websiteUrl: websiteCheck.url,
      careersUrl,
      description: scrubTextPii(record.description),
    });
  }

  const acceptedJobs: ValidatedJob[] = [];
  for (let i = 0; i < rawJobs.length; i++) {
    const raw = rawJobs[i] as unknown;
    const rawId = extractRawId(raw, `job_${i}`);
    const rawLicense =
      raw && typeof raw === "object" && "license" in raw
        ? (raw as { license?: unknown }).license
        : undefined;
    try {
      assertPermissiveLicense(rawLicense, `job:${rawId}`);
    } catch (err) {
      bumpCategory("license");
      rejected.push({
        kind: "job",
        id: rawId,
        reason: "non_permissive_license",
        detail: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    const parsed = PublicJobRecordSchema.safeParse(raw);
    if (!parsed.success) {
      bumpCategory("schema");
      rejected.push({
        kind: "job",
        id: rawId,
        reason: "schema_invalid",
        detail: parsed.error.issues[0]?.message,
      });
      continue;
    }
    const record = parsed.data;
    const companyDomain = normalizeDomain(record.companyDomain);
    if (!companyDomain || isBlockedApplyHost(companyDomain)) {
      bumpCategory("ssrf");
      rejected.push({ kind: "job", id: record.id, reason: "ssrf_blocked_host" });
      continue;
    }
    if (isIgnoredSourceDomain(companyDomain)) {
      bumpCategory("aggregator");
      rejected.push({ kind: "job", id: record.id, reason: "aggregator_domain" });
      continue;
    }

    const targetCheck = validateJobTarget(record.applyType, record.applyTarget, allowGenericApplyPath);
    if (!targetCheck.ok) {
      bumpCategory(targetCheck.category);
      rejected.push({ kind: "job", id: record.id, reason: targetCheck.reason });
      continue;
    }

    const sourceCheck = validateSourceUrl(record.sourceUrl);
    if (!sourceCheck.ok) {
      bumpCategory(sourceCheck.category);
      rejected.push({ kind: "job", id: record.id, reason: sourceCheck.reason });
      continue;
    }

    const summary = scrubTextPii(record.summary);
    const remoteClass = classifyRemoteWork({
      title: record.title,
      location: record.location,
      remoteScope: record.remoteScope,
      description: summary,
      isRemote: record.isRemote,
    });

    acceptedJobs.push({
      record,
      companyDomain,
      applyType: record.applyType,
      applyTarget: targetCheck.target,
      sourceUrl: sourceCheck.url,
      summary,
      isRemote: remoteClass.isRemote,
      remoteScope: remoteClass.remoteScope,
      remoteCategory: remoteClass.remoteScope,
      isAsyncFriendly: record.isAsyncFriendly || remoteClass.isAsyncFriendly,
    });
  }

  // Phase 2: Bounded idempotent D1 upserts via statementBudget.
  const budget = statementBudget(input.db, budgetLimit);
  let companiesUpserted = 0;
  let jobsUpserted = 0;
  let skippedDueToBudget = 0;
  let budgetExhausted = false;

  if (!dryRun) {
    const companyRepo = new CompanyRepository(budget.db);
    const careerPageRepo = new CareerPageRepository(budget.db);
    const jobRepo = new JobRepository(budget.db);
    const companyIdByDomain = new Map<string, string>();
    const pageIdByUrl = new Map<string, string>();

    for (let i = 0; i < acceptedCompanies.length; i++) {
      const item = acceptedCompanies[i]!;
      const { record } = item;
      try {
        const existing = await companyRepo.findByDomain(item.domain);
        const companyId = existing?.id ?? `pub_co_${slugifyId(record.id)}`;
        const updatedAt = parseTimestamp(record.updatedAt, nowMs);
        const createdAt = existing?.createdAt ?? parseTimestamp(record.verifiedAt, updatedAt);

        const companyEntity: Company = {
          id: companyId,
          domain: item.domain,
          name: record.name,
          description: item.description,
          websiteUrl: item.websiteUrl,
          techStack: record.techStack,
          socialLinks: {},
          contactEmail: null,
          headcountEstimate: record.headcountEstimate,
          locationHint: record.locationHint,
          discoverySource: `public-data:${record.sourceId}`,
          isMidwest: record.usRegion === "midwest",
          usRegion: record.usRegion,
          createdAt,
          updatedAt,
        };

        await companyRepo.upsert(companyEntity);
        companyIdByDomain.set(item.domain, companyId);
        companiesUpserted += 1;

        if (item.careersUrl && !pageIdByUrl.has(item.careersUrl)) {
          const pageHash = await sha256Hex(`page:${companyId}:${item.careersUrl}`);
          const pageId = `pub_page_${pageHash.slice(0, 16)}`;
          const page: CareerPage = {
            id: pageId,
            companyId,
            url: item.careersUrl,
            pageType: "custom",
            status: "active",
            lastCheckedAt: nowMs,
            createdAt,
          };
          await careerPageRepo.upsert(page, true);
          pageIdByUrl.set(item.careersUrl, pageId);
        }
      } catch (err) {
        if (isBudgetError(err)) {
          budgetExhausted = true;
          skippedDueToBudget += (acceptedCompanies.length - i) + acceptedJobs.length;
          break;
        }
        rejected.push({
          kind: "company",
          id: record.id,
          reason: "db_upsert_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!budgetExhausted) {
      for (let i = 0; i < acceptedJobs.length; i++) {
        const item = acceptedJobs[i]!;
        const { record } = item;
        try {
          let companyId = companyIdByDomain.get(item.companyDomain);
          if (!companyId) {
            const existingCompany = await companyRepo.findByDomain(item.companyDomain);
            if (existingCompany) {
              companyId = existingCompany.id;
            } else {
              const companyHash = await sha256Hex(`company:${item.companyDomain}`);
              companyId = `pub_co_${companyHash.slice(0, 16)}`;
              const synthCompany: Company = {
                id: companyId,
                domain: item.companyDomain,
                name: record.companyName,
                websiteUrl: `https://${item.companyDomain}`,
                techStack: record.skills,
                socialLinks: {},
                contactEmail: null,
                discoverySource: `public-data:${record.sourceId}`,
                isMidwest: record.usRegion === "midwest",
                usRegion: record.usRegion,
                createdAt: nowMs,
                updatedAt: nowMs,
              };
              await companyRepo.upsert(synthCompany, true);
            }
            companyIdByDomain.set(item.companyDomain, companyId);
          }

          const pageUrl = `https://${item.companyDomain}`;
          let careerPageId = pageIdByUrl.get(pageUrl);
          if (!careerPageId) {
            const existingPage = await careerPageRepo.findByUrl(pageUrl);
            if (existingPage) {
              careerPageId = existingPage.id;
            } else {
              const pageHash = await sha256Hex(`page:${companyId}:${pageUrl}`);
              careerPageId = `pub_page_${pageHash.slice(0, 16)}`;
              await careerPageRepo.upsert(
                {
                  id: careerPageId,
                  companyId,
                  url: pageUrl,
                  pageType: "custom",
                  status: "active",
                  lastCheckedAt: nowMs,
                  createdAt: nowMs,
                },
                true
              );
            }
            pageIdByUrl.set(pageUrl, careerPageId);
          }

          const canonicalTarget =
            item.applyType === "email"
              ? item.applyTarget.toLowerCase()
              : item.applyTarget.replace(/\/+$/, "");
          const contentHash = `pub_${(
            await sha256Hex(
              `${item.companyDomain}|${record.title.trim().toLowerCase()}|${canonicalTarget}`
            )
          ).slice(0, 32)}`;
          const jobId = `pub_job_${(await sha256Hex(`id:${record.sourceId}:${record.id}`)).slice(0, 16)}`;
          const postedAtMs = record.postedAt ? parseTimestamp(record.postedAt, nowMs) : null;
          const verifiedAtMs = parseTimestamp(record.verifiedAt, nowMs);

          const jobEntity: Job = {
            id: jobId,
            companyId,
            careerPageId,
            title: record.title,
            seniorityLevel: record.seniorityLevel,
            techCategory: record.techCategory,
            isTechRole: record.isTechRole,
            employmentType: record.employmentType,
            location: record.location,
            isRemote: item.isRemote,
            remoteScope: item.remoteScope,
            remoteCategory: item.remoteCategory,
            isAsyncFriendly: item.isAsyncFriendly,
            salaryMin: record.salaryMin,
            salaryMax: record.salaryMax,
            salaryCurrency: record.salaryCurrency,
            skills: record.skills,
            descriptionSummary: item.summary,
            rawContent: null,
            applyType: item.applyType,
            applyTarget: item.applyTarget,
            status: "open",
            contentHash,
            companyName: record.companyName,
            companyWebsite: `https://${item.companyDomain}`,
            firstSeenAt: verifiedAtMs,
            lastSeenAt: nowMs,
            postedAt: postedAtMs,
            isMidwest: record.usRegion === "midwest",
            usRegion: record.usRegion,
          };

          const ok = await jobRepo.upsert(jobEntity);
          if (ok) {
            jobsUpserted += 1;
          } else {
            bumpCategory("schema");
            rejected.push({
              kind: "job",
              id: record.id,
              reason: "repo_rejected_apply_target",
            });
          }
        } catch (err) {
          if (isBudgetError(err)) {
            budgetExhausted = true;
            skippedDueToBudget += acceptedJobs.length - i;
            break;
          }
          rejected.push({
            kind: "job",
            id: record.id,
            reason: "db_upsert_failed",
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  const statementsRemaining = budget.remaining();
  const statementsUsed = budgetLimit - statementsRemaining;

  return {
    dryRun,
    companiesReceived: rawCompanies.length,
    companiesAccepted: acceptedCompanies.length,
    companiesUpserted,
    jobsReceived: rawJobs.length,
    jobsAccepted: acceptedJobs.length,
    jobsUpserted,
    rejected,
    licenseRejections,
    ssrfRejections,
    aggregatorRejections,
    piiRejections,
    schemaRejections,
    skippedDueToBudget,
    budgetLimit,
    statementsUsed,
    statementsRemaining,
    budgetExhausted,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}
