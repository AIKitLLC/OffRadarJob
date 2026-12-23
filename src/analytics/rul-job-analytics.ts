import {
  Job,
  JdRerankScores,
  MarketAnalyticsSummary,
  MarketBreakdownBucket,
  MarketRangeBucket,
  SeniorityLevel,
  TargetGroup,
  TechCategory,
  UsRegion,
} from "../types/domain.js";
import {
  RUL_SQLITE_WASM_COMMIT,
  RUL_SQLITE_WASM_VERSION,
  createRulSqliteEngine,
  ensureRulSqliteReady,
  getRulSqliteInitError,
  type Engine,
} from "./rul-sqlite-runtime.js";
import {
  EMPLOYMENT_TYPE_KEYS,
  REMOTE_SCOPE_KEYS,
  classifyRemoteWork,
  type CanonicalEmploymentType,
  type CanonicalRemoteScope,
  type RemoteScopeFilter,
} from "../utils/remote-classifier.js";

export { EMPLOYMENT_TYPE_KEYS, REMOTE_SCOPE_KEYS };

// ---------------------------------------------------------------------------
// Canonical Domain Codecs (Bidirectional Integer Codes for SoA f64 Columns)
// ---------------------------------------------------------------------------

export const REGION_KEYS: readonly UsRegion[] = [
  "midwest",
  "west",
  "northeast",
  "south",
  "mountain",
  "remote",
  "other",
] as const;

export const SENIORITY_KEYS: readonly SeniorityLevel[] = [
  "intern",
  "new_grad",
  "junior",
  "mid",
  "senior",
  "lead",
  "founding",
] as const;

export const TECH_CATEGORY_KEYS: readonly TechCategory[] = [
  "ai_ml",
  "backend_systems",
  "frontend_ui",
  "fullstack",
  "devops_cloud",
  "product_design",
  "other_tech",
] as const;

export const TARGET_GROUP_KEYS: readonly TargetGroup[] = [
  "early_stage_startups",
  "scaleups_growth",
  "ai_first_innovators",
  "midwest_regional",
  "new_grad_junior",
  "remote_first_boutique",
] as const;

const REGION_TO_CODE = new Map<string, number>(REGION_KEYS.map((k, i) => [k, i]));
const SENIORITY_TO_CODE = new Map<string, number>(SENIORITY_KEYS.map((k, i) => [k, i]));
const TECH_CATEGORY_TO_CODE = new Map<string, number>(TECH_CATEGORY_KEYS.map((k, i) => [k, i]));
const TARGET_GROUP_TO_CODE = new Map<string, number>(TARGET_GROUP_KEYS.map((k, i) => [k, i]));
const REMOTE_SCOPE_TO_CODE = new Map<string, number>(REMOTE_SCOPE_KEYS.map((k, i) => [k, i]));
const EMPLOYMENT_TYPE_TO_CODE = new Map<string, number>(EMPLOYMENT_TYPE_KEYS.map((k, i) => [k, i]));

export function encodeRemoteScope(scope: string | undefined | null): number {
  if (!scope) return REMOTE_SCOPE_KEYS.length - 1;
  return REMOTE_SCOPE_TO_CODE.get(scope) ?? REMOTE_SCOPE_KEYS.length - 1;
}

export function encodeEmploymentType(emp: string | undefined | null): number {
  if (!emp) return 0; // full-time
  return EMPLOYMENT_TYPE_TO_CODE.get(emp.toLowerCase()) ?? EMPLOYMENT_TYPE_KEYS.length - 1;
}

export function encodeRegion(region: string | undefined | null): number {
  if (!region) return REGION_KEYS.length - 1;
  return REGION_TO_CODE.get(region) ?? REGION_KEYS.length - 1;
}

export function encodeSeniority(level: string | undefined | null): number {
  if (!level) return 3; // mid
  return SENIORITY_TO_CODE.get(level) ?? 3;
}

export function encodeTechCategory(category: string | undefined | null): number {
  if (!category) return TECH_CATEGORY_KEYS.length - 1;
  return TECH_CATEGORY_TO_CODE.get(category) ?? TECH_CATEGORY_KEYS.length - 1;
}

export function encodeTargetGroup(group: string | undefined | null): number {
  if (!group) return 0;
  return TARGET_GROUP_TO_CODE.get(group) ?? 0;
}

function sanitizeFinite(value: number | undefined | null, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value === 0 ? 0 : value;
}

function computeSalaryMidUsd(job: Job): number {
  const currency = (job.salaryCurrency || "USD").toUpperCase();
  if (currency !== "USD") return 0;
  const minRaw = job.salaryMin;
  const maxRaw = job.salaryMax;
  const hasMin = typeof minRaw === "number" && Number.isFinite(minRaw) && minRaw > 0;
  const hasMax = typeof maxRaw === "number" && Number.isFinite(maxRaw) && maxRaw > 0;
  if (hasMin && hasMax) {
    const lo = Math.min(minRaw, maxRaw);
    const hi = Math.max(minRaw, maxRaw);
    return Math.round((lo + hi) / 2);
  }
  if (hasMin) return Math.round(minRaw);
  if (hasMax) return Math.round(maxRaw);
  return 0;
}

// Column indices for primary table "jobs" (17 columns, PK-indexed on col 0).
export const COL = {
  JOB_ORDINAL: 0,
  REGION: 1,
  SENIORITY: 2,
  TECH_CATEGORY: 3,
  TARGET_GROUP: 4,
  COMPOSITE_SCORE: 5,
  DEMAND_SCORE: 6,
  FRESHNESS_SCORE: 7,
  TRANSPARENCY_SCORE: 8,
  SALARY_MID_USD: 9,
  HAS_SALARY: 10,
  IS_REMOTE: 11,
  IS_TECH_ROLE: 12,
  AGE_HOURS: 13,
  FIRST_SEEN_AGE_HOURS: 14,
  REMOTE_SCOPE: 15,
  EMPLOYMENT_TYPE: 16,
} as const;

