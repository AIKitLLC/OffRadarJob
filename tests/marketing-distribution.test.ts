import { describe, it, expect } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  BASELINE_2026_12_04,
  THIRD_PARTY_DISCLAIMER,
  computeQualityScoreboard,
  computeWeightedScore,
  generateDistributionBatch,
  isStrictMidwestTechRole,
  isStrictNewGradTechRole,
  isStrictWorldwideRemoteRole,
  selectCleanOpenRoles,
  verifyApplyUrlsLive,
} from "../src/marketing/distribution-engine.js";
import { renderOgCardSvg } from "../src/ui/og-card.js";
import {
  sanitizeGa4MeasurementId,
  sanitizeGscVerificationToken,
} from "../src/ui/dashboard.js";
import type { Job } from "../src/types/domain.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeJob(overrides: Partial<Job> & { id: string }): Job {
  const now = Date.parse("2026-12-24T12:00:00Z");
  return {
    companyId: "comp_acme",
    careerPageId: "page_acme",
    companyName: "Acme Robotics",
    title: "Senior Systems Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Worldwide",
    isRemote: true,
    remoteScope: "worldwide",
    salaryMin: 160_000,
    salaryMax: 200_000,
    salaryCurrency: "USD",
    skills: ["Rust", "TypeScript", "SQLite"],
    descriptionSummary: "Build distributed edge pipelines with direct founder feedback.",
    applyType: "url",
    applyTarget: `https://job-boards.greenhouse.io/acme/jobs/${overrides.id}`,
    status: "open",
    contentHash: `hash_${overrides.id}`,
    firstSeenAt: now - 3 * 86_400_000,
    lastSeenAt: now - 3_600_000,
    lastVerifiedAt: now - 86_400_000,
    linkStatus: "ok",
    usRegion: "remote",
    isMidwest: false,
    ...overrides,
  };
}

