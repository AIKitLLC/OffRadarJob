import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../src/index.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import { loadOfflineDataset } from "../src/mcp/offline-dataset.js";
import { createOfflineMcpRuntime } from "../src/mcp/offline-stdio.js";
import { RUL_SQLITE_ENGINE_HEADER } from "../src/analytics/rul-sqlite-runtime.js";
import { renderDashboardHtml } from "../src/ui/dashboard.js";

const NOW = 1_750_000_000_000;
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "offradar-public-data-runtime-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function seedTestDb() {
  const db = new InMemoryD1Database();
  const companyRepo = new CompanyRepository(db);
  const jobRepo = new JobRepository(db);

  await companyRepo.upsert({
    id: "comp_ww_1",
    domain: "asyncforge.io",
    name: "AsyncForge",
    description: "Distributed engineering studio. Contact hr@asyncforge.io for info.",
    websiteUrl: "https://asyncforge.io/?utm_source=test&gclid=abc123",
    contactEmail: "secret-founder@asyncforge.io",
    techStack: ["Rust", "TypeScript"],
    socialLinks: {},
    locationHint: "Remote (Global)",
    discoverySource: "manual",
    isMidwest: false,
    usRegion: "remote",
    companyTier: "remote_global",
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
  });

  await companyRepo.upsert({
    id: "comp_mw_1",
    domain: "lakefront.dev",
    name: "Lakefront Dev",
    description: "Chicago software boutique.",
    websiteUrl: "https://lakefront.dev",
    contactEmail: "private@lakefront.dev",
    techStack: ["Go", "PostgreSQL"],
    socialLinks: {},
    locationHint: "Chicago, IL",
    discoverySource: "manual",
    isMidwest: true,
    usRegion: "midwest",
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
  });

  await jobRepo.upsert({
    id: "job_ww_1",
    companyId: "comp_ww_1",
    careerPageId: "page_ww_1",
    title: "Staff Rust Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Worldwide — Async First",
    isRemote: true,
    remoteScope: "worldwide",
    isAsyncFriendly: true,
    usRegion: "remote",
    skills: ["Rust", "SQLite"],
    descriptionSummary: "Build edge systems. Questions: recruiter@asyncforge.io",
    rawContent: "INTERNAL FULL JD DO NOT EXPORT",
    applyType: "url",
    applyTarget: "https://asyncforge.io/careers/rust?utm_medium=feed&fbclid=xyz987",
    status: "open",
    contentHash: "hash_ww_1",
    firstSeenAt: NOW - 3_600_000,
    lastSeenAt: NOW,
    postedAt: NOW - 7_200_000,
  });

  await jobRepo.upsert({
    id: "job_mw_1",
    companyId: "comp_mw_1",
    careerPageId: "page_mw_1",
    title: "Backend Go Engineer",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: false,
    remoteScope: "onsite",
    isMidwest: true,
    usRegion: "midwest",
    skills: ["Go", "PostgreSQL"],
    descriptionSummary: "Core API platform engineering.",
    rawContent: "INTERNAL GO JD",
    applyType: "email",
    applyTarget: "mailto:jobs@lakefront.dev",
    status: "open",
    contentHash: "hash_mw_1",
    firstSeenAt: NOW - 1_800_000,
    lastSeenAt: NOW,
  });

  return db;
}

