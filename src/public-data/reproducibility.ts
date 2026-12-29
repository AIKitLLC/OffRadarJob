/**
 * Reproducible dataset build verification, L5 supply-chain attestation signals,
 * and deterministic CycloneDX 1.5 SBOM generation (#125).
 *
 * Strictly zero fabrication:
 * - Never emits PASS for HTTP 403, 404, 429, missing git tags, or network errors.
 * - Never imports .json directly (tsconfig has no resolveJsonModule).
 * - Never requires secrets or contents: write.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  RUL_SQLITE_WASM_COMMIT,
  RUL_SQLITE_WASM_VERSION,
} from "../analytics/rul-sqlite-runtime.js";
import {
  buildPublicDataset,
  type BuildDatasetInput,
} from "./builder.js";
import { sha256Hex } from "./sanitize.js";
import {
  isPermissiveSpdxLicense,
  PublicDatasetManifestSchema,
  type PublicDatasetManifest,
  type SourceRegistryEntry,
} from "./schemas.js";
import {
  collectSourceTrustRecord,
  type SourceTrustRecord,
} from "./source-trust.js";

export const AttestationStatusSchema = z.enum([
  "PASS",
  "FAIL",
  "UNATTESTED",
  "RATE_LIMITED",
  "UNKNOWN",
]);
export type AttestationStatus = z.infer<typeof AttestationStatusSchema>;

export interface PinnedArtifactSpec {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * Mirrors src/vendor/rul-sqlite-wasm/PROVENANCE.md (v0.3.0 @ e9f8ac9).
 */
export const EXPECTED_RUL_SQLITE_WASM_FILES: readonly PinnedArtifactSpec[] = [
  {
    path: "src/vendor/rul-sqlite-wasm/rul_sqlite_wasm.js",
    bytes: 21077,
    sha256: "9dfdafe341fc21b3caeae062b9e673c9476362dc5c78e4ddb29c396bfe02cef1",
  },
  {
    path: "src/vendor/rul-sqlite-wasm/rul_sqlite_wasm.d.ts",
    bytes: 6142,
    sha256: "7ac0492c0e9687eedd2aa66db30598018ae410995980c0f1d16ab2ec88ffa307",
  },
  {
    path: "src/vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm",
    bytes: 369672,
    sha256: "a01eefe641cce7e245e71ec18a18c5d5ae67666dc2a1ede209a2de088b95dee3",
  },
  {
    path: "src/vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm.d.ts",
    bytes: 2084,
    sha256: "46d2b595b67a5af4adb59364a4460e3bd42585650be1d0f80d129c7248cafb09",
  },
] as const;

export const EXPECTED_PROJECT_ICONS_SPEC: PinnedArtifactSpec = {
  path: "data/registry/project-icons.json",
  bytes: 51379,
  sha256: "928ea77c2761ae27454d2e3304abe61cf7f3fe887b0eac9ab965598828847c69",
};

export interface ArtifactCheckResult {
  path: string;
  status: AttestationStatus;
  expectedBytes: number | null;
  actualBytes: number | null;
  expectedSha256: string | null;
  actualSha256: string | null;
  detail: string;
}

export interface AttestationSignalResult {
  signal: "sourceRepoReachable" | "releaseTagPresent" | "spdxAllowlist";
  target: string;
  status: AttestationStatus;
  httpStatus: number | null;
  detail: string;
}

