import { describe, it, expect } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import worker from "../src/index.js";
import {
  generateDistributionBatch,
  hasSevereTitleDrift,
  stripJsonI18nStubs,
  verifyApplyUrlsLive,
} from "../src/marketing/distribution-engine.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("Marketing SEO/AEO/AX Cycle #2 bundle", () => {
  it("excludes duplicate query-param URLs and 0-role curated lists from /sitemap.xml", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    await companyRepo.upsert({
      id: "comp_cycle2",
      domain: "cycle2.example",
      name: "CycleTwo Systems",
      websiteUrl: "https://cycle2.example",
      discoverySource: "manual_seed",
      techStack: ["TypeScript"],
      socialLinks: {},
      companyTier: "micro_studio",
      usRegion: "remote",
      isMidwest: false,
      createdAt: now,
      updatedAt: now,
    });
    await jobRepo.upsert({
      id: "job_cycle2_ww",
      companyId: "comp_cycle2",
      careerPageId: "cp_cycle2",
      companyName: "CycleTwo Systems",
      companyWebsite: "https://cycle2.example",
      title: "Senior Distributed Systems Engineer",
      seniorityLevel: "senior",
      techCategory: "backend_systems",
      isTechRole: true,
      employmentType: "full-time",
      location: "Worldwide",
      isRemote: true,
      remoteScope: "worldwide",
      skills: ["Rust", "TypeScript"],
      applyType: "url",
      applyTarget: "https://cycle2.example/jobs/distributed",
      status: "open",
      contentHash: "hash_cycle2_ww",
      firstSeenAt: now - 3600_000,
      lastSeenAt: now,
      lastVerifiedAt: now,
      linkStatus: "ok",
      descriptionSummary: "Build reliable distributed systems with an async-first global engineering team.",
    });

    const env = tgEnv({ DB: db });
    const sitemapRes = await worker.fetch(new Request("https://jobs.ai-kit.net/sitemap.xml"), env, mockCtx);
    expect(sitemapRes.status).toBe(200);
    const xml = await sitemapRes.text();

    // Canonical clean pages present
    expect(xml).toContain("<loc>https://jobs.ai-kit.net/</loc>");
    expect(xml).toContain("<loc>https://jobs.ai-kit.net/lists</loc>");
    expect(xml).toContain("<loc>https://jobs.ai-kit.net/agents.html</loc>");
    expect(xml).toContain("<loc>https://jobs.ai-kit.net/lists/worldwide-remote</loc>");

    // Query-param filter duplicates removed
    expect(xml).not.toContain("/?region=");
    expect(xml).not.toContain("/?remote_scope=");
    expect(xml).not.toContain("/?employment_type=");
    expect(xml).not.toContain("/?seniority=");

    // Empty 0-role list excluded from sitemap and marked noindex,follow
    expect(xml).not.toContain("<loc>https://jobs.ai-kit.net/lists/visa-friendly-smbs</loc>");
    const emptyListHtml = await (
      await worker.fetch(new Request("https://jobs.ai-kit.net/lists/visa-friendly-smbs"), env, mockCtx)
    ).text();
    expect(emptyListHtml).toContain('<meta name="robots" content="noindex,follow">');
    expect(emptyListHtml).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');

    // Non-empty list stays indexable (no noindex meta)
    const activeListHtml = await (
      await worker.fetch(new Request("https://jobs.ai-kit.net/lists/worldwide-remote"), env, mockCtx)
    ).text();
    expect(activeListHtml).not.toContain('content="noindex');
  });

  it("serves /favicon.svg (200) and redirects /favicon.ico (302) without 404", async () => {
    const db = new InMemoryD1Database();
    const env = tgEnv({ DB: db });

    const svgRes = await worker.fetch(new Request("https://jobs.ai-kit.net/favicon.svg"), env, mockCtx);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("Content-Type")).toContain("image/svg+xml");
    const svgBody = await svgRes.text();
    expect(svgBody).toContain("<svg");

    const icoRes = await worker.fetch(new Request("https://jobs.ai-kit.net/favicon.ico"), env, mockCtx);
    expect(icoRes.status).toBe(302);
    expect(icoRes.headers.get("Location")).toBe("/favicon.svg");
  });

  it("updates home H1, favicon, and MCP tool count (26), plus adds SEO/social meta to /agents.html and /llms.txt", async () => {
    const db = new InMemoryD1Database();
    const env = tgEnv({ DB: db });

    const homeHtml = await (
      await worker.fetch(new Request("https://jobs.ai-kit.net/"), env, mockCtx)
    ).text();
    expect(homeHtml).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
    expect(homeHtml).not.toContain("OffRadarJob Gatherer");
    expect(homeHtml).toContain("<h1>OffRadarJob — Direct-Hire &amp; Remote Tech Jobs</h1>");
    expect(homeHtml).toContain("26 MCP 2026-07-28 Tools");
    expect(homeHtml).not.toContain("18 MCP 2026-07-28 Tools");

    const agentsHtml = await (
      await worker.fetch(new Request("https://jobs.ai-kit.net/agents.html"), env, mockCtx)
    ).text();
    expect(agentsHtml).toContain('<link rel="canonical" href="https://jobs.ai-kit.net/agents.html">');
    expect(agentsHtml).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
    expect(agentsHtml).toContain('property="og:image" content="https://jobs.ai-kit.net/og-image.svg"');
    expect(agentsHtml).toContain('name="twitter:card" content="summary_large_image"');
    expect(agentsHtml).toContain('"@type":"TechArticle"');

    const llmsTxt = await (
      await worker.fetch(new Request("https://jobs.ai-kit.net/llms.txt"), env, mockCtx)
    ).text();
    expect(llmsTxt).toContain("https://jobs.ai-kit.net/og-image.svg");
    expect(llmsTxt).toContain("https://jobs.ai-kit.net/favicon.svg");
  });

  it("marks empty LinkedIn cohorts SKIPPED_HONESTLY and avoids i18n JSON tombstone false positives while surfacing title drift", async () => {
    const drafts = generateDistributionBatch({
      worldwideRoles: [],
      midwestRoles: [],
      newGradRoles: [],
      verifiedDateYmd: "2026-12-28",
      offlineCompaniesCount: 1306,
      offlineJobsCount: 1497,
    });
    for (const d of drafts.filter((x) => x.channel === "linkedin")) {
      expect(d.status).toBe("SKIPPED_HONESTLY");
      expect(d.featuredJobIds).toHaveLength(0);
    }
    expect(drafts.find((d) => d.channel === "show_hn")?.body).toContain("1,306 companies and 1,497 jobs");

    expect(stripJsonI18nStubs('{"Page Not Found":"","ok":"Apply"}')).not.toContain("Page Not Found");
    expect(hasSevereTitleDrift("Senior Rust Engineer", "Careers Home | Random Corp")).toBe(true);
    expect(hasSevereTitleDrift("Digital Firmware Engineer Intern", "Job Application for Digital Firmware Engineer Intern at Tactile Medical")).toBe(false);

    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("i18n-json")) {
        return new Response(
          '<html><head><title>Senior Software Engineer at Formlabs</title></head><body><h1>Senior Software Engineer</h1><p>Build 3D printing software systems with our team worldwide. {"Page Not Found":""}</p></body></html>',
          { status: 200 }
        );
      }
      if (url.includes("drifted-title")) {
        return new Response(
          "<html><head><title>Company Home - Acme</title></head><body><p>Welcome to Acme corporate homepage with lots of product news and marketing content.</p></body></html>",
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const results = await verifyApplyUrlsLive(
      [
        {
          id: "formlabs_ok",
          title: "Senior Software Engineer",
          applyTarget: "https://careers.formlabs.com/i18n-json",
        },
        {
          id: "drift_warn",
          title: "Staff Backend Engineer",
          applyTarget: "https://acme.example/drifted-title",
        },
      ],
      { fetchImpl: fakeFetch, nowMs: Date.parse("2026-12-28T23:00:00Z") }
    );

    expect(results.find((r) => r.jobId === "formlabs_ok")?.ok).toBe(true);
    expect(results.find((r) => r.jobId === "formlabs_ok")?.titleDriftWarning).toBeUndefined();
    expect(results.find((r) => r.jobId === "drift_warn")).toMatchObject({
      ok: true,
      titleDriftWarning: true,
    });
  });
});
