import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  CURATED_LIST_SLUGS,
  buildAllCuratedLists,
  buildCuratedList,
} from "../src/community/curated-lists.js";
import {
  buildCuratedListJson,
  escapeXml,
  renderCuratedListRss,
} from "../src/community/list-feed.js";
import {
  escapeHtml,
  renderCuratedListDetailHtml,
  renderCuratedListsIndexHtml,
} from "../src/ui/curated-lists-page.js";
import { renderDashboardHtml } from "../src/ui/dashboard.js";
import type { Company, Job } from "../src/types/domain.js";

const NOW = 1_766_500_000_000;
const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeCompany(id: string, overrides: Partial<Company> = {}): Company {
  return {
    id,
    domain: `${id}.example`,
    name: `Company ${id}`,
    websiteUrl: `https://${id}.example`,
    techStack: ["TypeScript"],
    socialLinks: {},
    discoverySource: "seed",
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    ...overrides,
  };
}

function makeJob(id: string, overrides: Partial<Job> = {}): Job {
  return {
    id,
    companyId: "comp_midwest",
    careerPageId: `page_${id}`,
    title: "Software Engineer",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: false,
    remoteScope: "onsite",
    skills: ["TypeScript", "PostgreSQL", "Cloudflare Workers"],
    descriptionSummary:
      "Build reliable backend services for a small direct-hire engineering team with clear ownership and modern cloud infrastructure.",
    applyType: "url",
    applyTarget: `https://midwestco.example/careers/${id}`,
    status: "open",
    linkStatus: "ok",
    contentHash: `hash_${id}`,
    firstSeenAt: NOW - 86_400_000,
    lastSeenAt: NOW - 3_600_000,
    lastVerifiedAt: NOW - 1_800_000,
    postedAt: NOW - 43_200_000,
    ...overrides,
  };
}