const SALARY_TABLE = "jobs_salary";
const SCORE_TABLE = "jobs_score";
const JOBS_TABLE = "jobs";

const SALARY_BANDS: ReadonlyArray<{ id: string; label: string; min: number; max: number }> = [
  { id: "under_100k", label: "<$100k", min: 0, max: 100_000 },
  { id: "100k_150k", label: "$100k–$150k", min: 100_000, max: 150_000 },
  { id: "150k_200k", label: "$150k–$200k", min: 150_000, max: 200_000 },
  { id: "200k_plus", label: "$200k+", min: 200_000, max: 1_000_000_000 },
];

const SCORE_BANDS: ReadonlyArray<{ id: string; label: string; min: number; max: number }> = [
  { id: "high_conviction_80_plus", label: "High Conviction (80–100)", min: 80, max: 101 },
  { id: "solid_60_79", label: "Solid (60–79)", min: 60, max: 80 },
  { id: "baseline_under_60", label: "Baseline (<60)", min: 0, max: 60 },
];

export interface ScoredJobRow {
  job: Job;
  rerank: JdRerankScores;
}

export interface MarketAnalyticsQueryOptions {
  minScore?: number | undefined;
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  region?: UsRegion | undefined;
  techCategory?: TechCategory | undefined;
  remoteScope?: RemoteScopeFilter | undefined;
  employmentType?: CanonicalEmploymentType | undefined;
}

export interface JobColumnMetrics {
  ordinal: number;
  jobId: string;
  region: UsRegion;
  seniority: SeniorityLevel;
  techCategory: TechCategory;
  targetGroup: TargetGroup;
  compositeScore: number;
  demandScore: number;
  freshnessScore: number;
  transparencyScore: number;
  salaryMidUsd: number;
  hasSalary: boolean;
  isRemote: boolean;
  isTechRole: boolean;
  ageHours: number;
  firstSeenAgeHours: number;
}

export interface RulAnalyticsTelemetry {
  engine: "rul-sqlite-wasm" | "fallback";
  version: string;
  commit: string;
  rowCount: number;
  salaryRowCount: number;
  planBuilds: number;
  buildMs: number;
  queryMs: number;
  cacheHit: boolean;
  fallbackReason?: string | undefined;
}

export interface MarketAnalyticsResult {
  generatedAt: number;
  summary: MarketAnalyticsSummary["summary"];
  freshness: MarketAnalyticsSummary["freshness"];
  byRegion: MarketBreakdownBucket[];
  byTechCategory: MarketBreakdownBucket[];
  bySeniority: MarketBreakdownBucket[];
  byTargetGroup: MarketBreakdownBucket[];
  byRemoteScope: MarketBreakdownBucket[];
  byEmploymentType: MarketBreakdownBucket[];
  salaryBands: MarketRangeBucket[];
  scoreBands: MarketRangeBucket[];
  filtered?: MarketAnalyticsSummary["filtered"] | undefined;
  telemetry: RulAnalyticsTelemetry;
}

interface NormalizedRow {
  ordinal: number;
  jobId: string;
  regionCode: number;
  seniorityCode: number;
  techCategoryCode: number;
  targetGroupCode: number;
  compositeScore: number;
  demandScore: number;
  freshnessScore: number;
  transparencyScore: number;
  salaryMidUsd: number;
  hasSalary: number;
  isRemote: number;
  isTechRole: number;
  ageHours: number;
  firstSeenAgeHours: number;
  remoteScopeCode: number;
  employmentTypeCode: number;
}

function normalizeRows(scoredJobs: readonly ScoredJobRow[], nowMs: number): NormalizedRow[] {
  const rows: NormalizedRow[] = new Array(scoredJobs.length);
  for (let i = 0; i < scoredJobs.length; i++) {
    const entry = scoredJobs[i]!;
    const { job, rerank } = entry;
    const salaryMidUsd = computeSalaryMidUsd(job);
    const hasSalary = salaryMidUsd > 0 ? 1 : 0;
    const lastSeen = sanitizeFinite(job.lastSeenAt, nowMs);
    const firstSeen = sanitizeFinite(job.firstSeenAt, lastSeen);
    const ageHours = Math.max(0, (nowMs - lastSeen) / 3_600_000);
    const firstSeenAgeHours = Math.max(0, (nowMs - firstSeen) / 3_600_000);
    const region = job.usRegion ?? (job.isMidwest ? "midwest" : job.isRemote ? "remote" : "other");
    const remoteClass = classifyRemoteWork({
      title: job.title,
      location: job.location,
      remoteScope: job.remoteCategory ?? job.remoteScope,
      description: job.descriptionSummary,
      isRemote: job.isRemote,
    });

    rows[i] = {
      ordinal: i,
      jobId: job.id,
      regionCode: encodeRegion(region),
      seniorityCode: encodeSeniority(job.seniorityLevel),
      techCategoryCode: encodeTechCategory(job.techCategory),
      targetGroupCode: encodeTargetGroup(rerank.primaryTargetGroup),
      compositeScore: sanitizeFinite(rerank.compositeScore),
      demandScore: sanitizeFinite(rerank.demandScore),
      freshnessScore: sanitizeFinite(rerank.freshnessScore),
      transparencyScore: sanitizeFinite(rerank.transparencyScore),
      salaryMidUsd,
      hasSalary,
      isRemote: remoteClass.isRemote ? 1 : 0,
      isTechRole: job.isTechRole === false ? 0 : 1,
      ageHours: sanitizeFinite(ageHours),
      firstSeenAgeHours: sanitizeFinite(firstSeenAgeHours),
      remoteScopeCode: encodeRemoteScope(remoteClass.remoteScope),
      employmentTypeCode: encodeEmploymentType(job.employmentType),
    };
  }
  return rows;
}