export interface DoubleBuildResult {
  status: AttestationStatus;
  pinnedGeneratedAt: string;
  companiesSha256: { build1: string; build2: string; match: boolean };
  jobsSha256: { build1: string; build2: string; match: boolean };
  manifestSha256: { build1: string; build2: string; match: boolean };
  detail: string;
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const URN_UUID_RE = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const CycloneDxHashSchema = z
  .object({
    alg: z.literal("SHA-256"),
    content: z.string().regex(SHA256_RE),
  })
  .strict();

const CycloneDxLicenseEntrySchema = z
  .object({
    license: z
      .object({
        id: z.string().min(1).max(64).optional(),
        name: z.string().min(1).max(120).optional(),
      })
      .strict()
      .refine((v) => Boolean(v.id || v.name), {
        message: "License entry must specify id or name",
      }),
  })
  .strict();

const CycloneDxExternalRefSchema = z
  .object({
    type: z.enum(["vcs", "website", "distribution", "bom"]),
    url: z.string().url(),
  })
  .strict();

const CycloneDxPropertySchema = z
  .object({
    name: z.string().min(1).max(120),
    value: z.string().max(300),
  })
  .strict();

export const CycloneDxComponentSchema = z
  .object({
    type: z.enum(["application", "library", "data", "file"]),
    "bom-ref": z.string().min(1).max(200),
    name: z.string().min(1).max(200),
    version: z.string().min(1).max(120).optional(),
    purl: z.string().min(5).max(300).optional(),
    description: z.string().max(400).optional(),
    hashes: z.array(CycloneDxHashSchema).optional(),
    licenses: z.array(CycloneDxLicenseEntrySchema).optional(),
    externalReferences: z.array(CycloneDxExternalRefSchema).optional(),
    properties: z.array(CycloneDxPropertySchema).optional(),
  })
  .strict();

export type CycloneDxComponent = z.infer<typeof CycloneDxComponentSchema>;

export const CycloneDxSbomSchema = z
  .object({
    bomFormat: z.literal("CycloneDX"),
    specVersion: z.literal("1.5"),
    serialNumber: z.string().regex(URN_UUID_RE),
    version: z.number().int().positive(),
    metadata: z
      .object({
        timestamp: z.string().min(1),
        tools: z
          .object({
            components: z.array(
              z
                .object({
                  type: z.literal("application"),
                  name: z.string().min(1),
                  version: z.string().min(1),
                })
                .strict()
            ),
          })
          .strict(),
        component: CycloneDxComponentSchema,
      })
      .strict(),
    components: z.array(CycloneDxComponentSchema),
  })
  .strict();

export type CycloneDxSbom = z.infer<typeof CycloneDxSbomSchema>;

function deterministicUrnUuid(seed: string): string {
  const h = sha256Hex(seed);
  // Format as RFC 4122 v4-shaped UUID deterministically from SHA-256 hex
  const p1 = h.slice(0, 8);
  const p2 = h.slice(8, 12);
  const p3 = `4${h.slice(13, 16)}`;
  const variantNibble = ["8", "9", "a", "b"][parseInt(h.slice(16, 17), 16) % 4] ?? "8";
  const p4 = `${variantNibble}${h.slice(17, 20)}`;
  const p5 = h.slice(20, 32);
  return `urn:uuid:${p1}-${p2}-${p3}-${p4}-${p5}`;
}

export function verifyPinnedFile(rootDir: string, spec: PinnedArtifactSpec): ArtifactCheckResult {
  const fullPath = join(rootDir, spec.path);
  if (!existsSync(fullPath)) {
    return {
      path: spec.path,
      status: "FAIL",
      expectedBytes: spec.bytes,
      actualBytes: null,
      expectedSha256: spec.sha256,
      actualSha256: null,
      detail: "File missing",
    };
  }
  const buf = readFileSync(fullPath);
  const actualSha = sha256Hex(buf);
  const bytesOk = buf.byteLength === spec.bytes;
  const shaOk = actualSha === spec.sha256;
  return {
    path: spec.path,
    status: bytesOk && shaOk ? "PASS" : "FAIL",
    expectedBytes: spec.bytes,
    actualBytes: buf.byteLength,
    expectedSha256: spec.sha256,
    actualSha256: actualSha,
    detail:
      bytesOk && shaOk
        ? "SHA-256 and byte length match pinned spec"
        : `Mismatch (bytesOk=${bytesOk}, shaOk=${shaOk})`,
  };
}

export function verifyProjectIconsRegistry(
  rootDir: string,
  expectedSpec: PinnedArtifactSpec | null = EXPECTED_PROJECT_ICONS_SPEC
): ArtifactCheckResult {
  const relPath = expectedSpec?.path ?? "data/registry/project-icons.json";
  const fullPath = join(rootDir, relPath);
  if (!existsSync(fullPath)) {
    return {
      path: relPath,
      status: "FAIL",
      expectedBytes: expectedSpec?.bytes ?? null,
      actualBytes: null,
      expectedSha256: expectedSpec?.sha256 ?? null,
      actualSha256: null,
      detail: "project-icons.json missing",
    };
  }
  const buf = readFileSync(fullPath);
  const actualSha = sha256Hex(buf);
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(new TextDecoder("utf-8").decode(buf)) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Root must be JSON object");
    }
    parsed = raw as Record<string, unknown>;
  } catch (err) {
    return {
      path: relPath,
      status: "FAIL",
      expectedBytes: expectedSpec?.bytes ?? null,
      actualBytes: buf.byteLength,
      expectedSha256: expectedSpec?.sha256 ?? null,
      actualSha256: actualSha,
      detail: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const totalIcons = typeof parsed["totalIcons"] === "number" ? parsed["totalIcons"] : -1;
  const countsObj =
    parsed["counts"] && typeof parsed["counts"] === "object" && !Array.isArray(parsed["counts"])
      ? (parsed["counts"] as Record<string, unknown>)
      : null;
  let sumCounts = 0;
  let countsValid = countsObj !== null;
  if (countsObj) {
    for (const key of ["projects", "ats", "tech", "ui"]) {
      const v = countsObj[key];
      const section = parsed[key];
      const sectionLen = Array.isArray(section)
        ? section.length
        : section && typeof section === "object"
          ? Object.keys(section as Record<string, unknown>).length
          : -1;
      if (typeof v !== "number" || v < 0 || (sectionLen >= 0 && v !== sectionLen)) {
        countsValid = false;
      } else {
        sumCounts += v;
      }
    }
  }
  const structuralOk = countsValid && sumCounts === totalIcons && totalIcons > 0;
  const digestOk =
    expectedSpec === null || (buf.byteLength === expectedSpec.bytes && actualSha === expectedSpec.sha256);

  return {
    path: relPath,
    status: structuralOk && digestOk ? "PASS" : "FAIL",
    expectedBytes: expectedSpec?.bytes ?? null,
    actualBytes: buf.byteLength,
    expectedSha256: expectedSpec?.sha256 ?? null,
    actualSha256: actualSha,
    detail:
      structuralOk && digestOk
        ? `Valid icon registry (totalIcons=${totalIcons}) and pinned SHA-256 matched`
        : `Check failed (structuralOk=${structuralOk}, digestOk=${digestOk}, totalIcons=${totalIcons}, sumCounts=${sumCounts})`,
  };
}

export function verifyPublishedArtifacts(rootDir: string): {
  manifest: PublicDatasetManifest | null;
  manifestSha256: string | null;
  checks: ArtifactCheckResult[];
} {
  const manifestPath = join(rootDir, "data", "published", "manifest.json");
  if (!existsSync(manifestPath)) {
    return {
      manifest: null,
      manifestSha256: null,
      checks: [
        {
          path: "data/published/manifest.json",
          status: "FAIL",
          expectedBytes: null,
          actualBytes: null,
          expectedSha256: null,
          actualSha256: null,
          detail: "manifest.json missing",
        },
      ],
    };
  }

  const manifestBuf = readFileSync(manifestPath);
  const manifestSha = sha256Hex(manifestBuf);
  let manifest: PublicDatasetManifest;
  try {
    manifest = PublicDatasetManifestSchema.parse(JSON.parse(new TextDecoder("utf-8").decode(manifestBuf)));
  } catch (err) {
    return {
      manifest: null,
      manifestSha256: manifestSha,
      checks: [
        {
          path: "data/published/manifest.json",
          status: "FAIL",
          expectedBytes: null,
          actualBytes: manifestBuf.byteLength,
          expectedSha256: null,
          actualSha256: manifestSha,
          detail: `Invalid manifest schema: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }

  const checks: ArtifactCheckResult[] = [
    {
      path: "data/published/manifest.json",
      status: "PASS",
      expectedBytes: manifestBuf.byteLength,
      actualBytes: manifestBuf.byteLength,
      expectedSha256: manifestSha,
      actualSha256: manifestSha,
      detail: `Valid schema (${manifest.format}, generatedAt=${manifest.generatedAt})`,
    },
  ];

  for (const key of ["companies", "jobs"] as const) {
    const entry = manifest.files[key];
    const fullPath = join(rootDir, entry.path);
    if (!existsSync(fullPath)) {
      checks.push({
        path: entry.path,
        status: "FAIL",
        expectedBytes: entry.bytes,
        actualBytes: null,
        expectedSha256: entry.sha256,
        actualSha256: null,
        detail: "Artifact file missing",
      });
      continue;
    }
    const buf = readFileSync(fullPath);
    const actualSha = sha256Hex(buf);
    const lines = new TextDecoder("utf-8")
      .decode(buf)
      .split("\n")
      .filter((line) => line.trim().length > 0).length;
    const bytesOk = buf.byteLength === entry.bytes;
    const shaOk = actualSha === entry.sha256;
    const countOk = lines === entry.count;
    checks.push({
      path: entry.path,
      status: bytesOk && shaOk && countOk ? "PASS" : "FAIL",
      expectedBytes: entry.bytes,
      actualBytes: buf.byteLength,
      expectedSha256: entry.sha256,
      actualSha256: actualSha,
      detail:
        bytesOk && shaOk && countOk
          ? `Exact SHA-256, bytes, and line count match (${lines} records)`
          : `Mismatch (bytesOk=${bytesOk}, shaOk=${shaOk}, countOk=${countOk}, expectedLines=${entry.count}, actualLines=${lines})`,
    });
  }

  return { manifest, manifestSha256: manifestSha, checks };
}

export function verifySpdxAllowlist(
  sources: readonly SourceRegistryEntry[]
): AttestationSignalResult {
  if (sources.length === 0) {
    return {
      signal: "spdxAllowlist",
      target: "data/registry/sources.json",
      status: "UNATTESTED",
      httpStatus: null,
      detail: "No registry sources supplied",
    };
  }
  const offending: string[] = [];
  for (const src of sources) {
    if (!isPermissiveSpdxLicense(src.license)) {
      offending.push(`${src.id}:${String(src.license)}`);
    }
  }
  if (offending.length > 0) {
    return {
      signal: "spdxAllowlist",
      target: "data/registry/sources.json",
      status: "FAIL",
      httpStatus: null,
      detail: `Disallowed SPDX licenses: ${offending.join(", ")}`,
    };
  }
  return {
    signal: "spdxAllowlist",
    target: "data/registry/sources.json",
    status: "PASS",
    httpStatus: null,
    detail: `All ${sources.length} registry source(s) use strictly permissive SPDX licenses`,
  };
}

export function mapSourceTrustToAttestation(
  record: SourceTrustRecord
): AttestationSignalResult {
  if (record.status === "VERIFIED") {
    return {
      signal: "sourceRepoReachable",
      target: record.repo,
      status: "PASS",
      httpStatus: record.httpStatus,
      detail: "Repository reachable (archived=false)",
    };
  }
  if (record.status === "ARCHIVED") {
    return {
      signal: "sourceRepoReachable",
      target: record.repo,
      status: "PASS",
      httpStatus: record.httpStatus,
      detail: "Repository reachable (archived=true)",
    };
  }
  if (record.status === "UNREACHABLE") {
    return {
      signal: "sourceRepoReachable",
      target: record.repo,
      status: "FAIL",
      httpStatus: record.httpStatus,
      detail: `Repository unreachable (HTTP ${record.httpStatus ?? "404"})`,
    };
  }
  if (record.status === "RATE_LIMITED") {
    return {
      signal: "sourceRepoReachable",
      target: record.repo,
      status: "RATE_LIMITED",
      httpStatus: record.httpStatus,
      detail: `Rate limited or forbidden (HTTP ${record.httpStatus ?? "403/429"})`,
    };
  }
  if (record.status === "UNATTESTED") {
    return {
      signal: "sourceRepoReachable",
      target: record.repo,
      status: "UNATTESTED",
      httpStatus: record.httpStatus,
      detail: "Invalid repository slug or check skipped",
    };
  }
  return {
    signal: "sourceRepoReachable",
    target: record.repo,
    status: "UNKNOWN",
    httpStatus: record.httpStatus,
    detail: "Network error, timeout, or unexpected response",
  };
}

/**
 * Reuses Tier 1 zero-auth collectSourceTrustRecord() from source-trust.ts.
 */
export async function checkSourceRepoReachable(
  source: SourceRegistryEntry,
  opts: { fetchImpl?: typeof fetch | undefined; timeoutMs?: number | undefined; nowMs?: number | undefined } = {}
): Promise<AttestationSignalResult> {
  const record = await collectSourceTrustRecord(source, {
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs,
    nowMs: opts.nowMs,
    skipScorecard: true,
  });
  return mapSourceTrustToAttestation(record);
}

/**
 * Offline verification of local repository git tags.
 * Never fabricates PASS when the repository has zero tags.
 */
export function verifyLocalReleaseTag(
  gitTags: readonly string[],
  expectedTag?: string | undefined
): AttestationSignalResult {
  const cleaned = gitTags.map((t) => t.trim()).filter((t) => t.length > 0);
  if (expectedTag && expectedTag.trim().length > 0) {
    const wanted = expectedTag.trim();
    if (cleaned.includes(wanted)) {
      return {
        signal: "releaseTagPresent",
        target: wanted,
        status: "PASS",
        httpStatus: null,
        detail: `Local git tag '${wanted}' present`,
      };
    }
    return {
      signal: "releaseTagPresent",
      target: wanted,
      status: "UNATTESTED",
      httpStatus: null,
      detail: `Expected git tag '${wanted}' not found (${cleaned.length} local tag(s))`,
    };
  }
  if (cleaned.length === 0) {
    return {
      signal: "releaseTagPresent",
      target: "AIKitLLC/OffRadarJob",
      status: "UNATTESTED",
      httpStatus: null,
      detail: "No local git release tags present",
    };
  }
  const latest = [...cleaned].sort().at(-1) ?? cleaned[0] ?? "";
  return {
    signal: "releaseTagPresent",
    target: latest,
    status: "PASS",
    httpStatus: null,
    detail: `Found ${cleaned.length} local git tag(s) (latest sorted: ${latest})`,
  };
}

/**
 * Live zero-auth Tier 1 check for a GitHub repository release/git tag.
 * - 200 with matching ref (and matching expectedSha if supplied) -> PASS
 * - 200 with expectedSha mismatch or malformed ref payload -> FAIL
 * - 404 -> UNATTESTED (missing tag is never fabricated as PASS)
 * - 403 / 429 -> RATE_LIMITED
 * - network error / timeout / 5xx -> UNKNOWN
 */
export async function checkReleaseTagPresent(
  repo: string,
  tag: string,
  opts: {
    expectedSha?: string | undefined;
    fetchImpl?: typeof fetch | undefined;
    timeoutMs?: number | undefined;
  } = {}
): Promise<AttestationSignalResult> {
  const cleanRepo = repo.trim();
  const cleanTag = tag.trim();
  if (!REPO_SLUG_RE.test(cleanRepo) || cleanTag.length === 0 || /\s/.test(cleanTag)) {
    return {
      signal: "releaseTagPresent",
      target: `${cleanRepo}@${cleanTag}`,
      status: "UNATTESTED",
      httpStatus: null,
      detail: "Invalid repository slug or tag name",
    };
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1_000, Math.min(opts.timeoutMs ?? 8_000, 15_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const target = `${cleanRepo}@${cleanTag}`;
  const url = `https://api.github.com/repos/${cleanRepo}/git/ref/tags/${encodeURIComponent(cleanTag)}`;

  try {
    const res = await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "OffRadarJob-ReproVerifier/1.0 (+https://jobs.ai-kit.net)",
        Accept: "application/json",
      },
    });
    if (res.status === 404) {
      return {
        signal: "releaseTagPresent",
        target,
        status: "UNATTESTED",
        httpStatus: 404,
        detail: `Release tag '${cleanTag}' not found (HTTP 404)`,
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        signal: "releaseTagPresent",
        target,
        status: "RATE_LIMITED",
        httpStatus: res.status,
        detail: `Rate limited or forbidden (HTTP ${res.status})`,
      };
    }
    if (res.status !== 200) {
      return {
        signal: "releaseTagPresent",
        target,
        status: "UNKNOWN",
        httpStatus: res.status,
        detail: `Unexpected HTTP status ${res.status}`,
      };
    }
    const parsed = (await res.json()) as unknown;
    const obj =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const refStr = typeof obj?.["ref"] === "string" ? obj["ref"] : null;
    const gitObj =
      obj?.["object"] && typeof obj["object"] === "object" && !Array.isArray(obj["object"])
        ? (obj["object"] as Record<string, unknown>)
        : null;
    const resolvedSha = typeof gitObj?.["sha"] === "string" ? gitObj["sha"] : null;

    if (!refStr || refStr !== `refs/tags/${cleanTag}`) {
      return {
        signal: "releaseTagPresent",
        target,
        status: "FAIL",
        httpStatus: 200,
        detail: `Tag ref payload mismatch (got ${String(refStr)})`,
      };
    }
    if (opts.expectedSha && resolvedSha !== opts.expectedSha) {
      return {
        signal: "releaseTagPresent",
        target,
        status: "FAIL",
        httpStatus: 200,
        detail: `Tag SHA mismatch (expected ${opts.expectedSha}, got ${String(resolvedSha)})`,
      };
    }
    return {
      signal: "releaseTagPresent",
      target,
      status: "PASS",
      httpStatus: 200,
      detail: resolvedSha
        ? `Release tag verified (sha=${resolvedSha})`
        : "Release tag verified",
    };
  } catch {
    return {
      signal: "releaseTagPresent",
      target,
      status: "UNKNOWN",
      httpStatus: null,
      detail: "Network error or timeout while checking release tag",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function verifyDoubleBuildReproducibility(
  input: Omit<BuildDatasetInput, "generatedAt"> & { generatedAt: string }
): DoubleBuildResult {
  const build1 = buildPublicDataset({
    companies: input.companies.map((c) => ({ ...c, techStack: [...c.techStack] })),
    jobs: input.jobs.map((j) => ({ ...j, skills: [...j.skills] })),
    companySubmissions: input.companySubmissions ? [...input.companySubmissions] : undefined,
    jobSubmissions: input.jobSubmissions ? [...input.jobSubmissions] : undefined,
    generatedAt: input.generatedAt,
    maxJobAgeDays: input.maxJobAgeDays,
    maxPublishedBytes: input.maxPublishedBytes,
  });

  const build2 = buildPublicDataset({
    companies: input.companies.map((c) => ({ ...c, techStack: [...c.techStack] })).reverse(),
    jobs: input.jobs.map((j) => ({ ...j, skills: [...j.skills] })).reverse(),
    companySubmissions: input.companySubmissions ? [...input.companySubmissions].reverse() : undefined,
    jobSubmissions: input.jobSubmissions ? [...input.jobSubmissions].reverse() : undefined,
    generatedAt: input.generatedAt,
    maxJobAgeDays: input.maxJobAgeDays,
    maxPublishedBytes: input.maxPublishedBytes,
  });

  const m1Sha = sha256Hex(`${JSON.stringify(build1.manifest, null, 2)}\n`);
  const m2Sha = sha256Hex(`${JSON.stringify(build2.manifest, null, 2)}\n`);
  const cMatch = build1.manifest.files.companies.sha256 === build2.manifest.files.companies.sha256;
  const jMatch = build1.manifest.files.jobs.sha256 === build2.manifest.files.jobs.sha256;
  const mMatch = m1Sha === m2Sha;
  const ok = cMatch && jMatch && mMatch;

  return {
    status: ok ? "PASS" : "FAIL",
    pinnedGeneratedAt: input.generatedAt,
    companiesSha256: {
      build1: build1.manifest.files.companies.sha256,
      build2: build2.manifest.files.companies.sha256,
      match: cMatch,
    },
    jobsSha256: {
      build1: build1.manifest.files.jobs.sha256,
      build2: build2.manifest.files.jobs.sha256,
      match: jMatch,
    },
    manifestSha256: { build1: m1Sha, build2: m2Sha, match: mMatch },
    detail: ok
      ? "Two builds with reversed input order and pinned generatedAt produced identical SHA-256 digests"
      : `Non-deterministic build detected (companies=${cMatch}, jobs=${jMatch}, manifest=${mMatch})`,
  };
}

export interface BuildCycloneDxSbomInput {
  packageName: string;
  packageVersion: string;
  packageLicense: string;
  dependencies: Record<string, string>;
  timestamp: string;
  manifest: PublicDatasetManifest;
  manifestSha256: string;
  projectIconsCheck: ArtifactCheckResult;
  wasmChecks: readonly ArtifactCheckResult[];
  sources: readonly SourceRegistryEntry[];
}

export function buildCycloneDxSbom(input: BuildCycloneDxSbomInput): CycloneDxSbom {
  const components: CycloneDxComponent[] = [];

  // 1) Runtime npm dependencies
  for (const depName of Object.keys(input.dependencies).sort()) {
    const rawVer = input.dependencies[depName] ?? "0.0.0";
    const cleanVer = rawVer.replace(/^[\^~>=<\s]+/, "") || rawVer;
    components.push({
      type: "library",
      "bom-ref": `pkg:npm/${depName}@${cleanVer}`,
      name: depName,
      version: rawVer,
      purl: `pkg:npm/${encodeURIComponent(depName)}@${encodeURIComponent(cleanVer)}`,
    });
  }

  // 2) Vendored rul-sqlite-wasm runtime & pinned artifacts
  const wasmBin = input.wasmChecks.find((c) => c.path.endsWith(".wasm"));
  components.push({
    type: "library",
    "bom-ref": `pkg:github/AIKitLLC/rul-sqlite@${RUL_SQLITE_WASM_COMMIT}`,
    name: "rul-sqlite-wasm",
    version: `${RUL_SQLITE_WASM_VERSION}+${RUL_SQLITE_WASM_COMMIT}`,
    purl: `pkg:github/AIKitLLC/rul-sqlite@${RUL_SQLITE_WASM_COMMIT}`,
    description: "Vendored WASM columnar SQLite analytics runtime (--target web, simd128)",
    ...(wasmBin?.actualSha256
      ? { hashes: [{ alg: "SHA-256" as const, content: wasmBin.actualSha256 }] }
      : {}),
    licenses: [{ license: { id: "MIT" } }, { license: { id: "Apache-2.0" } }],
    externalReferences: [
      { type: "vcs", url: "https://github.com/AIKitLLC/rul-sqlite" },
    ],
  });

  // 3) Published open-data artifacts + icon registry
  const dataArtifacts: Array<{
    ref: string;
    name: string;
    sha256: string | null;
    bytes: number | null;
    license: string;
  }> = [
    {
      ref: "data:offradar/published/companies.ndjson",
      name: "data/published/companies.ndjson",
      sha256: input.manifest.files.companies.sha256,
      bytes: input.manifest.files.companies.bytes,
      license: "CC0-1.0",
    },
    {
      ref: "data:offradar/published/jobs.ndjson",
      name: "data/published/jobs.ndjson",
      sha256: input.manifest.files.jobs.sha256,
      bytes: input.manifest.files.jobs.bytes,
      license: "MIT",
    },
    {
      ref: "data:offradar/published/manifest.json",
      name: "data/published/manifest.json",
      sha256: input.manifestSha256,
      bytes: null,
      license: "MIT",
    },
    {
      ref: "data:offradar/registry/project-icons.json",
      name: input.projectIconsCheck.path,
      sha256: input.projectIconsCheck.actualSha256,
      bytes: input.projectIconsCheck.actualBytes,
      license: "MIT",
    },
  ];
  for (const art of dataArtifacts) {
    components.push({
      type: "data",
      "bom-ref": art.ref,
      name: art.name,
      version: input.manifest.generatedAt,
      ...(art.sha256 ? { hashes: [{ alg: "SHA-256" as const, content: art.sha256 }] } : {}),
      licenses: [{ license: { id: art.license } }],
      ...(art.bytes !== null
        ? { properties: [{ name: "offradar:bytes", value: String(art.bytes) }] }
        : {}),
    });
  }

  // 4) Upstream permissive-license dataset sources
  for (const src of [...input.sources].sort((a, b) => a.id.localeCompare(b.id))) {
    const refVersion = src.pinnedSha ?? src.defaultBranch ?? "main";
    components.push({
      type: "data",
      "bom-ref": `source:offradar/${src.id}`,
      name: src.repo,
      version: refVersion,
      ...(REPO_SLUG_RE.test(src.repo)
        ? { purl: `pkg:github/${src.repo}@${refVersion}` }
        : {}),
      description: src.name,
      licenses: [{ license: { id: src.license } }],
      ...(REPO_SLUG_RE.test(src.repo)
        ? { externalReferences: [{ type: "vcs" as const, url: `https://github.com/${src.repo}` }] }
        : {}),
      properties: [
        { name: "offradar:sourceId", value: src.id },
        { name: "offradar:licenseVerifiedAt", value: src.licenseVerifiedAt },
      ],
    });
  }

  const serialSeed = [
    input.packageName,
    input.packageVersion,
    input.timestamp,
    input.manifestSha256,
    input.manifest.files.companies.sha256,
    input.manifest.files.jobs.sha256,
    input.projectIconsCheck.actualSha256 ?? "missing",
  ].join("|");

  const sbom: CycloneDxSbom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: deterministicUrnUuid(serialSeed),
    version: 1,
    metadata: {
      timestamp: input.timestamp,
      tools: {
        components: [
          {
            type: "application",
            name: "offradar-reproducibility-verifier",
            version: "1.0.0",
          },
        ],
      },
      component: {
        type: "application",
        "bom-ref": `pkg:github/AIKitLLC/OffRadarJob@${input.packageVersion}`,
        name: input.packageName,
        version: input.packageVersion,
        licenses: [{ license: { id: input.packageLicense } }],
        externalReferences: [
          { type: "vcs", url: "https://github.com/AIKitLLC/OffRadarJob" },
        ],
      },
    },
    components,
  };

  return CycloneDxSbomSchema.parse(sbom);
}

export function validateCycloneDxSbom(sbom: unknown): {
  valid: boolean;
  errors: string[];
} {
  const parsed = CycloneDxSbomSchema.safeParse(sbom);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }
  const refs = new Set<string>();
  const errors: string[] = [];
  refs.add(parsed.data.metadata.component["bom-ref"]);
  for (const c of parsed.data.components) {
    if (refs.has(c["bom-ref"])) {
      errors.push(`Duplicate bom-ref: ${c["bom-ref"]}`);
    }
    refs.add(c["bom-ref"]);
  }
  return { valid: errors.length === 0, errors };
}
