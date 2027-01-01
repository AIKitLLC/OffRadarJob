/**
 * Canonical Zod schemas and JSON Schema generators for the OffRadarJob
 * public GitHub dataset and community contribution pipeline.
 */

import { z } from "zod";
import {
  EMPLOYMENT_TYPE_KEYS,
  REMOTE_SCOPE_KEYS,
} from "../utils/remote-classifier.js";

export const PERMISSIVE_SPDX_LICENSES = [
  "CC0-1.0",
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Unlicense",
  "CC-BY-4.0",
] as const;

export type PermissiveSpdxLicense = (typeof PERMISSIVE_SPDX_LICENSES)[number];

export const PermissiveSpdxLicenseSchema = z.enum(PERMISSIVE_SPDX_LICENSES);

export function isPermissiveSpdxLicense(value: unknown): value is PermissiveSpdxLicense {
  return (
    typeof value === "string" &&
    (PERMISSIVE_SPDX_LICENSES as readonly string[]).includes(value)
  );
}

export const SOURCE_ADAPTER_TYPES = [
  "awesome_remote_tsv",
  "remoteintech_profiles",
  "markdown_table_or_list",
  "github_issues_board",
  "json_listings",
  "offradar_public_api",
] as const;

export const SourceAdapterTypeSchema = z.enum(SOURCE_ADAPTER_TYPES);
export type SourceAdapterType = z.infer<typeof SourceAdapterTypeSchema>;

export const SOURCE_RECORD_KINDS = ["jobs", "companies", "both"] as const;
export const SourceRecordKindSchema = z.enum(SOURCE_RECORD_KINDS);
export type SourceRecordKind = z.infer<typeof SourceRecordKindSchema>;

export const PublicUsRegionSchema = z.enum([
  "midwest",
  "west",
  "northeast",
  "south",
  "mountain",
  "remote",
  "other",
]);
export type PublicUsRegion = z.infer<typeof PublicUsRegionSchema>;

export const PublicSeniorityLevelSchema = z.enum([
  "intern",
  "new_grad",
  "junior",
  "mid",
  "senior",
  "lead",
  "founding",
]);
export type PublicSeniorityLevel = z.infer<typeof PublicSeniorityLevelSchema>;

export const PublicTechCategorySchema = z.enum([
  "ai_ml",
  "backend_systems",
  "frontend_ui",
  "fullstack",
  "devops_cloud",
  "product_design",
  "other_tech",
]);
export type PublicTechCategory = z.infer<typeof PublicTechCategorySchema>;

export const PublicRemoteScopeSchema = z.enum(REMOTE_SCOPE_KEYS);
export const PublicEmploymentTypeSchema = z.enum(EMPLOYMENT_TYPE_KEYS);

export const PublicApplyTypeSchema = z.enum(["url", "form", "email"]);
export type PublicApplyType = z.infer<typeof PublicApplyTypeSchema>;

export const MAX_SUMMARY_CHARS = 320;
export const MAX_PUBLISHED_BYTES = 4 * 1024 * 1024; // 4 MiB hard ceiling for git health
export const DEFAULT_MAX_JOB_AGE_DAYS = 90;

const GITHUB_HANDLE_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SHA1_HEX_RE = /^[0-9a-f]{40}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ISO_DATE_OR_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/;

const PublicUrlSchema = z
  .string()
  .min(8)
  .max(1000)
  .url()
  .refine((val) => /^https?:\/\//i.test(val), {
    message: "URL must use http or https protocol",
  });

export const PublicCompanyRecordSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    domain: z.string().min(3).max(200),
    websiteUrl: PublicUrlSchema,
    careersUrl: PublicUrlSchema.nullable(),
    description: z.string().max(MAX_SUMMARY_CHARS).nullable(),
    locationHint: z.string().max(160).nullable(),
    techStack: z.array(z.string().min(1).max(40)).max(20),
    headcountEstimate: z.string().max(40).nullable(),
    usRegion: PublicUsRegionSchema,
    remoteFriendly: z.boolean(),
    sourceId: z.string().min(1).max(64),
    sourceRepo: z.string().min(1).max(160),
    sourceUrl: PublicUrlSchema,
    license: PermissiveSpdxLicenseSchema,
    attribution: z.string().min(1).max(240),
    contributor: z.string().regex(GITHUB_HANDLE_RE).nullable(),
    verifiedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    updatedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
  })
  .strict();

export type PublicCompanyRecord = z.infer<typeof PublicCompanyRecordSchema>;

