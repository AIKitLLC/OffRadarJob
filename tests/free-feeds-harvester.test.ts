import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
  LogRepository,
} from "../src/db/repositories.js";
import {
  extractCandidateJobUrlsFromSitemap,
  extractJsonLdJobPostings,
  fetchHimalayasJobs,
  fetchJobicyJobs,
  FreeFeedsHarvester,
  getRegistrableDomain,
  harvestAndPersistFreeFeeds,
  harvestEmployerSitemapAndJsonLd,
  MAX_EMPLOYER_CANDIDATE_URLS,
  MAX_EMPLOYER_SUBREQUESTS,
  parseHimalayasJobs,
  parseJobicyJobs,
} from "../src/harvesters/free-feeds-harvester.js";
import type { FetchLike } from "../src/services/guarded-apply-fetch.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function htmlResponse(body: string, status = 200, contentType = "text/html"): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

describe("Channel #4 — Jobicy Public Remote Jobs Harvester", () => {
  it("parses both live v2.4 (salaryMin/Max + array fields) and legacy (annualSalaryMin/Max) schemas while filtering SSRF, ignored domains, and non-jobs", () => {
    const jobs = parseJobicyJobs({
      apiVersion: "2.4.1",
      jobs: [
        {
          id: 171901,
          url: "https://jobicy.com/jobs/171901-senior-rust-platform-engineer",
          jobTitle: "Senior Rust &amp; Cloud Platform Engineer",
          companyName: "Nebula Mesh",
          companySlug: "nebula-mesh",
          jobIndustry: ["Software Engineering", "DevOps &amp; Sysadmin"],
          jobType: ["Full-Time"],
          jobGeo: "USA",
          jobLevel: "Senior",
          jobExcerpt:
            "<p>Async-first distributed infrastructure role building Rust &amp; Kubernetes services.&hellip;</p>",
          pubDate: "2026-12-28T10:00:00+00:00",
          salaryMin: 165000,
          salaryMax: 210000,
          salaryCurrency: "USD",
          salaryPeriod: "yearly",
        },
        {
          id: "171902",
          url: "https://acme-analytics.io/careers/staff-ml-engineer",
          jobTitle: "Staff Machine Learning Engineer",
          companyName: "Acme Analytics",
          jobIndustry: "Data Science",
          jobType: "Contract",
          jobGeo: "Anywhere",
          jobLevel: "Staff",
          jobDescription: "<p>Build LLM and PyTorch pipelines globally.</p>",
          pubDate: "2026-12-27T08:30:00Z",
          annualSalaryMin: "180000",
          annualSalaryMax: "230000",
          salaryCurrency: "usd",
        },
        {
          // Blocked SSRF IP literal
          id: 171903,
          url: "http://127.0.0.1:8080/jobs/internal",
          jobTitle: "Internal Ops Engineer",
          companyName: "Loopback Corp",
        },
        {
          // Blocked aggregator domain
          id: 171904,
          url: "https://www.linkedin.com/jobs/view/987654321",
          jobTitle: "Backend Engineer",
          companyName: "Aggregator Relay",
        },
        {
          // Rejected by nonJobReason (question title)
          id: 171905,
          url: "https://jobicy.com/jobs/171905-why-join-us",
          jobTitle: "Why work with our engineering team?",
          companyName: "Bloggy Co",
        },
        {
          // Rejected by nonJobReason (non-job blog path)
          id: 171906,
          url: "https://nebula.example/blog/our-engineering-culture",
          jobTitle: "Backend Engineer",
          companyName: "Nebula Mesh",
        },
      ],
    });

    expect(jobs).toHaveLength(2);

    const first = jobs[0]!;
    expect(first.source).toBe("jobicy");
    expect(first.externalId).toBe("171901");
    expect(first.title).toBe("Senior Rust & Cloud Platform Engineer");
    expect(first.companyName).toBe("Nebula Mesh");
    expect(first.companyDomain).toBe("nebula-mesh.remote-source");
    expect(first.isRemote).toBe(true);
    expect(first.remoteScope).toBe("us_only");
    expect(first.isAsyncFriendly).toBe(true);
    expect(first.employmentType).toBe("full-time");
    expect(first.seniorityLevel).toBe("senior");
    expect(first.techCategory).toBe("devops_cloud");
    expect(first.salaryMin).toBe(165000);
    expect(first.salaryMax).toBe(210000);
    expect(first.salaryCurrency).toBe("USD");
    expect(first.postedAt).toBe(Date.parse("2026-12-28T10:00:00+00:00"));

    const second = jobs[1]!;
    expect(second.companyDomain).toBe("acme-analytics.io");
    expect(second.websiteUrl).toBe("https://acme-analytics.io");
    expect(second.remoteScope).toBe("worldwide");
    expect(second.employmentType).toBe("contract");
    expect(second.seniorityLevel).toBe("lead");
    expect(second.techCategory).toBe("ai_ml");
    expect(second.salaryMin).toBe(180000);
    expect(second.salaryMax).toBe(230000);
    expect(second.salaryCurrency).toBe("USD");
  });

  it("fetches Jobicy via bounded HTTPS request and handles oversized or non-200 responses safely", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (url) => {
      requestedUrls.push(url);
      return jsonResponse({
        jobs: [
          {
            id: 42,
            url: "https://jobicy.com/jobs/42-typescript-developer",
            jobTitle: "TypeScript Developer",
            companyName: "EdgeCraft",
            jobGeo: "Europe",
            jobType: ["Part-Time"],
          },
        ],
      });
    };

    const jobs = await fetchJobicyJobs({ count: 25, geo: "europe", fetchFn: mockFetch });
    expect(requestedUrls).toEqual([
      "https://jobicy.com/api/v2/remote-jobs?count=25&geo=europe",
    ]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.remoteScope).toBe("emea_eu");
    expect(jobs[0]?.employmentType).toBe("part-time");

    // Oversized payload exceeding maxBytes cap returns []
    const oversizedFetch: FetchLike = async () =>
      new Response("x".repeat(4096), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const dropped = await fetchJobicyJobs({ fetchFn: oversizedFetch, maxBytes: 2048 });
    expect(dropped).toEqual([]);
  });
});

