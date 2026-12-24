/**
 * Tier 1 zero-auth source trust & provenance collector schema (#128).
 *
 * Strictly zero fabrication:
 * - GitHub 200 (!archived) -> VERIFIED (sourceRepoReachable: true)
 * - GitHub 200 (archived)  -> ARCHIVED (sourceRepoReachable: true)
 * - GitHub 404             -> UNREACHABLE (sourceRepoReachable: false)
 * - GitHub 403 / 429       -> RATE_LIMITED (sourceRepoReachable: null)
 * - Network / other error  -> UNKNOWN (sourceRepoReachable: null)
 *
 * OpenSSF Scorecard:
 * - 200 with numeric score -> VERIFIED
 * - 404                    -> UNATTESTED
 * - 403 / 429              -> RATE_LIMITED
 * - Network / other error  -> UNKNOWN
 *
 * Keeps `rul-sqlite-wasm` 100% network-free (never imports runtime WASM).
 */

import { z } from "zod";
import type { SourceRegistryEntry } from "./schemas.js";

export const SourceTrustStatusSchema = z.enum([
  "VERIFIED",
  "UNATTESTED",
  "RATE_LIMITED",
  "ARCHIVED",
  "UNREACHABLE",
  "UNKNOWN",
]);
export type SourceTrustStatus = z.infer<typeof SourceTrustStatusSchema>;

export const ScorecardStatusSchema = z.enum([
  "VERIFIED",
  "UNATTESTED",
  "RATE_LIMITED",
  "UNKNOWN",
]);
export type ScorecardStatus = z.infer<typeof ScorecardStatusSchema>;

export const SourceTrustRecordSchema = z
  .object({
    sourceId: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    repo: z.string().min(1).max(160),
    license: z.string().min(1).max(40),
    licenseVerifiedAt: z.string().min(1).max(40),
    status: SourceTrustStatusSchema,
    httpStatus: z.number().int().min(100).max(599).nullable(),
    sourceRepoReachable: z.boolean().nullable(),
    archived: z.boolean().nullable(),
    pushedAt: z.string().nullable(),
    pinnedSha: z.string().nullable(),
    defaultBranch: z.string().nullable(),
    scorecardScore: z.number().min(0).max(10).nullable(),
    scorecardStatus: ScorecardStatusSchema,
    scorecardDate: z.string().nullable(),
    checkedAt: z.string().min(1),
  })
  .strict();

export type SourceTrustRecord = z.infer<typeof SourceTrustRecordSchema>;

export const SourceTrustSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    format: z.literal("offradar-source-trust/v1"),
    generatedAt: z.string().min(1),
    policy: z
      .object({
        zeroAuthTier1Only: z.literal(true),
        noFabricatedPass: z.literal(true),
        wasmNetworkFree: z.literal(true),
      })
      .strict(),
    summary: z
      .object({
        totalSources: z.number().int().nonnegative(),
        VERIFIED: z.number().int().nonnegative(),
        ARCHIVED: z.number().int().nonnegative(),
        UNREACHABLE: z.number().int().nonnegative(),
        RATE_LIMITED: z.number().int().nonnegative(),
        UNATTESTED: z.number().int().nonnegative(),
        UNKNOWN: z.number().int().nonnegative(),
        scorecardVerified: z.number().int().nonnegative(),
      })
      .strict(),
    sources: z.array(SourceTrustRecordSchema),
  })
  .strict();

export type SourceTrustSnapshot = z.infer<typeof SourceTrustSnapshotSchema>;

export interface CollectSourceTrustOptions {
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  nowMs?: number | undefined;
  skipScorecard?: boolean | undefined;
}

const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