export const PublicJobRecordSchema = z
  .object({
    id: z.string().min(1).max(120),
    companyName: z.string().min(1).max(120),
    companyDomain: z.string().min(3).max(200),
    title: z.string().min(1).max(180),
    location: z.string().min(1).max(160),
    isRemote: z.boolean(),
    remoteScope: PublicRemoteScopeSchema,
    employmentType: PublicEmploymentTypeSchema,
    seniorityLevel: PublicSeniorityLevelSchema,
    techCategory: PublicTechCategorySchema,
    isTechRole: z.boolean(),
    isAsyncFriendly: z.boolean(),
    usRegion: PublicUsRegionSchema,
    applyType: PublicApplyTypeSchema,
    applyTarget: z.string().min(3).max(1000),
    summary: z.string().max(MAX_SUMMARY_CHARS).nullable(),
    skills: z.array(z.string().min(1).max(40)).max(20),
    salaryMin: z.number().int().positive().max(2_000_000).nullable(),
    salaryMax: z.number().int().positive().max(2_000_000).nullable(),
    salaryCurrency: z.string().regex(CURRENCY_CODE_RE).nullable(),
    postedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE).nullable(),
    sourceId: z.string().min(1).max(64),
    sourceRepo: z.string().min(1).max(160),
    sourceUrl: PublicUrlSchema,
    license: PermissiveSpdxLicenseSchema,
    attribution: z.string().min(1).max(240),
    contributor: z.string().regex(GITHUB_HANDLE_RE).nullable(),
    verifiedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    status: z.literal("open"),
  })
  .strict()
  .superRefine((job, ctx) => {
    if (job.salaryMin !== null && job.salaryMax !== null && job.salaryMin > job.salaryMax) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "salaryMin must be less than or equal to salaryMax",
        path: ["salaryMin"],
      });
    }
  });

export type PublicJobRecord = z.infer<typeof PublicJobRecordSchema>;

export const JobSubmissionSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("job"),
    companyName: z.string().trim().min(1).max(120),
    companyWebsite: PublicUrlSchema,
    title: z.string().trim().min(2).max(180),
    location: z.string().trim().min(1).max(160),
    remoteScope: PublicRemoteScopeSchema,
    employmentType: PublicEmploymentTypeSchema,
    seniorityLevel: PublicSeniorityLevelSchema.optional(),
    techCategory: PublicTechCategorySchema.optional(),
    applyUrl: PublicUrlSchema,
    summary: z.string().trim().min(10).max(MAX_SUMMARY_CHARS),
    skills: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    salaryMin: z.number().int().positive().max(2_000_000).nullable().optional(),
    salaryMax: z.number().int().positive().max(2_000_000).nullable().optional(),
    salaryCurrency: z.string().regex(CURRENCY_CODE_RE).nullable().optional(),
    postedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE).nullable().optional(),
    sourceUrl: PublicUrlSchema.optional(),
    license: z.literal("CC0-1.0"),
    contributor: z.string().regex(GITHUB_HANDLE_RE).optional(),
    submittedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    issueNumber: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((sub, ctx) => {
    if (
      sub.salaryMin !== undefined &&
      sub.salaryMin !== null &&
      sub.salaryMax !== undefined &&
      sub.salaryMax !== null &&
      sub.salaryMin > sub.salaryMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "salaryMin must be less than or equal to salaryMax",
        path: ["salaryMin"],
      });
    }
  });

export type JobSubmission = z.infer<typeof JobSubmissionSchema>;

export const CompanySubmissionSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("company"),
    name: z.string().trim().min(1).max(120),
    websiteUrl: PublicUrlSchema,
    careersUrl: PublicUrlSchema,
    locationHint: z.string().trim().min(1).max(160),
    remoteFriendly: z.boolean(),
    description: z.string().trim().min(10).max(MAX_SUMMARY_CHARS),
    techStack: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    headcountEstimate: z.string().trim().min(1).max(40).optional(),
    license: z.literal("CC0-1.0"),
    contributor: z.string().regex(GITHUB_HANDLE_RE).optional(),
    submittedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    issueNumber: z.number().int().positive().optional(),
  })
  .strict();

export type CompanySubmission = z.infer<typeof CompanySubmissionSchema>;