describe("Channel #5 — Himalayas Public Remote Jobs Harvester", () => {
  it("prefers valid direct applicationLink, falls back to HTTPS posting guid when applicationLink is blocked, and handles numeric timezoneRestrictions", () => {
    const jobs = parseHimalayasJobs({
      limit: 50,
      jobs: [
        {
          guid: "https://himalayas.app/companies/vapor-labs/jobs/senior-go-engineer",
          title: "Senior Go Distributed Systems Engineer",
          excerpt: "Design low-latency Kafka and PostgreSQL services.",
          companyName: "Vapor Labs",
          companySlug: "vapor-labs",
          employmentType: "Full Time",
          minSalary: 155000,
          maxSalary: 195000,
          salaryPeriod: "annual",
          currency: "USD",
          locationRestrictions: [],
          timezoneRestrictions: [-5, -8],
          categories: ["Golang-Developer", "Backend-Engineer"],
          parentCategories: ["Developer"],
          pubDate: 1766900000,
          applicationLink: "https://jobs.ashbyhq.com/vapor-labs/123e4567-e89b-12d3-a456-426614174000",
        },
        {
          // applicationLink points to LinkedIn (ignored aggregator) -> must fall back to HTTPS guid!
          guid: "https://himalayas.app/companies/nordic-data/jobs/analytics-engineer",
          title: "Analytics Engineer",
          excerpt: "Build warehouse models with SQL and Python.",
          companyName: "Nordic Data",
          companySlug: "nordic-data",
          employmentType: "Contractor",
          minSalary: null,
          maxSalary: null,
          currency: null,
          locationRestrictions: ["Poland", "Germany"],
          timezoneRestrictions: [1],
          categories: ["Data-Analytics"],
          parentCategories: ["Data-Science"],
          pubDate: 1766903600,
          applicationLink: "https://www.linkedin.com/jobs/view/11223344",
        },
        {
          // Both applicationLink (Indeed) and guid (HTTP insecure) invalid -> must be rejected
          guid: "http://himalayas.app/companies/bad/jobs/insecure-role",
          title: "Frontend Engineer",
          companyName: "Insecure Co",
          applicationLink: "https://www.indeed.com/viewjob?jk=abc123",
        },
        {
          // Rejected by nonJobReason (open roles generic header)
          guid: "https://himalayas.app/companies/acme/jobs/open-roles",
          title: "Open Roles",
          companyName: "Acme Studio",
          applicationLink: "https://himalayas.app/companies/acme/jobs/open-roles",
        },
      ],
    });

    expect(jobs).toHaveLength(2);

    const directJob = jobs[0]!;
    expect(directJob.source).toBe("himalayas");
    expect(directJob.applyUrl).toBe(
      "https://jobs.ashbyhq.com/vapor-labs/123e4567-e89b-12d3-a456-426614174000"
    );
    expect(directJob.remoteScope).toBe("timezone_bound");
    expect(directJob.employmentType).toBe("full-time");
    expect(directJob.seniorityLevel).toBe("senior");
    expect(directJob.techCategory).toBe("backend_systems");
    expect(directJob.salaryMin).toBe(155000);
    expect(directJob.salaryMax).toBe(195000);
    expect(directJob.postedAt).toBe(1766900000 * 1000);

    const fallbackJob = jobs[1]!;
    expect(fallbackJob.applyUrl).toBe(
      "https://himalayas.app/companies/nordic-data/jobs/analytics-engineer"
    );
    expect(fallbackJob.employmentType).toBe("contract");
    expect(fallbackJob.location).toBe("Remote (Poland, Germany)");
  });

  it("fetches Himalayas jobs with AbortController timeout resilience", async () => {
    const abortingFetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    const timedOut = await fetchHimalayasJobs({
      fetchFn: abortingFetch,
      timeoutMs: 250,
    });
    expect(timedOut).toEqual([]);
  });
});

