import { afterEach, describe, expect, it, vi } from "vitest";
import { JobExtractorAgent } from "../src/agents/job-extractor-agent.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
  LogRepository,
} from "../src/db/repositories.js";
import worker, {
  harvestTrackedAtsCareerPages,
  runScheduledFreeChannelsHarvest,
  selectRotatingEmployerSitemapTargets,
} from "../src/index.js";
import {
  parseHarvesterCliArgs,
  runLocalTenChannelHarvest,
} from "../src/scripts/harvest-public-sources.js";

const ORIGINAL_FETCH = globalThis.fetch;
const SYNTHETIC_ADMIN_TOKEN = "test-admin-token-ten-channels-0001";

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function textResponse(body: string, contentType = "text/html", status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

function createWaitUntilCollector(): {
  ctx: ExecutionContext;
  flushAll(): Promise<void>;
} {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {
      // no-op in tests
    },
    props: {},
  } as unknown as ExecutionContext;

  return {
    ctx,
    async flushAll() {
      while (pending.length > 0) {
        const batch = pending.splice(0, pending.length);
        await Promise.all(batch);
      }
    },
  };
}

describe("Ten Free Automated Data Channels — End-to-End Runtime & Cron Integration", () => {
  it("auto-routes SmartRecruiters (#1), Recruitee (#2), Workable (#3), Ashby, Greenhouse, and Lever career URLs into D1 via JobExtractorAgent", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const logRepo = new LogRepository(db);
    const now = Date.now();

    const fixtures = [
      {
        companyId: "comp_novagrid",
        domain: "novagrid.io",
        name: "NovaGrid",
        careerPageId: "page_novagrid_sr",
        careersUrl: "https://jobs.smartrecruiters.com/NovaGrid",
      },
      {
        companyId: "comp_orbitlabs",
        domain: "orbitlabs.dev",
        name: "OrbitLabs",
        careerPageId: "page_orbitlabs_rt",
        careersUrl: "https://orbitlabs.recruitee.com",
      },
      {
        companyId: "comp_pulsemetrics",
        domain: "pulsemetrics.io",
        name: "PulseMetrics",
        careerPageId: "page_pulsemetrics_wk",
        careersUrl: "https://apply.workable.com/pulsemetrics",
      },
      {
        companyId: "comp_ashby_demo",
        domain: "ashbydemo.dev",
        name: "AshbyDemo",
        careerPageId: "page_ashby_demo",
        careersUrl: "https://jobs.ashbyhq.com/ashbydemo",
      },
      {
        companyId: "comp_gh_demo",
        domain: "ghdemo.dev",
        name: "GhDemo",
        careerPageId: "page_gh_demo",
        careersUrl: "https://boards.greenhouse.io/ghdemo",
      },
      {
        companyId: "comp_lever_demo",
        domain: "leverdemo.dev",
        name: "LeverDemo",
        careerPageId: "page_lever_demo",
        careersUrl: "https://jobs.lever.co/leverdemo",
      },
    ] as const;

    for (const f of fixtures) {
      await companyRepo.upsert({
        id: f.companyId,
        domain: f.domain,
        name: f.name,
        websiteUrl: `https://${f.domain}`,
        techStack: ["TypeScript"],
        socialLinks: {},
        discoverySource: "manual",
        createdAt: now,
        updatedAt: now,
      });
      await careerPageRepo.upsert({
        id: f.careerPageId,
        companyId: f.companyId,
        url: f.careersUrl,
        pageType: "ats_embed",
        status: "active",
        lastCheckedAt: now,
        createdAt: now,
      });
    }

    const fetchCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      fetchCalls.push(url);

      if (url === "https://api.smartrecruiters.com/v1/companies/NovaGrid/postings?limit=100") {
        return jsonResponse({
          content: [
            {
              id: "sr-901",
              name: "Senior Distributed Rust Engineer",
              department: { label: "Engineering" },
              location: { city: "Chicago", region: "IL", country: "US", remote: true },
              typeOfEmployment: { label: "Full-time" },
              releasedDate: "2026-12-28T12:00:00Z",
              ref: "https://jobs.smartrecruiters.com/NovaGrid/sr-901-senior-distributed-rust-engineer",
            },
          ],
        });
      }

      if (url === "https://orbitlabs.recruitee.com/api/offers") {
        return jsonResponse({
          offers: [
            {
              id: 4401,
              slug: "staff-typescript-platform-engineer",
              title: "Staff TypeScript Platform Engineer",
              department: "Platform Engineering",
              location: "Remote, United States",
              remote: true,
              employment_type_code: "fulltime",
              description: "<p>Build Cloudflare Workers &amp; D1 infrastructure in TypeScript.</p>",
              careers_url:
                "https://orbitlabs.recruitee.com/o/staff-typescript-platform-engineer",
              published_at: "2026-12-27T09:00:00Z",
            },
          ],
        });
      }

      if (url === "https://apply.workable.com/api/v1/widget/accounts/pulsemetrics?details=true") {
        return jsonResponse({
          jobs: [
            {
              shortcode: "WK778",
              title: "Machine Learning Infrastructure Engineer",
              department: "AI Systems",
              employment_type: "Full-time",
              telecommuting: true,
              city: "Madison",
              state: "WI",
              country: "United States",
              url: "https://apply.workable.com/pulsemetrics/j/WK778/",
              description: "<p>Scale PyTorch and Kubernetes inference clusters.</p>",
              published_on: "2026-12-26",
            },
          ],
        });
      }

      if (url === "https://api.ashbyhq.com/posting-api/job-board/ashbydemo") {
        return jsonResponse({
          jobs: [
            {
              title: "Founding Systems Engineer",
              department: "Engineering",
              location: "Remote (US)",
              isRemote: true,
              employmentType: "FullTime",
              descriptionPlain: "Build Go and SQLite storage engines.",
              applyUrl: "https://jobs.ashbyhq.com/ashbydemo/123e4567-e89b-12d3-a456-426614174000",
              publishedAt: "2026-12-28T10:00:00Z",
            },
          ],
        });
      }

      if (url === "https://boards-api.greenhouse.io/v1/boards/ghdemo/jobs") {
        return jsonResponse({
          jobs: [
            {
              title: "Backend Go Engineer",
              absolute_url: "https://boards.greenhouse.io/ghdemo/jobs/880123",
              location: { name: "Remote - US" },
              departments: [{ name: "Engineering" }],
              first_published: "2026-12-28T11:00:00Z",
            },
          ],
        });
      }

      if (url.startsWith("https://api.lever.co/v0/postings/leverdemo")) {
        return jsonResponse([
          {
            text: "Cloud Security Engineer",
            descriptionPlain: "Harden AWS and Kubernetes workloads.",
            workplaceType: "remote",
            categories: {
              location: "Remote",
              commitment: "Full-time",
              department: "Security",
            },
            hostedUrl: "https://jobs.lever.co/leverdemo/99887766-5544-3322-1100-aabbccddeeff",
            createdAt: 1_766_900_000_000,
          },
        ]);
      }

      return textResponse("Unexpected fetch", "text/plain", 404);
    });

    const extractor = new JobExtractorAgent(jobRepo, logRepo, companyRepo);
    for (const f of fixtures) {
      const result = await extractor.process({
        type: "EXTRACT_JOBS",
        traceId: `trace_${f.companyId}`,
        companyId: f.companyId,
        careerPageId: f.careerPageId,
        careerPageUrl: f.careersUrl,
        pageType: "ats_embed",
        timestamp: now,
        retryCount: 0,
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value).toHaveLength(1);
      }
    }

    // Only 6 direct JSON API calls (1 per ATS board), 0 generic HTML scrapes
    expect(fetchCalls).toHaveLength(6);

    const savedJobs = await jobRepo.list({ limit: 20 });
    expect(savedJobs).toHaveLength(6);
    const titles = savedJobs.map((j) => j.title);
    expect(titles).toContain("Senior Distributed Rust Engineer");
    expect(titles).toContain("Staff TypeScript Platform Engineer");
    expect(titles).toContain("Machine Learning Infrastructure Engineer");
    expect(titles).toContain("Founding Systems Engineer");
    expect(titles).toContain("Backend Go Engineer");
    expect(titles).toContain("Cloud Security Engineer");
  });

  it("extracts Schema.org JobPosting JSON-LD via JobExtractorAgent (both inline HTML and bounded sitemap.xml fallback) with zero LLM calls", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const logRepo = new LogRepository(db);
    const now = Date.now();

    await companyRepo.upsert({
      id: "comp_inline_jsonld",
      domain: "inlinecraft.dev",
      name: "InlineCraft",
      websiteUrl: "https://inlinecraft.dev",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await careerPageRepo.upsert({
      id: "page_inline_jsonld",
      companyId: "comp_inline_jsonld",
      url: "https://inlinecraft.dev/careers",
      pageType: "internal_page",
      status: "active",
      lastCheckedAt: now,
      createdAt: now,
    });

    await companyRepo.upsert({
      id: "comp_spa_sitemap",
      domain: "spaworks.io",
      name: "SpaWorks",
      websiteUrl: "https://spaworks.io",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await careerPageRepo.upsert({
      id: "page_spa_sitemap",
      companyId: "comp_spa_sitemap",
      url: "https://spaworks.io/careers",
      pageType: "internal_page",
      status: "active",
      lastCheckedAt: now,
      createdAt: now,
    });

    const fetchCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      fetchCalls.push(url);

      if (url === "https://inlinecraft.dev/careers") {
        return textResponse(`<!doctype html><html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "JobPosting",
              "identifier": "ic-101",
              "title": "Principal Postgres Storage Engineer",
              "description": "<p>Build distributed Rust &amp; PostgreSQL storage engines.</p>",
              "datePosted": "2026-12-28",
              "employmentType": "FULL_TIME",
              "jobLocationType": "TELECOMMUTE",
              "applicantLocationRequirements": { "@type": "Country", "name": "USA" },
              "url": "https://inlinecraft.dev/careers/principal-postgres-storage-engineer"
            }
          </script>
        </head><body><div id="app"></div></body></html>`);
      }

      if (url === "https://spaworks.io/careers") {
        return textResponse(`<!doctype html><html><body><div id="spa-root">Loading...</div></body></html>`);
      }

      if (url === "https://spaworks.io/sitemap.xml") {
        return textResponse(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <url><loc>https://spaworks.io/jobs/senior-cloudflare-workers-engineer</loc></url>
           </urlset>`,
          "application/xml"
        );
      }

      if (url === "https://spaworks.io/jobs/senior-cloudflare-workers-engineer") {
        return textResponse(`<!doctype html><html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "JobPosting",
              "identifier": "spa-202",
              "title": "Senior Cloudflare Workers Engineer",
              "description": "<p>Async-first TypeScript and WebAssembly edge platform engineering.</p>",
              "datePosted": "2026-12-28",
              "employmentType": "FULL_TIME",
              "jobLocationType": "TELECOMMUTE",
              "url": "https://spaworks.io/jobs/senior-cloudflare-workers-engineer"
            }
          </script>
        </head><body></body></html>`);
      }

      return textResponse("Not Found", "text/plain", 404);
    });

    const extractor = new JobExtractorAgent(jobRepo, logRepo, companyRepo);

    const inlineRes = await extractor.process({
      type: "EXTRACT_JOBS",
      traceId: "trace_inline",
      companyId: "comp_inline_jsonld",
      careerPageId: "page_inline_jsonld",
      careerPageUrl: "https://inlinecraft.dev/careers",
      pageType: "internal_page",
      timestamp: now,
      retryCount: 0,
    });
    expect(inlineRes.ok).toBe(true);
    if (inlineRes.ok) {
      expect(inlineRes.value).toHaveLength(1);
      expect(inlineRes.value[0]?.title).toBe("Principal Postgres Storage Engineer");
    }
    // Inline JSON-LD required only 1 HTTP fetch total
    expect(fetchCalls).toEqual(["https://inlinecraft.dev/careers"]);

    const sitemapRes = await extractor.process({
      type: "EXTRACT_JOBS",
      traceId: "trace_sitemap",
      companyId: "comp_spa_sitemap",
      careerPageId: "page_spa_sitemap",
      careerPageUrl: "https://spaworks.io/careers",
      pageType: "internal_page",
      timestamp: now,
      retryCount: 0,
    });
    expect(sitemapRes.ok).toBe(true);
    if (sitemapRes.ok) {
      expect(sitemapRes.value).toHaveLength(1);
      expect(sitemapRes.value[0]?.title).toBe("Senior Cloudflare Workers Engineer");
    }
    expect(fetchCalls.length).toBeLessThanOrEqual(5);
  });

  it("persists Jobicy (#4), Himalayas (#5), Employer Sitemap/JSON-LD (#6), and SmartRecruiters/Recruitee/Workable (#1-#3) via worker.scheduled() within <= 35 subrequests", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    // Seed 3 first-party HTTPS companies (cron must cap rotating sitemap/JSON-LD slice to <= 2)
    for (const [idx, domain] of ["kestrelmesh.io", "vervecompute.dev", "thirdcompany.io"].entries()) {
      const companyId = `comp_fp_${idx}`;
      await companyRepo.upsert({
        id: companyId,
        domain,
        name: `FirstParty${idx}`,
        websiteUrl: `https://${domain}`,
        techStack: ["Rust"],
        socialLinks: {},
        discoverySource: "manual",
        createdAt: now,
        updatedAt: now,
      });
      await careerPageRepo.upsert({
        id: `page_fp_${idx}`,
        companyId,
        url: `https://${domain}/careers`,
        pageType: "internal_page",
        status: "active",
        lastCheckedAt: now,
        createdAt: now,
      });
    }

    // Seed 3 tracked 6-provider ATS companies (SmartRecruiters, Recruitee, Workable)
    const trackedAtsSeeds = [
      {
        id: "comp_cron_sr",
        domain: "cron-sr.io",
        name: "CronSmartCo",
        url: "https://jobs.smartrecruiters.com/CronSmartCo",
      },
      {
        id: "comp_cron_rt",
        domain: "cron-rt.io",
        name: "CronRecruiteeCo",
        url: "https://cronrecruiteeco.recruitee.com",
      },
      {
        id: "comp_cron_wk",
        domain: "cron-wk.io",
        name: "CronWorkableCo",
        url: "https://apply.workable.com/cronworkableco",
      },
    ];
    for (const item of trackedAtsSeeds) {
      await companyRepo.upsert({
        id: item.id,
        domain: item.domain,
        name: item.name,
        websiteUrl: `https://${item.domain}`,
        techStack: ["TypeScript"],
        socialLinks: {},
        discoverySource: "manual",
        createdAt: now,
        updatedAt: now,
      });
      await careerPageRepo.upsert({
        id: `page_${item.id}`,
        companyId: item.id,
        url: item.url,
        pageType: "ats_embed",
        status: "active",
        lastCheckedAt: now,
        createdAt: now,
      });
    }

    const rotatedEmployers = await selectRotatingEmployerSitemapTargets(db, {
      maxEmployers: 2,
      rotationKey: 5,
    });
    expect(rotatedEmployers).toHaveLength(2);

    const fetchCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      fetchCalls.push(url);

      if (url.startsWith("https://remotive.com/api/remote-jobs")) {
        return jsonResponse({
          jobs: [
            {
              id: 501,
              url: "https://remotive-demo.io/careers/go-platform-engineer",
              title: "Go Platform Engineer",
              company_name: "RemotiveDemo",
              category: "Software Development",
              job_type: "full_time",
              publication_date: "2026-12-28T08:00:00",
              candidate_required_location: "USA",
              description: "<p>Build Go microservices.</p>",
            },
          ],
        });
      }

      if (url.startsWith("https://www.arbeitnow.com/api/job-board-api")) {
        return jsonResponse({ data: [] });
      }

      if (url.startsWith("https://jobicy.com/api/v2/remote-jobs")) {
        return jsonResponse({
          jobs: [
            {
              id: 8801,
              url: "https://jobicy.com/jobs/8801-senior-kotlin-backend-engineer",
              jobTitle: "Senior Kotlin Backend Engineer",
              companyName: "JobicyCloud",
              companySlug: "jobicy-cloud",
              jobIndustry: ["Software Engineering"],
              jobType: ["Full-Time"],
              jobGeo: "USA",
              jobLevel: "Senior",
              jobExcerpt: "<p>Remote US Kotlin &amp; PostgreSQL role.</p>",
              pubDate: "2026-12-28T10:00:00Z",
              salaryMin: 160000,
              salaryMax: 195000,
              salaryCurrency: "USD",
              salaryPeriod: "yearly",
            },
          ],
        });
      }

      if (url.startsWith("https://himalayas.app/jobs/api")) {
        return jsonResponse({
          jobs: [
            {
              guid: "https://himalayas.app/companies/hima-ai/jobs/staff-ai-infra-engineer",
              title: "Staff AI Infrastructure Engineer",
              excerpt: "Distributed GPU inference in Python and Rust.",
              companyName: "HimaAI",
              companySlug: "hima-ai",
              employmentType: "Full Time",
              locationRestrictions: ["United States"],
              categories: ["Artificial Intelligence"],
              pubDate: "2026-12-28T11:00:00Z",
              applicationLink: "https://jobs.ashbyhq.com/hima-ai/123e4567-e89b-12d3-a456-426614174999",
            },
          ],
        });
      }

      if (
        url === "https://kestrelmesh.io/careers" ||
        url === "https://vervecompute.dev/careers" ||
        url === "https://thirdcompany.io/careers"
      ) {
        return textResponse("<!doctype html><html><body><div>Openings</div></body></html>");
      }

      if (
        url === "https://kestrelmesh.io/sitemap.xml" ||
        url === "https://vervecompute.dev/sitemap.xml" ||
        url === "https://thirdcompany.io/sitemap.xml"
      ) {
        const origin = new URL(url).origin;
        return textResponse(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <url><loc>${origin}/jobs/distributed-storage-architect</loc></url>
           </urlset>`,
          "application/xml"
        );
      }

      if (url.endsWith("/jobs/distributed-storage-architect")) {
        const origin = new URL(url).origin;
        const host = new URL(url).hostname;
        return textResponse(`<!doctype html><html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "JobPosting",
              "identifier": "arch-${host}",
              "title": "Distributed Storage Architect (${host})",
              "description": "<p>Design zero-copy NVMe storage systems in Rust.</p>",
              "datePosted": "2026-12-28",
              "employmentType": "FULL_TIME",
              "jobLocationType": "TELECOMMUTE",
              "url": "${origin}/jobs/distributed-storage-architect"
            }
          </script>
        </head><body></body></html>`);
      }

      if (url === "https://api.smartrecruiters.com/v1/companies/CronSmartCo/postings?limit=100") {
        return jsonResponse({
          content: [
            {
              id: "cron-sr-1",
              name: "Principal Systems Engineer (SmartRecruiters)",
              department: { label: "Engineering" },
              location: { city: "Minneapolis", region: "MN", country: "US", remote: true },
              typeOfEmployment: { label: "Full-time" },
              releasedDate: "2026-12-28T09:00:00Z",
            },
          ],
        });
      }

      if (url === "https://cronrecruiteeco.recruitee.com/api/offers") {
        return jsonResponse({
          offers: [
            {
              id: 7101,
              slug: "senior-frontend-react-engineer",
              title: "Senior Frontend React Engineer (Recruitee)",
              department: "Product Engineering",
              location: "Remote",
              remote: true,
              employment_type_code: "fulltime",
              description: "<p>Build accessible TypeScript &amp; React interfaces.</p>",
              careers_url: "https://cronrecruiteeco.recruitee.com/o/senior-frontend-react-engineer",
              published_at: "2026-12-28T09:30:00Z",
            },
          ],
        });
      }

      if (url === "https://apply.workable.com/api/v1/widget/accounts/cronworkableco?details=true") {
        return jsonResponse({
          jobs: [
            {
              shortcode: "CWK1",
              title: "DevOps Kubernetes Engineer (Workable)",
              department: "Infrastructure",
              employment_type: "Full-time",
              telecommuting: true,
              country: "United States",
              url: "https://apply.workable.com/cronworkableco/j/CWK1/",
              description: "<p>Automate Terraform and Kubernetes clusters.</p>",
              published_on: "2026-12-28",
            },
          ],
        });
      }

      // Default 404 for unrelated daily public/SMB catalogue fetches so total subrequests are measured accurately
      return textResponse("Not Found", "text/plain", 404);
    });

    const { ctx, flushAll } = createWaitUntilCollector();
    const queuedMessages: unknown[] = [];

    await worker.scheduled(
      { cron: "0 2 * * *" },
      {
        DB: db,
        DISCOVERY_QUEUE: {
          async send(msg: unknown) {
            queuedMessages.push(msg);
          },
        },
      } as unknown as Parameters<typeof worker.scheduled>[1],
      ctx
    );
    await flushAll();

    // Strict Cloudflare Worker subrequest safety bound across the entire scheduled() run!
    expect(fetchCalls.length).toBeLessThanOrEqual(35);

    const allJobs = await jobRepo.list({ limit: 50 });
    const titles = allJobs.map((j) => j.title);

    // RemoteFeedsHarvester + Channels #4, #5, #6 + Channels #1, #2, #3 all persisted into D1
    expect(titles).toContain("Go Platform Engineer");
    expect(titles).toContain("Senior Kotlin Backend Engineer");
    expect(titles).toContain("Staff AI Infrastructure Engineer");
    expect(titles.some((t) => t.startsWith("Distributed Storage Architect ("))).toBe(true);
    expect(titles).toContain("Principal Systems Engineer (SmartRecruiters)");
    expect(titles).toContain("Senior Frontend React Engineer (Recruitee)");
    expect(titles).toContain("DevOps Kubernetes Engineer (Workable)");
    expect(queuedMessages.length).toBeGreaterThan(0);
  });

  it("survives gracefully when Jobicy returns HTTP 500, SmartRecruiters times out, and one employer sitemap fails", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    // Company 1: broken sitemap (HTTP 500)
    await companyRepo.upsert({
      id: "comp_broken_emp",
      domain: "brokenemp.io",
      name: "BrokenEmp",
      websiteUrl: "https://brokenemp.io",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    // Company 2: healthy JSON-LD employer
    await companyRepo.upsert({
      id: "comp_healthy_emp",
      domain: "healthyemp.io",
      name: "HealthyEmp",
      websiteUrl: "https://healthyemp.io",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await careerPageRepo.upsert({
      id: "page_healthy_emp",
      companyId: "comp_healthy_emp",
      url: "https://healthyemp.io/careers",
      pageType: "internal_page",
      status: "active",
      lastCheckedAt: now,
      createdAt: now,
    });
    // Company 3: SmartRecruiters board that throws timeout AbortError
    await companyRepo.upsert({
      id: "comp_timeout_sr",
      domain: "timeoutsr.io",
      name: "TimeoutSr",
      websiteUrl: "https://timeoutsr.io",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await careerPageRepo.upsert({
      id: "page_timeout_sr",
      companyId: "comp_timeout_sr",
      url: "https://jobs.smartrecruiters.com/TimeoutSr",
      pageType: "ats_embed",
      status: "active",
      lastCheckedAt: now,
      createdAt: now,
    });
    // Company 4: Workable board that succeeds
    await companyRepo.upsert({
      id: "comp_healthy_wk",
      domain: "healthywk.io",
      name: "HealthyWk",
      websiteUrl: "https://healthywk.io",
      techStack: [],
      socialLinks: {},
      discoverySource: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await careerPageRepo.upsert({
      id: "page_healthy_wk",
      companyId: "comp_healthy_wk",
      url: "https://apply.workable.com/healthywk",
      pageType: "ats_embed",
      status: "active",
      lastCheckedAt: now,
      createdAt: now,
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();

      // Remotive throws network failure; Jobicy returns HTTP 500
      if (url.startsWith("https://remotive.com/")) {
        throw new Error("Simulated upstream socket hang up");
      }
      if (url.startsWith("https://www.arbeitnow.com/")) {
        return textResponse("Bad Gateway", "text/plain", 502);
      }
      if (url.startsWith("https://jobicy.com/")) {
        return textResponse("Internal Server Error", "text/plain", 500);
      }

      // SmartRecruiters throws AbortError timeout
      if (url.includes("api.smartrecruiters.com")) {
        const abortErr = new Error("The operation was aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      // Broken employer returns HTTP 503
      if (url.startsWith("https://brokenemp.io/")) {
        return textResponse("Service Unavailable", "text/plain", 503);
      }

      // Healthy Himalayas feed succeeds
      if (url.startsWith("https://himalayas.app/jobs/api")) {
        return jsonResponse({
          jobs: [
            {
              guid: "https://himalayas.app/companies/resilient-co/jobs/reliability-engineer",
              title: "Site Reliability Engineer (Himalayas)",
              excerpt: "Keep distributed clusters resilient.",
              companyName: "ResilientCo",
              companySlug: "resilient-co",
              employmentType: "Full Time",
              locationRestrictions: ["Worldwide"],
              categories: ["DevOps"],
              pubDate: "2026-12-28T12:00:00Z",
              applicationLink:
                "https://jobs.lever.co/resilient-co/11223344-5566-7788-99aa-bbccddeeff00",
            },
          ],
        });
      }

      // Healthy employer JSON-LD succeeds
      if (url === "https://healthyemp.io/careers") {
        return textResponse(`<!doctype html><html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "JobPosting",
              "identifier": "healthy-1",
              "title": "Staff Backend Rust Engineer (JSON-LD)",
              "description": "<p>High-reliability systems engineering in Rust.</p>",
              "datePosted": "2026-12-28",
              "employmentType": "FULL_TIME",
              "jobLocationType": "TELECOMMUTE",
              "url": "https://healthyemp.io/careers/staff-backend-rust-engineer"
            }
          </script>
        </head><body></body></html>`);
      }
      if (url === "https://healthyemp.io/sitemap.xml") {
        return textResponse("Not Found", "text/plain", 404);
      }

      // Healthy Workable board succeeds
      if (url === "https://apply.workable.com/api/v1/widget/accounts/healthywk?details=true") {
        return jsonResponse({
          jobs: [
            {
              shortcode: "HWK9",
              title: "Platform Security Engineer (Workable)",
              department: "Security",
              employment_type: "Full-time",
              telecommuting: true,
              country: "United States",
              url: "https://apply.workable.com/healthywk/j/HWK9/",
              description: "<p>Zero-trust security infrastructure.</p>",
              published_on: "2026-12-28",
            },
          ],
        });
      }

      return textResponse("Not Found", "text/plain", 404);
    });

    const summary = await runScheduledFreeChannelsHarvest(db, {
      rotationKey: 0,
      limitPerFeed: 20,
      maxEmployerJsonLdTargets: 2,
      maxTrackedAtsTargets: 4,
    });

    expect(summary.freeFeeds).not.toBeNull();
    expect(summary.freeFeeds?.jobicyCount).toBe(0);
    expect(summary.freeFeeds?.himalayasCount).toBe(1);
    expect(summary.freeFeeds?.employerJsonLdCount).toBe(1);
    expect(summary.trackedAts.jobsImported).toBe(1);

    const savedTitles = (await jobRepo.list({ limit: 20 })).map((j) => j.title);
    expect(savedTitles).toContain("Site Reliability Engineer (Himalayas)");
    expect(savedTitles).toContain("Staff Backend Rust Engineer (JSON-LD)");
    expect(savedTitles).toContain("Platform Security Engineer (Workable)");
  });

  it("wires admin endpoints (/api/admin/harvest/remote, /free-feeds, /ats) with 202 async semantics and CLI runLocalTenChannelHarvest", async () => {
    const db = new InMemoryD1Database();
    const jobRepo = new JobRepository(db);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.startsWith("https://remotive.com/") || url.startsWith("https://www.arbeitnow.com/")) {
        return jsonResponse({ jobs: [], data: [] });
      }
      if (url.startsWith("https://jobicy.com/api/v2/remote-jobs")) {
        return jsonResponse({
          jobs: [
            {
              id: 9901,
              url: "https://jobicy.com/jobs/9901-senior-go-distributed-engineer",
              jobTitle: "Senior Go Distributed Engineer",
              companyName: "AdminFeedCo",
              companySlug: "admin-feed-co",
              jobIndustry: ["Software Engineering"],
              jobType: ["Full-Time"],
              jobGeo: "USA",
              jobExcerpt: "<p>Distributed Go services.</p>",
              pubDate: "2026-12-28T10:00:00Z",
            },
          ],
        });
      }
      if (url.startsWith("https://himalayas.app/jobs/api")) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "https://cli-employer.dev/careers") {
        return textResponse(`<!doctype html><html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "JobPosting",
              "identifier": "cli-emp-1",
              "title": "CLI JSON-LD Infrastructure Engineer",
              "description": "<p>Build Linux &amp; Rust infrastructure.</p>",
              "datePosted": "2026-12-28",
              "employmentType": "FULL_TIME",
              "jobLocationType": "TELECOMMUTE",
              "url": "https://cli-employer.dev/careers/cli-jsonld-infra-engineer"
            }
          </script>
        </head><body></body></html>`);
      }
      if (url === "https://cli-employer.dev/sitemap.xml") {
        return textResponse("Not Found", "text/plain", 404);
      }
      if (url === "https://cli-recruitee.recruitee.com/api/offers") {
        return jsonResponse({
          offers: [
            {
              id: 3101,
              slug: "cli-recruitee-data-engineer",
              title: "CLI Recruitee Data Engineer",
              department: "Data",
              location: "Remote",
              remote: true,
              employment_type_code: "fulltime",
              description: "<p>Python and SQLite analytics pipelines.</p>",
              careers_url: "https://cli-recruitee.recruitee.com/o/cli-recruitee-data-engineer",
              published_at: "2026-12-28T10:00:00Z",
            },
          ],
        });
      }
      return textResponse("Not Found", "text/plain", 404);
    });

    const { ctx, flushAll } = createWaitUntilCollector();
    const env = {
      DB: db,
      ADMIN_TOKEN: SYNTHETIC_ADMIN_TOKEN,
    } as unknown as Parameters<typeof worker.fetch>[1];

    // Unauthorized request must fail closed with 401
    const unauthRes = await worker.fetch(
      new Request("http://localhost/api/admin/harvest/free-feeds", { method: "POST" }),
      env,
      ctx
    );
    expect(unauthRes.status).toBe(401);

    // Authorized POST /api/admin/harvest/remote dispatches async 202 and runs FreeFeedsHarvester alongside RemoteFeedsHarvester
    const remoteRes = await worker.fetch(
      new Request("http://localhost/api/admin/harvest/remote", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-token": SYNTHETIC_ADMIN_TOKEN,
        },
        body: JSON.stringify({
          limit: 25,
          employerUrls: ["https://cli-employer.dev/careers"],
        }),
      }),
      env,
      ctx
    );
    expect(remoteRes.status).toBe(202);

    // Authorized POST /api/admin/harvest/ats dispatches async 202 for explicit Recruitee board
    const atsRes = await worker.fetch(
      new Request("http://localhost/api/admin/harvest/ats", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-token": SYNTHETIC_ADMIN_TOKEN,
        },
        body: JSON.stringify({
          limit: 5,
          careersUrls: ["https://cli-recruitee.recruitee.com"],
        }),
      }),
      env,
      ctx
    );
    expect(atsRes.status).toBe(202);

    await flushAll();

    const adminHarvestTitles = (await jobRepo.list({ limit: 20 })).map((j) => j.title);
    expect(adminHarvestTitles).toContain("Senior Go Distributed Engineer");
    expect(adminHarvestTitles).toContain("CLI JSON-LD Infrastructure Engineer");
    expect(adminHarvestTitles).toContain("CLI Recruitee Data Engineer");

    // Verify CLI parser & local ten-channel runner in src/scripts/harvest-public-sources.ts
    const parsedCli = parseHarvesterCliArgs(
      [
        "--source=all",
        "--limit=15",
        "--preview",
        "--ats-url=https://cli-recruitee.recruitee.com",
        "--employer-url=https://cli-employer.dev/careers",
      ],
      ""
    );
    expect(parsedCli.source).toBe("all");
    expect(parsedCli.limit).toBe(15);
    expect(parsedCli.previewOnly).toBe(true);
    expect(parsedCli.atsUrls).toEqual(["https://cli-recruitee.recruitee.com"]);
    expect(parsedCli.employerUrls).toEqual(["https://cli-employer.dev/careers"]);

    const cliDb = new InMemoryD1Database();
    const cliRun = await runLocalTenChannelHarvest(cliDb, {
      limitPerFeed: 15,
      atsTargets: [{ careersUrl: "https://cli-recruitee.recruitee.com" }],
      employerUrls: ["https://cli-employer.dev/careers"],
    });
    expect(cliRun.freeFeeds?.jobicyCount).toBe(1);
    expect(cliRun.freeFeeds?.employerJsonLdCount).toBe(1);
    expect(cliRun.atsJobsImported).toBe(1);
    expect(cliRun.atsByProvider.recruitee).toBe(1);

    // Also verify harvestTrackedAtsCareerPages direct call with explicit target
    const directAtsRes = await harvestTrackedAtsCareerPages(cliDb, {
      maxTargets: 3,
      explicitTargets: [{ careersUrl: "https://cli-recruitee.recruitee.com" }],
    });
    expect(directAtsRes.targetsChecked).toBe(1);
    expect(directAtsRes.jobsFetched).toBe(1);
  });
});