export const SourceRegistryEntrySchema = z
  .object({
    id: z.string().regex(SOURCE_ID_RE),
    name: z.string().trim().min(1).max(120),
    repo: z.string().trim().min(1).max(160),
    adapter: SourceAdapterTypeSchema,
    kind: SourceRecordKindSchema,
    enabled: z.boolean(),
    license: PermissiveSpdxLicenseSchema,
    licenseUrl: PublicUrlSchema,
    licenseVerifiedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    defaultBranch: z.string().trim().min(1).max(100).optional(),
    pinnedSha: z.string().regex(SHA1_HEX_RE).optional(),
    paths: z.array(z.string().trim().min(1).max(240)).max(20).optional(),
    endpoint: PublicUrlSchema.optional(),
    maxRecords: z.number().int().positive().max(10_000).optional(),
    maxAgeDays: z.number().int().positive().max(365).optional(),
    attribution: z.string().trim().min(1).max(240),
    homepageUrl: PublicUrlSchema,
    logoId: z.string().trim().min(1).max(64).optional(),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .strict();

export type SourceRegistryEntry = z.infer<typeof SourceRegistryEntrySchema>;

export const SourceRegistryFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    updatedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    sources: z.array(SourceRegistryEntrySchema),
  })
  .strict();

export type SourceRegistryFile = z.infer<typeof SourceRegistryFileSchema>;

const ManifestFileEntrySchema = z
  .object({
    path: z.string().min(1),
    sha256: z.string().regex(SHA256_HEX_RE),
    bytes: z.number().int().nonnegative(),
    count: z.number().int().nonnegative(),
  })
  .strict();