describe("Marketing distribution engine (CLEAN OPEN ROLE v1)", () => {
  const nowMs = Date.parse("2026-12-24T12:00:00Z");

  it("computes quality scoreboard accurately and calculates delta vs Dec 4 baseline", () => {
    const jobs: Job[] = [
      makeJob({ id: "1" }), // clean
      makeJob({ id: "2", companyId: "comp_beta", companyName: "Beta", applyTarget: "https://jobs.lever.co/beta/2" }), // clean
      makeJob({ id: "3", companyId: "comp_acme", title: "Senior Systems Engineer", applyTarget: "https://job-boards.greenhouse.io/acme/jobs/1" }), // dup
      makeJob({ id: "4", companyId: "comp_gamma", title: "Engineering?", applyTarget: "https://gamma.example/jobs/4" }), // non-job
      makeJob({ id: "5", companyId: "comp_delta", applyTarget: "https://delta.example/jobs/5", lastVerifiedAt: nowMs - 20 * 86_400_000 }), // unverified >14d
      makeJob({ id: "6", companyId: "comp_eps", applyTarget: "https://eps.example/jobs/6", linkStatus: "dead" }), // dead
    ];

    const sb = computeQualityScoreboard(jobs, nowMs);
    expect(sb.totalJobs).toBe(6);
    expect(sb.cleanCount).toBe(2);
    expect(sb.cleanPct).toBe(33.3);
    expect(sb.duplicatePct).toBe(16.7);
    expect(sb.nonJobPct).toBe(16.7);
    expect(sb.unverified14dPct).toBe(16.7);
    expect(sb.deadLinkPct).toBe(16.7);
    expect(sb.deltaFromBaseline.cleanPct).toBeCloseTo(33.3 - BASELINE_2026_12_04.cleanPct, 1);
    expect(sb.csvRow).toBe("2026-12-24,33.3,16.7,16.7,16.7,16.7");
  });

  it("filters out aggregators, SSRF URLs, email-protection, duplicates, and respects per-company cap", () => {
    const jobs: Job[] = [
      makeJob({ id: "good1", companyId: "co_a", applyTarget: "https://jobs.ashbyhq.com/coa/1?utm_source=x" }),
      makeJob({ id: "good2_same_co", companyId: "co_a", title: "Staff Backend Engineer", applyTarget: "https://jobs.ashbyhq.com/coa/2" }),
      makeJob({ id: "agg", companyId: "co_b", applyTarget: "https://www.linkedin.com/jobs/view/123" }),
      makeJob({ id: "ssrf", companyId: "co_c", applyTarget: "https://127.0.0.1/jobs/1" }),
      makeJob({ id: "cfmail", companyId: "co_d", applyTarget: "https://cod.example/cdn-cgi/l/email-protection#abc" }),
      makeJob({ id: "closed", companyId: "co_e", status: "closed", applyTarget: "https://jobs.lever.co/coe/1" }),
    ];

    const selected = selectCleanOpenRoles(jobs, nowMs, { maxPerCompany: 1 });
    expect(selected.map((r) => r.id)).toEqual(["good1"]);
    expect(selected[0]?.applyTarget).toBe("https://jobs.ashbyhq.com/coa/1");
  });

  it("verifies live apply URLs with positive and negative controls including SSRF redirect block", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("open-role")) {
        return new Response("<html><body><h1>Senior Engineer</h1><p>Apply now to build distributed systems with our engineering team worldwide.</p></body></html>", { status: 200 });
      }
      if (url.includes("tombstone")) {
        return new Response("<html><body><h1>Sorry, this job is no longer accepting applications for this position.</h1></body></html>", { status: 200 });
      }
      if (url.includes("evil-redir")) {
        return new Response("", { status: 302, headers: { location: "http://127.0.0.1/internal" } });
      }
      if (url.includes("flexport-closed")) {
        return new Response("", { status: 302, headers: { location: "/flexport?error=true" } });
      }
      if (url.includes("title-404")) {
        return new Response("<html><head><title>404 - Page Not Found</title></head><body><p>Welcome to our careers portal with lots of descriptive text here.</p></body></html>", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const results = await verifyApplyUrlsLive(
      [
        { id: "ok", applyTarget: "https://jobs.greenhouse.io/acme/jobs/open-role" },
        { id: "dead", applyTarget: "https://jobs.greenhouse.io/acme/jobs/missing-404" },
        { id: "closed", applyTarget: "https://jobs.greenhouse.io/acme/jobs/tombstone" },
        { id: "ssrf", applyTarget: "https://jobs.greenhouse.io/acme/jobs/evil-redir" },
        { id: "redir_err", applyTarget: "https://job-boards.greenhouse.io/flexport/jobs/flexport-closed" },
        { id: "title_404", applyTarget: "https://jobs.greenhouse.io/acme/jobs/title-404" },
      ],
      { fetchImpl: fakeFetch, nowMs }
    );

    expect(results.find((r) => r.jobId === "ok")?.ok).toBe(true);
    expect(results.find((r) => r.jobId === "dead")).toMatchObject({ ok: false, httpStatus: 404 });
    expect(results.find((r) => r.jobId === "closed")).toMatchObject({ ok: false, reason: "closed_tombstone_detected" });
    expect(results.find((r) => r.jobId === "ssrf")).toMatchObject({ ok: false, reason: "blocked_ssrf_or_policy" });
    expect(results.find((r) => r.jobId === "redir_err")).toMatchObject({ ok: false, reason: "redirect_error_page" });
    expect(results.find((r) => r.jobId === "title_404")).toMatchObject({ ok: false, reason: "closed_tombstone_detected" });
  });

  it("enforces strict Midwest, Worldwide, New Grad predicates, blocks aggregators/test slugs, and deduplicates across drafts", () => {
    const jobs: Job[] = [
      // Midwest noise (mis-tagged usRegion=midwest)
      makeJob({ id: "mw_sf", companyId: "c1", location: "San Francisco, CA", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", title: "Software Engineer" }),
      makeJob({ id: "mw_uk", companyId: "c2", location: "London, UK", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", title: "Backend Engineer" }),
      makeJob({ id: "mw_rest", companyId: "c3", location: "Ann Arbor, MI", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", title: "Restaurant General Manager" }),
      makeJob({ id: "mw_sales", companyId: "c4", location: "Chicago, IL", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", title: "Regional Sales Director" }),
      makeJob({ id: "mw_in_word", companyId: "c5", location: "Remote in Spain", usRegion: "midwest", isMidwest: true, isRemote: true, remoteScope: "emea", title: "Platform Engineer" }),
      // Valid Midwest tech roles
      makeJob({ id: "mw_ok_1", companyId: "c6", location: "Chicago, IL", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", title: "Software Engineer, Backend" }),
      makeJob({ id: "mw_ok_2", companyId: "c7", location: "Columbus, OH", usRegion: "other", isMidwest: false, isRemote: false, remoteScope: "onsite", title: "Embedded Systems Engineer" }),
      // Worldwide noise & blocked hosts/paths
      makeJob({ id: "ww_sf", companyId: "c8", location: "San Francisco, CA", isRemote: true, remoteScope: "worldwide", title: "Infrastructure Engineer" }),
      makeJob({ id: "ww_va", companyId: "c9", location: "Remote (McLean, VA)", isRemote: true, remoteScope: "worldwide", title: "Senior Software Engineer" }),
      makeJob({ id: "ww_agg", companyId: "c10", location: "Remote", isRemote: true, remoteScope: "worldwide", title: "Senior Software Engineer", applyTarget: "https://www.jobpostingtoday.com/application/26511/apply" }),
      makeJob({ id: "ww_test", companyId: "c11", location: "Remote", isRemote: true, remoteScope: "worldwide", title: "Senior AI Engineer", applyTarget: "https://jobs.curriculo.me/testbik" }),
      makeJob({ id: "ww_side", companyId: "c12", location: "Remote", isRemote: true, remoteScope: "worldwide", title: "Software Engineer", applyTarget: "https://posthog.com/side-projects" }),
      makeJob({ id: "ww_ok", companyId: "c13", location: "Remote", isRemote: true, remoteScope: "worldwide", title: "Senior Software Engineer - Distributed Systems", applyTarget: "https://jobs.ashbyhq.com/okco/123" }),
      // New grad noise vs valid
      makeJob({ id: "ng_pm", companyId: "c14", location: "Remote (US)", isRemote: true, remoteScope: "us_only", seniorityLevel: "new_grad", title: "Group Product Manager, Data Platforms" }),
      makeJob({ id: "ng_sr", companyId: "c15", location: "Remote (US)", isRemote: true, remoteScope: "us_only", seniorityLevel: "new_grad", title: "Senior Software Engineer" }),
      makeJob({ id: "ng_ok", companyId: "c16", location: "Boston, MA", isRemote: false, remoteScope: "onsite", seniorityLevel: "new_grad", title: "Entry Level .NET Software Developer", applyTarget: "https://jobs.lever.co/ngco/456" }),
    ];

    const mw = selectCleanOpenRoles(jobs, nowMs, { predicate: isStrictMidwestTechRole });
    expect(mw.map((r) => r.id).sort()).toEqual(["mw_ok_1", "mw_ok_2"]);

    const ww = selectCleanOpenRoles(jobs, nowMs, { predicate: isStrictWorldwideRemoteRole });
    expect(ww.map((r) => r.id)).toEqual(["ww_ok"]);

    const ng = selectCleanOpenRoles(jobs, nowMs, { predicate: isStrictNewGradTechRole });
    expect(ng.map((r) => r.id)).toEqual(["ng_ok"]);

    // Cross-draft exclusion test
    const usedIds = new Set(mw.map((r) => r.id));
    const usedCos = new Set(mw.map((r) => r.companyId));
    const mwOverlap = selectCleanOpenRoles(jobs, nowMs, {
      predicate: isStrictMidwestTechRole,
      excludeJobIds: usedIds,
      excludeCompanyIds: usedCos,
    });
    expect(mwOverlap).toEqual([]);
  });

  it("generates Tony-voice drafts with third-party disclaimer and computes weighted axis scores", () => {
    const ww = selectCleanOpenRoles([makeJob({ id: "w1", companyName: "GlobalCo" })], nowMs);
    const mw = selectCleanOpenRoles([makeJob({ id: "m1", companyName: "ChicagoCo", usRegion: "midwest", isMidwest: true, isRemote: false, remoteScope: "onsite", location: "Chicago, IL" })], nowMs);
    const ng = selectCleanOpenRoles([makeJob({ id: "n1", companyName: "StartCo", seniorityLevel: "new_grad" })], nowMs);

    const drafts = generateDistributionBatch({
      worldwideRoles: ww,
      midwestRoles: mw,
      newGradRoles: ng,
      verifiedDateYmd: "2026-12-24",
    });

    expect(drafts).toHaveLength(5);
    for (const d of drafts.filter((x) => x.channel === "linkedin")) {
      expect(d.body).toContain(THIRD_PARTY_DISCLAIMER);
      expect(d.body).toContain("2026-12-24");
      expect(d.status).toBe("DRAFT_NEEDS_GO");
    }

    const score = computeWeightedScore({
      l1_icp_fit: 5,
      l1_customer_evidence: 5,
      l1_market_intent: 5,
      l2_qualified_acquisition: 5,
      l2_channel_fit: 5,
      l2_differentiation: 5,
      l3_readiness: 5,
      l3_reusability: 5,
      l3_efficiency: 5,
      l4_activation: 5,
      l4_baseline_attribution: 5,
      l5_trust: 5,
    });
    expect(score).toBe(100);
  });
});

describe("SEO/AEO OG cards, SSR ItemList JSON-LD, and opt-in GA4/GSC hooks", () => {
  it("escapes untrusted text in rendered 1200x630 SVG OpenGraph cards", () => {
    const svg = renderOgCardSvg({
      title: `Remote <script>alert("x")</script> & 'Jobs'`,
      subtitle: `Direct ATS links & open data`,
      statsText: `100 roles > 50`,
    });
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
    expect(svg).toContain("&apos;Jobs&apos;");
  });

  it("validates GA4 and Search Console tokens strictly (opt-in only)", () => {
    expect(sanitizeGa4MeasurementId(undefined)).toBeNull();
    expect(sanitizeGa4MeasurementId("G-ABC<script>")).toBeNull();
    expect(sanitizeGa4MeasurementId("G-AB12CD34EF")).toBe("G-AB12CD34EF");
    expect(sanitizeGscVerificationToken(undefined)).toBeNull();
    expect(sanitizeGscVerificationToken("short")).toBeNull();
    expect(sanitizeGscVerificationToken('abc" onclick="evil')).toBeNull();
    expect(sanitizeGscVerificationToken("gsc_verify_token_1234567890")).toBe("gsc_verify_token_1234567890");
  });

  it("serves /og-image.svg, /lists/:slug/og.svg, plain SSR ItemList/ListItem JSON-LD (no nested JobPosting), and renders zero GA4/GSC tags by default", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();
    await companyRepo.upsert({
      id: "comp_og_1",
      domain: "oglabs.example",
      name: "OG Labs",
      websiteUrl: "https://oglabs.example",
      techStack: ["TypeScript"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: true,
      usRegion: "midwest",
      createdAt: now,
      updatedAt: now,
    });
    await jobRepo.upsert(
      makeJob({
        id: "job_og_1",
        companyId: "comp_og_1",
        companyName: "OG Labs",
        applyTarget: "https://job-boards.greenhouse.io/oglabs/jobs/4960533101",
        firstSeenAt: now,
        lastSeenAt: now,
        lastVerifiedAt: now,
      })
    );

    // Default (no GA4 / GSC env)
    const homeDefault = await worker.fetch(new Request("https://jobs.ai-kit.net/"), tgEnv({ DB: db }), mockCtx);
    expect(homeDefault.status).toBe(200);
    const htmlDefault = await homeDefault.text();
    expect(htmlDefault).toContain("https://jobs.ai-kit.net/og-image.svg");
    expect(htmlDefault).toContain('"@type":"ItemList"');
    expect(htmlDefault).toContain('"@type":"ListItem"');
    expect(htmlDefault).not.toContain('"@type":"JobPosting"');
    expect(htmlDefault).not.toContain("'@type': 'JobPosting'");
    expect(htmlDefault).not.toContain("googletagmanager.com");
    expect(htmlDefault).not.toContain("google-site-verification");

    // Opt-in valid GA4 + GSC env
    const homeOptIn = await worker.fetch(
      new Request("https://jobs.ai-kit.net/"),
      tgEnv({
        DB: db,
        GA4_MEASUREMENT_ID: "G-AB12CD34EF",
        GOOGLE_SITE_VERIFICATION: "gsc_verify_token_1234567890",
      }),
      mockCtx
    );
    const htmlOptIn = await homeOptIn.text();
    expect(htmlOptIn).toContain("https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF");
    expect(htmlOptIn).toContain('name="google-site-verification" content="gsc_verify_token_1234567890"');

    // Home SVG card
    const ogRes = await worker.fetch(new Request("https://jobs.ai-kit.net/og-image.svg"), tgEnv({ DB: db }), mockCtx);
    expect(ogRes.status).toBe(200);
    expect(ogRes.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(await ogRes.text()).toContain("OffRadarJob");

    // Curated list SVG card
    const listOgRes = await worker.fetch(new Request("https://jobs.ai-kit.net/lists/worldwide-remote/og.svg"), tgEnv({ DB: db }), mockCtx);
    expect(listOgRes.status).toBe(200);
    expect(listOgRes.headers.get("Content-Type")).toContain("image/svg+xml");
    const listSvg = await listOgRes.text();
    expect(listSvg).toContain("Worldwide Work-From-Anywhere");
    expect(listSvg).toContain("1 open role ·");
  });
});