interface RawGroupByOutput {
  keys: Float64Array;
  counts: Float64Array;
  sums: Float64Array;
}

function readGroupByResult(raw: unknown): RawGroupByOutput {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("rul-sqlite group_by returned non-object result");
  }
  const record = raw as Record<string, unknown>;
  const keys = record["keys"];
  const counts = record["counts"];
  const sums = record["sums"];
  if (!(keys instanceof Float64Array) || !(counts instanceof Float64Array) || !(sums instanceof Float64Array)) {
    throw new Error("rul-sqlite group_by returned unexpected typed array fields");
  }
  return { keys, counts, sums };
}

function roundAvg(sum: number, count: number): number {
  if (count <= 0) return 0;
  return Math.round((sum / count) * 100) / 100;
}

function buildBreakdownFromGroupBy<K extends string>(
  raw: RawGroupByOutput,
  keyTable: readonly K[]
): MarketBreakdownBucket[] {
  const buckets: MarketBreakdownBucket[] = [];
  for (let i = 0; i < raw.keys.length; i++) {
    const code = Math.round(raw.keys[i] ?? -1);
    const count = Math.round(raw.counts[i] ?? 0);
    const sum = raw.sums[i] ?? 0;
    const key = keyTable[code] ?? "other";
    if (count > 0) {
      buckets.push({
        key,
        count,
        averageScore: roundAvg(sum, count),
      });
    }
  }
  buckets.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return buckets;
}

function emptyMarketAnalytics(
  nowMs: number,
  telemetry: RulAnalyticsTelemetry,
  options?: MarketAnalyticsQueryOptions
): MarketAnalyticsResult {
  const hasFilter =
    options !== undefined &&
    (options.minScore !== undefined ||
      options.salaryMin !== undefined ||
      options.salaryMax !== undefined ||
      options.region !== undefined ||
      options.techCategory !== undefined ||
      options.remoteScope !== undefined ||
      options.employmentType !== undefined);

  return {
    generatedAt: nowMs,
    summary: {
      totalJobs: 0,
      averageCompositeScore: 0,
      averageDemandScore: 0,
      averageFreshnessScore: 0,
      averageTransparencyScore: 0,
      highConvictionCount: 0,
      remoteCount: 0,
      seniorPlusCount: 0,
      salaryDisclosedCount: 0,
      averageDisclosedSalaryUsd: 0,
    },
    freshness: {
      updatedLast24h: 0,
      updatedLast7d: 0,
      newLast24h: 0,
    },
    byRegion: [],
    byTechCategory: [],
    bySeniority: [],
    byTargetGroup: [],
    byRemoteScope: [],
    byEmploymentType: [],
    salaryBands: SALARY_BANDS.map((b) => ({
      id: b.id,
      label: b.label,
      min: b.min,
      max: b.max === 1_000_000_000 ? null : b.max,
      count: 0,
      averageValue: 0,
    })),
    scoreBands: SCORE_BANDS.map((b) => ({
      id: b.id,
      label: b.label,
      min: b.min,
      max: b.max === 101 ? 100 : b.max,
      count: 0,
      averageValue: 0,
    })),
    ...(hasFilter
      ? {
          filtered: {
            matchingCount: 0,
            averageScore: 0,
            ...(options.salaryMin !== undefined || options.salaryMax !== undefined
              ? { salaryRangeCount: 0, salaryRangeAverageUsd: 0 }
              : {}),
            ...(options.minScore !== undefined
              ? { minScoreCount: 0, minScoreAverage: 0 }
              : {}),
          },
        }
      : {}),
    telemetry,
  };
}

/**
 * Pure TypeScript reference implementation of market analytics.
 * Used both for bit-exact parity testing against rul-sqlite WASM and as a graceful fallback.
 */
