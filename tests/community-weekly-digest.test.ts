import { describe, it, expect, beforeEach } from "vitest";
import {
  buildWeeklyDigest,
  clampDigestDays,
  clampDigestLimit,
  escapeTelegramHtml,
  MAX_ROLES_PER_COMPANY,
} from "../src/community/weekly-digest.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CompanyRepository,
  JobRepository,
  UserRepository,
} from "../src/db/repositories.js";
import {
  PUBLIC_READ_ONLY_MCP_TOOLS,
  READ_ONLY_MCP_TOOLS,
  McpServerHandler,
} from "../src/mcp/mcp-server.js";
import { JdRerankerService } from "../src/services/jd-reranker.js";
import type { Company, Job } from "../src/types/domain.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FIXED_NOW = Date.parse("2026-12-24T12:00:00.000Z");

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeCompany(overrides: Partial<Company> & { id: string; domain: string; name: string }): Company {
  return {
    websiteUrl: `https://${overrides.domain}`,
    techStack: ["TypeScript", "Rust"],
    socialLinks: {},
    discoverySource: "seed",
    usRegion: "midwest",
    isMidwest: true,
    createdAt: FIXED_NOW - 30 * DAY_MS,
    updatedAt: FIXED_NOW - DAY_MS,
    ...overrides,
  };
}

function makeJob(overrides: Partial<Job> & { id: string; companyId: string }): Job {
  return {
    careerPageId: `page_${overrides.companyId}`,
    title: "Senior Backend Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: true,
    remoteScope: "worldwide",
    salaryMin: 150_000,
    salaryMax: 190_000,
    salaryCurrency: "USD",
    skills: ["TypeScript", "Rust", "SQLite", "Cloudflare"],
    descriptionSummary:
      "Design and scale distributed backend APIs, resilient storage pipelines, and low-latency edge analytics directly with the founding engineering team.",
    applyType: "url",
    applyTarget: `https://example-${overrides.companyId}.io/jobs/${overrides.id}`,
    status: "open",
    contentHash: `hash_${overrides.id}`,
    firstSeenAt: FIXED_NOW - 2 * DAY_MS,
    lastSeenAt: FIXED_NOW - DAY_MS,
    usRegion: "midwest",
    isMidwest: true,
    linkStatus: "ok",
    ...overrides,
  };
}

function buildRuntimeToken(): string {
  return ["orp", "test", "digest", String(FIXED_NOW)].join("_");
}

