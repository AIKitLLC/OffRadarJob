/**
 * Employer / ATS / Tech-Stack / Source provenance graph & read-only MCP trust
 * summary helpers (#130).
 *
 * Strictly Cloudflare Worker safe & zero fabrication:
 * - Zero node:fs imports, zero .json imports, zero runtime network calls.
 * - Missing or empty source-trust snapshot -> UNATTESTED (never synthetic PASS).
 * - Stale snapshot (> maxAgeDays) -> WARN with stale: true.
 * - Missing/unknown source_id -> UNKNOWN with found: false.
 * - Unreachable source -> FAIL; RATE_LIMITED / UNKNOWN / UNATTESTED preserved honestly.
 */

import {
  RUL_SQLITE_WASM_COMMIT,
  RUL_SQLITE_WASM_VERSION,
} from "../analytics/rul-sqlite-runtime.js";
import type {
  SourceTrustRecord,
  SourceTrustSnapshot,
} from "./source-trust.js";

export type ProvenanceTrustStatus =
  | "PASS"
  | "WARN"
  | "FAIL"
  | "UNATTESTED"
  | "RATE_LIMITED"
  | "UNKNOWN";

export const DEFAULT_TRUST_MAX_AGE_DAYS = 14;

export const CANONICAL_ATS_BRANDS: readonly { id: string; hostPattern: string }[] = [
  { id: "greenhouse", hostPattern: "greenhouse.io" },
  { id: "ashby", hostPattern: "ashbyhq.com" },
  { id: "lever", hostPattern: "lever.co" },
  { id: "smartrecruiters", hostPattern: "smartrecruiters.com" },
  { id: "recruitee", hostPattern: "recruitee.com" },
  { id: "workable", hostPattern: "workable.com" },
  { id: "bamboohr", hostPattern: "bamboohr.com" },
  { id: "rippling", hostPattern: "rippling.com" },
  { id: "workday", hostPattern: "myworkdayjobs.com" },
  { id: "breezy", hostPattern: "breezy.hr" },
  { id: "icims", hostPattern: "icims.com" },
] as const;

export interface TrustSummary {
  status: ProvenanceTrustStatus;
  format: string;
  generatedAt: string | null;
  ageDays: number | null;
  stale: boolean;
  totalSources: number;
  verifiedSources: number;
  scorecardVerified: number;
  engine: string;
  wasmNetworkFree: true;
  noFabricatedPass: true;
}

export interface SourceProvenanceEntry {
  sourceId: string;
  name: string;
  repo: string;
  license: string;
  licenseVerifiedAt: string;
  pinnedSha: string | null;
  defaultBranch: string | null;
  status: ProvenanceTrustStatus;
  rawTrustStatus: SourceTrustRecord["status"];
  sourceRepoReachable: boolean | null;
  archived: boolean | null;
  pushedAt: string | null;
  scorecardStatus: SourceTrustRecord["scorecardStatus"];
  scorecardScore: number | null;
  linkedCompanies: number;
  linkedJobs: number;
}

export interface GraphBucket {
  id: string;
  count: number;
}

export interface ProvenanceGraph {
  engine: string;
  generatedAt: string | null;
  trustSummary: TrustSummary;
  totals: {
    sources: number;
    companies: number;
    jobs: number;
  };
  sources: SourceProvenanceEntry[];
  atsDistribution: GraphBucket[];
  topTech: GraphBucket[];
}

export function mapTrustStatusToProvenance(
  status: SourceTrustRecord["status"]
): ProvenanceTrustStatus {
  switch (status) {
    case "VERIFIED":
      return "PASS";
    case "ARCHIVED":
      return "WARN";
    case "UNREACHABLE":
      return "FAIL";
    case "RATE_LIMITED":
      return "RATE_LIMITED";
    case "UNATTESTED":
      return "UNATTESTED";
    case "UNKNOWN":
      return "UNKNOWN";
  }
}

