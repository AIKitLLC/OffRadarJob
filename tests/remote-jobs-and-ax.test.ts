import { describe, it, expect, beforeEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  classifyRemoteWork,
  matchesRemoteScopeFilter,
  REMOTE_SCOPE_KEYS,
} from "../src/utils/remote-classifier.js";
import {
  parseArbeitnowJobs,
  parseRemotiveJobs,
} from "../src/harvesters/remote-feeds-harvester.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  RulJobAnalyticsSnapshot,
  computeMarketAnalyticsReference,
  type ScoredJobRow,
} from "../src/analytics/rul-job-analytics.js";
import { renderDashboardHtml } from "../src/ui/dashboard.js";
import type { Job, JdRerankScores, TargetGroup } from "../src/types/domain.js";
import worker from "../src/index.js";
import { tgEnv, signTelegramLogin } from "./helpers/telegram.js";

const require = createRequire(import.meta.url);
const NOW = 1_766_500_000_000;
const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeJob(id: string, overrides: Partial<Job> = {}): Job {
  return {
    id,
    companyId: "comp_rem",
    careerPageId: "page_rem",
    title: "Remote Engineer",
    seniorityLevel: "senior",
    techCategory: "fullstack",
    isTechRole: true,
    employmentType: "full-time",
    location: "Worldwide",
    isRemote: true,
    remoteScope: "worldwide",
    skills: ["TypeScript", "Rust"],
    descriptionSummary: "Distributed async-first engineering team.",
    applyType: "url",
    applyTarget: `https://example.org/jobs/${id}`,
    status: "open",
    contentHash: `hash_${id}`,
    firstSeenAt: NOW - 3_600_000,
    lastSeenAt: NOW,
    salaryCurrency: "USD",
    ...overrides,
  };
}

function makeScored(job: Job, score = 80, group: TargetGroup = "remote_first_boutique"): ScoredJobRow {
  const rerank: JdRerankScores = {
    jobId: job.id,
    demandScore: score,
    freshnessScore: 95,
    transparencyScore: 80,
    employerTrustScore: 75,
    targetGroupFit: {
      early_stage_startups: 50,
      scaleups_growth: 50,
      ai_first_innovators: 50,
      midwest_regional: 50,
      new_grad_junior: 50,
      remote_first_boutique: 90,
    },
    compositeScore: score,
    trendDirection: "trending_up",
    primaryTargetGroup: group,
  };
  return { job, rerank };
}

describe("Remote Work Taxonomy & Classifier", () => {
  it("classifies all 8 canonical remote categories accurately", () => {
    expect(classifyRemoteWork({ location: "Work from anywhere", isRemote: true }).remoteScope).toBe("worldwide");
    expect(classifyRemoteWork({ location: "Remote (US)", isRemote: true }).remoteScope).toBe("us_only");
    expect(classifyRemoteWork({ remoteScope: "us_midwest", isRemote: true }).remoteScope).toBe("us_only");
    expect(classifyRemoteWork({ location: "Remote - US & Canada", isRemote: true }).remoteScope).toBe("americas");
    expect(classifyRemoteWork({ location: "Remote (LATAM)", isRemote: true }).remoteScope).toBe("americas");
    expect(classifyRemoteWork({ location: "Remote (EMEA / Europe)", isRemote: true }).remoteScope).toBe("emea_eu");
    expect(classifyRemoteWork({ remoteScope: "eu_only", isRemote: true }).remoteScope).toBe("emea_eu");
    expect(classifyRemoteWork({ location: "Remote (APAC / Singapore)", isRemote: true }).remoteScope).toBe("apac");
    expect(classifyRemoteWork({ remoteScope: "vietnam_only", isRemote: true }).remoteScope).toBe("apac");
    expect(classifyRemoteWork({ location: "Remote - EST timezone overlap", isRemote: true }).remoteScope).toBe("timezone_bound");
    expect(classifyRemoteWork({ location: "Chicago, IL (Hybrid 2 days in office)" })).toMatchObject({
      isRemote: true,
      remoteScope: "hybrid",
    });
    expect(classifyRemoteWork({ location: "Austin, TX (On-site)", isRemote: false })).toMatchObject({
      isRemote: false,
      remoteScope: "onsite",
    });

    expect(REMOTE_SCOPE_KEYS).toHaveLength(8);
    expect(classifyRemoteWork({ location: "Worldwide", description: "Asynchronous written-first culture", isRemote: true }).isAsyncFriendly).toBe(true);
  });

  it("matches remote scope filters consistently", () => {
    const hybrid = makeJob("h", { isRemote: true, remoteScope: "hybrid", location: "NYC Hybrid" });
    const onsite = makeJob("o", { isRemote: false, remoteScope: "onsite", location: "Austin, TX", descriptionSummary: "In-office role" });
    expect(matchesRemoteScopeFilter(hybrid, "all_remote")).toBe(true);
    expect(matchesRemoteScopeFilter(hybrid, "hybrid")).toBe(true);
    expect(matchesRemoteScopeFilter(onsite, "all_remote")).toBe(false);
    expect(matchesRemoteScopeFilter(onsite, "onsite")).toBe(true);
  });
});