function buildFixture() {
  const companies: Company[] = [
    makeCompany("comp_midwest", {
      domain: "midwestco.example",
      name: "MidwestCo",
      websiteUrl: "https://midwestco.example",
      locationHint: "Chicago, IL",
      isMidwest: true,
      usRegion: "midwest",
      headcountEstimate: "11-50",
    }),
    makeCompany("comp_visa_smb", {
      domain: "visasmbs.example",
      name: "NorthStar Robotics",
      websiteUrl: "https://visasmbs.example",
      locationHint: "Minneapolis, MN",
      isMidwest: true,
      usRegion: "midwest",
      headcountEstimate: "20-80",
    }),
    makeCompany("comp_bigtech", {
      domain: "oracle.com",
      name: "Oracle",
      websiteUrl: "https://oracle.com",
      locationHint: "Austin, TX",
      usRegion: "south",
      headcountEstimate: "10000+",
    }),
    makeCompany("comp_global", {
      domain: "asyncglobal.example",
      name: "AsyncGlobal",
      websiteUrl: "https://asyncglobal.example",
      locationHint: "Worldwide",
      usRegion: "remote",
      headcountEstimate: "11-50",
    }),
    makeCompany("comp_agg", {
      domain: "linkedin.com",
      name: "LinkedIn Aggregator",
      websiteUrl: "https://linkedin.com/jobs",
      locationHint: "Chicago, IL",
    }),
  ];

  const jobs: Job[] = [
    makeJob("j_midwest_direct", {
      companyId: "comp_midwest",
      companyName: "MidwestCo",
      companyWebsite: "https://midwestco.example/?utm_source=test",
      title: "Senior Systems Engineer",
      seniorityLevel: "senior",
      location: "Chicago, IL",
      isMidwest: true,
      usRegion: "midwest",
      salaryMin: 150_000,
      salaryMax: 185_000,
      salaryCurrency: "USD",
      applyTarget: "https://midwestco.example/careers/systems?utm_medium=board",
    }),
    makeJob("j_midwest_ats", {
      companyId: "comp_midwest",
      companyName: "MidwestCo",
      companyWebsite: "https://midwestco.example",
      title: "Platform Engineer",
      seniorityLevel: "mid",
      location: "Indianapolis, IN",
      isMidwest: true,
      usRegion: "midwest",
      applyTarget: "https://boards.greenhouse.io/midwestco/jobs/987654",
    }),
    makeJob("j_visa_smb", {
      companyId: "comp_visa_smb",
      companyName: "NorthStar Robotics",
      companyWebsite: "https://visasmbs.example",
      title: "Embedded Rust Engineer",
      seniorityLevel: "mid",
      location: "Minneapolis, MN",
      isMidwest: true,
      usRegion: "midwest",
      applyTarget: "https://visasmbs.example/careers/embedded-rust",
      descriptionSummary:
        "We offer H-1B visa sponsorship and STEM OPT support for engineers joining our lean robotics team building reliable control software.",
    }),
    makeJob("j_visa_bigtech", {
      companyId: "comp_bigtech",
      companyName: "Oracle",
      companyWebsite: "https://oracle.com",
      title: "Cloud Engineer",
      location: "Austin, TX",
      usRegion: "south",
      applyTarget: "https://oracle.com/careers/cloud",
      descriptionSummary:
        "Visa sponsorship available for qualified engineers joining our large enterprise cloud infrastructure organization.",
    }),
    makeJob("j_newgrad", {
      companyId: "comp_midwest",
      companyName: "MidwestCo",
      companyWebsite: "https://midwestco.example",
      title: "New Grad Software Engineer 2027",
      seniorityLevel: "new_grad",
      location: "Columbus, OH",
      isMidwest: true,
      usRegion: "midwest",
      applyTarget: "https://jobs.lever.co/midwestco/12345678-1234-1234-1234-1234567890ab",
    }),
    makeJob("j_worldwide", {
      companyId: "comp_global",
      companyName: "AsyncGlobal",
      companyWebsite: "https://asyncglobal.example",
      title: "Distributed Backend Engineer",
      seniorityLevel: "senior",
      location: "Work from anywhere",
      isRemote: true,
      remoteScope: "worldwide",
      isAsyncFriendly: true,
      usRegion: "remote",
      salaryMin: 165_000,
      salaryMax: 195_000,
      salaryCurrency: "USD",
      applyTarget: "https://asyncglobal.example/jobs/backend",
      descriptionSummary:
        "100% distributed, async-first written culture building edge developer infrastructure across every timezone worldwide.",
    }),
    makeJob("j_us_contract", {
      companyId: "comp_global",
      companyName: "AsyncGlobal",
      companyWebsite: "https://asyncglobal.example",
      title: "Contract DevOps Engineer",
      seniorityLevel: "senior",
      employmentType: "contract",
      location: "Remote (US)",
      isRemote: true,
      remoteScope: "us_only",
      usRegion: "remote",
      applyTarget: "https://asyncglobal.example/jobs/devops-contract",
    }),
    // Excluded jobs:
    makeJob("j_closed", {
      status: "closed",
      title: "Closed Engineer",
      location: "Chicago, IL",
    }),
    makeJob("j_invalid_link", {
      linkStatus: "invalid",
      title: "Invalid Link Role",
      location: "Chicago, IL",
    }),
    makeJob("j_dead_link", {
      linkStatus: "dead",
      title: "Dead Link Role",
      location: "Chicago, IL",
    }),
    makeJob("j_broken_link", {
      linkStatus: "broken",
      title: "Broken Link Role",
      location: "Chicago, IL",
    }),
    makeJob("j_aggregator_company", {
      companyId: "comp_agg",
      companyName: "LinkedIn",
      companyWebsite: "https://linkedin.com",
      applyTarget: "https://linkedin.com/jobs/view/9999",
    }),
    makeJob("j_aggregator_apply", {
      companyId: "comp_midwest",
      applyTarget: "https://www.indeed.com/viewjob?jk=abc123",
    }),
    makeJob("j_stale", {
      companyId: "comp_midwest",
      lastSeenAt: NOW - 20 * 86_400_000,
      lastVerifiedAt: NOW - 20 * 86_400_000,
    }),
  ];

  return { companies, jobs };
}