export function detectAtsBrand(urlOrTarget: string | null | undefined): string | null {
  if (!urlOrTarget) return null;
  const lower = urlOrTarget.toLowerCase();
  for (const ats of CANONICAL_ATS_BRANDS) {
    if (lower.includes(ats.hostPattern)) {
      return ats.id;
    }
  }
  return null;
}

export function buildTrustSummary(
  snapshot: SourceTrustSnapshot | null | undefined,
  nowMs: number = Date.now(),
  maxAgeDays: number = DEFAULT_TRUST_MAX_AGE_DAYS
): TrustSummary {
  const engine = `rul-sqlite-wasm/${RUL_SQLITE_WASM_VERSION}+${RUL_SQLITE_WASM_COMMIT}`;
  if (!snapshot || !Array.isArray(snapshot.sources) || snapshot.sources.length === 0) {
    return {
      status: "UNATTESTED",
      format: snapshot?.format ?? "offradar-source-trust/v1",
      generatedAt: snapshot?.generatedAt ?? null,
      ageDays: null,
      stale: true,
      totalSources: 0,
      verifiedSources: 0,
      scorecardVerified: 0,
      engine,
      wasmNetworkFree: true,
      noFabricatedPass: true,
    };
  }

  const parsedTs = Date.parse(snapshot.generatedAt);
  const ageDays = Number.isFinite(parsedTs)
    ? Math.max(0, Math.round(((nowMs - parsedTs) / (24 * 60 * 60 * 1000)) * 10) / 10)
    : null;
  const stale = ageDays === null || ageDays > maxAgeDays;

  const { summary } = snapshot;
  let status: ProvenanceTrustStatus = "PASS";
  if (summary.UNREACHABLE > 0) {
    status = "FAIL";
  } else if (stale || summary.ARCHIVED > 0 || summary.RATE_LIMITED > 0 || summary.UNATTESTED > 0 || summary.UNKNOWN > 0) {
    status = "WARN";
  }

  return {
    status,
    format: snapshot.format,
    generatedAt: snapshot.generatedAt,
    ageDays,
    stale,
    totalSources: summary.totalSources,
    verifiedSources: summary.VERIFIED,
    scorecardVerified: summary.scorecardVerified,
    engine,
    wasmNetworkFree: true,
    noFabricatedPass: true,
  };
}

export interface ProvenanceGraphInput {
  snapshot: SourceTrustSnapshot | null | undefined;
  companies?: readonly { sourceId?: string | null; techStack?: readonly string[] | null; careersUrl?: string | null }[] | undefined;
  jobs?: readonly { sourceId?: string | null; applyTarget?: string | null; skills?: readonly string[] | null }[] | undefined;
  nowMs?: number | undefined;
  maxAgeDays?: number | undefined;
  topTechLimit?: number | undefined;
}

