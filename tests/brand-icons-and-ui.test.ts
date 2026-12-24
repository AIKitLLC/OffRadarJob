import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  buildBrandIconsCatalogPayload,
  detectAtsBrand,
  matchTechBrand,
  renderCompanyAvatarHtml,
  renderTechBadgeHtml,
  resolveCompanyLogoData,
} from "../src/ui/brand-icons.js";
import { SourceRegistryFileSchema } from "../src/public-data/schemas.js";
import type { Job } from "../src/types/domain.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeJob(overrides: Partial<Job> & { id: string }): Job {
  const now = Date.now();
  return {
    companyId: "comp_icon_1",
    careerPageId: "page_icon_1",
    companyName: "Signal Labs",
    title: "Senior Platform Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Worldwide",
    isRemote: true,
    remoteScope: "worldwide",
    salaryMin: 170_000,
    salaryMax: 210_000,
    salaryCurrency: "USD",
    skills: ["TypeScript", "Rust", "SQLite"],
    descriptionSummary: "Build distributed edge analytics with direct founder collaboration.",
    applyType: "url",
    applyTarget: "https://job-boards.greenhouse.io/signallabs/jobs/4960533101",
    status: "open",
    contentHash: `hash_${overrides.id}`,
    firstSeenAt: now - 86_400_000,
    lastSeenAt: now,
    lastVerifiedAt: now,
    linkStatus: "ok",
    usRegion: "remote",
    isMidwest: false,
    ...overrides,
  };
}