describe("Public Remote Feeds Parsers (Remotive & Arbeitnow)", () => {
  it("parses Remotive postings covering tech, non-tech, contract, part-time, worldwide, and blocks unsafe URLs", () => {
    const jobs = parseRemotiveJobs({
      jobs: [
        {
          id: 101,
          url: "https://remotive.com/remote-jobs/software-dev/senior-rust-101",
          title: "Senior Rust Systems Engineer",
          company_name: "Acme Global",
          category: "Software Development",
          tags: ["Rust", "Kubernetes"],
          job_type: "full_time",
          publication_date: "2026-12-20T10:00:00Z",
          candidate_required_location: "Worldwide",
          salary: "$160,000 - $200,000 USD",
          description: "<p>Async-first remote team building distributed systems.</p>",
        },
        {
          id: 102,
          url: "https://remotive.com/remote-jobs/customer-support/specialist-102",
          title: "Customer Support Specialist",
          company_name: "HelpFlow",
          category: "Customer Service",
          tags: ["Zendesk", "Support"],
          job_type: "part_time",
          candidate_required_location: "EMEA",
          description: "<p>Help customers across European time zones.</p>",
        },
        {
          id: 103,
          url: "https://remotive.com/remote-jobs/marketing/writer-103",
          title: "Freelance Content Writer",
          company_name: "WriteCo",
          category: "Writing",
          tags: ["SEO"],
          job_type: "freelance",
          candidate_required_location: "Americas",
          description: "<p>Contract copywriting role.</p>",
        },
        {
          id: 104,
          url: "http://127.0.0.1/ssrf-attempt",
          title: "Blocked SSRF Role",
          company_name: "EvilCorp",
        },
        {
          id: 105,
          url: "https://www.linkedin.com/jobs/view/999",
          title: "Blocked Ignored Source",
          company_name: "Aggregator",
        },
      ],
    });

    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({
      remoteScope: "worldwide",
      employmentType: "full-time",
      isTechRole: true,
      isAsyncFriendly: true,
      salaryMin: 160_000,
      salaryMax: 200_000,
      salaryCurrency: "USD",
    });
    expect(jobs[1]).toMatchObject({
      remoteScope: "emea_eu",
      employmentType: "part-time",
      isTechRole: false,
    });
    expect(jobs[2]).toMatchObject({
      remoteScope: "americas",
      employmentType: "contract",
      isTechRole: false,
    });
  });

  it("parses Arbeitnow postings with hybrid, internship, and remote detection", () => {
    const jobs = parseArbeitnowJobs({
      data: [
        {
          slug: "berlin-hybrid-go",
          company_name: "EuroCloud GmbH",
          title: "Go Backend Engineer",
          description: "<p>Hybrid 2 days in office in Berlin.</p>",
          remote: false,
          url: "https://eurocloud.example/jobs/go",
          tags: ["Go", "Docker"],
          job_types: ["Full-time"],
          location: "Berlin, Hybrid",
          created_at: 1_766_400_000,
        },
        {
          slug: "remote-intern-ai",
          company_name: "GlobalAI",
          title: "AI Research Intern",
          description: "<p>Work from anywhere internship.</p>",
          remote: true,
          url: "https://globalai.example/jobs/intern",
          tags: ["Python", "AI"],
          job_types: ["Internship"],
          location: "Worldwide",
          created_at: 1_766_400_100,
        },
      ],
    });

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ isRemote: true, remoteScope: "hybrid", employmentType: "full-time" });
    expect(jobs[1]).toMatchObject({ isRemote: true, remoteScope: "worldwide", employmentType: "internship", seniorityLevel: "intern" });
  });
});