describe("Channel #6 — First-Party Employer Sitemap + Schema.org JobPosting JSON-LD Harvester", () => {
  it("computes registrable domains accurately including multi-part ccTLDs", () => {
    expect(getRegistrableDomain("careers.oxide.computer")).toBe("oxide.computer");
    expect(getRegistrableDomain("jobs.monzo.co.uk")).toBe("monzo.co.uk");
    expect(getRegistrableDomain("127.0.0.1")).toBe("");
    expect(getRegistrableDomain("localhost")).toBe("");
  });

  it("Step A: blocks non-HTTPS, private/SSRF hosts, and ignored aggregator domains with zero network calls", async () => {
    let calls = 0;
    const spyFetch: FetchLike = async () => {
      calls += 1;
      return htmlResponse("<html></html>");
    };

    expect(
      await harvestEmployerSitemapAndJsonLd(
        "oxide.computer",
        "Oxide",
        "http://oxide.computer/careers",
        { fetchFn: spyFetch }
      )
    ).toEqual([]);
    expect(
      await harvestEmployerSitemapAndJsonLd(
        "127.0.0.1",
        "Local",
        "https://127.0.0.1/careers",
        { fetchFn: spyFetch }
      )
    ).toEqual([]);
    expect(
      await harvestEmployerSitemapAndJsonLd(
        "internal.localhost",
        "LocalHost",
        "https://careers.localhost/jobs",
        { fetchFn: spyFetch }
      )
    ).toEqual([]);
    expect(
      await harvestEmployerSitemapAndJsonLd(
        "linkedin.com",
        "LinkedIn",
        "https://www.linkedin.com/jobs",
        { fetchFn: spyFetch }
      )
    ).toEqual([]);

    expect(calls).toBe(0);
  });

  it("Step B & C: discovers candidate job URLs from sitemap.xml, enforces <= 4 candidate URLs and <= 5 total subrequests, and parses single, Array, and @graph JSON-LD blocks", async () => {
    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://prismdb.dev/about</loc></url>
        <url><loc>https://prismdb.dev/blog/careers-at-prism</loc></url>
        <url><loc>https://evil-thirdparty.org/jobs/phishing-role</loc></url>
        <url><loc>https://careers.prismdb.dev/jobs/systems-engineer</loc></url>
        <url><loc>https://prismdb.dev/careers/frontend-architect</loc></url>
        <url><loc>https://jobs.ashbyhq.com/prismdb/123e4567-e89b-12d3-a456-426614174111</loc></url>
        <url><loc>https://prismdb.dev/positions/ai-research-intern</loc></url>
        <url><loc>https://prismdb.dev/openings/fifth-role-beyond-cap</loc></url>
        <url><loc>https://prismdb.dev/roles/sixth-role-beyond-cap</loc></url>
      </urlset>`;

    const candidateUrls = extractCandidateJobUrlsFromSitemap(
      sitemapXml,
      new Set(["prismdb.dev"])
    );
    expect(candidateUrls).toHaveLength(MAX_EMPLOYER_CANDIDATE_URLS);
    expect(candidateUrls).toEqual([
      "https://careers.prismdb.dev/jobs/systems-engineer",
      "https://prismdb.dev/careers/frontend-architect",
      "https://jobs.ashbyhq.com/prismdb/123e4567-e89b-12d3-a456-426614174111",
      "https://prismdb.dev/positions/ai-research-intern",
    ]);

    const fetchedUrls: string[] = [];
    const mockEmployerFetch: FetchLike = async (url) => {
      fetchedUrls.push(url);

      if (url === "https://prismdb.dev/sitemap.xml") {
        return htmlResponse(sitemapXml, 200, "application/xml");
      }

      if (url === "https://careers.prismdb.dev/jobs/systems-engineer") {
        // Single JobPosting object with TELECOMMUTE + applicantLocationRequirements + QuantitativeValue baseSalary
        return htmlResponse(`
          <!doctype html>
          <html><head>
            <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@type": "JobPosting",
                "identifier": { "@type": "PropertyValue", "name": "PrismDB", "value": "PRISM-SYS-01" },
                "title": "Principal Storage Systems Engineer",
                "description": "<p>Build async-first NVMe storage engines in Rust and C++.</p>",
                "datePosted": "2026-12-26T12:00:00Z",
                "employmentType": "FULL_TIME",
                "jobLocationType": "TELECOMMUTE",
                "applicantLocationRequirements": { "@type": "Country", "name": "United States" },
                "baseSalary": {
                  "@type": "MonetaryAmount",
                  "currency": "USD",
                  "value": {
                    "@type": "QuantitativeValue",
                    "minValue": 190000,
                    "maxValue": 240000,
                    "unitText": "YEAR"
                  }
                },
                "directApply": true,
                "url": "https://careers.prismdb.dev/jobs/systems-engineer"
              }
            </script>
          </head><body></body></html>
        `);
      }

      if (url === "https://prismdb.dev/careers/frontend-architect") {
        // @graph array containing Organization + JobPosting with array @type and physical jobLocation
        return htmlResponse(`
          <html><head>
            <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@graph": [
                  { "@type": "Organization", "name": "PrismDB" },
                  {
                    "@type": ["Thing", "JobPosting"],
                    "title": "Lead React & TypeScript UI Engineer",
                    "description": "Design real-time SQL observability consoles in React and TypeScript.",
                    "datePosted": "2026-12-25",
                    "employmentType": ["FULL_TIME"],
                    "jobLocation": {
                      "@type": "Place",
                      "address": {
                        "@type": "PostalAddress",
                        "addressLocality": "Chicago",
                        "addressRegion": "IL",
                        "addressCountry": { "@type": "Country", "name": "US" }
                      }
                    },
                    "directApply": false
                  }
                ]
              }
            </script>
          </head></html>
        `);
      }

      if (url === "https://jobs.ashbyhq.com/prismdb/123e4567-e89b-12d3-a456-426614174111") {
        // Top-level Array JSON-LD
        return htmlResponse(`
          <html><head>
            <script type="application/ld+json">
              [
                {
                  "@type": "JobPosting",
                  "title": "AI Query Optimizer Intern",
                  "description": "Summer internship working on learned cardinality estimation with Python and PyTorch.",
                  "datePosted": "2026-12-24T09:00:00Z",
                  "employmentType": "INTERN",
                  "jobLocationType": "TELECOMMUTE"
                }
              ]
            </script>
          </head></html>
        `);
      }

      return htmlResponse("<html><body>No JSON-LD here</body></html>");
    };

    const jobs = await harvestEmployerSitemapAndJsonLd(
      "prismdb.dev",
      "PrismDB",
      "https://prismdb.dev",
      { fetchFn: mockEmployerFetch }
    );

    expect(fetchedUrls.length).toBeLessThanOrEqual(MAX_EMPLOYER_SUBREQUESTS);
    expect(fetchedUrls).toHaveLength(5);
    expect(jobs).toHaveLength(3);

    const storageJob = jobs[0]!;
    expect(storageJob.externalId).toBe("PRISM-SYS-01");
    expect(storageJob.companyDomain).toBe("prismdb.dev");
    expect(storageJob.title).toBe("Principal Storage Systems Engineer");
    expect(storageJob.isRemote).toBe(true);
    expect(storageJob.remoteScope).toBe("us_only");
    expect(storageJob.isAsyncFriendly).toBe(true);
    expect(storageJob.seniorityLevel).toBe("lead");
    expect(storageJob.salaryMin).toBe(190000);
    expect(storageJob.salaryMax).toBe(240000);
    expect(storageJob.directApply).toBe(true);

    const uiJob = jobs[1]!;
    expect(uiJob.title).toBe("Lead React & TypeScript UI Engineer");
    expect(uiJob.location).toBe("Chicago, IL, US");
    expect(uiJob.isRemote).toBe(false);
    expect(uiJob.remoteScope).toBe("onsite");
    expect(uiJob.techCategory).toBe("frontend_ui");
    expect(uiJob.applyUrl).toBe("https://prismdb.dev/careers/frontend-architect");
    expect(uiJob.directApply).toBe(false);

    const internJob = jobs[2]!;
    expect(internJob.employmentType).toBe("internship");
    expect(internJob.seniorityLevel).toBe("intern");
    expect(internJob.remoteScope).toBe("worldwide");
    expect(internJob.techCategory).toBe("ai_ml");
  });

  it("blocks malicious HTTP 302 redirects from an HTTPS careers URL to an internal SSRF target", async () => {
    const redirectToLoopback: FetchLike = async (url) => {
      if (url === "https://safe-startup.dev/careers") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const jobs = await harvestEmployerSitemapAndJsonLd(
      "safe-startup.dev",
      "Safe Startup",
      "https://safe-startup.dev/careers",
      { fetchFn: redirectToLoopback, maxSubrequests: 1 }
    );
    expect(jobs).toEqual([]);
  });

  it("recovers valid JSON-LD siblings when one script tag contains malformed JSON", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">{ broken json !!!</script>
        <script type="application/ld+json; charset=utf-8">
          <!--
          {
            "@context": "https://schema.org",
            "@type": "JobPosting",
            "title": "Backend Go Engineer",
            "description": "Build Go microservices.",
            "jobLocationType": "TELECOMMUTE",
            "url": "/jobs/backend-go-engineer"
          }
          -->
        </script>
      </head></html>
    `;
    const postings = extractJsonLdJobPostings(
      html,
      "https://meridian.dev/careers",
      "meridian.dev",
      "Meridian"
    );
    expect(postings).toHaveLength(1);
    expect(postings[0]?.applyUrl).toBe("https://meridian.dev/jobs/backend-go-engineer");
  });
});