describe("Canonical brand icons & project logos data registry", () => {
  it("covers all 12 source IDs in data/registry/sources.json and stays in sync with project-icons.json", () => {
    const sourcesRaw = JSON.parse(
      readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8")
    );
    const parsedSources = SourceRegistryFileSchema.parse(sourcesRaw);
    expect(parsedSources.sources).toHaveLength(12);

    const catalog = buildBrandIconsCatalogPayload();
    expect(catalog.counts.projects).toBeGreaterThanOrEqual(20);
    expect(catalog.counts.ats).toBeGreaterThanOrEqual(11);
    expect(catalog.counts.tech).toBeGreaterThanOrEqual(20);
    expect(catalog.counts.ui).toBeGreaterThanOrEqual(35);

    const projectIds = new Set(catalog.projects.map((p) => p.id));
    for (const src of parsedSources.sources) {
      expect(src.logoId).toBeTruthy();
      expect(src.accentColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(projectIds.has(src.logoId!)).toBe(true);
    }

    const committed = JSON.parse(
      readFileSync(join(process.cwd(), "data", "registry", "project-icons.json"), "utf8")
    );
    expect(committed.totalIcons).toBe(catalog.totalIcons);
    expect(committed.counts).toEqual(catalog.counts);
  });

  it("detects ATS brand icons accurately including short Greenhouse links and fallback direct", () => {
    expect(detectAtsBrand("https://job-boards.greenhouse.io/acme/jobs/123").id).toBe("greenhouse");
    expect(detectAtsBrand("https://grnh.se/abc123").id).toBe("greenhouse");
    expect(detectAtsBrand("https://jobs.lever.co/acme/123").id).toBe("lever");
    expect(detectAtsBrand("https://jobs.ashbyhq.com/acme/123").id).toBe("ashby");
    expect(detectAtsBrand("https://apply.workable.com/acme/j/123").id).toBe("workable");
    expect(detectAtsBrand("https://acme.teamtailor.com/jobs/123").id).toBe("teamtailor");
    expect(detectAtsBrand("https://www.ycombinator.com/companies/acme/jobs/123").id).toBe("yc");
    expect(detectAtsBrand("https://remotive.com/remote-jobs/123").id).toBe("remotive");
    expect(detectAtsBrand("https://www.arbeitnow.com/jobs/123").id).toBe("arbeitnow");
    expect(detectAtsBrand("https://acme.example/careers/eng").id).toBe("direct");
    expect(detectAtsBrand("not-a-url").id).toBe("direct");
  });

  it("matches tech-stack brand icons across common aliases and returns null for unknown skills", () => {
    expect(matchTechBrand("TypeScript")?.id).toBe("typescript");
    expect(matchTechBrand("ts")?.id).toBe("typescript");
    expect(matchTechBrand("Rust")?.id).toBe("rust");
    expect(matchTechBrand("k8s")?.id).toBe("kubernetes");
    expect(matchTechBrand("PyTorch")?.id).toBe("ai_ml");
    expect(matchTechBrand("rul-sqlite")?.id).toBe("sqlite");
    expect(matchTechBrand("Basket Weaving")).toBeNull();
  });

  it("resolves company logo URLs safely and blocks localhost/IP/javascript inputs", () => {
    const valid = resolveCompanyLogoData("Signal Labs", "https://signallabs.io/careers");
    expect(valid.domain).toBe("signallabs.io");
    expect(valid.monogram).toBe("SL");
    expect(valid.logoUrl).toBe("https://www.google.com/s2/favicons?domain=signallabs.io&sz=64");

    const local = resolveCompanyLogoData("Evil Co", "http://127.0.0.1/admin", "javascript:alert(1)");
    expect(local.domain).toBeNull();
    expect(local.logoUrl).toBeNull();
    expect(local.monogram).toBe("EC");

    const avatarXss = renderCompanyAvatarHtml(`<script>alert("x")</script>`, "https://example.com");
    expect(avatarXss).not.toContain("<script>");
    expect(avatarXss).toContain('onerror="this.remove()"');

    const skillXss = renderTechBadgeHtml(`<img src=x onerror=alert(1)>`);
    expect(skillXss).not.toContain("<img ");
    expect(skillXss).toContain("&lt;img");
  });
});

describe("API endpoints and SSR icon upgrades across OffRadarJob pages", () => {
  it("serves /api/brand-icons and includes brandIconsUrl in /api/public-data/manifest", async () => {
    const db = new InMemoryD1Database();
    const iconsRes = await worker.fetch(new Request("https://jobs.ai-kit.net/api/brand-icons"), tgEnv({ DB: db }), mockCtx);
    expect(iconsRes.status).toBe(200);
    expect(iconsRes.headers.get("Cache-Control")).toContain("max-age=3600");
    const iconsBody = (await iconsRes.json()) as { totalIcons: number; counts: Record<string, number> };
    expect(iconsBody.totalIcons).toBeGreaterThanOrEqual(85);
    expect(iconsBody.counts["projects"]).toBeGreaterThanOrEqual(20);
    expect(iconsBody.counts["ats"]).toBeGreaterThanOrEqual(11);

    const manifestRes = await worker.fetch(new Request("https://jobs.ai-kit.net/api/public-data/manifest"), tgEnv({ DB: db }), mockCtx);
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as { brandIconsUrl?: string; endpoints?: Record<string, string> };
    expect(manifest.brandIconsUrl).toBe("https://jobs.ai-kit.net/api/brand-icons");
    expect(manifest.endpoints?.["brandIcons"]).toBe("https://jobs.ai-kit.net/api/brand-icons");
  });

  it("renders inline aria-hidden SVG micro-icons, ecosystem logos, and ATS/company avatars on /, /lists, /lists/:slug, /agents.html, and /og-image.svg", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();
    await companyRepo.upsert({
      id: "comp_icon_1",
      domain: "signallabs.io",
      name: `Signal <script>alert(1)</script> Labs`,
      websiteUrl: "https://signallabs.io",
      techStack: ["TypeScript", "Rust"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: false,
      usRegion: "remote",
      createdAt: now,
      updatedAt: now,
    });
    await jobRepo.upsert(
      makeJob({
        id: "job_icon_1",
        companyName: `Signal <script>alert(1)</script> Labs`,
      })
    );

    const homeHtml = await (await worker.fetch(new Request("https://jobs.ai-kit.net/"), tgEnv({ DB: db }), mockCtx)).text();
    expect(homeHtml).toContain('aria-hidden="true"');
    expect(homeHtml).toContain("Ecosystem &amp; Open-Data Source Projects");
    expect(homeHtml).toContain("rul-sqlite v0.3.0");
    expect(homeHtml).toContain("Cloudflare Workers");
    expect(homeHtml).toContain("MCP 2026-07-28");
    expect(homeHtml).toContain("ORJ_ICONS");
    expect(homeHtml).toContain("/api/brand-icons");

    const listsHtml = await (await worker.fetch(new Request("https://jobs.ai-kit.net/lists"), tgEnv({ DB: db }), mockCtx)).text();
    expect(listsHtml).toContain("icon-badge");
    expect(listsHtml).toContain('aria-hidden="true"');
    expect(listsHtml).toContain("/api/brand-icons");

    const listDetailHtml = await (await worker.fetch(new Request("https://jobs.ai-kit.net/lists/worldwide-remote"), tgEnv({ DB: db }), mockCtx)).text();
    expect(listDetailHtml).toContain("co-avatar");
    expect(listDetailHtml).toContain("ats-pill");
    expect(listDetailHtml).toContain("Greenhouse");
    expect(listDetailHtml).toContain("skill-chip");
    expect(listDetailHtml).not.toContain("<script>alert(1)</script>");

    const agentsHtml = await (await worker.fetch(new Request("https://jobs.ai-kit.net/agents.html"), tgEnv({ DB: db }), mockCtx)).text();
    expect(agentsHtml).toContain("brand-mark");
    expect(agentsHtml).toContain("project-strip");
    expect(agentsHtml).toContain("/api/brand-icons");
    expect(agentsHtml).toContain('aria-hidden="true"');

    const ogSvg = await (await worker.fetch(new Request("https://jobs.ai-kit.net/og-image.svg"), tgEnv({ DB: db }), mockCtx)).text();
    expect(ogSvg).toContain('width="1200" height="630"');
    expect(ogSvg).toContain('<circle cx="12" cy="12" r="9"/>');
  });
});