describe("API, rul-sqlite WASM Analytics, AX & MCP Remote Filtering", () => {
  let db: InMemoryD1Database;
  let token: string;

  beforeEach(async () => {
    db = new InMemoryD1Database();
    const authRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/auth/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signTelegramLogin({ username: "remote_ax", first_name: "Grace", id: 7777 })),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );
    const authData = (await authRes.json()) as { user: { apiToken: string } };
    token = authData.user.apiToken;

    const companyRepo = new CompanyRepository(db);
    await companyRepo.upsert({
      id: "comp_rem",
      domain: "remotecorp.dev",
      name: "RemoteCorp",
      websiteUrl: "https://remotecorp.dev",
      techStack: ["TypeScript", "Rust"],
      socialLinks: {},
      discoverySource: "seed",
      createdAt: NOW,
      updatedAt: NOW,
    });

    const jobRepo = new JobRepository(db);
    await jobRepo.upsert(makeJob("j_ww", { remoteScope: "worldwide", location: "Worldwide", salaryMin: 180_000, salaryMax: 210_000 }));
    await jobRepo.upsert(makeJob("j_us", { remoteScope: "us_only", location: "Remote (US)", employmentType: "contract" }));
    await jobRepo.upsert(makeJob("j_am", { remoteScope: "americas", location: "Remote (Americas)" }));
    await jobRepo.upsert(makeJob("j_eu", { remoteScope: "emea_eu", location: "Remote (EMEA)", employmentType: "part-time" }));
    await jobRepo.upsert(makeJob("j_ap", { remoteScope: "apac", location: "Remote (APAC)" }));
    await jobRepo.upsert(makeJob("j_tz", { remoteScope: "timezone_bound", location: "Remote - EST timezone" }));
    await jobRepo.upsert(makeJob("j_hy", { remoteScope: "hybrid", location: "Chicago, IL Hybrid", isTechRole: false }));
    await jobRepo.upsert(makeJob("j_on", { isRemote: false, remoteScope: "onsite", location: "Austin, TX", descriptionSummary: "On-site office role." }));
  });

  it("filters /api/jobs across all remote_scope, employment_type, and tech_only values without breaking region=remote", async () => {
    const fetchIds = async (qs: string) => {
      const res = await worker.fetch(new Request(`https://jobs.ai-kit.net/api/jobs?paged=true&${qs}`), tgEnv({ DB: db }), mockCtx);
      expect(res.status).toBe(200);
      const data = (await res.json()) as { items: Array<{ id: string }> };
      return data.items.map((j) => j.id);
    };

    expect(await fetchIds("remote_scope=worldwide")).toEqual(["j_ww"]);
    expect(await fetchIds("remote_scope=us_only")).toEqual(["j_us"]);
    expect(await fetchIds("remote_scope=americas")).toEqual(["j_am"]);
    expect(await fetchIds("remote_scope=emea_eu")).toEqual(["j_eu"]);
    expect(await fetchIds("remote_scope=apac")).toEqual(["j_ap"]);
    expect(await fetchIds("remote_scope=timezone_bound")).toEqual(["j_tz"]);
    expect(await fetchIds("remote_scope=hybrid&tech_only=false")).toEqual(["j_hy"]);
    expect(await fetchIds("remote_scope=onsite")).toEqual(["j_on"]);
    expect(await fetchIds("employment_type=contract")).toEqual(["j_us"]);
    expect(await fetchIds("employment_type=part-time")).toEqual(["j_eu"]);

    const allRemoteIds = await fetchIds("remote_scope=all_remote&tech_only=false");
    expect(allRemoteIds).toHaveLength(7);
    expect(allRemoteIds).not.toContain("j_on");

    // Existing US-eligible region=remote contract remains intact
    const usRegionRemote = await fetchIds("region=remote&tech_only=false");
    expect(usRegionRemote).not.toContain("j_ap");

    const invalid = await worker.fetch(new Request("https://jobs.ai-kit.net/api/jobs?remote_scope=moon"), tgEnv({ DB: db }), mockCtx);
    expect(invalid.status).toBe(400);
  });

  it("maintains exact rul-sqlite WASM parity for byRemoteScope and byEmploymentType", () => {
    const scored = [
      makeScored(makeJob("a", { remoteScope: "worldwide", employmentType: "full-time" }), 90),
      makeScored(makeJob("b", { remoteScope: "us_only", employmentType: "contract" }), 80),
      makeScored(makeJob("c", { remoteScope: "emea_eu", employmentType: "part-time" }), 70),
      makeScored(makeJob("d", { remoteScope: "hybrid", employmentType: "internship", location: "Hybrid" }), 65),
      makeScored(makeJob("e", { isRemote: false, remoteScope: "onsite", location: "Austin, TX", descriptionSummary: "On-site" }), 60),
    ];

    const snap = new RulJobAnalyticsSnapshot(scored, NOW);
    try {
      const opts = { remoteScope: "all_remote" as const, employmentType: "contract" as const };
      const wasm = snap.getMarketAnalytics(opts);
      const ref = computeMarketAnalyticsReference(scored, NOW, opts);
      expect(wasm.byRemoteScope).toEqual(ref.byRemoteScope);
      expect(wasm.byEmploymentType).toEqual(ref.byEmploymentType);
      expect(wasm.filtered).toEqual(ref.filtered);
      expect(wasm.filtered?.matchingCount).toBe(1);
    } finally {
      snap.dispose();
    }
  });

  it("serves AX discovery endpoints and advertises canonical origin on workers.dev", async () => {
    const llms = await worker.fetch(new Request("https://off-radar-jobs.tony-6ab.workers.dev/llms.txt"), tgEnv({ DB: db }), mockCtx);
    expect(llms.status).toBe(200);
    const llmsText = await llms.text();
    expect(llmsText).toContain("https://jobs.ai-kit.net/mcp");
    expect(llmsText).toContain("batch_execute");
    expect(llmsText).toContain("remote_scope");
    expect(llmsText).toContain("rul-sqlite-wasm/0.3.0");

    const llmsFull = await worker.fetch(new Request("https://jobs.ai-kit.net/llms-full.txt"), tgEnv({ DB: db }), mockCtx);
    expect(llmsFull.status).toBe(200);

    const openApiRes = await worker.fetch(new Request("https://off-radar-jobs.tony-6ab.workers.dev/openapi.json"), tgEnv({ DB: db }), mockCtx);
    expect(openApiRes.status).toBe(200);
    const openApi = (await openApiRes.json()) as { openapi: string; servers: Array<{ url: string }>; paths: Record<string, unknown> };
    expect(openApi.openapi).toBe("3.1.0");
    expect(openApi.servers[0]?.url).toBe("https://jobs.ai-kit.net");
    expect(openApi.paths["/api/jobs"]).toBeDefined();
    expect(openApi.paths["/api/analytics/market"]).toBeDefined();

    const agentsRes = await worker.fetch(new Request("https://jobs.ai-kit.net/agents.html"), tgEnv({ DB: db }), mockCtx);
    expect(agentsRes.status).toBe(200);
    const agentsHtml = await agentsRes.text();
    expect(agentsHtml).toContain("MCP 2026-07-28");
    expect(agentsHtml).toContain("Copy MCP Config");

    const cardRes = await worker.fetch(new Request("https://off-radar-jobs.tony-6ab.workers.dev/.well-known/mcp/server-card.json"), tgEnv({ DB: db }), mockCtx);
    const card = (await cardRes.json()) as { transport: { endpoint: string }; documentation: { llmsTxt: string } };
    expect(card.transport.endpoint).toBe("https://jobs.ai-kit.net/mcp");
    expect(card.documentation.llmsTxt).toBe("https://jobs.ai-kit.net/llms.txt");

    const homeRes = await worker.fetch(new Request("https://jobs.ai-kit.net/"), tgEnv({ DB: db }), mockCtx);
    expect(homeRes.headers.get("Link")).toContain('/.well-known/mcp/server-card.json');
    expect(homeRes.headers.get("Link")).toContain('/llms.txt');
  });

  it("supports remote_scope, employment_type, and include_non_tech via MCP tools", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "batch_execute",
            arguments: {
              read_only: true,
              calls: [
                { name: "search_jobs", arguments: { remote_scope: "hybrid", include_non_tech: true } },
                { name: "query_market_analytics", arguments: { remote_scope: "all_remote" } },
              ],
            },
          },
        }),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      result: {
        structuredContent: {
          results: Array<{
            ok: boolean;
            result: { jobs?: Array<{ id: string }>; byRemoteScope?: unknown[]; byEmploymentType?: unknown[] };
          }>;
        };
      };
    };
    expect(data.result.structuredContent.results[0]?.result.jobs?.map((j) => j.id)).toEqual(["j_hy"]);
    expect(data.result.structuredContent.results[1]?.result.byRemoteScope).toBeDefined();
    expect(data.result.structuredContent.results[1]?.result.byEmploymentType).toBeDefined();
  });

  it("renders accessible UX/UI/AX upgrades in dashboard HTML and applies migration 0026 cleanly", () => {
    const html = renderDashboardHtml();
    expect(html).toContain('class="skip-link"');
    expect(html).toContain('<main id="main-content">');
    expect(html).toContain('<button type="button" class="region-pill active" id="pill-all"');
    expect(html).toContain('id="pill-remote"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('prefers-reduced-motion');
    expect(html).toContain('id="remote-scope-filter"');
    expect(html).toContain('id="employment-type-filter"');
    expect(html).toContain('href="/agents.html"');
    expect(html).toContain('<link rel="alternate" type="text/markdown" href="/llms.txt"');

    // Verify all migrations including 0026 apply cleanly on real node:sqlite
    const { DatabaseSync } = require("node:sqlite") as {
      DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { all(): Array<Record<string, unknown>> } };
    };
    const raw = new DatabaseSync(":memory:");
    const migrationsDir = join(process.cwd(), "migrations");
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
      raw.exec(readFileSync(join(migrationsDir, file), "utf8"));
    }
    const indexes = raw.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => String(r["name"]));
    expect(indexes).toContain("idx_jobs_remote_scope_emp");
  });
});