describe("D1 Persistence — harvestAndPersistFreeFeeds", () => {
  it("upserts companies, career pages, open jobs, preserves existing company IDs on domain conflict, and logs summary", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const careerPageRepo = new CareerPageRepository(db);
    const jobRepo = new JobRepository(db);
    const logRepo = new LogRepository(db);

    // Pre-seed an existing company to prove foreign-key safe upsert on existing domain
    await companyRepo.upsert({
      id: "comp_existing_prism",
      domain: "prismdb.dev",
      name: "PrismDB Inc",
      websiteUrl: "https://prismdb.dev",
      techStack: ["Rust"],
      socialLinks: {},
      discoverySource: "seed",
      createdAt: 1_766_000_000_000,
      updatedAt: 1_766_000_000_000,
    });

    const mockAllChannelsFetch: FetchLike = async (url) => {
      if (url.startsWith("https://jobicy.com/api/v2/remote-jobs")) {
        return jsonResponse({
          jobs: [
            {
              id: 8801,
              url: "https://jobicy.com/jobs/8801-senior-platform-engineer",
              jobTitle: "Senior Platform Engineer",
              companyName: "Skyline Cloud",
              companySlug: "skyline-cloud",
              jobIndustry: ["DevOps"],
              jobType: ["Full-Time"],
              jobGeo: "Worldwide",
              pubDate: "2026-12-28T10:00:00Z",
              salaryMin: 150000,
              salaryMax: 185000,
              salaryCurrency: "USD",
            },
          ],
        });
      }
      if (url.startsWith("https://himalayas.app/jobs/api")) {
        return jsonResponse({
          jobs: [
            {
              guid: "https://himalayas.app/companies/kestrel-ai/jobs/ml-engineer",
              title: "Machine Learning Engineer",
              excerpt: "Train multimodal models in Python and PyTorch.",
              companyName: "Kestrel AI",
              companySlug: "kestrel-ai",
              employmentType: "Full Time",
              pubDate: 1766910000,
              applicationLink:
                "https://jobs.ashbyhq.com/kestrel-ai/123e4567-e89b-12d3-a456-426614174222",
            },
          ],
        });
      }
      if (url === "https://prismdb.dev/careers") {
        return htmlResponse(`
          <html><head>
            <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@type": "JobPosting",
                "identifier": "PRISM-CORE-9",
                "title": "Distributed Query Engine Engineer",
                "description": "Write vectorized SQL execution operators in Rust.",
                "datePosted": "2026-12-29T01:00:00Z",
                "employmentType": "FULL_TIME",
                "jobLocationType": "TELECOMMUTE",
                "url": "https://prismdb.dev/careers/distributed-query-engine-engineer"
              }
            </script>
          </head></html>
        `);
      }
      return htmlResponse("Not Found", 404);
    };

    const summary = await harvestAndPersistFreeFeeds(db, {
      limitPerFeed: 10,
      employers: [
        {
          companyDomain: "prismdb.dev",
          companyName: "PrismDB",
          baseOrCareersUrl: "https://prismdb.dev/careers",
        },
      ],
      fetchFn: mockAllChannelsFetch,
    });

    expect(summary.jobicyCount).toBe(1);
    expect(summary.himalayasCount).toBe(1);
    expect(summary.employerJsonLdCount).toBe(1);
    expect(summary.totalHarvested).toBe(3);
    expect(summary.companiesUpserted).toBe(3);
    expect(summary.jobsImported).toBe(3);

    const prismCompany = await companyRepo.findByDomain("prismdb.dev");
    expect(prismCompany?.id).toBe("comp_existing_prism");

    const prismPages = await careerPageRepo.findByCompanyId("comp_existing_prism");
    expect(prismPages).toHaveLength(1);
    expect(prismPages[0]?.pageType).toBe("internal_page");

    const allOpenJobs = await jobRepo.list({ limit: 20 });
    expect(allOpenJobs).toHaveLength(3);
    const prismJob = allOpenJobs.find((j) => j.companyId === "comp_existing_prism");
    expect(prismJob?.title).toBe("Distributed Query Engine Engineer");

    const recentLogs = await logRepo.getRecent(10);
    expect(recentLogs.some((l) => l.agentName === "free_feeds_harvester" && l.status === "success")).toBe(
      true
    );

    // Re-running via FreeFeedsHarvester class instance refreshes canonically without duplicating rows
    const harvester = new FreeFeedsHarvester();
    const rerun = await harvester.ingestIntoDatabase(db, summary.jobs);
    expect(rerun.jobsImported).toBe(3);
    expect(await jobRepo.list({ limit: 20 })).toHaveLength(3);
  });
});