export function computeMarketAnalyticsReference(
  scoredJobs: readonly ScoredJobRow[],
  nowMs: number = Date.now(),
  options?: MarketAnalyticsQueryOptions,
  fallbackReason?: string
): MarketAnalyticsResult {
  const t0 = performance.now();
  const rows = normalizeRows(scoredJobs, nowMs);
  if (rows.length === 0) {
    return emptyMarketAnalytics(
      nowMs,
      {
        engine: "fallback",
        version: RUL_SQLITE_WASM_VERSION,
        commit: RUL_SQLITE_WASM_COMMIT,
        rowCount: 0,
        salaryRowCount: 0,
        planBuilds: 0,
        buildMs: 0,
        queryMs: Math.round((performance.now() - t0) * 1000) / 1000,
        cacheHit: false,
        ...(fallbackReason ? { fallbackReason } : {}),
      },
      options
    );
  }

  let totalScore = 0;
  let totalDemand = 0;
  let totalFreshness = 0;
  let totalTransparency = 0;
  let highConvictionCount = 0;
  let remoteCount = 0;
  let seniorPlusCount = 0;
  let salaryDisclosedCount = 0;
  let salarySum = 0;
  let updatedLast24h = 0;
  let updatedLast7d = 0;
  let newLast24h = 0;

  const regionAgg = new Map<number, { count: number; sum: number }>();
  const catAgg = new Map<number, { count: number; sum: number }>();
  const senAgg = new Map<number, { count: number; sum: number }>();
  const grpAgg = new Map<number, { count: number; sum: number }>();
  const remoteScopeAgg = new Map<number, { count: number; sum: number }>();
  const empTypeAgg = new Map<number, { count: number; sum: number }>();

  const bump = (map: Map<number, { count: number; sum: number }>, key: number, score: number) => {
    const prev = map.get(key);
    if (prev) {
      prev.count += 1;
      prev.sum += score;
    } else {
      map.set(key, { count: 1, sum: score });
    }
  };

  for (const r of rows) {
    totalScore += r.compositeScore;
    totalDemand += r.demandScore;
    totalFreshness += r.freshnessScore;
    totalTransparency += r.transparencyScore;
    if (r.compositeScore >= 80) highConvictionCount += 1;
    if (r.isRemote === 1) remoteCount += 1;
    if (r.seniorityCode >= 4) seniorPlusCount += 1;
    if (r.hasSalary === 1) {
      salaryDisclosedCount += 1;
      salarySum += r.salaryMidUsd;
    }
    if (r.ageHours <= 24) updatedLast24h += 1;
    if (r.ageHours <= 168) updatedLast7d += 1;
    if (r.firstSeenAgeHours <= 24) newLast24h += 1;

    bump(regionAgg, r.regionCode, r.compositeScore);
    bump(catAgg, r.techCategoryCode, r.compositeScore);
    bump(senAgg, r.seniorityCode, r.compositeScore);
    bump(grpAgg, r.targetGroupCode, r.compositeScore);
    bump(remoteScopeAgg, r.remoteScopeCode, r.compositeScore);
    bump(empTypeAgg, r.employmentTypeCode, r.compositeScore);
  }

  const mapToBuckets = <K extends string>(
    agg: Map<number, { count: number; sum: number }>,
    keyTable: readonly K[]
  ): MarketBreakdownBucket[] => {
    const out: MarketBreakdownBucket[] = [];
    for (const [code, val] of agg.entries()) {
      out.push({
        key: keyTable[code] ?? "other",
        count: val.count,
        averageScore: roundAvg(val.sum, val.count),
      });
    }
    out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    return out;
  };

  const salaryBands: MarketRangeBucket[] = SALARY_BANDS.map((band) => {
    let count = 0;
    let sum = 0;
    for (const r of rows) {
      if (r.hasSalary === 1 && r.salaryMidUsd >= band.min && r.salaryMidUsd < band.max) {
        count += 1;
        sum += r.salaryMidUsd;
      }
    }
    return {
      id: band.id,
      label: band.label,
      min: band.min,
      max: band.max === 1_000_000_000 ? null : band.max,
      count,
      averageValue: count > 0 ? Math.round(sum / count) : 0,
    };
  });

  const scoreBands: MarketRangeBucket[] = SCORE_BANDS.map((band) => {
    let count = 0;
    let sum = 0;
    for (const r of rows) {
      if (r.compositeScore >= band.min && r.compositeScore < band.max) {
        count += 1;
        sum += r.compositeScore;
      }
    }
    return {
      id: band.id,
      label: band.label,
      min: band.min,
      max: band.max === 101 ? 100 : band.max,
      count,
      averageValue: roundAvg(sum, count),
    };
  });

  let filtered: MarketAnalyticsSummary["filtered"] | undefined;
  if (
    options &&
    (options.minScore !== undefined ||
      options.salaryMin !== undefined ||
      options.salaryMax !== undefined ||
      options.region !== undefined ||
      options.techCategory !== undefined ||
      options.remoteScope !== undefined ||
      options.employmentType !== undefined)
  ) {
    const regionCode = options.region !== undefined ? encodeRegion(options.region) : undefined;
    const catCode = options.techCategory !== undefined ? encodeTechCategory(options.techCategory) : undefined;
    const remoteScopeFilter = options.remoteScope;
    const empCode = options.employmentType !== undefined ? encodeEmploymentType(options.employmentType) : undefined;
    const minScore = options.minScore;
    const sMin = options.salaryMin ?? 0;
    const sMax = options.salaryMax ?? 1_000_000_000;

    let matchingCount = 0;
    let matchingScoreSum = 0;
    let minScoreCount = 0;
    let minScoreSum = 0;
    let salaryRangeCount = 0;
    let salaryRangeSum = 0;

    for (const r of rows) {
      if (minScore !== undefined && r.compositeScore >= minScore) {
        minScoreCount += 1;
        minScoreSum += r.compositeScore;
      }
      if (
        (options.salaryMin !== undefined || options.salaryMax !== undefined) &&
        r.hasSalary === 1 &&
        r.salaryMidUsd >= sMin &&
        r.salaryMidUsd < sMax
      ) {
        salaryRangeCount += 1;
        salaryRangeSum += r.salaryMidUsd;
      }
      if (minScore !== undefined && r.compositeScore < minScore) continue;
      if (regionCode !== undefined && r.regionCode !== regionCode) continue;
      if (catCode !== undefined && r.techCategoryCode !== catCode) continue;
      if (remoteScopeFilter !== undefined) {
        if (remoteScopeFilter === "all_remote") {
          if (r.isRemote !== 1) continue;
        } else if (r.remoteScopeCode !== encodeRemoteScope(remoteScopeFilter)) {
          continue;
        }
      }
      if (empCode !== undefined && r.employmentTypeCode !== empCode) continue;
      if (options.salaryMin !== undefined && (r.hasSalary !== 1 || r.salaryMidUsd < sMin)) continue;
      if (options.salaryMax !== undefined && (r.hasSalary !== 1 || r.salaryMidUsd >= sMax)) continue;
      matchingCount += 1;
      matchingScoreSum += r.compositeScore;
    }

    filtered = {
      matchingCount,
      averageScore: roundAvg(matchingScoreSum, matchingCount),
      ...(options.minScore !== undefined
        ? { minScoreCount, minScoreAverage: roundAvg(minScoreSum, minScoreCount) }
        : {}),
      ...(options.salaryMin !== undefined || options.salaryMax !== undefined
        ? {
            salaryRangeCount,
            salaryRangeAverageUsd: salaryRangeCount > 0 ? Math.round(salaryRangeSum / salaryRangeCount) : 0,
          }
        : {}),
    };
  }

  const queryMs = Math.round((performance.now() - t0) * 1000) / 1000;
  return {
    generatedAt: nowMs,
    summary: {
      totalJobs: rows.length,
      averageCompositeScore: roundAvg(totalScore, rows.length),
      averageDemandScore: roundAvg(totalDemand, rows.length),
      averageFreshnessScore: roundAvg(totalFreshness, rows.length),
      averageTransparencyScore: roundAvg(totalTransparency, rows.length),
      highConvictionCount,
      remoteCount,
      seniorPlusCount,
      salaryDisclosedCount,
      averageDisclosedSalaryUsd: salaryDisclosedCount > 0 ? Math.round(salarySum / salaryDisclosedCount) : 0,
    },
    freshness: {
      updatedLast24h,
      updatedLast7d,
      newLast24h,
    },
    byRegion: mapToBuckets(regionAgg, REGION_KEYS),
    byTechCategory: mapToBuckets(catAgg, TECH_CATEGORY_KEYS),
    bySeniority: mapToBuckets(senAgg, SENIORITY_KEYS),
    byTargetGroup: mapToBuckets(grpAgg, TARGET_GROUP_KEYS),
    byRemoteScope: mapToBuckets(remoteScopeAgg, REMOTE_SCOPE_KEYS),
    byEmploymentType: mapToBuckets(empTypeAgg, EMPLOYMENT_TYPE_KEYS),
    salaryBands,
    scoreBands,
    ...(filtered ? { filtered } : {}),
    telemetry: {
      engine: "fallback",
      version: RUL_SQLITE_WASM_VERSION,
      commit: RUL_SQLITE_WASM_COMMIT,
      rowCount: rows.length,
      salaryRowCount: salaryDisclosedCount,
      planBuilds: 0,
      buildMs: 0,
      queryMs,
      cacheHit: false,
      ...(fallbackReason ? { fallbackReason } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Columnar Snapshot backed by rul-sqlite v0.3.0 WASM
// ---------------------------------------------------------------------------

export class RulJobAnalyticsSnapshot {
  private engine: Engine | null = null;
  private disposed = false;
  private readonly rows: NormalizedRow[];
  private readonly idToOrdinal: Map<string, number>;
  private readonly salaryRowCount: number;
  private readonly buildMs: number;
  private readonly builtAtMs: number;

  constructor(scoredJobs: readonly ScoredJobRow[], nowMs: number = Date.now()) {
    const t0 = performance.now();
    this.builtAtMs = nowMs;
    this.rows = normalizeRows(scoredJobs, nowMs);
    this.idToOrdinal = new Map();

    const n = this.rows.length;
    let salCount = 0;

    if (n > 0) {
      const ordinals = new Float64Array(n);
      const regions = new Float64Array(n);
      const seniorities = new Float64Array(n);
      const categories = new Float64Array(n);
      const targetGroups = new Float64Array(n);
      const composites = new Float64Array(n);
      const demands = new Float64Array(n);
      const freshnesses = new Float64Array(n);
      const transparencies = new Float64Array(n);
      const salaries = new Float64Array(n);
      const hasSalaries = new Float64Array(n);
      const remotes = new Float64Array(n);
      const techRoles = new Float64Array(n);
      const ages = new Float64Array(n);
      const firstSeenAges = new Float64Array(n);
      const remoteScopes = new Float64Array(n);
      const employmentTypes = new Float64Array(n);

      for (let i = 0; i < n; i++) {
        const r = this.rows[i]!;
        this.idToOrdinal.set(r.jobId, r.ordinal);
        ordinals[i] = r.ordinal;
        regions[i] = r.regionCode;
        seniorities[i] = r.seniorityCode;
        categories[i] = r.techCategoryCode;
        targetGroups[i] = r.targetGroupCode;
        composites[i] = r.compositeScore;
        demands[i] = r.demandScore;
        freshnesses[i] = r.freshnessScore;
        transparencies[i] = r.transparencyScore;
        salaries[i] = r.salaryMidUsd;
        hasSalaries[i] = r.hasSalary;
        remotes[i] = r.isRemote;
        techRoles[i] = r.isTechRole;
        ages[i] = r.ageHours;
        firstSeenAges[i] = r.firstSeenAgeHours;
        remoteScopes[i] = r.remoteScopeCode;
        employmentTypes[i] = r.employmentTypeCode;
        if (r.hasSalary === 1) salCount += 1;
      }

      const engine = createRulSqliteEngine();
      engine.create_table(JOBS_TABLE);
      engine.add_column(JOBS_TABLE, ordinals);
      engine.add_column(JOBS_TABLE, regions);
      engine.add_column(JOBS_TABLE, seniorities);
      engine.add_column(JOBS_TABLE, categories);
      engine.add_column(JOBS_TABLE, targetGroups);
      engine.add_column(JOBS_TABLE, composites);
      engine.add_column(JOBS_TABLE, demands);
      engine.add_column(JOBS_TABLE, freshnesses);
      engine.add_column(JOBS_TABLE, transparencies);
      engine.add_column(JOBS_TABLE, salaries);
      engine.add_column(JOBS_TABLE, hasSalaries);
      engine.add_column(JOBS_TABLE, remotes);
      engine.add_column(JOBS_TABLE, techRoles);
      engine.add_column(JOBS_TABLE, ages);
      engine.add_column(JOBS_TABLE, firstSeenAges);
      engine.add_column(JOBS_TABLE, remoteScopes);
      engine.add_column(JOBS_TABLE, employmentTypes);
      engine.build_pk_index(JOBS_TABLE, COL.JOB_ORDINAL);

      // Secondary PK-indexed table for O(log N) score tier range queries.
      engine.create_table(SCORE_TABLE);
      engine.add_column(SCORE_TABLE, composites);
      engine.add_column(SCORE_TABLE, salaries);
      engine.build_pk_index(SCORE_TABLE, 0);

      // Secondary PK-indexed table for O(log N) salary band range queries.
      if (salCount > 0) {
        const salValues = new Float64Array(salCount);
        const salScores = new Float64Array(salCount);
        let j = 0;
        for (let i = 0; i < n; i++) {
          const r = this.rows[i]!;
          if (r.hasSalary === 1) {
            salValues[j] = r.salaryMidUsd;
            salScores[j] = r.compositeScore;
            j += 1;
          }
        }
        engine.create_table(SALARY_TABLE);
        engine.add_column(SALARY_TABLE, salValues);
        engine.add_column(SALARY_TABLE, salScores);
        engine.build_pk_index(SALARY_TABLE, 0);
      }

      this.engine = engine;
    }

    this.salaryRowCount = salCount;
    this.buildMs = Math.round((performance.now() - t0) * 1000) / 1000;
  }

  public get rowCount(): number {
    return this.rows.length;
  }

  public getPlanBuilds(): number {
    if (!this.engine || this.disposed || this.rows.length === 0) return 0;
    return this.engine.plan_builds(JOBS_TABLE);
  }

  public getTelemetry(queryMs = 0, cacheHit = false): RulAnalyticsTelemetry {
    return {
      engine: "rul-sqlite-wasm",
      version: RUL_SQLITE_WASM_VERSION,
      commit: RUL_SQLITE_WASM_COMMIT,
      rowCount: this.rows.length,
      salaryRowCount: this.salaryRowCount,
      planBuilds: this.getPlanBuilds(),
      buildMs: this.buildMs,
      queryMs,
      cacheHit,
    };
  }

  public getMarketAnalytics(options?: MarketAnalyticsQueryOptions, cacheHit = false): MarketAnalyticsResult {
    if (this.disposed) {
      throw new Error("RulJobAnalyticsSnapshot has been disposed");
    }
    const t0 = performance.now();
    if (!this.engine || this.rows.length === 0) {
      return emptyMarketAnalytics(this.builtAtMs, this.getTelemetry(0, cacheHit), options);
    }

    const e = this.engine;

    // 1. Q1 count_sum + column sums
    const cs = e.count_sum(JOBS_TABLE, COL.COMPOSITE_SCORE);
    const totalJobs = Math.round(cs[0] ?? 0);
    const totalCompositeSum = cs[1] ?? 0;
    const totalDemandSum = e.sum(JOBS_TABLE, COL.DEMAND_SCORE);
    const totalFreshnessSum = e.sum(JOBS_TABLE, COL.FRESHNESS_SCORE);
    const totalTransparencySum = e.sum(JOBS_TABLE, COL.TRANSPARENCY_SCORE);

    // 2. Q2 filter_count_sum frames
    const highConviction = e.filter_count_sum(JOBS_TABLE, COL.COMPOSITE_SCORE, "ge", 80, COL.COMPOSITE_SCORE);
    const remote = e.filter_count_sum(JOBS_TABLE, COL.IS_REMOTE, "eq", 1, COL.COMPOSITE_SCORE);
    const seniorPlus = e.filter_count_sum(JOBS_TABLE, COL.SENIORITY, "ge", 4, COL.COMPOSITE_SCORE);
    const salaryDisclosed = e.filter_count_sum(JOBS_TABLE, COL.HAS_SALARY, "eq", 1, COL.SALARY_MID_USD);
    const updated24h = e.filter_count_sum(JOBS_TABLE, COL.AGE_HOURS, "le", 24, COL.COMPOSITE_SCORE);
    const updated7d = e.filter_count_sum(JOBS_TABLE, COL.AGE_HOURS, "le", 168, COL.COMPOSITE_SCORE);
    const new24h = e.filter_count_sum(JOBS_TABLE, COL.FIRST_SEEN_AGE_HOURS, "le", 24, COL.COMPOSITE_SCORE);

    const salaryDisclosedCount = Math.round(salaryDisclosed[0] ?? 0);
    const salaryDisclosedSum = salaryDisclosed[1] ?? 0;

    // 3. Q5 group_by frames (v3 single-pass glue kernel)
    const byRegion = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.REGION, COL.COMPOSITE_SCORE)), REGION_KEYS);
    const byTechCategory = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.TECH_CATEGORY, COL.COMPOSITE_SCORE)), TECH_CATEGORY_KEYS);
    const bySeniority = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.SENIORITY, COL.COMPOSITE_SCORE)), SENIORITY_KEYS);
    const byTargetGroup = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.TARGET_GROUP, COL.COMPOSITE_SCORE)), TARGET_GROUP_KEYS);
    const byRemoteScope = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.REMOTE_SCOPE, COL.COMPOSITE_SCORE)), REMOTE_SCOPE_KEYS);
    const byEmploymentType = buildBreakdownFromGroupBy(readGroupByResult(e.group_by(JOBS_TABLE, COL.EMPLOYMENT_TYPE, COL.COMPOSITE_SCORE)), EMPLOYMENT_TYPE_KEYS);

    // 4. Q3 range_count_sum frames over PK-indexed salary and score tables
    const salaryBands: MarketRangeBucket[] = SALARY_BANDS.map((band) => {
      if (this.salaryRowCount === 0) {
        return {
          id: band.id,
          label: band.label,
          min: band.min,
          max: band.max === 1_000_000_000 ? null : band.max,
          count: 0,
          averageValue: 0,
        };
      }
      const res = e.range_count_sum(SALARY_TABLE, band.min, band.max, 0);
      const count = Math.round(res[0] ?? 0);
      const sum = res[1] ?? 0;
      return {
        id: band.id,
        label: band.label,
        min: band.min,
        max: band.max === 1_000_000_000 ? null : band.max,
        count,
        averageValue: count > 0 ? Math.round(sum / count) : 0,
      };
    });

    const scoreBands: MarketRangeBucket[] = SCORE_BANDS.map((band) => {
      const res = e.range_count_sum(SCORE_TABLE, band.min, band.max, 0);
      const count = Math.round(res[0] ?? 0);
      const sum = res[1] ?? 0;
      return {
        id: band.id,
        label: band.label,
        min: band.min,
        max: band.max === 101 ? 100 : band.max,
        count,
        averageValue: roundAvg(sum, count),
      };
    });

    // Optional filtered sub-queries via filter_count_sum & range_count_sum
    let filtered: MarketAnalyticsSummary["filtered"] | undefined;
    if (
      options &&
      (options.minScore !== undefined ||
        options.salaryMin !== undefined ||
        options.salaryMax !== undefined ||
        options.region !== undefined ||
        options.techCategory !== undefined ||
        options.remoteScope !== undefined ||
        options.employmentType !== undefined)
    ) {
      const minScoreVal = options.minScore;
      let minScoreCount: number | undefined;
      let minScoreAverage: number | undefined;
      if (minScoreVal !== undefined) {
        const ms = e.filter_count_sum(JOBS_TABLE, COL.COMPOSITE_SCORE, "ge", minScoreVal, COL.COMPOSITE_SCORE);
        minScoreCount = Math.round(ms[0] ?? 0);
        minScoreAverage = roundAvg(ms[1] ?? 0, minScoreCount);
      }

      const hasSalaryBounds = options.salaryMin !== undefined || options.salaryMax !== undefined;
      const sMin = options.salaryMin ?? 0;
      const sMax = options.salaryMax ?? 1_000_000_000;
      let salaryRangeCount: number | undefined;
      let salaryRangeAverageUsd: number | undefined;
      if (hasSalaryBounds) {
        if (this.salaryRowCount > 0 && sMax > sMin) {
          const sr = e.range_count_sum(SALARY_TABLE, sMin, sMax, 0);
          salaryRangeCount = Math.round(sr[0] ?? 0);
          salaryRangeAverageUsd = salaryRangeCount > 0 ? Math.round((sr[1] ?? 0) / salaryRangeCount) : 0;
        } else {
          salaryRangeCount = 0;
          salaryRangeAverageUsd = 0;
        }
      }

      // Conjunctive count across multiple optional predicates
      const regionCode = options.region !== undefined ? encodeRegion(options.region) : undefined;
      const catCode = options.techCategory !== undefined ? encodeTechCategory(options.techCategory) : undefined;
      const remoteScopeFilter = options.remoteScope;
      const empCode = options.employmentType !== undefined ? encodeEmploymentType(options.employmentType) : undefined;
      let matchingCount = 0;
      let matchingScoreSum = 0;
      for (const r of this.rows) {
        if (minScoreVal !== undefined && r.compositeScore < minScoreVal) continue;
        if (regionCode !== undefined && r.regionCode !== regionCode) continue;
        if (catCode !== undefined && r.techCategoryCode !== catCode) continue;
        if (remoteScopeFilter !== undefined) {
          if (remoteScopeFilter === "all_remote") {
            if (r.isRemote !== 1) continue;
          } else if (r.remoteScopeCode !== encodeRemoteScope(remoteScopeFilter)) {
            continue;
          }
        }
        if (empCode !== undefined && r.employmentTypeCode !== empCode) continue;
        if (options.salaryMin !== undefined && (r.hasSalary !== 1 || r.salaryMidUsd < sMin)) continue;
        if (options.salaryMax !== undefined && (r.hasSalary !== 1 || r.salaryMidUsd >= sMax)) continue;
        matchingCount += 1;
        matchingScoreSum += r.compositeScore;
      }

      filtered = {
        matchingCount,
        averageScore: roundAvg(matchingScoreSum, matchingCount),
        ...(minScoreCount !== undefined && minScoreAverage !== undefined
          ? { minScoreCount, minScoreAverage }
          : {}),
        ...(salaryRangeCount !== undefined && salaryRangeAverageUsd !== undefined
          ? { salaryRangeCount, salaryRangeAverageUsd }
          : {}),
      };
    }

    const queryMs = Math.round((performance.now() - t0) * 1000) / 1000;
    return {
      generatedAt: this.builtAtMs,
      summary: {
        totalJobs,
        averageCompositeScore: roundAvg(totalCompositeSum, totalJobs),
        averageDemandScore: roundAvg(totalDemandSum, totalJobs),
        averageFreshnessScore: roundAvg(totalFreshnessSum, totalJobs),
        averageTransparencyScore: roundAvg(totalTransparencySum, totalJobs),
        highConvictionCount: Math.round(highConviction[0] ?? 0),
        remoteCount: Math.round(remote[0] ?? 0),
        seniorPlusCount: Math.round(seniorPlus[0] ?? 0),
        salaryDisclosedCount,
        averageDisclosedSalaryUsd: salaryDisclosedCount > 0 ? Math.round(salaryDisclosedSum / salaryDisclosedCount) : 0,
      },
      freshness: {
        updatedLast24h: Math.round(updated24h[0] ?? 0),
        updatedLast7d: Math.round(updated7d[0] ?? 0),
        newLast24h: Math.round(new24h[0] ?? 0),
      },
      byRegion,
      byTechCategory,
      bySeniority,
      byTargetGroup,
      byRemoteScope,
      byEmploymentType,
      salaryBands,
      scoreBands,
      ...(filtered ? { filtered } : {}),
      telemetry: this.getTelemetry(queryMs, cacheHit),
    };
  }

  /**
   * Q4 PK-indexed point lookup by row ordinal. Returns null when absent.
   */
  public lookupJobMetricsByOrdinal(ordinal: number): JobColumnMetrics | null {
    if (this.disposed) {
      throw new Error("RulJobAnalyticsSnapshot has been disposed");
    }
    if (!this.engine || this.rows.length === 0 || !Number.isFinite(ordinal)) {
      return null;
    }
    const compositeScore = this.engine.point(JOBS_TABLE, ordinal, COL.COMPOSITE_SCORE);
    if (Number.isNaN(compositeScore)) return null;

    const regionCode = Math.round(this.engine.point(JOBS_TABLE, ordinal, COL.REGION));
    const seniorityCode = Math.round(this.engine.point(JOBS_TABLE, ordinal, COL.SENIORITY));
    const techCategoryCode = Math.round(this.engine.point(JOBS_TABLE, ordinal, COL.TECH_CATEGORY));
    const targetGroupCode = Math.round(this.engine.point(JOBS_TABLE, ordinal, COL.TARGET_GROUP));
    const demandScore = this.engine.point(JOBS_TABLE, ordinal, COL.DEMAND_SCORE);
    const freshnessScore = this.engine.point(JOBS_TABLE, ordinal, COL.FRESHNESS_SCORE);
    const transparencyScore = this.engine.point(JOBS_TABLE, ordinal, COL.TRANSPARENCY_SCORE);
    const salaryMidUsd = this.engine.point(JOBS_TABLE, ordinal, COL.SALARY_MID_USD);
    const hasSalary = this.engine.point(JOBS_TABLE, ordinal, COL.HAS_SALARY) === 1;
    const isRemote = this.engine.point(JOBS_TABLE, ordinal, COL.IS_REMOTE) === 1;
    const isTechRole = this.engine.point(JOBS_TABLE, ordinal, COL.IS_TECH_ROLE) === 1;
    const ageHours = this.engine.point(JOBS_TABLE, ordinal, COL.AGE_HOURS);
    const firstSeenAgeHours = this.engine.point(JOBS_TABLE, ordinal, COL.FIRST_SEEN_AGE_HOURS);
    const rowMeta = this.rows[Math.round(ordinal)];

    return {
      ordinal: Math.round(ordinal),
      jobId: rowMeta?.jobId ?? "",
      region: REGION_KEYS[regionCode] ?? "other",
      seniority: SENIORITY_KEYS[seniorityCode] ?? "mid",
      techCategory: TECH_CATEGORY_KEYS[techCategoryCode] ?? "other_tech",
      targetGroup: TARGET_GROUP_KEYS[targetGroupCode] ?? "early_stage_startups",
      compositeScore,
      demandScore,
      freshnessScore,
      transparencyScore,
      salaryMidUsd,
      hasSalary,
      isRemote,
      isTechRole,
      ageHours,
      firstSeenAgeHours,
    };
  }

  /**
   * Q4 PK-indexed point lookup by job ID. Returns null when absent.
   */
  public lookupJobMetricsById(jobId: string): JobColumnMetrics | null {
    const ordinal = this.idToOrdinal.get(jobId);
    if (ordinal === undefined) return null;
    return this.lookupJobMetricsByOrdinal(ordinal);
  }

  /**
   * Releases WASM linear memory owned by this snapshot (idempotent).
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.engine) {
      this.engine.free();
      this.engine = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Isolate-Level Snapshot Cache (Plan Cache Reuse across Worker Requests)
// ---------------------------------------------------------------------------

export function computeSnapshotFingerprint(scoredJobs: readonly ScoredJobRow[]): string {
  const n = scoredJobs.length;
  if (n === 0) return "0";
  let maxLastSeen = -Infinity;
  let minLastSeen = Infinity;
  let scoreHash = 0;
  for (let i = 0; i < n; i++) {
    const item = scoredJobs[i]!;
    const ls = sanitizeFinite(item.job.lastSeenAt, 0);
    if (ls > maxLastSeen) maxLastSeen = ls;
    if (ls < minLastSeen) minLastSeen = ls;
    // Fast deterministic rolling mix covering scores + salary + remote flags
    scoreHash = (Math.imul(scoreHash, 31) + Math.round(item.rerank.compositeScore) + (item.job.isRemote ? 7 : 0) + (item.job.salaryMin ?? 0)) | 0;
  }
  const firstId = scoredJobs[0]!.job.id;
  const lastId = scoredJobs[n - 1]!.job.id;
  return `${n}:${minLastSeen}:${maxLastSeen}:${firstId}:${lastId}:${scoreHash >>> 0}`;
}

export class RulJobAnalyticsCache {
  private snapshot: RulJobAnalyticsSnapshot | null = null;
  private fingerprint: string | null = null;
  private cachedAtMs = 0;
  private readonly ttlMs: number;

  constructor(ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  public analyze(
    scoredJobs: readonly ScoredJobRow[],
    nowMs: number = Date.now(),
    options?: MarketAnalyticsQueryOptions
  ): MarketAnalyticsResult {
    if (!ensureRulSqliteReady()) {
      return computeMarketAnalyticsReference(
        scoredJobs,
        nowMs,
        options,
        getRulSqliteInitError() ?? "WASM unavailable"
      );
    }

    const { snapshot, cacheHit } = this.getOrBuild(scoredJobs, nowMs);
    return snapshot.getMarketAnalytics(options, cacheHit);
  }

  public getOrBuild(
    scoredJobs: readonly ScoredJobRow[],
    nowMs: number = Date.now()
  ): { snapshot: RulJobAnalyticsSnapshot; cacheHit: boolean } {
    const fp = computeSnapshotFingerprint(scoredJobs);
    if (
      this.snapshot &&
      this.fingerprint === fp &&
      nowMs - this.cachedAtMs >= 0 &&
      nowMs - this.cachedAtMs < this.ttlMs
    ) {
      return { snapshot: this.snapshot, cacheHit: true };
    }

    if (this.snapshot) {
      this.snapshot.dispose();
      this.snapshot = null;
    }

    const next = new RulJobAnalyticsSnapshot(scoredJobs, nowMs);
    this.snapshot = next;
    this.fingerprint = fp;
    this.cachedAtMs = nowMs;
    return { snapshot: next, cacheHit: false };
  }

  public invalidate(): void {
    if (this.snapshot) {
      this.snapshot.dispose();
      this.snapshot = null;
    }
    this.fingerprint = null;
    this.cachedAtMs = 0;
  }
}

export const rulJobAnalyticsCache = new RulJobAnalyticsCache();