async function seedDb() {
  const db = new InMemoryD1Database();
  const companyRepo = new CompanyRepository(db);
  const jobRepo = new JobRepository(db);
  const { companies, jobs } = buildFixture();
  for (const company of companies) await companyRepo.upsert(company);
  for (const job of jobs) await jobRepo.upsert(job);
  return db;
}

describe("Curated Public Job Lists builder", () => {
  it("produces all 7 required slugs with deterministic ordering and explainable reasons", () => {
    const { companies, jobs } = buildFixture();
    const forward = buildAllCuratedLists({ jobs, companies, nowMs: NOW });
    const reversed = buildAllCuratedLists({
      jobs: [...jobs].reverse(),
      companies: [...companies].reverse(),
      nowMs: NOW,
    });

    expect(forward.lists.map((l) => l.slug)).toEqual([...CURATED_LIST_SLUGS]);
    expect(forward.lists).toEqual(reversed.lists);

    const bySlug = new Map(forward.lists.map((list) => [list.slug, list]));
    const idsOf = (slug: (typeof CURATED_LIST_SLUGS)[number]) =>
      bySlug.get(slug)!.items.map((item) => item.id);

    // Excluded jobs must never appear anywhere
    const forbidden = [
      "j_closed",
      "j_invalid_link",
      "j_dead_link",
      "j_broken_link",
      "j_aggregator_company",
      "j_aggregator_apply",
      "j_stale",
    ];
    for (const list of forward.lists) {
      for (const id of forbidden) {
        expect(list.items.map((i) => i.id)).not.toContain(id);
      }
      for (const item of list.items) {
        expect(item.reasons.length).toBeGreaterThan(0);
      }
    }

    expect(idsOf("midwest-gems")).toContain("j_midwest_direct");
    expect(idsOf("midwest-gems")).toContain("j_midwest_ats");
    expect(idsOf("midwest-gems")).toContain("j_visa_smb");

    expect(idsOf("visa-friendly-smbs")).toEqual(["j_visa_smb"]);
    expect(idsOf("visa-friendly-smbs")).not.toContain("j_visa_bigtech");

    expect(idsOf("new-grad-off-radar")).toEqual(["j_newgrad"]);

    expect(idsOf("direct-career-pages")).toContain("j_midwest_direct");
    expect(idsOf("direct-career-pages")).toContain("j_worldwide");
    expect(idsOf("direct-career-pages")).not.toContain("j_midwest_ats");
    expect(idsOf("direct-career-pages")).not.toContain("j_newgrad");

    expect(idsOf("worldwide-remote")).toEqual(["j_worldwide"]);
    expect(idsOf("all-remote")).toContain("j_worldwide");
    expect(idsOf("all-remote")).toContain("j_us_contract");
    expect(idsOf("async-contract")).toContain("j_worldwide");
    expect(idsOf("async-contract")).toContain("j_us_contract");

    // Strips tracking query params from URLs
    const midwestDirect = bySlug
      .get("midwest-gems")!
      .items.find((i) => i.id === "j_midwest_direct")!;
    expect(midwestDirect.applyTarget).toBe("https://midwestco.example/careers/systems");
    expect(midwestDirect.companyWebsite).toBe("https://midwestco.example/");
  });

  it("handles deterministic tie-breaking across identical quality scores", () => {
    const company = makeCompany("tieco", {
      domain: "tieco.example",
      name: "TieCo",
      websiteUrl: "https://tieco.example",
      usRegion: "remote",
    });
    const jobs = [
      makeJob("z_id", {
        companyId: "tieco",
        title: "Alpha Engineer",
        location: "Worldwide",
        isRemote: true,
        remoteScope: "worldwide",
        applyTarget: "https://tieco.example/careers/z",
      }),
      makeJob("a_id", {
        companyId: "tieco",
        title: "Alpha Engineer",
        location: "Worldwide",
        isRemote: true,
        remoteScope: "worldwide",
        applyTarget: "https://tieco.example/careers/a",
      }),
      makeJob("b_id", {
        companyId: "tieco",
        title: "Beta Engineer",
        location: "Worldwide",
        isRemote: true,
        remoteScope: "worldwide",
        applyTarget: "https://tieco.example/careers/b",
      }),
    ];

    const list = buildCuratedList("worldwide-remote", {
      jobs,
      companies: [company],
      nowMs: NOW,
    });
    expect(list.items.map((i) => i.id)).toEqual(["a_id", "z_id", "b_id"]);
  });
});