describe("Weekly Digest (Issue #38)", () => {
  it("clamps window days (1..30) and limit (5..15)", () => {
    expect(clampDigestDays(undefined)).toBe(7);
    expect(clampDigestDays(0)).toBe(1);
    expect(clampDigestDays(-5)).toBe(1);
    expect(clampDigestDays(99)).toBe(30);
    expect(clampDigestDays(14)).toBe(14);

    expect(clampDigestLimit(undefined)).toBe(10);
    expect(clampDigestLimit(1)).toBe(5);
    expect(clampDigestLimit(42)).toBe(15);
    expect(clampDigestLimit(8)).toBe(8);
  });

  it("produces deterministic output regardless of input ordering", async () => {
    const c1 = makeCompany({ id: "c1", domain: "northstar.example", name: "Northstar Labs" });
    const c2 = makeCompany({ id: "c2", domain: "prairie.example", name: "Prairie Compute", usRegion: "remote", isMidwest: false });
    const companiesMap = new Map([
      [c1.id, c1],
      [c2.id, c2],
    ]);

    const j1 = makeJob({ id: "j_alpha", companyId: "c1", title: "Staff Systems Engineer", firstSeenAt: FIXED_NOW - DAY_MS });
    const j2 = makeJob({ id: "j_beta", companyId: "c2", title: "Platform Engineer", firstSeenAt: FIXED_NOW - DAY_MS, salaryMin: 160_000, salaryMax: 200_000 });
    const j3 = makeJob({ id: "j_gamma", companyId: "c1", title: "Backend Engineer", firstSeenAt: FIXED_NOW - 3 * DAY_MS });

    const r1 = await buildWeeklyDigest({
      jobs: [j1, j2, j3],
      companiesMap,
      curatedListCounts: { "worldwide-remote": 12, "midwest-gems": 7 },
      nowMs: FIXED_NOW,
      days: 7,
      limit: 10,
    });
    const r2 = await buildWeeklyDigest({
      jobs: [j3, j1, j2],
      companiesMap,
      curatedListCounts: { "midwest-gems": 7, "worldwide-remote": 12 },
      nowMs: FIXED_NOW,
      days: 7,
      limit: 10,
    });

    expect(r1).toEqual(r2);
    expect(r1.generatedAt).toBe("2026-12-24T12:00:00.000Z");
    expect(r1.totalQualified).toBe(3);
    expect(r1.selectedCount).toBe(3);
  });

  it("caps highlighted roles per company at <= 2", async () => {
    const c1 = makeCompany({ id: "c_big", domain: "acme-startup.example", name: "Acme Startup" });
    const c2 = makeCompany({ id: "c_other", domain: "other.example", name: "Other Studio" });
    const companiesMap = new Map([
      [c1.id, c1],
      [c2.id, c2],
    ]);

    const jobs = [
      makeJob({ id: "j1", companyId: "c_big", title: "Role One Engineer", salaryMin: 190_000, salaryMax: 220_000 }),
      makeJob({ id: "j2", companyId: "c_big", title: "Role Two Engineer", salaryMin: 185_000, salaryMax: 215_000 }),
      makeJob({ id: "j3", companyId: "c_big", title: "Role Three Engineer", salaryMin: 180_000, salaryMax: 210_000 }),
      makeJob({ id: "j4", companyId: "c_big", title: "Role Four Engineer", salaryMin: 175_000, salaryMax: 205_000 }),
      makeJob({ id: "j5", companyId: "c_other", title: "Rust Systems Engineer", salaryMin: 160_000, salaryMax: 195_000 }),
    ];

    const digest = await buildWeeklyDigest({
      jobs,
      companiesMap,
      nowMs: FIXED_NOW,
      days: 7,
      limit: 10,
    });

    const fromBig = digest.highlights.filter((h) => h.companyId === "c_big");
    expect(fromBig.length).toBeLessThanOrEqual(MAX_ROLES_PER_COMPANY);
    expect(fromBig.length).toBe(2);
    expect(digest.highlights.some((h) => h.companyId === "c_other")).toBe(true);
    expect(digest.totalQualified).toBe(5);
    expect(digest.selectedCount).toBe(3);
  });

  it("excludes closed, invalid/dead/broken links, out-of-window, aggregators, and failed-quality spam jobs", async () => {
    const goodCompany = makeCompany({ id: "c_good", domain: "goodlabs.example", name: "GoodLabs" });
    const aggCompany = makeCompany({ id: "c_agg", domain: "indeed.com", name: "Indeed" });
    const companiesMap = new Map([
      [goodCompany.id, goodCompany],
      [aggCompany.id, aggCompany],
    ]);

    const jobs = [
      makeJob({ id: "valid_open", companyId: "c_good", title: "Backend Engineer" }),
      makeJob({ id: "closed_job", companyId: "c_good", title: "Closed Role", status: "closed" }),
      makeJob({ id: "bad_invalid", companyId: "c_good", title: "Invalid Link Role", linkStatus: "invalid" }),
      makeJob({ id: "bad_dead", companyId: "c_good", title: "Dead Link Role", linkStatus: "dead" }),
      makeJob({ id: "bad_broken", companyId: "c_good", title: "Broken Link Role", linkStatus: "broken" }),
      makeJob({ id: "too_old", companyId: "c_good", title: "Old Role", firstSeenAt: FIXED_NOW - 10 * DAY_MS }),
      makeJob({ id: "stale_seen", companyId: "c_good", title: "Stale Seen Role", firstSeenAt: FIXED_NOW - 2 * DAY_MS, lastSeenAt: FIXED_NOW - 20 * DAY_MS }),
      makeJob({ id: "agg_job", companyId: "c_agg", title: "Aggregator Engineer", applyTarget: "https://www.indeed.com/viewjob?jk=123" }),
      makeJob({
        id: "spam_job",
        companyId: "c_good",
        title: "Make money fast guaranteed income",
        descriptionSummary: "Work from home no experience earn $5000 per week via whatsapp only!",
      }),
    ];

    const digest = await buildWeeklyDigest({
      jobs,
      companiesMap,
      nowMs: FIXED_NOW,
      days: 7,
      limit: 10,
    });

    expect(digest.highlights.map((h) => h.id)).toEqual(["valid_open"]);
    expect(digest.totalQualified).toBe(1);
  });

  it("handles empty windows gracefully without throwing or fabricating entries", async () => {
    const oldJob = makeJob({
      id: "old_only",
      companyId: "c_old",
      firstSeenAt: FIXED_NOW - 45 * DAY_MS,
      lastSeenAt: FIXED_NOW - 45 * DAY_MS,
    });
    const digest = await buildWeeklyDigest({
      jobs: [oldJob],
      nowMs: FIXED_NOW,
      days: 7,
    });

    expect(digest.windowDays).toBe(7);
    expect(digest.totalQualified).toBe(0);
    expect(digest.selectedCount).toBe(0);
    expect(digest.highlights).toEqual([]);
    expect(digest.linkedinMarkdown).toContain("No new verified openings");
    expect(digest.telegramHtml).toContain("No new verified openings");
    expect(digest.telegramMarkdown).toContain("No new verified openings");
    expect(digest.hiringInsight.summaryLine).toContain("No new verified openings");
  });

  it("strictly HTML-escapes <script>&\"' payloads in telegramHtml and omits personal emails", async () => {
    expect(escapeTelegramHtml(`<script>alert("x")</script>&'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;"
    );

    const maliciousCompany = makeCompany({
      id: "c_xss",
      domain: "xss-test.example",
      name: `Acme <script>alert("co")</script> & 'Co'`,
    });
    const emailCompany = makeCompany({
      id: "c_email",
      domain: "email-test.example",
      name: "EmailTest Corp",
    });
    const companiesMap = new Map([
      [maliciousCompany.id, maliciousCompany],
      [emailCompany.id, emailCompany],
    ]);

    const xssJob = makeJob({
      id: "j_xss",
      companyId: "c_xss",
      title: `Engineer <img src=x onerror="alert(1)"> & 'Lead'`,
      location: `Chicago <script> & "IL" 'US'`,
      applyType: "url",
      applyTarget: `https://xss-test.example/jobs/1?a=1&b=2&utm_source=tracker`,
      descriptionSummary: "Contact alice.private@example.com or 312-555-0199 for details on building TypeScript and Rust services at scale.",
    });

    const personalEmailJob = makeJob({
      id: "j_personal_email",
      companyId: "c_email",
      title: "Platform Engineer",
      applyType: "email",
      applyTarget: "bob.founder@personaldomain.example",
    });

    const roleEmailJob = makeJob({
      id: "j_role_email",
      companyId: "c_email",
      title: "Systems Engineer",
      applyType: "email",
      applyTarget: "careers@xss-test.example",
    });

    const digest = await buildWeeklyDigest({
      jobs: [xssJob, personalEmailJob, roleEmailJob],
      companiesMap,
      nowMs: FIXED_NOW,
      days: 7,
      limit: 10,
    });

    expect(digest.telegramHtml).not.toContain("<script>");
    expect(digest.telegramHtml).not.toContain("<img ");
    expect(digest.telegramHtml).toContain("&lt;script&gt;");
    expect(digest.telegramHtml).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(digest.telegramHtml).toContain("&#39;");
    expect(digest.telegramHtml).toContain("&amp;b=2");
    expect(digest.telegramHtml).not.toContain("utm_source");
    expect(digest.telegramHtml).not.toContain("alice.private@example.com");
    expect(digest.telegramHtml).not.toContain("bob.founder@personaldomain.example");
    expect(digest.linkedinMarkdown).not.toContain("bob.founder@personaldomain.example");

    const personalHighlight = digest.highlights.find((h) => h.id === "j_personal_email");
    const roleHighlight = digest.highlights.find((h) => h.id === "j_role_email");
    expect(personalHighlight).toBeDefined();
    expect(personalHighlight?.applyTarget).toBeNull();
    expect(roleHighlight).toBeDefined();
    expect(roleHighlight?.applyTarget).toBe("careers@xss-test.example");
  });

  it("includes rul-sqlite analytics insights when provided", async () => {
    const company = makeCompany({ id: "c_ana", domain: "analytics-co.example", name: "AnalyticsCo" });
    const job = makeJob({ id: "j_ana", companyId: "c_ana", salaryMin: 180_000, salaryMax: 220_000 });
    const reranker = new JdRerankerService();
    const report = reranker.generateRealtimeReport([job], new Map([[company.id, company]]));

    const digest = await buildWeeklyDigest({
      jobs: [job],
      companiesMap: new Map([[company.id, company]]),
      analytics: report.analytics,
      nowMs: FIXED_NOW,
      days: 7,
    });

    expect(digest.hiringInsight.analyticsEngine).toContain("rul-sqlite-wasm");
    expect(digest.hiringInsight.disclosedSalaryCount).toBe(1);
    expect(digest.hiringInsight.averageDisclosedSalaryUsd).toBe(200_000);
  });
});