describe("Public Open Data runtime integration", () => {
  it("serves /api/public-data/manifest with schema, license, counts, contribution URLs, and engine header", async () => {
    const db = await seedTestDb();
    const res = await worker.fetch(
      new Request("http://localhost/api/public-data/manifest"),
      { DB: db } as any,
      {} as any
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Public-Data-Format")).toBe("offradar-open-data/v1");
    expect(res.headers.get("X-Analytics-Engine")).toBe(RUL_SQLITE_ENGINE_HEADER);
    expect(res.headers.get("Cache-Control")).toContain("public, max-age=300");

    const data = (await res.json()) as Record<string, any>;
    expect(data.schemaVersion).toBe(1);
    expect(data.format).toBe("offradar-open-data/v1");
    expect(data.license).toBe("MIT / CC0-1.0 / Open Permissive");
    expect(data.githubRepository).toBe("https://github.com/AIKitLLC/OffRadarJob");
    expect(data.counts.companies).toBe(2);
    expect(data.counts.openJobs).toBe(2);
    expect(data.endpoints.jobsNdjson).toBe("http://localhost/api/public-data/jobs.ndjson");
    expect(data.endpoints.companiesNdjson).toBe("http://localhost/api/public-data/companies.ndjson");
    expect(data.contributionUrls.submitJob).toContain("submit-job.yml");
    expect(data.contributionUrls.submitCompany).toContain("submit-company.yml");
    expect(data.contributionUrls.submitGithubSource).toContain("submit-github-source.yml");
    expect(data.engine).toBe(RUL_SQLITE_ENGINE_HEADER);
    expect(typeof data.generatedAt).toBe("string");
  });

  it("serves /api/public-data/jobs.ndjson with valid NDJSON lines, filters, no PII, and no tracking params", async () => {
    const db = await seedTestDb();
    const allRes = await worker.fetch(
      new Request("http://localhost/api/public-data/jobs.ndjson?limit=999"),
      { DB: db } as any,
      {} as any
    );
    expect(allRes.status).toBe(200);
    expect(allRes.headers.get("Content-Type")).toContain("application/x-ndjson");
    expect(allRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(allRes.headers.get("X-Public-Data-Format")).toBe("offradar-jobs-ndjson/v1");
    expect(allRes.headers.get("X-Analytics-Engine")).toBe(RUL_SQLITE_ENGINE_HEADER);

    const text = await allRes.text();
    expect(text).not.toContain("recruiter@asyncforge.io");
    expect(text).not.toContain("jobs@lakefront.dev");
    expect(text).not.toContain("utm_medium");
    expect(text).not.toContain("fbclid");
    expect(text).not.toContain("INTERNAL FULL JD");

    const rows = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, any>);
    expect(rows).toHaveLength(2);
    const rust = rows.find((r) => r.id === "job_ww_1")!;
    expect(rust.companyDomain).toBe("asyncforge.io");
    expect(rust.applyTarget).toBe("https://asyncforge.io/careers/rust");
    expect(rust.summary).toContain("[redacted]");
    expect(rust.status).toBe("open");
    expect(typeof rust.verifiedAt).toBe("string");
    expect(typeof rust.postedAt).toBe("string");
    expect(rust.rawContent).toBeUndefined();

    const go = rows.find((r) => r.id === "job_mw_1")!;
    expect(go.applyTarget).toBeNull();

    // Filter by remote_scope
    const wwRes = await worker.fetch(
      new Request("http://localhost/api/public-data/jobs.ndjson?remote_scope=worldwide&limit=10"),
      { DB: db } as any,
      {} as any
    );
    const wwRows = (await wwRes.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, any>);
    expect(wwRows).toHaveLength(1);
    expect(wwRows[0]?.id).toBe("job_ww_1");

    // Reject invalid remote_scope / region
    const badScope = await worker.fetch(
      new Request("http://localhost/api/public-data/jobs.ndjson?remote_scope=invalid_scope"),
      { DB: db } as any,
      {} as any
    );
    expect(badScope.status).toBe(400);
    const badRegion = await worker.fetch(
      new Request("http://localhost/api/public-data/jobs.ndjson?region=antarctica"),
      { DB: db } as any,
      {} as any
    );
    expect(badRegion.status).toBe(400);
  });

  it("serves /api/public-data/companies.ndjson stripping contactEmail, tracking params, and supporting region filter", async () => {
    const db = await seedTestDb();
    const res = await worker.fetch(
      new Request("http://localhost/api/public-data/companies.ndjson"),
      { DB: db } as any,
      {} as any
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/x-ndjson");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(res.headers.get("X-Public-Data-Format")).toBe("offradar-companies-ndjson/v1");

    const text = await res.text();
    expect(text).not.toContain("contactEmail");
    expect(text).not.toContain("secret-founder@asyncforge.io");
    expect(text).not.toContain("private@lakefront.dev");
    expect(text).not.toContain("hr@asyncforge.io");
    expect(text).not.toContain("utm_source");
    expect(text).not.toContain("gclid");

    const rows = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, any>);
    expect(rows).toHaveLength(2);
    const asyncCo = rows.find((r) => r.id === "comp_ww_1")!;
    expect(asyncCo.websiteUrl).toBe("https://asyncforge.io/");
    expect(asyncCo.remoteFriendly).toBe(true);
    expect(asyncCo.description).toContain("[redacted]");

    const remoteRes = await worker.fetch(
      new Request("http://localhost/api/public-data/companies.ndjson?region=remote&limit=5"),
      { DB: db } as any,
      {} as any
    );
    const remoteRows = (await remoteRes.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, any>);
    expect(remoteRows).toHaveLength(1);
    expect(remoteRows[0]?.id).toBe("comp_ww_1");
  });

  it("auto-loads published NDJSON and contribution JSONs into OfflineDataset + rul-sqlite-wasm/0.3.0", async () => {
    const dataDir = makeTempDir();
    mkdirSync(join(dataDir, "published"), { recursive: true });
    mkdirSync(join(dataDir, "contributions", "companies"), { recursive: true });
    mkdirSync(join(dataDir, "contributions", "jobs"), { recursive: true });

    writeFileSync(
      join(dataDir, "published", "companies.ndjson"),
      JSON.stringify({
        id: "pub_co_1",
        name: "OpenScale",
        domain: "openscale.example",
        websiteUrl: "https://openscale.example",
        careersUrl: "https://openscale.example/careers",
        description: "Open-source distributed database company.",
        locationHint: "Worldwide",
        techStack: ["Rust", "SQLite"],
        headcountEstimate: "11-50",
        usRegion: "remote",
        remoteFriendly: true,
        sourceId: "remoteintech",
        sourceRepo: "remoteintech/remote-jobs",
        sourceUrl: "https://github.com/remoteintech/remote-jobs",
        license: "MIT",
        attribution: "remoteintech/remote-jobs",
        contributor: null,
        verifiedAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      }) + "\n"
    );

    writeFileSync(
      join(dataDir, "published", "jobs.ndjson"),
      [
        JSON.stringify({
          id: "pub_job_1",
          companyName: "OpenScale",
          companyDomain: "openscale.example",
          title: "Senior Storage Engineer",
          location: "Worldwide",
          isRemote: true,
          remoteScope: "worldwide",
          employmentType: "full-time",
          seniorityLevel: "senior",
          techCategory: "backend_systems",
          isTechRole: true,
          isAsyncFriendly: true,
          usRegion: "remote",
          applyType: "url",
          applyTarget: "https://openscale.example/jobs/storage",
          summary: "Work on columnar WASM storage.",
          skills: ["Rust", "WASM"],
          salaryMin: 170000,
          salaryMax: 210000,
          salaryCurrency: "USD",
          postedAt: "2026-12-19T00:00:00.000Z",
          sourceId: "remoteintech",
          sourceRepo: "remoteintech/remote-jobs",
          sourceUrl: "https://openscale.example/jobs/storage",
          license: "MIT",
          attribution: "remoteintech/remote-jobs",
          contributor: null,
          verifiedAt: "2026-12-20T00:00:00.000Z",
          status: "open",
        }),
        JSON.stringify({
          id: "pub_job_closed",
          companyName: "OpenScale",
          companyDomain: "openscale.example",
          title: "Closed Role",
          location: "Worldwide",
          isRemote: true,
          remoteScope: "worldwide",
          employmentType: "full-time",
          applyTarget: "https://openscale.example/jobs/closed",
          status: "closed",
        }),
      ].join("\n") + "\n"
    );

    writeFileSync(
      join(dataDir, "contributions", "companies", "contrib-co.json"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "company",
        name: "ContribLabs",
        websiteUrl: "https://contriblabs.example",
        careersUrl: "https://contriblabs.example/careers",
        locationHint: "Chicago, IL",
        remoteFriendly: true,
        description: "Community-submitted Midwest engineering team.",
        techStack: ["TypeScript"],
        headcountEstimate: "1-10",
        license: "CC0-1.0",
        contributor: "octocat",
        submittedAt: "2026-12-21T00:00:00.000Z",
        issueNumber: 42,
      })
    );

    writeFileSync(
      join(dataDir, "contributions", "jobs", "contrib-job.json"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "job",
        companyName: "ContribLabs",
        companyWebsite: "https://contriblabs.example",
        title: "Fullstack TypeScript Engineer",
        location: "Remote - US",
        remoteScope: "us_only",
        employmentType: "contract",
        seniorityLevel: "mid",
        techCategory: "fullstack",
        applyUrl: "https://contriblabs.example/jobs/ts",
        summary: "Build developer tooling in TypeScript.",
        skills: ["TypeScript", "Cloudflare Workers"],
        license: "CC0-1.0",
        contributor: "octocat",
        submittedAt: "2026-12-21T00:00:00.000Z",
        issueNumber: 43,
      })
    );

    const runtime = await createOfflineMcpRuntime({
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      includePublishedData: true,
      publishedDataDir: dataDir,
    });

    expect(runtime.dataset.stats.publishedCompaniesLoaded).toBe(1);
    expect(runtime.dataset.stats.publishedJobsLoaded).toBe(1);
    expect(runtime.dataset.stats.contributionsLoaded).toBe(2);
    expect(runtime.dataset.stats.companiesLoaded).toBe(2);
    expect(runtime.dataset.stats.jobsLoaded).toBe(2);
    expect(runtime.dataset.stats.rulSqliteReady).toBe(true);
    expect(runtime.dataset.stats.engine).toBe(RUL_SQLITE_ENGINE_HEADER);

    const analyticsRes = JSON.parse(
      (await runtime.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "query_market_analytics", arguments: {} },
        })
      ))!
    ) as {
      result: {
        structuredContent: {
          telemetry: { engine: string; version: string; rowCount: number };
        };
      };
    };
    expect(analyticsRes.result.structuredContent.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(analyticsRes.result.structuredContent.telemetry.version).toBe("0.3.0");
    expect(analyticsRes.result.structuredContent.telemetry.rowCount).toBe(2);

    // Gracefully skips when dir does not exist
    const missing = await loadOfflineDataset({
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      publishedDataDir: join(dataDir, "does-not-exist"),
    });
    expect(missing.stats.publishedCompaniesLoaded).toBe(0);
    expect(missing.stats.publishedJobsLoaded).toBe(0);
    expect(missing.stats.contributionsLoaded).toBe(0);

    // Honors includePublishedData: false
    const disabled = await loadOfflineDataset({
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      includePublishedData: false,
      publishedDataDir: dataDir,
    });
    expect(disabled.stats.publishedCompaniesLoaded).toBe(0);
    expect(disabled.stats.publishedJobsLoaded).toBe(0);
    expect(disabled.stats.contributionsLoaded).toBe(0);
  });

  it("documents Open Data and GitHub contributions across AX endpoints and dashboard SSR", async () => {
    const db = await seedTestDb();
    const llms = await (await worker.fetch(new Request("http://localhost/llms.txt"), { DB: db } as any, {} as any)).text();
    const llmsFull = await (await worker.fetch(new Request("http://localhost/llms-full.txt"), { DB: db } as any, {} as any)).text();
    const openapi = await (await worker.fetch(new Request("http://localhost/openapi.json"), { DB: db } as any, {} as any)).json() as { paths: Record<string, unknown> };
    const agents = await (await worker.fetch(new Request("http://localhost/agents.html"), { DB: db } as any, {} as any)).text();

    for (const doc of [llms, llmsFull, agents]) {
      expect(doc).toContain("/api/public-data/manifest");
      expect(doc).toContain("/api/public-data/jobs.ndjson");
      expect(doc).toContain("/api/public-data/companies.ndjson");
      expect(doc).toContain("data/published");
      expect(doc).toContain("submit-job.yml");
      expect(doc).toContain("submit-company.yml");
      expect(doc).toContain("submit-github-source.yml");
    }
    expect(openapi.paths["/api/public-data/manifest"]).toBeDefined();
    expect(openapi.paths["/api/public-data/jobs.ndjson"]).toBeDefined();
    expect(openapi.paths["/api/public-data/companies.ndjson"]).toBeDefined();

    const html = renderDashboardHtml(null);
    expect(html).toContain("https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml");
    expect(html).toContain('href="/api/public-data/manifest"');
    expect(html).toContain("https://github.com/AIKitLLC/OffRadarJob/tree/main/data/published");
    expect(html).toContain("Submit a Job");
    expect(html).toContain("Open Data");
    expect(html).not.toMatch(/<a[^>]*href="\/admin"/);
    expect(html).not.toContain("/api/admin/session");
    expect(html).toContain('<div class="stats-grid" id="stats-grid" hidden>');
  });

  it("keeps all owned src/ files free of Vietnamese diacritics", () => {
    const viDiacritics = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
    for (const rel of [
      "src/mcp/offline-dataset.ts",
      "src/index.ts",
      "src/ax/agent-discovery.ts",
      "src/ui/dashboard.ts",
    ]) {
      const content = readFileSync(rel, "utf8").replace(/clich[eé]/gi, "cliche");
      expect(content, `${rel} should not contain Vietnamese diacritics`).not.toMatch(viDiacritics);
    }
  });
});