async function fetchJsonWithTimeout(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ status: number; data: Record<string, unknown> | null } | { status: null; data: null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "OffRadarJob-SourceTrustCollector/1.0 (+https://jobs.ai-kit.net)",
        Accept: "application/json",
      },
    });
    if (res.status !== 200) {
      return { status: res.status, data: null };
    }
    const parsed = (await res.json()) as unknown;
    const obj =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    return { status: 200, data: obj };
  } catch {
    return { status: null, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function collectSourceTrustRecord(
  source: SourceRegistryEntry,
  opts: CollectSourceTrustOptions = {}
): Promise<SourceTrustRecord> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1_000, Math.min(opts.timeoutMs ?? 8_000, 15_000));
  const checkedAt = new Date(opts.nowMs ?? Date.now()).toISOString();

  const repo = source.repo.trim();
  const base: SourceTrustRecord = {
    sourceId: source.id,
    name: source.name,
    repo,
    license: source.license,
    licenseVerifiedAt: source.licenseVerifiedAt,
    status: "UNKNOWN",
    httpStatus: null,
    sourceRepoReachable: null,
    archived: null,
    pushedAt: null,
    pinnedSha: source.pinnedSha ?? null,
    defaultBranch: source.defaultBranch ?? null,
    scorecardScore: null,
    scorecardStatus: "UNKNOWN",
    scorecardDate: null,
    checkedAt,
  };

  if (!REPO_SLUG_RE.test(repo)) {
    return { ...base, status: "UNATTESTED", scorecardStatus: "UNATTESTED" };
  }

  // 1) Tier 1 zero-auth GitHub Repository metadata
  const ghRes = await fetchJsonWithTimeout(
    `https://api.github.com/repos/${repo}`,
    fetchFn,
    timeoutMs
  );
  base.httpStatus = ghRes.status;

  if (ghRes.status === 200 && ghRes.data) {
    const isArchived = ghRes.data["archived"] === true;
    base.sourceRepoReachable = true;
    base.archived = isArchived;
    base.pushedAt = typeof ghRes.data["pushed_at"] === "string" ? ghRes.data["pushed_at"] : null;
    if (typeof ghRes.data["default_branch"] === "string") {
      base.defaultBranch = ghRes.data["default_branch"];
    }
    base.status = isArchived ? "ARCHIVED" : "VERIFIED";
  } else if (ghRes.status === 404) {
    base.sourceRepoReachable = false;
    base.status = "UNREACHABLE";
  } else if (ghRes.status === 403 || ghRes.status === 429) {
    base.sourceRepoReachable = null;
    base.status = "RATE_LIMITED";
  } else {
    base.sourceRepoReachable = null;
    base.status = "UNKNOWN";
  }

  // 2) Tier 1 zero-auth OpenSSF Scorecard
  if (!opts.skipScorecard) {
    const scRes = await fetchJsonWithTimeout(
      `https://api.securityscorecards.dev/projects/github.com/${repo}`,
      fetchFn,
      timeoutMs
    );
    if (scRes.status === 200 && scRes.data && typeof scRes.data["score"] === "number") {
      const score = scRes.data["score"];
      if (Number.isFinite(score) && score >= 0 && score <= 10) {
        base.scorecardScore = Math.round(score * 10) / 10;
        base.scorecardStatus = "VERIFIED";
        base.scorecardDate = typeof scRes.data["date"] === "string" ? scRes.data["date"] : null;
      } else {
        base.scorecardStatus = "UNKNOWN";
      }
    } else if (scRes.status === 404) {
      base.scorecardStatus = "UNATTESTED";
    } else if (scRes.status === 403 || scRes.status === 429) {
      base.scorecardStatus = "RATE_LIMITED";
    } else {
      base.scorecardStatus = "UNKNOWN";
    }
  } else {
    base.scorecardStatus = "UNATTESTED";
  }

  return SourceTrustRecordSchema.parse(base);
}

export function buildSourceTrustSnapshot(
  records: readonly SourceTrustRecord[],
  nowMs: number = Date.now()
): SourceTrustSnapshot {
  const sorted = [...records].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const summary = {
    totalSources: sorted.length,
    VERIFIED: 0,
    ARCHIVED: 0,
    UNREACHABLE: 0,
    RATE_LIMITED: 0,
    UNATTESTED: 0,
    UNKNOWN: 0,
    scorecardVerified: 0,
  };

  for (const r of sorted) {
    summary[r.status] += 1;
    if (r.scorecardStatus === "VERIFIED") {
      summary.scorecardVerified += 1;
    }
  }

  return SourceTrustSnapshotSchema.parse({
    schemaVersion: 1,
    format: "offradar-source-trust/v1",
    generatedAt: new Date(nowMs).toISOString(),
    policy: {
      zeroAuthTier1Only: true,
      noFabricatedPass: true,
      wasmNetworkFree: true,
    },
    summary,
    sources: sorted,
  });
}