describe("MCP generate_weekly_digest tool", () => {
  let db: InMemoryD1Database;
  let userToken: string;

  beforeEach(async () => {
    db = new InMemoryD1Database();
    userToken = buildRuntimeToken();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const userRepo = new UserRepository(db);
    const now = Date.now();

    await userRepo.upsert({
      id: "user_digest_test",
      telegramId: "999888777",
      firstName: "Tester",
      username: "tester",
      apiToken: userToken,
      createdAt: now,
      updatedAt: now,
    });

    await companyRepo.upsert({
      id: "comp_mcp_1",
      domain: "digestlabs.example",
      name: "DigestLabs",
      websiteUrl: "https://digestlabs.example",
      techStack: ["TypeScript", "Rust", "SQLite"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: true,
      usRegion: "midwest",
      createdAt: now,
      updatedAt: now,
    });

    await jobRepo.upsert({
      id: "job_mcp_digest_1",
      companyId: "comp_mcp_1",
      careerPageId: "page_mcp_1",
      title: "Staff Platform Engineer",
      descriptionSummary:
        "Own global remote developer tooling, distributed SQLite analytics, and edge runtime infrastructure.",
      skills: ["Rust", "TypeScript", "SQLite"],
      seniorityLevel: "lead",
      techCategory: "devops_cloud",
      isTechRole: true,
      employmentType: "full-time",
      location: "Worldwide",
      isRemote: true,
      remoteScope: "worldwide",
      salaryMin: 185_000,
      salaryMax: 225_000,
      salaryCurrency: "USD",
      applyType: "url",
      applyTarget: "https://digestlabs.example/jobs/platform",
      firstSeenAt: now - 3_600_000,
      lastSeenAt: now,
      status: "open",
      contentHash: "hash_mcp_digest_1",
      usRegion: "midwest",
      isMidwest: true,
    });
  });

  it("is declared as public read-only with readOnlyHint: true", () => {
    expect(PUBLIC_READ_ONLY_MCP_TOOLS.has("generate_weekly_digest")).toBe(true);
    expect(READ_ONLY_MCP_TOOLS.has("generate_weekly_digest")).toBe(true);
    const handler = new McpServerHandler(new JobRepository(db), new CompanyRepository(db));
    const tool = handler.getToolDefinitions().find((t) => t.name === "generate_weekly_digest");
    expect(tool).toBeDefined();
    expect(tool?.annotations?.readOnlyHint).toBe(true);
  });

  it("works anonymously without login and returns LinkedIn, Telegram, and rul-sqlite insight", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "generate_weekly_digest",
            arguments: { days: 7, limit: 5, remote_scope: "worldwide" },
          },
        }),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-MCP-Auth-Mode")).toBe("anonymous");
    const body = (await res.json()) as {
      error?: unknown;
      result?: { structuredContent?: Record<string, unknown> };
    };
    expect(body.error).toBeUndefined();
    const data = body.result?.structuredContent;
    expect(data?.["windowDays"]).toBe(7);
    expect(data?.["selectedCount"]).toBe(1);
    expect(String(data?.["linkedinMarkdown"])).toContain("Staff Platform Engineer");
    expect(String(data?.["telegramHtml"])).toContain("<b>Staff Platform Engineer</b>");
    const insight = data?.["hiringInsight"] as { analyticsEngine?: string } | undefined;
    expect(insight?.analyticsEngine).toContain("rul-sqlite-wasm");
  });

  it("works when authenticated with a Bearer token", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "generate_weekly_digest",
            arguments: { days: 14, limit: 10 },
          },
        }),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-MCP-Auth-Mode")).toBe("authenticated");
    const body = (await res.json()) as {
      error?: unknown;
      result?: { structuredContent?: Record<string, unknown> };
    };
    expect(body.error).toBeUndefined();
    expect(body.result?.structuredContent?.["windowDays"]).toBe(14);
    expect(body.result?.structuredContent?.["selectedCount"]).toBe(1);
  });

  it("exposes admin-authenticated GET /api/admin/community/weekly-digest and POST /api/admin/sync/public-data", async () => {
    const adminSecret = ["test", "admin", "secret", "digest", "0123456789abcdef"].join("-");
    const env = tgEnv({ DB: db, ADMIN_TOKEN: adminSecret });

    const anonDigest = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/community/weekly-digest?days=7"),
      env,
      mockCtx
    );
    expect(anonDigest.status).toBe(401);

    const adminDigest = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/community/weekly-digest?days=7&limit=5", {
        headers: { "x-admin-token": adminSecret },
      }),
      env,
      mockCtx
    );
    expect(adminDigest.status).toBe(200);
    const digestBody = (await adminDigest.json()) as { windowDays: number; selectedCount: number };
    expect(digestBody.windowDays).toBe(7);
    expect(digestBody.selectedCount).toBe(1);

    const anonSync = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/sync/public-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companies: [], jobs: [], dryRun: true }),
      }),
      env,
      mockCtx
    );
    expect(anonSync.status).toBe(401);

    const dryRunSync = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/sync/public-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-token": adminSecret },
        body: JSON.stringify({ companies: [], jobs: [], dryRun: true }),
      }),
      env,
      mockCtx
    );
    expect(dryRunSync.status).toBe(200);

    const asyncSync = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/sync/public-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-token": adminSecret },
        body: JSON.stringify({ companies: [], jobs: [] }),
      }),
      env,
      mockCtx
    );
    expect(asyncSync.status).toBe(202);
  });
});