export const PublicDatasetManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    format: z.literal("offradar-open-data/v1"),
    generatedAt: z.string().regex(ISO_DATE_OR_DATETIME_RE),
    repository: z.string().min(1),
    license: z.string().min(1),
    allowedLicenses: z.array(PermissiveSpdxLicenseSchema),
    files: z
      .object({
        companies: ManifestFileEntrySchema,
        jobs: ManifestFileEntrySchema,
      })
      .strict(),
    counts: z
      .object({
        companies: z.number().int().nonnegative(),
        jobs: z.number().int().nonnegative(),
        contributions: z
          .object({
            companies: z.number().int().nonnegative(),
            jobs: z.number().int().nonnegative(),
          })
          .strict(),
        prunedStaleJobs: z.number().int().nonnegative(),
        deduplicatedJobs: z.number().int().nonnegative(),
        deduplicatedCompanies: z.number().int().nonnegative(),
      })
      .strict(),
    bySource: z.record(
      z
        .object({
          companies: z.number().int().nonnegative(),
          jobs: z.number().int().nonnegative(),
          license: PermissiveSpdxLicenseSchema,
        })
        .strict()
    ),
    byLicense: z.record(
      z
        .object({
          companies: z.number().int().nonnegative(),
          jobs: z.number().int().nonnegative(),
        })
        .strict()
    ),
    byRemoteScope: z.record(z.number().int().nonnegative()),
    byEmploymentType: z.record(z.number().int().nonnegative()),
    policy: z
      .object({
        maxJobAgeDays: z.number().int().positive(),
        maxSummaryChars: z.number().int().positive(),
        maxPublishedBytes: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();

export type PublicDatasetManifest = z.infer<typeof PublicDatasetManifestSchema>;

/**
 * Generates draft-2020-12 JSON Schema objects committed under data/schemas/.
 */
export function buildJsonSchemas(): {
  jobSubmission: Record<string, unknown>;
  companySubmission: Record<string, unknown>;
  sourceRegistry: Record<string, unknown>;
} {
  const jobSubmission: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://github.com/AIKitLLC/OffRadarJob/blob/main/data/schemas/job-submission.schema.json",
    title: "OffRadarJob Community Job Submission",
    type: "object",
    additionalProperties: false,
    required: [
      "schemaVersion",
      "kind",
      "companyName",
      "companyWebsite",
      "title",
      "location",
      "remoteScope",
      "employmentType",
      "applyUrl",
      "summary",
      "license",
      "submittedAt",
    ],
    properties: {
      schemaVersion: { const: 1 },
      kind: { const: "job" },
      companyName: { type: "string", minLength: 1, maxLength: 120 },
      companyWebsite: { type: "string", format: "uri", pattern: "^https?://" },
      title: { type: "string", minLength: 2, maxLength: 180 },
      location: { type: "string", minLength: 1, maxLength: 160 },
      remoteScope: { type: "string", enum: [...REMOTE_SCOPE_KEYS] },
      employmentType: { type: "string", enum: [...EMPLOYMENT_TYPE_KEYS] },
      seniorityLevel: {
        type: "string",
        enum: ["intern", "new_grad", "junior", "mid", "senior", "lead", "founding"],
      },
      techCategory: {
        type: "string",
        enum: [
          "ai_ml",
          "backend_systems",
          "frontend_ui",
          "fullstack",
          "devops_cloud",
          "product_design",
          "other_tech",
        ],
      },
      applyUrl: { type: "string", format: "uri", pattern: "^https?://" },
      summary: { type: "string", minLength: 10, maxLength: MAX_SUMMARY_CHARS },
      skills: {
        type: "array",
        maxItems: 20,
        items: { type: "string", minLength: 1, maxLength: 40 },
      },
      salaryMin: { type: ["integer", "null"], minimum: 1, maximum: 2000000 },
      salaryMax: { type: ["integer", "null"], minimum: 1, maximum: 2000000 },
      salaryCurrency: { type: ["string", "null"], pattern: "^[A-Z]{3}$" },
      postedAt: {
        type: ["string", "null"],
        pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)?$",
      },
      sourceUrl: { type: "string", format: "uri", pattern: "^https?://" },
      license: { const: "CC0-1.0" },
      contributor: {
        type: "string",
        pattern: "^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$",
      },
      submittedAt: {
        type: "string",
        pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)?$",
      },
      issueNumber: { type: "integer", minimum: 1 },
    },
  };

  const companySubmission: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://github.com/AIKitLLC/OffRadarJob/blob/main/data/schemas/company-submission.schema.json",
    title: "OffRadarJob Community Company Submission",
    type: "object",
    additionalProperties: false,
    required: [
      "schemaVersion",
      "kind",
      "name",
      "websiteUrl",
      "careersUrl",
      "locationHint",
      "remoteFriendly",
      "description",
      "license",
      "submittedAt",
    ],
    properties: {
      schemaVersion: { const: 1 },
      kind: { const: "company" },
      name: { type: "string", minLength: 1, maxLength: 120 },
      websiteUrl: { type: "string", format: "uri", pattern: "^https?://" },
      careersUrl: { type: "string", format: "uri", pattern: "^https?://" },
      locationHint: { type: "string", minLength: 1, maxLength: 160 },
      remoteFriendly: { type: "boolean" },
      description: { type: "string", minLength: 10, maxLength: MAX_SUMMARY_CHARS },
      techStack: {
        type: "array",
        maxItems: 20,
        items: { type: "string", minLength: 1, maxLength: 40 },
      },
      headcountEstimate: { type: "string", minLength: 1, maxLength: 40 },
      license: { const: "CC0-1.0" },
      contributor: {
        type: "string",
        pattern: "^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$",
      },
      submittedAt: {
        type: "string",
        pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)?$",
      },
      issueNumber: { type: "integer", minimum: 1 },
    },
  };

  const sourceRegistry: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://github.com/AIKitLLC/OffRadarJob/blob/main/data/schemas/source-registry.schema.json",
    title: "OffRadarJob Public Data Source Registry",
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "updatedAt", "sources"],
    properties: {
      schemaVersion: { const: 1 },
      updatedAt: {
        type: "string",
        pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)?$",
      },
      sources: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "id",
            "name",
            "repo",
            "adapter",
            "kind",
            "enabled",
            "license",
            "licenseUrl",
            "licenseVerifiedAt",
            "attribution",
            "homepageUrl",
          ],
          properties: {
            id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$" },
            name: { type: "string", minLength: 1, maxLength: 120 },
            repo: { type: "string", minLength: 1, maxLength: 160 },
            adapter: { type: "string", enum: [...SOURCE_ADAPTER_TYPES] },
            kind: { type: "string", enum: [...SOURCE_RECORD_KINDS] },
            enabled: { type: "boolean" },
            license: { type: "string", enum: [...PERMISSIVE_SPDX_LICENSES] },
            licenseUrl: { type: "string", format: "uri", pattern: "^https?://" },
            licenseVerifiedAt: {
              type: "string",
              pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)?$",
            },
            defaultBranch: { type: "string", minLength: 1, maxLength: 100 },
            pinnedSha: { type: "string", pattern: "^[0-9a-f]{40}$" },
            paths: {
              type: "array",
              maxItems: 20,
              items: { type: "string", minLength: 1, maxLength: 240 },
            },
            endpoint: { type: "string", format: "uri", pattern: "^https?://" },
            maxRecords: { type: "integer", minimum: 1, maximum: 10000 },
            maxAgeDays: { type: "integer", minimum: 1, maximum: 365 },
            attribution: { type: "string", minLength: 1, maxLength: 240 },
            homepageUrl: { type: "string", format: "uri", pattern: "^https?://" },
            logoId: { type: "string", minLength: 1, maxLength: 64 },
            accentColor: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
            notes: { type: "string", maxLength: 400 },
          },
        },
      },
    },
  };

  return { jobSubmission, companySubmission, sourceRegistry };
}
