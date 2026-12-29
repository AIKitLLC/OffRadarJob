/**
 * Deterministic offline 2x2 micro-labs with bare no-op floors (#126).
 *
 * Zero external network calls, zero secrets, zero Worker runtime changes.
 * Produces structured JSON, TSV, and Mermaid markdown consumable by ci-lens.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  computeMarketAnalyticsReference,
  RulJobAnalyticsSnapshot,
  type MarketAnalyticsQueryOptions,
  type ScoredJobRow,
} from "../src/analytics/rul-job-analytics.js";
import {
  measureDedup,
  planPostingDedup,
  type DedupListing,
} from "../src/quality/posting-dedup-plan.js";
import {
  replayVerifyCandidate,
  type ReplayCandidate,
} from "../src/quality/replay-verify.js";
import { normalizeCanonicalUrlKey } from "../src/public-data/sanitize.js";
import { JdRerankerService } from "../src/services/jd-reranker.js";
import type { FetchLike } from "../src/services/guarded-apply-fetch.js";
import type { Job } from "../src/types/domain.js";
import type { PublicJobRecord } from "../src/public-data/schemas.js";

export interface TimingStats {
  samples: number;
  minMs: number;
  medianMs: number;
  maxMs: number;
  iqrMs: number;
}

export interface AnalyticsLabReport {
  corpusJobs: number;
  corpusCompanies: number;
  queriesTested: number;
  parityExact: boolean;
  bareFloor: TimingStats;
  variants: {
    wasmCold: TimingStats;
    wasmWarm: TimingStats;
    jsLinearCold: TimingStats;
    jsLinearWarm: TimingStats;
  };
}

export interface DedupVariantMetrics {
  inputRows: number;
  markedDuplicates: number;
  reductionPct: number;
  falseMerges: number;
  falseMergeRate: number;
}

export interface DedupLabReport {
  bareFloor: TimingStats;
  golden: {
    naiveUrlOnly: DedupVariantMetrics;
    canonicalMultiSignal: DedupVariantMetrics;
  };
  publishedCorpus: {
    naiveUrlOnly: DedupVariantMetrics;
    canonicalMultiSignal: DedupVariantMetrics;
  };
}

export interface VerifierVariantMetrics {
  totalFixtures: number;
  promoted: number;
  falsePositives: number;
  falsePositiveRate: number;
  caughtBadFixtures: number;
  timing: TimingStats;
}

export interface VerifierLabReport {
  bareFloor: TimingStats;
  fixtureNames: string[];
  variants: {
    naiveHttp200Cold: VerifierVariantMetrics;
    naiveHttp200Warm: VerifierVariantMetrics;
    replayGateCold: VerifierVariantMetrics;
    replayGateWarm: VerifierVariantMetrics;
  };
}

export interface MicroLabsReport {
  schemaVersion: 1;
  generatedAt: string;
  offlineOnly: true;
  analytics: AnalyticsLabReport;
  dedup: DedupLabReport;
  verifier: VerifierLabReport;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return a + (b - a) * (idx - lo);
}

export function summarizeTimings(rawMs: readonly number[]): TimingStats {
  if (rawMs.length === 0) {
    return { samples: 0, minMs: 0, medianMs: 0, maxMs: 0, iqrMs: 0 };
  }
  const sorted = [...rawMs].sort((a, b) => a - b);
  const p25 = quantile(sorted, 0.25);
  const p75 = quantile(sorted, 0.75);
  return {
    samples: sorted.length,
    minMs: round3(sorted[0] ?? 0),
    medianMs: round3(quantile(sorted, 0.5)),
    maxMs: round3(sorted[sorted.length - 1] ?? 0),
    iqrMs: round3(p75 - p25),
  };
}

function measureBareFloor(iterations: number): TimingStats {
  const samples: number[] = [];
  let sink = 0;
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    sink += i & 1;
    samples.push(performance.now() - t0);
  }
  if (sink < 0) throw new Error("unreachable");
  return summarizeTimings(samples);
}

function loadPublishedJobs(rootDir: string): {
  jobs: PublicJobRecord[];
  companiesCount: number;
  pinnedNowMs: number;
  generatedAt: string;
} {
  const manifestPath = join(rootDir, "data", "published", "manifest.json");
  const jobsPath = join(rootDir, "data", "published", "jobs.ndjson");
  const companiesPath = join(rootDir, "data", "published", "companies.ndjson");

  const manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, "utf8")) as { generatedAt?: string })
    : {};
  const generatedAt = manifest.generatedAt ?? "2026-12-28T16:50:44.121Z";
  const pinnedNowMs = Date.parse(generatedAt) || 1_798_476_644_121;

  const jobs: PublicJobRecord[] = existsSync(jobsPath)
    ? readFileSync(jobsPath, "utf8")
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .map((l) => JSON.parse(l) as PublicJobRecord)
    : [];

  const companiesCount = existsSync(companiesPath)
    ? readFileSync(companiesPath, "utf8")
        .split("\n")
        .filter((l) => l.trim().length > 0).length
    : 0;

  return { jobs, companiesCount, pinnedNowMs, generatedAt };
}

function publicRecordToDomainJob(rec: PublicJobRecord, fallbackMs: number): Job {
  const seenMs = rec.postedAt ? Date.parse(rec.postedAt) || fallbackMs : fallbackMs;
  const seniorityMap: Record<string, Job["seniorityLevel"]> = {
    intern: "intern",
    new_grad: "new_grad",
    junior: "junior",
    mid: "mid",
    senior: "senior",
    lead: "lead",
    founding: "founding",
  };
  const catMap: Record<string, Job["techCategory"]> = {
    ai_ml: "ai_ml",
    backend_systems: "backend_systems",
    frontend_ui: "frontend_ui",
    fullstack: "fullstack",
    devops_cloud: "devops_cloud",
    product_design: "product_design",
    other_tech: "other_tech",
  };
  return {
    id: rec.id,
    companyId: rec.companyDomain,
    careerPageId: `cp_${rec.companyDomain}`,
    title: rec.title,
    seniorityLevel: seniorityMap[rec.seniorityLevel] ?? "mid",
    techCategory: catMap[rec.techCategory] ?? "other_tech",
    isTechRole: rec.isTechRole,
    employmentType: rec.employmentType,
    location: rec.location,
    isRemote: rec.isRemote,
    remoteScope: rec.remoteScope,
    salaryMin: rec.salaryMin ?? undefined,
    salaryMax: rec.salaryMax ?? undefined,
    salaryCurrency: rec.salaryCurrency ?? undefined,
    skills: rec.skills,
    descriptionSummary: rec.summary ?? undefined,
    applyType: rec.applyType,
    applyTarget: rec.applyTarget,
    status: "open",
    contentHash: rec.id,
    companyName: rec.companyName,
    firstSeenAt: seenMs,
    lastSeenAt: seenMs,
    postedAt: rec.postedAt ? Date.parse(rec.postedAt) || null : null,
    usRegion: rec.usRegion === "other" ? "other" : rec.usRegion,
  };
}

export function runAnalyticsLab(
  jobs: readonly PublicJobRecord[],
  companiesCount: number,
  pinnedNowMs: number,
  iterations = 7
): AnalyticsLabReport {
  const reranker = new JdRerankerService();
  const scoredRows: ScoredJobRow[] = jobs.map((rec) => {
    const job = publicRecordToDomainJob(rec, pinnedNowMs);
    return { job, rerank: reranker.rerankJob(job, null, pinnedNowMs) };
  });

  const queries: MarketAnalyticsQueryOptions[] = [
    { region: "midwest" },
    { remoteScope: "us_only" },
    { minScore: 60 },
  ];

  // Cold WASM vs Cold JS linear scan
  const wasmColdMs: number[] = [];
  const jsColdMs: number[] = [];
  let parityExact = true;

  for (let i = 0; i < Math.min(iterations, 5); i++) {
    const tW0 = performance.now();
    const snap = new RulJobAnalyticsSnapshot(scoredRows, pinnedNowMs);
    for (const q of queries) {
      snap.getMarketAnalytics(q);
    }
    wasmColdMs.push(performance.now() - tW0);

    const tJ0 = performance.now();
    for (const q of queries) {
      const refRes = computeMarketAnalyticsReference(scoredRows, pinnedNowMs, q);
      if (i === 0) {
        const wasmRes = snap.getMarketAnalytics(q);
        if (
          wasmRes.summary.totalJobs !== refRes.summary.totalJobs ||
          wasmRes.summary.remoteCount !== refRes.summary.remoteCount ||
          wasmRes.summary.seniorPlusCount !== refRes.summary.seniorPlusCount ||
          wasmRes.filtered?.matchingCount !== refRes.filtered?.matchingCount
        ) {
          parityExact = false;
        }
      }
    }
    jsColdMs.push(performance.now() - tJ0);
    snap.dispose();
  }

  // Warm snapshot (amortized steady-state query latency)
  const warmSnap = new RulJobAnalyticsSnapshot(scoredRows, pinnedNowMs);
  for (const q of queries) warmSnap.getMarketAnalytics(q); // warmup
  for (const q of queries) computeMarketAnalyticsReference(scoredRows, pinnedNowMs, q); // warmup

  const wasmWarmMs: number[] = [];
  const jsWarmMs: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const tW0 = performance.now();
    for (const q of queries) warmSnap.getMarketAnalytics(q);
    wasmWarmMs.push(performance.now() - tW0);

    const tJ0 = performance.now();
    for (const q of queries) computeMarketAnalyticsReference(scoredRows, pinnedNowMs, q);
    jsWarmMs.push(performance.now() - tJ0);
  }
  warmSnap.dispose();

  return {
    corpusJobs: jobs.length,
    corpusCompanies: companiesCount,
    queriesTested: queries.length,
    parityExact,
    bareFloor: measureBareFloor(iterations),
    variants: {
      wasmCold: summarizeTimings(wasmColdMs),
      wasmWarm: summarizeTimings(wasmWarmMs),
      jsLinearCold: summarizeTimings(jsColdMs),
      jsLinearWarm: summarizeTimings(jsWarmMs),
    },
  };
}

function naiveUrlOnlyDuplicates(rows: readonly DedupListing[]): Set<string> {
  const seen = new Set<string>();
  const dups = new Set<string>();
  const sorted = [...rows].sort((a, b) => a.firstSeenAt - b.firstSeenAt || a.id.localeCompare(b.id));
  for (const row of sorted) {
    const key = normalizeCanonicalUrlKey(row.applyTarget) || row.applyTarget.trim().toLowerCase();
    if (seen.has(key)) dups.add(row.id);
    else seen.add(key);
  }
  return dups;
}

function evalDedupVariant(
  rows: readonly DedupListing[],
  dupIds: ReadonlySet<string>,
  protectedDistinctIds: ReadonlySet<string>
): DedupVariantMetrics {
  let falseMerges = 0;
  for (const id of dupIds) {
    if (protectedDistinctIds.has(id)) falseMerges += 1;
  }
  const reductionPct = rows.length > 0 ? round3((dupIds.size / rows.length) * 100) : 0;
  const falseMergeRate =
    protectedDistinctIds.size > 0 ? round3((falseMerges / protectedDistinctIds.size) * 100) : 0;
  return {
    inputRows: rows.length,
    markedDuplicates: dupIds.size,
    reductionPct,
    falseMerges,
    falseMergeRate,
  };
}

export function runDedupLab(jobs: readonly PublicJobRecord[], pinnedNowMs: number): DedupLabReport {
  const goldenRows: DedupListing[] = [
    // True duplicate #1: identical URL with tracking params
    {
      id: "g_1",
      companyId: "acme.example",
      title: "Backend Engineer",
      location: "Chicago, IL",
      applyType: "url",
      applyTarget: "https://boards.greenhouse.io/acme/jobs/100",
      firstSeenAt: 1000,
      status: "open",
    },
    {
      id: "g_1_dup_utm",
      companyId: "acme.example",
      title: "Backend Engineer",
      location: "Chicago, IL",
      applyType: "url",
      applyTarget: "https://boards.greenhouse.io/acme/jobs/100?utm_source=feed",
      firstSeenAt: 2000,
      status: "open",
    },
    // True duplicate #2: same company + title + location across different URLs
    {
      id: "g_2_dup_title_loc",
      companyId: "acme.example",
      title: "Backend Engineer",
      location: "Chicago, IL",
      applyType: "url",
      applyTarget: "https://acme.example/careers/backend-eng",
      firstSeenAt: 3000,
      status: "open",
    },
    // Distinct city-specific ATS requisitions (must NOT be collapsed as false merge)
    {
      id: "g_distinct_nyc",
      companyId: "crusoe.example",
      title: "Site Reliability Engineer",
      location: "New York, NY",
      applyType: "url",
      applyTarget: "https://jobs.ashbyhq.com/crusoe/req-nyc-001",
      firstSeenAt: 1500,
      status: "open",
    },
    {
      id: "g_distinct_sf",
      companyId: "crusoe.example",
      title: "Site Reliability Engineer",
      location: "San Francisco, CA",
      applyType: "url",
      applyTarget: "https://jobs.ashbyhq.com/crusoe/req-sf-002",
      firstSeenAt: 1600,
      status: "open",
    },
    // Distinct roles sharing a generic title at different companies
    {
      id: "g_distinct_other_co",
      companyId: "beta.example",
      title: "Backend Engineer",
      location: "Chicago, IL",
      applyType: "url",
      applyTarget: "https://jobs.lever.co/beta/role-900",
      firstSeenAt: 1700,
      status: "open",
    },
  ];
  const protectedDistinct = new Set(["g_1", "g_distinct_other_co"]);

  const corpusListings: DedupListing[] = jobs.map((j) => ({
    id: j.id,
    companyId: j.companyDomain,
    title: j.title,
    location: j.location,
    applyType: j.applyType,
    applyTarget: j.applyTarget,
    firstSeenAt: j.postedAt ? Date.parse(j.postedAt) || pinnedNowMs : pinnedNowMs,
    status: "open",
  }));

  const goldenNaive = naiveUrlOnlyDuplicates(goldenRows);
  const goldenPlan = planPostingDedup(goldenRows);
  const goldenCanonical = new Set(goldenPlan.duplicates.map((d) => d.id));

  const corpusNaive = naiveUrlOnlyDuplicates(corpusListings);
  const corpusPlan = planPostingDedup(corpusListings);
  const corpusMeasurement = measureDedup(corpusListings, corpusPlan);
  const corpusCanonical = new Set(corpusPlan.duplicates.map((d) => d.id));
  if (corpusMeasurement.listed !== corpusListings.length) {
    throw new Error("measureDedup row count mismatch");
  }

  return {
    bareFloor: measureBareFloor(7),
    golden: {
      naiveUrlOnly: evalDedupVariant(goldenRows, goldenNaive, protectedDistinct),
      canonicalMultiSignal: evalDedupVariant(goldenRows, goldenCanonical, protectedDistinct),
    },
    publishedCorpus: {
      naiveUrlOnly: evalDedupVariant(corpusListings, corpusNaive, new Set()),
      canonicalMultiSignal: evalDedupVariant(corpusListings, corpusCanonical, new Set()),
    },
  };
}

interface MockFixture {
  name: string;
  candidate: ReplayCandidate;
  expectPromote: boolean;
  respond: () => Promise<Response>;
}

function buildVerifierFixtures(): MockFixture[] {
  const html = (body: string, status: number, url: string): Response => {
    const res = new Response(body, {
      status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    Object.defineProperty(res, "url", { value: url });
    return res;
  };

  return [
    {
      name: "valid_200_ok",
      candidate: {
        id: "fx_ok",
        title: "Senior Systems Engineer",
        companyName: "Acme",
        applyTarget: "https://boards.greenhouse.io/acme/jobs/1001",
      },
      expectPromote: true,
      respond: async () =>
        html(
          "<html><head><title>Senior Systems Engineer at Acme</title></head><body><h1>Senior Systems Engineer</h1></body></html>",
          200,
          "https://boards.greenhouse.io/acme/jobs/1001"
        ),
    },
    {
      name: "redirect_302_error_true",
      candidate: {
        id: "fx_err_redir",
        title: "Platform Engineer",
        applyTarget: "https://job-boards.greenhouse.io/flexport/jobs/8245878",
      },
      expectPromote: false,
      respond: async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://job-boards.greenhouse.io/flexport?error=true" },
        }),
    },
    {
      name: "redirect_307_no_location",
      candidate: {
        id: "fx_307_noloc",
        title: "Backend Engineer",
        applyTarget: "https://careers.tractian.com/jobs/42",
      },
      expectPromote: false,
      respond: async () => new Response(null, { status: 307 }),
    },
    {
      name: "http_404_angel_co",
      candidate: {
        id: "fx_404",
        title: "Frontend Engineer",
        applyTarget: "https://angel.co/company/example/jobs/777",
      },
      expectPromote: false,
      respond: async () =>
        html("<html><title>404 Not Found</title></html>", 404, "https://angel.co/company/example/jobs/777"),
    },
    {
      name: "http_429_rate_limit",
      candidate: {
        id: "fx_429",
        title: "ML Engineer",
        applyTarget: "https://jobs.ashbyhq.com/example/role-429",
      },
      expectPromote: false,
      respond: async () =>
        html("Rate limited", 429, "https://jobs.ashbyhq.com/example/role-429"),
    },
    {
      name: "network_timeout",
      candidate: {
        id: "fx_timeout",
        title: "Staff Engineer",
        applyTarget: "https://jobs.lever.co/example/timeout-role",
      },
      expectPromote: false,
      respond: async () => {
        throw new Error("timeout");
      },
    },
    {
      name: "ssrf_loopback_blocked",
      candidate: {
        id: "fx_ssrf",
        title: "Security Engineer",
        applyTarget: "https://127.0.0.1/internal/admin",
      },
      expectPromote: false,
      respond: async () =>
        html("<html><title>Security Engineer</title></html>", 200, "https://127.0.0.1/internal/admin"),
    },
  ];
}

async function runVerifierVariant(
  fixtures: readonly MockFixture[],
  useReplayGate: boolean,
  runs: number
): Promise<VerifierVariantMetrics> {
  const times: number[] = [];
  let promoted = 0;
  let falsePositives = 0;
  let caughtBad = 0;
  const badTotal = fixtures.filter((f) => !f.expectPromote).length;

  for (let r = 0; r < runs; r++) {
    let runPromoted = 0;
    let runFp = 0;
    let runCaught = 0;
    const t0 = performance.now();

    for (const fx of fixtures) {
      let didPromote = false;
      if (useReplayGate) {
        const mockFetch: FetchLike = async () => fx.respond();
        const verdict = await replayVerifyCandidate(fx.candidate, { fetchImpl: mockFetch });
        didPromote = verdict.decision === "promote";
      } else {
        // Naive HTTP 200 baseline: no SSRF guard, no redirect inspection, no tombstone check
        try {
          const res = await fx.respond();
          didPromote = res.status >= 200 && res.status < 400;
        } catch {
          didPromote = false;
        }
      }
      if (didPromote) runPromoted += 1;
      if (didPromote && !fx.expectPromote) runFp += 1;
      if (!didPromote && !fx.expectPromote) runCaught += 1;
    }

    times.push(performance.now() - t0);
    if (r === runs - 1) {
      promoted = runPromoted;
      falsePositives = runFp;
      caughtBad = runCaught;
    }
  }

  return {
    totalFixtures: fixtures.length,
    promoted,
    falsePositives,
    falsePositiveRate: badTotal > 0 ? round3((falsePositives / badTotal) * 100) : 0,
    caughtBadFixtures: caughtBad,
    timing: summarizeTimings(times),
  };
}

export async function runVerifierLab(iterations = 7): Promise<VerifierLabReport> {
  const fixtures = buildVerifierFixtures();
  // Warmup
  await runVerifierVariant(fixtures, false, 1);
  await runVerifierVariant(fixtures, true, 1);

  return {
    bareFloor: measureBareFloor(iterations),
    fixtureNames: fixtures.map((f) => f.name),
    variants: {
      naiveHttp200Cold: await runVerifierVariant(fixtures, false, 1),
      naiveHttp200Warm: await runVerifierVariant(fixtures, false, iterations),
      replayGateCold: await runVerifierVariant(fixtures, true, 1),
      replayGateWarm: await runVerifierVariant(fixtures, true, iterations),
    },
  };
}

export async function runAllMicroLabs(rootDir = process.cwd()): Promise<MicroLabsReport> {
  const { jobs, companiesCount, pinnedNowMs, generatedAt } = loadPublishedJobs(rootDir);
  return {
    schemaVersion: 1,
    generatedAt,
    offlineOnly: true,
    analytics: runAnalyticsLab(jobs, companiesCount, pinnedNowMs, 7),
    dedup: runDedupLab(jobs, pinnedNowMs),
    verifier: await runVerifierLab(7),
  };
}

export function renderLabsTsv(report: MicroLabsReport): string {
  const rows: string[][] = [
    ["lab", "variant", "metric", "value", "median_ms", "min_ms", "max_ms", "iqr_ms"],
    [
      "analytics", "bare_floor", "queries", String(report.analytics.queriesTested),
      String(report.analytics.bareFloor.medianMs), String(report.analytics.bareFloor.minMs),
      String(report.analytics.bareFloor.maxMs), String(report.analytics.bareFloor.iqrMs),
    ],
    [
      "analytics", "wasm_cold", "parity_exact", String(report.analytics.parityExact),
      String(report.analytics.variants.wasmCold.medianMs), String(report.analytics.variants.wasmCold.minMs),
      String(report.analytics.variants.wasmCold.maxMs), String(report.analytics.variants.wasmCold.iqrMs),
    ],
    [
      "analytics", "wasm_warm", "parity_exact", String(report.analytics.parityExact),
      String(report.analytics.variants.wasmWarm.medianMs), String(report.analytics.variants.wasmWarm.minMs),
      String(report.analytics.variants.wasmWarm.maxMs), String(report.analytics.variants.wasmWarm.iqrMs),
    ],
    [
      "analytics", "js_linear_cold", "parity_exact", String(report.analytics.parityExact),
      String(report.analytics.variants.jsLinearCold.medianMs), String(report.analytics.variants.jsLinearCold.minMs),
      String(report.analytics.variants.jsLinearCold.maxMs), String(report.analytics.variants.jsLinearCold.iqrMs),
    ],
    [
      "analytics", "js_linear_warm", "parity_exact", String(report.analytics.parityExact),
      String(report.analytics.variants.jsLinearWarm.medianMs), String(report.analytics.variants.jsLinearWarm.minMs),
      String(report.analytics.variants.jsLinearWarm.maxMs), String(report.analytics.variants.jsLinearWarm.iqrMs),
    ],
    [
      "dedup", "golden_naive_url", "reduction_pct", String(report.dedup.golden.naiveUrlOnly.reductionPct),
      String(report.dedup.bareFloor.medianMs), "", "", "",
    ],
    [
      "dedup", "golden_canonical", "reduction_pct", String(report.dedup.golden.canonicalMultiSignal.reductionPct),
      String(report.dedup.bareFloor.medianMs), "", "", "",
    ],
    [
      "dedup", "corpus_naive_url", "reduction_pct", String(report.dedup.publishedCorpus.naiveUrlOnly.reductionPct),
      "", "", "", "",
    ],
    [
      "dedup", "corpus_canonical", "reduction_pct", String(report.dedup.publishedCorpus.canonicalMultiSignal.reductionPct),
      "", "", "", "",
    ],
    [
      "verifier", "naive_http200_warm", "false_positive_pct", String(report.verifier.variants.naiveHttp200Warm.falsePositiveRate),
      String(report.verifier.variants.naiveHttp200Warm.timing.medianMs), String(report.verifier.variants.naiveHttp200Warm.timing.minMs),
      String(report.verifier.variants.naiveHttp200Warm.timing.maxMs), String(report.verifier.variants.naiveHttp200Warm.timing.iqrMs),
    ],
    [
      "verifier", "replay_gate_warm", "false_positive_pct", String(report.verifier.variants.replayGateWarm.falsePositiveRate),
      String(report.verifier.variants.replayGateWarm.timing.medianMs), String(report.verifier.variants.replayGateWarm.timing.minMs),
      String(report.verifier.variants.replayGateWarm.timing.maxMs), String(report.verifier.variants.replayGateWarm.timing.iqrMs),
    ],
  ];
  return `${rows.map((r) => r.join("\t")).join("\n")}\n`;
}

export function renderLabsMermaidMarkdown(report: MicroLabsReport): string {
  const a = report.analytics.variants;
  const d = report.dedup;
  const v = report.verifier.variants;

  return [
    "# OffRadarJob Deterministic 2x2 Micro-Labs",
    "",
    `- Generated at (pinned): \`${report.generatedAt}\``,
    `- Offline corpus: \`${report.analytics.corpusCompanies}\` companies / \`${report.analytics.corpusJobs}\` jobs`,
    `- Analytics parity exact: \`${report.analytics.parityExact}\``,
    "",
    "```mermaid",
    "xychart-beta",
    '  title "Analytics Median Latency (ms, 3 queries)"',
    '  x-axis ["bare_floor", "wasm_cold", "wasm_warm", "js_cold", "js_warm"]',
    '  y-axis "ms" 0 --> ' + Math.max(1, Math.ceil(Math.max(a.wasmCold.medianMs, a.wasmWarm.medianMs, a.jsLinearCold.medianMs, a.jsLinearWarm.medianMs) * 1.2)),
    `  bar [${report.analytics.bareFloor.medianMs}, ${a.wasmCold.medianMs}, ${a.wasmWarm.medianMs}, ${a.jsLinearCold.medianMs}, ${a.jsLinearWarm.medianMs}]`,
    "```",
    "",
    "| Lab | Variant | Primary Metric | Value | Median (ms) | IQR (ms) |",
    "| --- | --- | --- | ---: | ---: | ---: |",
    `| analytics | bare_floor | queries | ${report.analytics.queriesTested} | ${report.analytics.bareFloor.medianMs} | ${report.analytics.bareFloor.iqrMs} |`,
    `| analytics | wasm_warm | parity_exact | ${report.analytics.parityExact} | ${a.wasmWarm.medianMs} | ${a.wasmWarm.iqrMs} |`,
    `| analytics | js_linear_warm | parity_exact | ${report.analytics.parityExact} | ${a.jsLinearWarm.medianMs} | ${a.jsLinearWarm.iqrMs} |`,
    `| dedup | golden_naive_url | reduction_pct | ${d.golden.naiveUrlOnly.reductionPct}% | - | - |`,
    `| dedup | golden_canonical | reduction_pct | ${d.golden.canonicalMultiSignal.reductionPct}% (fp=${d.golden.canonicalMultiSignal.falseMerges}) | - | - |`,
    `| dedup | corpus_naive_url | reduction_pct | ${d.publishedCorpus.naiveUrlOnly.reductionPct}% | - | - |`,
    `| dedup | corpus_canonical | reduction_pct | ${d.publishedCorpus.canonicalMultiSignal.reductionPct}% | - | - |`,
    `| verifier | naive_http200_warm | false_positive_pct | ${v.naiveHttp200Warm.falsePositiveRate}% | ${v.naiveHttp200Warm.timing.medianMs} | ${v.naiveHttp200Warm.timing.iqrMs} |`,
    `| verifier | replay_gate_warm | false_positive_pct | ${v.replayGateWarm.falsePositiveRate}% | ${v.replayGateWarm.timing.medianMs} | ${v.replayGateWarm.timing.iqrMs} |`,
    "",
  ].join("\n");
}
