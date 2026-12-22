import { describe, it, expect, beforeEach } from "vitest";
import {
  ensureRulSqliteReady,
  RUL_SQLITE_WASM_VERSION,
} from "../src/analytics/rul-sqlite-runtime.js";
import {
  RulJobAnalyticsSnapshot,
  RulJobAnalyticsCache,
  computeMarketAnalyticsReference,
  type ScoredJobRow,
} from "../src/analytics/rul-job-analytics.js";
import { JdRerankerService } from "../src/services/jd-reranker.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import type { Job, JdRerankScores, TargetGroup } from "../src/types/domain.js";
import worker from "../src/index.js";

const BASE_NOW = 1_766_376_000_000;
const HOUR_MS = 3_600_000;

function makeScoredRow(
  idx: number,
  overrides: Partial<Job> = {},
  rerankOverrides: Partial<JdRerankScores> = {}
): ScoredJobRow {
  const defaultGroupFit: Record<TargetGroup, number> = {
    early_stage_startups: 60,
    scaleups_growth: 50,
    ai_first_innovators: 50,
    midwest_regional: 50,
    new_grad_junior: 50,
    remote_first_boutique: 50,
  };

  const job: Job = {
    id: `job_${idx}`,
    companyId: `comp_${idx % 5}`,
    careerPageId: `page_${idx % 5}`,
    title: `Software Engineer ${idx}`,
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: true,
    remoteScope: "us-only",
    descriptionSummary: "Build high-performance distributed systems on Cloudflare Workers.",
    skills: ["TypeScript", "Rust"],
    applyType: "url",
    applyTarget: `https://example.com/jobs/${idx}`,
    firstSeenAt: BASE_NOW - 12 * HOUR_MS,
    lastSeenAt: BASE_NOW - 6 * HOUR_MS,
    status: "open",
    contentHash: `hash_${idx}`,
    usRegion: "midwest",
    isMidwest: true,
    salaryCurrency: "USD",
    ...overrides,
  };

  const rerank: JdRerankScores = {
    jobId: job.id,
    demandScore: 80,
    freshnessScore: 90,
    transparencyScore: 75,
    employerTrustScore: 70,
    targetGroupFit: defaultGroupFit,
    compositeScore: 80,
    trendDirection: "trending_up",
    primaryTargetGroup: "ai_first_innovators",
    ...rerankOverrides,
  };

  return { job, rerank };
}

function assertParity(
  wasmResult: ReturnType<RulJobAnalyticsSnapshot["getMarketAnalytics"]>,
  refResult: ReturnType<typeof computeMarketAnalyticsReference>
) {
  expect(wasmResult.summary).toEqual(refResult.summary);
  expect(wasmResult.freshness).toEqual(refResult.freshness);
  expect(wasmResult.byRegion).toEqual(refResult.byRegion);
  expect(wasmResult.byTechCategory).toEqual(refResult.byTechCategory);
  expect(wasmResult.bySeniority).toEqual(refResult.bySeniority);
  expect(wasmResult.byTargetGroup).toEqual(refResult.byTargetGroup);
  expect(wasmResult.salaryBands).toEqual(refResult.salaryBands);
  expect(wasmResult.scoreBands).toEqual(refResult.scoreBands);
  expect(wasmResult.filtered).toEqual(refResult.filtered);
}