export function buildProvenanceGraph(input: ProvenanceGraphInput): ProvenanceGraph {
  const trustSummary = buildTrustSummary(
    input.snapshot,
    input.nowMs ?? Date.now(),
    input.maxAgeDays ?? DEFAULT_TRUST_MAX_AGE_DAYS
  );

  const companies = input.companies ?? [];
  const jobs = input.jobs ?? [];

  const companyCounts = new Map<string, number>();
  const jobCounts = new Map<string, number>();
  const atsCounts = new Map<string, number>();
  const techCounts = new Map<string, number>();

  for (const c of companies) {
    if (c.sourceId) {
      companyCounts.set(c.sourceId, (companyCounts.get(c.sourceId) ?? 0) + 1);
    }
    const ats = detectAtsBrand(c.careersUrl);
    if (ats) atsCounts.set(ats, (atsCounts.get(ats) ?? 0) + 1);
    for (const rawSkill of c.techStack ?? []) {
      const skill = rawSkill.trim().toLowerCase();
      if (skill) techCounts.set(skill, (techCounts.get(skill) ?? 0) + 1);
    }
  }

  for (const j of jobs) {
    if (j.sourceId) {
      jobCounts.set(j.sourceId, (jobCounts.get(j.sourceId) ?? 0) + 1);
    }
    const ats = detectAtsBrand(j.applyTarget);
    if (ats) atsCounts.set(ats, (atsCounts.get(ats) ?? 0) + 1);
    for (const rawSkill of j.skills ?? []) {
      const skill = rawSkill.trim().toLowerCase();
      if (skill) techCounts.set(skill, (techCounts.get(skill) ?? 0) + 1);
    }
  }

  const sources: SourceProvenanceEntry[] = (input.snapshot?.sources ?? [])
    .map((r) => ({
      sourceId: r.sourceId,
      name: r.name,
      repo: r.repo,
      license: r.license,
      licenseVerifiedAt: r.licenseVerifiedAt,
      pinnedSha: r.pinnedSha,
      defaultBranch: r.defaultBranch,
      status: mapTrustStatusToProvenance(r.status),
      rawTrustStatus: r.status,
      sourceRepoReachable: r.sourceRepoReachable,
      archived: r.archived,
      pushedAt: r.pushedAt,
      scorecardStatus: r.scorecardStatus,
      scorecardScore: r.scorecardScore,
      linkedCompanies: companyCounts.get(r.sourceId) ?? 0,
      linkedJobs: jobCounts.get(r.sourceId) ?? 0,
    }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));

  const toBuckets = (map: Map<string, number>, limit?: number): GraphBucket[] => {
    const arr = [...map.entries()]
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
    return limit !== undefined ? arr.slice(0, limit) : arr;
  };

  return {
    engine: trustSummary.engine,
    generatedAt: trustSummary.generatedAt,
    trustSummary,
    totals: {
      sources: sources.length,
      companies: companies.length,
      jobs: jobs.length,
    },
    sources,
    atsDistribution: toBuckets(atsCounts),
    topTech: toBuckets(techCounts, input.topTechLimit ?? 15),
  };
}

export interface QuerySourceProvenanceResult {
  found: boolean;
  status: ProvenanceTrustStatus;
  source?: SourceProvenanceEntry | undefined;
  sources?: SourceProvenanceEntry[] | undefined;
  trustSummary: TrustSummary;
  graph?: {
    atsDistribution: GraphBucket[];
    topTech: GraphBucket[];
    totals: ProvenanceGraph["totals"];
  } | undefined;
  message?: string | undefined;
}

export function querySourceProvenance(
  args: { source_id?: string | null | undefined; include_graph?: boolean | undefined },
  snapshot: SourceTrustSnapshot | null | undefined,
  opts: {
    companies?: ProvenanceGraphInput["companies"];
    jobs?: ProvenanceGraphInput["jobs"];
    nowMs?: number | undefined;
    maxAgeDays?: number | undefined;
  } = {}
): QuerySourceProvenanceResult {
  const graph = buildProvenanceGraph({
    snapshot,
    companies: opts.companies,
    jobs: opts.jobs,
    nowMs: opts.nowMs,
    maxAgeDays: opts.maxAgeDays,
  });

  const graphMeta = args.include_graph
    ? {
        atsDistribution: graph.atsDistribution,
        topTech: graph.topTech,
        totals: graph.totals,
      }
    : undefined;

  const requestedId = args.source_id?.trim();
  if (requestedId) {
    const match = graph.sources.find((s) => s.sourceId === requestedId);
    if (!match) {
      return {
        found: false,
        status: "UNKNOWN",
        trustSummary: graph.trustSummary,
        ...(graphMeta ? { graph: graphMeta } : {}),
        message: `Source '${requestedId}' is not present in the verified source trust snapshot.`,
      };
    }
    return {
      found: true,
      status: match.status,
      source: match,
      trustSummary: graph.trustSummary,
      ...(graphMeta ? { graph: graphMeta } : {}),
    };
  }

  return {
    found: graph.sources.length > 0,
    status: graph.trustSummary.status,
    sources: graph.sources,
    trustSummary: graph.trustSummary,
    ...(graphMeta ? { graph: graphMeta } : {}),
  };
}