describe("RSS 2.0 XML & OpenGraph HTML strict escaping", () => {
  const xssPayload = `<script>alert("xss")</script> & 'quoted'`;

  it("escapes <script>&\"' strictly and renders valid empty RSS 2.0 XML", () => {
    expect(escapeXml(xssPayload)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &apos;quoted&apos;"
    );

    const company = makeCompany("xss", {
      domain: "xss.example",
      name: `Co ${xssPayload}`,
      websiteUrl: "https://xss.example",
      usRegion: "remote",
    });
    const job = makeJob("xss_job", {
      companyId: "xss",
      companyName: `Co ${xssPayload}`,
      title: `Engineer ${xssPayload}\u0007`,
      location: `Worldwide ${xssPayload}`,
      isRemote: true,
      remoteScope: "worldwide",
      applyTarget: "https://xss.example/jobs/1?a=1&b=2",
      descriptionSummary: `Build async software ${xssPayload} with TypeScript, Rust, and Cloudflare Workers in a distributed team.`,
    });

    const list = buildCuratedList("worldwide-remote", {
      jobs: [job],
      companies: [company],
      nowMs: NOW,
    });
    const rss = renderCuratedListRss(list, "https://jobs.ai-kit.net");
    expect(rss).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(rss).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(rss).toContain(
      '<atom:link href="https://jobs.ai-kit.net/lists/worldwide-remote/feed.xml" rel="self" type="application/rss+xml" />'
    );
    expect(rss).toContain('<guid isPermaLink="false">offradar:worldwide-remote:xss_job</guid>');
    expect(rss).not.toContain("<script>");
    expect(rss).not.toContain("\u0007");
    expect(rss).toContain("&lt;script&gt;");
    expect(rss).toContain("&amp;b=2");
    expect(rss).toContain("&apos;quoted&apos;");

    const emptyList = buildCuratedList("midwest-gems", {
      jobs: [],
      companies: [],
      nowMs: NOW,
    });
    const emptyRss = renderCuratedListRss(emptyList, "https://jobs.ai-kit.net");
    expect(emptyRss).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(emptyRss).toContain("<channel>");
    expect(emptyRss).toContain("</channel>");
    expect(emptyRss).toContain("</rss>");
    expect(emptyRss).not.toContain("<item>");
  });

  it("escapes HTML, OpenGraph attributes, and JSON-LD script tags strictly", () => {
    expect(escapeHtml(xssPayload)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;"
    );

    const { summaries, lists } = buildAllCuratedLists({
      jobs: [
        makeJob("xss_html", {
          companyId: "xss",
          companyName: `Evil ${xssPayload}`,
          title: `Lead ${xssPayload} </script><script>alert(2)</script>`,
          location: `Worldwide ${xssPayload}`,
          isRemote: true,
          remoteScope: "worldwide",
          applyTarget: "https://xss.example/jobs/safe",
          descriptionSummary: `Role details ${xssPayload} for a distributed engineering team working asynchronously on reliable backend systems.`,
        }),
      ],
      companies: [
        makeCompany("xss", {
          domain: "xss.example",
          name: `Evil ${xssPayload}`,
          websiteUrl: "https://xss.example",
          usRegion: "remote",
        }),
      ],
      nowMs: NOW,
    });

    const detailList = lists.find((l) => l.slug === "worldwide-remote")!;
    const detailHtml = renderCuratedListDetailHtml(
      detailList,
      summaries,
      "https://jobs.ai-kit.net"
    );
    expect(detailHtml).not.toContain("<script>alert");
    expect(detailHtml).not.toContain("</script><script>");
    expect(detailHtml).toContain('property="og:title"');
    expect(detailHtml).toContain('property="og:description"');
    expect(detailHtml).toContain('property="og:url"');
    expect(detailHtml).toContain('property="og:type" content="website"');
    expect(detailHtml).toContain('name="twitter:card" content="summary_large_image"');
    expect(detailHtml).toContain('property="og:image" content="https://jobs.ai-kit.net/lists/worldwide-remote/og.svg"');
    expect(detailHtml).toContain('type="application/rss+xml"');
    expect(detailHtml).toContain('type="application/json"');
    expect(detailHtml).toContain("submit-job.yml");
    expect(detailHtml).not.toContain("/admin");
    expect(detailHtml).not.toContain("/api/admin/session");

    const indexHtml = renderCuratedListsIndexHtml(
      summaries,
      "https://jobs.ai-kit.net",
      new Date(NOW).toISOString()
    );
    expect(indexHtml).toContain('property="og:title"');
    expect(indexHtml).toContain("Curated Public Job Lists");
    expect(indexHtml).not.toContain("/admin");
  });

  it("builds canonical JSON payloads via buildCuratedListJson", () => {
    const { companies, jobs } = buildFixture();
    const list = buildCuratedList("midwest-gems", { jobs, companies, nowMs: NOW });
    const json = buildCuratedListJson(list, "https://jobs.ai-kit.net");
    expect(json.schemaVersion).toBe(1);
    expect(json.format).toBe("offradar-curated-list/v1");
    expect(json.canonicalUrl).toBe("https://jobs.ai-kit.net/lists/midwest-gems");
    expect(json.apiUrl).toBe("https://jobs.ai-kit.net/api/lists/midwest-gems");
    expect(json.feedUrl).toBe("https://jobs.ai-kit.net/lists/midwest-gems/feed.xml");
    expect(json.count).toBe(json.items.length);
  });
});