describe("rul-sqlite v0.3.0 WASM Columnar Job Analytics", () => {
  it("initializes real rul-sqlite v0.3.0 WASM binary cleanly", () => {
    expect(ensureRulSqliteReady()).toBe(true);
    expect(RUL_SQLITE_WASM_VERSION).toBe("0.3.0");
  });

  it("handles empty dataset with exact parity", () => {
    const snap = new RulJobAnalyticsSnapshot([], BASE_NOW);
    const wasm = snap.getMarketAnalytics();
    const ref = computeMarketAnalyticsReference([], BASE_NOW);
    assertParity(wasm, ref);
    expect(wasm.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(wasm.telemetry.rowCount).toBe(0);
    expect(snap.lookupJobMetricsByOrdinal(0)).toBeNull();
    expect(snap.lookupJobMetricsById("missing")).toBeNull();
    snap.dispose();
    snap.dispose(); // idempotent
  });

  it("handles single job with and without salary", () => {
    const withSalary = [makeScoredRow(1, { salaryMin: 160_000, salaryMax: 180_000 })];
    const snap1 = new RulJobAnalyticsSnapshot(withSalary, BASE_NOW);
    assertParity(
      snap1.getMarketAnalytics(),
      computeMarketAnalyticsReference(withSalary, BASE_NOW)
    );
    expect(snap1.getMarketAnalytics().summary.averageDisclosedSalaryUsd).toBe(170_000);
    snap1.dispose();

    const noSalary = [makeScoredRow(2, { salaryMin: null, salaryMax: null })];
    const snap2 = new RulJobAnalyticsSnapshot(noSalary, BASE_NOW);
    assertParity(
      snap2.getMarketAnalytics(),
      computeMarketAnalyticsReference(noSalary, BASE_NOW)
    );
    expect(snap2.getMarketAnalytics().summary.salaryDisclosedCount).toBe(0);
    expect(snap2.getMarketAnalytics().summary.averageDisclosedSalaryUsd).toBe(0);
    snap2.dispose();
  });

  it("achieves exact parity across rich dataset with boundary scores, ages, and NaN sanitization", () => {
    const rows: ScoredJobRow[] = [
      makeScoredRow(
        0,
        { usRegion: "midwest", seniorityLevel: "intern", techCategory: "ai_ml", salaryMin: 80_000, salaryMax: 90_000, isRemote: false, lastSeenAt: BASE_NOW - 23.9 * HOUR_MS, firstSeenAt: BASE_NOW - 23.9 * HOUR_MS },
        { compositeScore: 59, demandScore: 50, freshnessScore: 90, transparencyScore: 60, primaryTargetGroup: "new_grad_junior" }
      ),
      makeScoredRow(
        1,
        { usRegion: "west", seniorityLevel: "new_grad", techCategory: "backend_systems", salaryMin: 100_000, salaryMax: 120_000, isRemote: true, lastSeenAt: BASE_NOW - 24 * HOUR_MS, firstSeenAt: BASE_NOW - 24 * HOUR_MS },
        { compositeScore: 60, demandScore: 70, freshnessScore: 80, transparencyScore: 70, primaryTargetGroup: "early_stage_startups" }
      ),
      makeScoredRow(
        2,
        { usRegion: "northeast", seniorityLevel: "mid", techCategory: "frontend_ui", salaryMin: 140_000, salaryMax: 160_000, isRemote: false, lastSeenAt: BASE_NOW - 24.1 * HOUR_MS, firstSeenAt: BASE_NOW - 30 * HOUR_MS },
        { compositeScore: 79, demandScore: 75, freshnessScore: 75, transparencyScore: 80, primaryTargetGroup: "scaleups_growth" }
      ),
      makeScoredRow(
        3,
        { usRegion: "south", seniorityLevel: "senior", techCategory: "fullstack", salaryMin: 180_000, salaryMax: 200_000, isRemote: true, lastSeenAt: BASE_NOW - 168 * HOUR_MS, firstSeenAt: BASE_NOW - 200 * HOUR_MS },
        { compositeScore: 80, demandScore: 85, freshnessScore: 60, transparencyScore: 85, primaryTargetGroup: "midwest_regional" }
      ),
      makeScoredRow(
        4,
        { usRegion: "mountain", seniorityLevel: "founding", techCategory: "devops_cloud", salaryMin: 220_000, salaryMax: 260_000, isRemote: true, lastSeenAt: BASE_NOW - 169 * HOUR_MS, firstSeenAt: BASE_NOW - 500 * HOUR_MS },
        { compositeScore: 100, demandScore: 98, freshnessScore: 95, transparencyScore: 92, primaryTargetGroup: "remote_first_boutique" }
      ),
      makeScoredRow(
        5,
        { usRegion: "remote", seniorityLevel: "lead", techCategory: "product_design", salaryMin: Number.NaN, salaryMax: Number.POSITIVE_INFINITY, isRemote: true, lastSeenAt: BASE_NOW - 1 * HOUR_MS, firstSeenAt: BASE_NOW - 2 * HOUR_MS },
        { compositeScore: 88, demandScore: 82, freshnessScore: 99, transparencyScore: 70, primaryTargetGroup: "ai_first_innovators" }
      ),
      makeScoredRow(
        6,
        { usRegion: "west", seniorityLevel: "junior", techCategory: "other_tech", salaryCurrency: "EUR", salaryMin: 120_000, salaryMax: 130_000, isRemote: false, lastSeenAt: BASE_NOW - 50 * HOUR_MS, firstSeenAt: BASE_NOW - 100 * HOUR_MS },
        { compositeScore: 67, demandScore: 64, freshnessScore: 72, transparencyScore: 55, primaryTargetGroup: "early_stage_startups" }
      ),
    ];

    const snap = new RulJobAnalyticsSnapshot(rows, BASE_NOW);
    try {
      const wasmFull = snap.getMarketAnalytics();
      const refFull = computeMarketAnalyticsReference(rows, BASE_NOW);
      assertParity(wasmFull, refFull);
      expect(wasmFull.telemetry.engine).toBe("rul-sqlite-wasm");
      expect(wasmFull.summary.salaryDisclosedCount).toBe(5); // row 5 NaN & row 6 EUR excluded
      expect(wasmFull.summary.highConvictionCount).toBe(3); // scores 80, 100, 88
      expect(wasmFull.freshness.updatedLast24h).toBe(3); // 23.9h, 24h, 1h
      expect(wasmFull.freshness.updatedLast7d).toBe(6); // all except 169h
      expect(wasmFull.freshness.newLast24h).toBe(3); // 23.9h, 24h, 2h

      // Custom filtered queries (filter_count_sum + range_count_sum)
      const opts = { minScore: 75, salaryMin: 120_000, salaryMax: 210_000 };
      assertParity(
        snap.getMarketAnalytics(opts),
        computeMarketAnalyticsReference(rows, BASE_NOW, opts)
      );

      // PK-indexed point lookups
      const found = snap.lookupJobMetricsById("job_4");
      expect(found).not.toBeNull();
      expect(found?.compositeScore).toBe(100);
      expect(found?.salaryMidUsd).toBe(240_000);
      expect(found?.region).toBe("mountain");
      expect(found?.seniority).toBe("founding");
      expect(snap.lookupJobMetricsById("nonexistent")).toBeNull();
      expect(snap.lookupJobMetricsByOrdinal(999)).toBeNull();
    } finally {
      snap.dispose();
    }
  });

  it("reuses warm plans (zero planBuilds delta) and invalidates on mutation", () => {
    const cache = new RulJobAnalyticsCache(60_000);
    const rows = [
      makeScoredRow(1, { salaryMin: 130_000, salaryMax: 150_000 }),
      makeScoredRow(2, { salaryMin: 170_000, salaryMax: 190_000 }),
    ];

    const first = cache.analyze(rows, BASE_NOW);
    expect(first.telemetry.cacheHit).toBe(false);
    const buildsAfterFirst = first.telemetry.planBuilds;
    expect(buildsAfterFirst).toBeGreaterThan(0);

    const second = cache.analyze(rows, BASE_NOW + 1000);
    expect(second.telemetry.cacheHit).toBe(true);
    expect(second.telemetry.planBuilds - buildsAfterFirst).toBe(0);

    // Fingerprint change triggers rebuild
    const mutated = [...rows, makeScoredRow(3, { salaryMin: 210_000, salaryMax: 230_000 })];
    const third = cache.analyze(mutated, BASE_NOW + 2000);
    expect(third.telemetry.cacheHit).toBe(false);
    expect(third.summary.totalJobs).toBe(3);

    // Explicit invalidate resets cache
    cache.invalidate();
    const fourth = cache.analyze(mutated, BASE_NOW + 3000);
    expect(fourth.telemetry.cacheHit).toBe(false);
  });

  it("executes 5,000-row columnar analytics fast (<50ms warm)", () => {
    const regions = ["midwest", "west", "northeast", "south", "mountain", "remote"] as const;
    const cats = ["ai_ml", "backend_systems", "frontend_ui", "fullstack", "devops_cloud"] as const;
    const sens = ["intern", "new_grad", "junior", "mid", "senior", "lead", "founding"] as const;
    const groups: TargetGroup[] = [
      "early_stage_startups",
      "scaleups_growth",
      "ai_first_innovators",
      "midwest_regional",
      "new_grad_junior",
      "remote_first_boutique",
    ];

    const rows: ScoredJobRow[] = [];
    for (let i = 0; i < 5_000; i++) {
      rows.push(
        makeScoredRow(
          i,
          {
            usRegion: regions[i % regions.length]!,
            techCategory: cats[i % cats.length]!,
            seniorityLevel: sens[i % sens.length]!,
            salaryMin: i % 3 === 0 ? null : 80_000 + (i % 150) * 1_000,
            salaryMax: i % 3 === 0 ? null : 100_000 + (i % 150) * 1_000,
            isRemote: i % 2 === 0,
            lastSeenAt: BASE_NOW - (i % 240) * HOUR_MS,
          },
          {
            compositeScore: 40 + (i % 61),
            primaryTargetGroup: groups[i % groups.length]!,
          }
        )
      );
    }

    const snap = new RulJobAnalyticsSnapshot(rows, BASE_NOW);
    try {
      // Warmup
      snap.getMarketAnalytics();
      // Measure warm run
      const wasmStart = performance.now();
      const wasmRes = snap.getMarketAnalytics({ salaryMin: 120_000, salaryMax: 200_000, minScore: 70 });
      const wasmMs = performance.now() - wasmStart;

      const jsStart = performance.now();
      const refRes = computeMarketAnalyticsReference(rows, BASE_NOW, { salaryMin: 120_000, salaryMax: 200_000, minScore: 70 });
      const jsMs = performance.now() - jsStart;

      console.info(
        `[bench:5000-rows] rul-sqlite-wasm=${wasmMs.toFixed(2)}ms (build=${wasmRes.telemetry.buildMs}ms, planBuilds=${wasmRes.telemetry.planBuilds}) vs pure-ts=${jsMs.toFixed(2)}ms`
      );
      assertParity(wasmRes, refRes);
      expect(wasmMs).toBeLessThan(50);
    } finally {
      snap.dispose();
    }
  });
});

describe("HTTP /api/analytics/market & /api/reports/realtime-jd-ranking", () => {
  let db: InMemoryD1Database;
  const mockCtx = {
    waitUntil: (p: Promise<unknown>) => p,
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;

  beforeEach(async () => {
    db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    await companyRepo.upsert({
      id: "comp_edge_1",
      domain: "edge1.dev",
      name: "EdgeOne Labs",
      websiteUrl: "https://edge1.dev",
      techStack: ["TypeScript", "Cloudflare Workers", "Rust"],
      socialLinks: {},
      discoverySource: "seed",
      fundingStage: "seed",
      valuationEstimate: "$20M",
      isMidwest: true,
      createdAt: BASE_NOW,
      updatedAt: BASE_NOW,
    });
    await jobRepo.upsert({
      id: "job_edge_1",
      companyId: "comp_edge_1",
      careerPageId: "page_edge_1",
      title: "Staff Rust & Workers Engineer",
      seniorityLevel: "senior",
      techCategory: "ai_ml",
      isTechRole: true,
      employmentType: "full-time",
      location: "Chicago, IL",
      isRemote: true,
      remoteScope: "us-only",
      descriptionSummary: "Build agentic AI infrastructure on Cloudflare Workers AI and MCP.",
      skills: ["Rust", "TypeScript", "Workers AI", "MCP"],
      applyType: "url",
      applyTarget: "https://edge1.dev/careers/staff-rust",
      salaryMin: 180_000,
      salaryMax: 220_000,
      salaryCurrency: "USD",
      firstSeenAt: Date.now() - HOUR_MS,
      lastSeenAt: Date.now() - HOUR_MS,
      status: "open",
      contentHash: "hash_edge_1",
    });
  });

  it("serves GET /api/analytics/market with rul-sqlite-wasm header and validates query bounds", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/analytics/market?min_score=50&salary_min=100000&salary_max=250000"),
      { DB: db } as never,
      mockCtx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Analytics-Engine")).toBe("rul-sqlite-wasm/0.3.0");
    const body = (await res.json()) as {
      summary: { totalJobs: number; salaryDisclosedCount: number };
      filtered?: { matchingCount: number; salaryRangeCount?: number };
      telemetry: { engine: string; version: string };
    };
    expect(body.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(body.telemetry.version).toBe("0.3.0");
    expect(body.summary.totalJobs).toBe(1);
    expect(body.summary.salaryDisclosedCount).toBe(1);
    expect(body.filtered?.salaryRangeCount).toBe(1);

    const badScore = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/analytics/market?min_score=999"),
      { DB: db } as never,
      mockCtx
    );
    expect(badScore.status).toBe(400);

    const badSalary = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/analytics/market?salary_min=200000&salary_max=100000"),
      { DB: db } as never,
      mockCtx
    );
    expect(badSalary.status).toBe(400);

    const badRegion = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/analytics/market?region=mars"),
      { DB: db } as never,
      mockCtx
    );
    expect(badRegion.status).toBe(400);
  });

  it("includes embedded analytics in GET /api/reports/realtime-jd-ranking and JdRerankerService", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/reports/realtime-jd-ranking"),
      { DB: db } as never,
      mockCtx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Analytics-Engine")).toBe("rul-sqlite-wasm/0.3.0");
    const data = (await res.json()) as {
      totalJdsAnalyzed: number;
      analytics?: { telemetry: { engine: string } };
    };
    expect(data.totalJdsAnalyzed).toBe(1);
    expect(data.analytics?.telemetry.engine).toBe("rul-sqlite-wasm");

    const reranker = new JdRerankerService();
    const report = reranker.generateRealtimeReport([]);
    expect(report.analytics?.summary.totalJobs).toBe(0);
  });
});