describe("Curated Lists HTTP routes, sitemap, AX discovery & dashboard invariants", () => {
  it("serves /lists, /lists/:slug, /api/lists, /api/lists/:slug, /lists/:slug/feed.xml with headers and 404s", async () => {
    const db = await seedDb();
    const env = { DB: db } as any;

    const indexRes = await worker.fetch(new Request("http://localhost/lists"), env, mockCtx);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("Content-Type")).toContain("text/html");
    expect(indexRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(indexRes.headers.get("Link")).toContain('/api/lists');
    expect(indexRes.headers.get("Link")?.match(/<\/api\/lists>/g)).toHaveLength(1);
    const indexHtml = await indexRes.text();
    expect(indexHtml).toContain("Midwest Tech Gems");
    expect(indexHtml).not.toContain("/admin");

    const detailRes = await worker.fetch(
      new Request("http://localhost/lists/midwest-gems"),
      env,
      mockCtx
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(detailRes.headers.get("Link")).toContain("/lists/midwest-gems/feed.xml");
    const detailHtml = await detailRes.text();
    expect(detailHtml).toContain('property="og:title"');
    expect(detailHtml).toContain('href="http://localhost/lists/midwest-gems/feed.xml"');
    expect(detailHtml).toContain('href="http://localhost/api/lists/midwest-gems"');
    expect(detailHtml).not.toContain("/admin");

    const apiIndexRes = await worker.fetch(new Request("http://localhost/api/lists"), env, mockCtx);
    expect(apiIndexRes.status).toBe(200);
    expect(apiIndexRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    const apiIndex = (await apiIndexRes.json()) as { lists: Array<{ slug: string }> };
    expect(apiIndex.lists.map((l) => l.slug)).toEqual([...CURATED_LIST_SLUGS]);

    const apiDetailRes = await worker.fetch(
      new Request("http://localhost/api/lists/worldwide-remote"),
      env,
      mockCtx
    );
    expect(apiDetailRes.status).toBe(200);
    expect(apiDetailRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    const apiDetail = (await apiDetailRes.json()) as { slug: string; items: unknown[] };
    expect(apiDetail.slug).toBe("worldwide-remote");

    const rssRes = await worker.fetch(
      new Request("http://localhost/lists/worldwide-remote/feed.xml"),
      env,
      mockCtx
    );
    expect(rssRes.status).toBe(200);
    expect(rssRes.headers.get("Content-Type")).toBe("application/rss+xml; charset=utf-8");
    expect(rssRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    const rssXml = await rssRes.text();
    expect(rssXml).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');

    // Unknown slugs return 404
    for (const badPath of [
      "/lists/does-not-exist",
      "/api/lists/does-not-exist",
      "/lists/does-not-exist/feed.xml",
      "/lists/%3Cscript%3E",
      "/lists/midwest-gems/extra",
    ]) {
      const res = await worker.fetch(new Request(`http://localhost${badPath}`), env, mockCtx);
      expect(res.status, badPath).toBe(404);
    }

    // Sitemap contains /lists and every curated slug
    const sitemapRes = await worker.fetch(new Request("http://localhost/sitemap.xml"), env, mockCtx);
    expect(sitemapRes.status).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain("https://jobs.ai-kit.net/lists</loc>");
    for (const slug of CURATED_LIST_SLUGS) {
      expect(sitemapXml).toContain(`https://jobs.ai-kit.net/lists/${slug}</loc>`);
    }

    // AX discovery documents advertise curated lists
    const llmsTxt = await (
      await worker.fetch(new Request("http://localhost/llms.txt"), env, mockCtx)
    ).text();
    const llmsFullTxt = await (
      await worker.fetch(new Request("http://localhost/llms-full.txt"), env, mockCtx)
    ).text();
    const openApi = (await (
      await worker.fetch(new Request("http://localhost/openapi.json"), env, mockCtx)
    ).json()) as { paths: Record<string, unknown> };
    const agentsHtml = await (
      await worker.fetch(new Request("http://localhost/agents.html"), env, mockCtx)
    ).text();

    for (const doc of [llmsTxt, llmsFullTxt, agentsHtml]) {
      expect(doc).toContain("/lists");
      expect(doc).toContain("/api/lists");
      expect(doc).toContain("feed.xml");
    }
    expect(openApi.paths["/api/lists"]).toBeDefined();
    expect(openApi.paths["/api/lists/{slug}"]).toBeDefined();
    expect(openApi.paths["/lists/{slug}/feed.xml"]).toBeDefined();
  });

  it("adds Curated Lists link to dashboard SSR while preserving all invariants", () => {
    const html = renderDashboardHtml(null);
    expect(html).toContain('href="/lists"');
    expect(html).toContain("Curated Lists");
    expect(html).toContain('<div class="stats-grid" id="stats-grid" hidden>');
    expect(html).not.toMatch(/<a[^>]*href="\/admin"/);
    expect(html).not.toContain("/api/admin/session");
    expect(html).not.toContain(">100%<");
  });

  it("keeps all curated-list src/ files strictly English with zero Vietnamese diacritics", () => {
    const viDiacritics =
      /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
    for (const rel of [
      "src/community/curated-lists.ts",
      "src/community/list-feed.ts",
      "src/ui/curated-lists-page.ts",
      "src/http/community-routes.ts",
      "src/ax/agent-discovery.ts",
      "src/index.ts",
      "src/ui/dashboard.ts",
    ]) {
      const content = readFileSync(rel, "utf8").replace(/clich[eé]/gi, "cliche");
      expect(content, `${rel} should not contain Vietnamese diacritics`).not.toMatch(viDiacritics);
    }
  });
});
