import { describe, it, expect, beforeEach, vi } from "vitest";
import { DiscoveryAgent } from "../src/agents/discovery-agent.js";
import { CompanyProfilerAgent } from "../src/agents/profiler-agent.js";
import { CareerHunterAgent } from "../src/agents/career-hunter-agent.js";
import { JobExtractorAgent } from "../src/agents/job-extractor-agent.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CompanyRepository,
  CareerPageRepository,
  JobRepository,
  LogRepository,
} from "../src/db/repositories.js";
import { MOCK_FIXTURES } from "../src/demo/mock-seed.js";
import { PipelineOrchestrator } from "../src/orchestrator/dispatcher.js";
import { Job } from "../src/types/domain.js";

describe("Decoupled Agent Pipeline Suite", () => {
  let db: InMemoryD1Database;
  let companyRepo: CompanyRepository;
  let careerPageRepo: CareerPageRepository;
  let jobRepo: JobRepository;
  let logRepo: LogRepository;

  beforeEach(() => {
    db = new InMemoryD1Database();
    companyRepo = new CompanyRepository(db);
    careerPageRepo = new CareerPageRepository(db);
    jobRepo = new JobRepository(db);
    logRepo = new LogRepository(db);

    // Mock fetch for deterministic testing
    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();

      for (const fix of MOCK_FIXTURES) {
        if (urlStr === fix.url || urlStr === `${fix.url}/`) {
          return new Response(fix.homepageHtml, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }
        if (fix.careerPages[urlStr]) {
          return new Response(fix.careerPages[urlStr]!, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }
      }
      return new Response("Not found", { status: 404 });
    };
  });

  describe("Agent 1: DiscoveryAgent", () => {
    it("should extract domain and emit ProfileMessage for valid micro-companies", async () => {
      const agent = new DiscoveryAgent(logRepo);
      const res = await agent.process({
        type: "DISCOVER_SEED",
        traceId: "test_trace_1",
        source: "seed_list",
        sourceUrl: "https://tinysaas.dev/some-landing-page?utm_source=twitter",
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value).toHaveLength(1);
      expect(res.value[0]?.domain).toBe("tinysaas.dev");
      expect(res.value[0]?.originUrl).toBe("https://tinysaas.dev");
    });

    it("should reject mainstream corporate aggregators (LinkedIn, Indeed, Google)", async () => {
      const agent = new DiscoveryAgent(logRepo);
      const res = await agent.process({
        type: "DISCOVER_SEED",
        traceId: "test_trace_2",
        source: "seed_list",
        sourceUrl: "https://www.linkedin.com/jobs/view/123",
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value).toHaveLength(0);
    });

    it("should reject job-board aggregators such as Adzuna", async () => {
      const agent = new DiscoveryAgent(logRepo);
      const res = await agent.process({
        type: "DISCOVER_SEED",
        traceId: "test_trace_adzuna",
        source: "seed_list",
        sourceUrl: "https://www.adzuna.co.uk/jobs/careers",
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value).toHaveLength(0);
    });
  });

  describe("Agent 2: CompanyProfilerAgent", () => {
    it("should enrich company profile and identify career links", async () => {
      const agent = new CompanyProfilerAgent(companyRepo, logRepo);
      const res = await agent.process({
        type: "PROFILE_COMPANY",
        traceId: "test_trace_3",
        domain: "tinysaas.dev",
        originUrl: "https://tinysaas.dev",
        discoverySource: "seed",
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.domain).toBe("tinysaas.dev");
      expect(res.value.candidateLinks).toContain("https://tinysaas.dev/careers");

      // Verify saved in repository
      const saved = await companyRepo.findByDomain("tinysaas.dev");
      expect(saved).not.toBeNull();
      expect(saved?.name).toBe("TinySaaS");
      expect(saved?.contactEmail).toBe("founders@tinysaas.dev");
      expect(saved?.techStack).toContain("Next.js");
      expect(saved?.socialLinks.twitter).toBe("https://twitter.com/tinysaas_dev");
    });
  });

  describe("Agent 3: CareerHunterAgent", () => {
    it("should verify career page and detect page type", async () => {
      const agent = new CareerHunterAgent(careerPageRepo, logRepo);
      const res = await agent.process({
        type: "HUNT_CAREERS",
        traceId: "test_trace_4",
        companyId: "comp_tinysaas_dev",
        domain: "tinysaas.dev",
        baseUrl: "https://tinysaas.dev",
        candidateLinks: ["https://tinysaas.dev/careers"],
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.length).toBeGreaterThanOrEqual(1);
      expect(res.value[0]?.careerPageUrl).toBe("https://tinysaas.dev/careers");
      expect(res.value[0]?.pageType).toBe("internal_page");
    });
  });

  describe("Agent 4: JobExtractorAgent", () => {
    it("should extract structured job records, salary, skills, and apply targets", async () => {
      const agent = new JobExtractorAgent(jobRepo, logRepo);
      const res = await agent.process({
        type: "EXTRACT_JOBS",
        traceId: "test_trace_5",
        companyId: "comp_tinysaas_dev",
        careerPageId: "page_123",
        careerPageUrl: "https://tinysaas.dev/careers",
        pageType: "internal_page",
        timestamp: Date.now(),
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.length).toBe(2);

      const rustJob = res.value.find((j: Job) => j.title.includes("Rust"));
      expect(rustJob).toBeDefined();
      expect(rustJob?.isRemote).toBe(true);
      expect(rustJob?.remoteScope).toBe("worldwide");
      expect(rustJob?.salaryMin).toBe(110000);
      expect(rustJob?.salaryMax).toBe(140000);
      expect(rustJob?.salaryCurrency).toBe("USD");
      expect(rustJob?.skills).toContain("Rust");
      expect(rustJob?.skills).toContain("TypeScript");
      expect(rustJob?.skills).toContain("Cloudflare");
      expect(rustJob?.applyType).toBe("email");
      expect(rustJob?.applyTarget).toContain("careers@tinysaas.dev");
      expect(rustJob?.contentHash).toBeDefined();
    });
  });

  describe("Remote directory source #108", () => {
    const seed = {
      type: "DISCOVER_SEED" as const,
      traceId: "remote_directory_test",
      source: "remote_directory" as const,
      sourceUrl: "https://tinysaas.dev/careers",
      timestamp: 1,
      retryCount: 0,
    };

    it("retains direct careers path through discovery, profile and extraction without replacing existing company data", async () => {
      const profiler = new CompanyProfilerAgent(companyRepo, logRepo);
      const original = await profiler.process({
        type: "PROFILE_COMPANY", traceId: "old", domain: "tinysaas.dev",
        originUrl: "https://tinysaas.dev", discoverySource: "manual", timestamp: 1, retryCount: 0,
      });
      expect(original.ok).toBe(true);
      const saved = await companyRepo.findByDomain("tinysaas.dev");
      if (!saved) throw new Error("missing fixture company");
      await companyRepo.upsert({ ...saved, name: "Curated Name", tagline: "Curated tagline" });
      const discovery = await new DiscoveryAgent(logRepo).process(seed);
      expect(discovery.ok).toBe(true);
      if (!discovery.ok || !discovery.value[0]) throw new Error("missing discovery message");
      expect(discovery.value[0].directoryUrlHint).toBe(seed.sourceUrl);
      const profile = await profiler.process(discovery.value[0]);
      expect(profile.ok).toBe(true);
      if (!profile.ok) throw profile.error;
      expect(profile.value.companyId).toBe(saved.id);
      expect(profile.value.candidateLinks[0]).toBe(seed.sourceUrl);
      expect(profile.value.directoryHost).toBe("tinysaas.dev");
      expect((await companyRepo.findByDomain("tinysaas.dev"))?.tagline).toBe("Curated tagline");
      const hunt = await new CareerHunterAgent(careerPageRepo, logRepo).process(profile.value);
      expect(hunt.ok).toBe(true);
      if (!hunt.ok || !hunt.value[0]) throw new Error("missing career page");
      expect(hunt.value[0].directoryHost).toBe("tinysaas.dev");
      const extracted = await new JobExtractorAgent(jobRepo, logRepo).process(hunt.value[0]);
      expect(extracted.ok).toBe(true);
      if (!extracted.ok) throw extracted.error;
      expect(extracted.value).toHaveLength(2);
      expect(extracted.value.every(job => job.companyId === saved.id)).toBe(true);
    });

    it("does not treat a hosted ATS tenant or an unsafe host as an employer domain", async () => {
      for (const sourceUrl of ["https://apply.workable.com/avantstay/", "https://127.0.0.1/jobs", "https://github.com./org/jobs", "https://example.com:8443/jobs"]) {
        const result = await new DiscoveryAgent(logRepo).process({ ...seed, sourceUrl });
        expect(result.ok).toBe(true);
        if (!result.ok) throw result.error;
        expect(result.value).toEqual([]);
      }
    });

    it("rejects cross-employer redirects before a second fetch or company write", async () => {
      const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://other-employer.example/careers" } }));
      globalThis.fetch = fetchMock;
      const result = await new CompanyProfilerAgent(companyRepo, logRepo).process({
        type: "PROFILE_COMPANY", traceId: seed.traceId, domain: "tinysaas.dev",
        originUrl: "https://tinysaas.dev", discoverySource: "remote_directory",
        directoryUrlHint: seed.sourceUrl, timestamp: 1, retryCount: 0,
      });
      expect(result.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await companyRepo.findByDomain("tinysaas.dev")).toBeNull();
    });

    it("does not refresh a verified career page owned by a different company", async () => {
      await careerPageRepo.upsert({
        id: "owned-page", companyId: "other_company", url: seed.sourceUrl,
        pageType: "internal_page", status: "active", lastCheckedAt: 123, createdAt: 123,
      });
      const result = await new CareerHunterAgent(careerPageRepo, logRepo).process({
        type: "HUNT_CAREERS", traceId: seed.traceId, companyId: "remote_company",
        domain: "tinysaas.dev", baseUrl: "https://tinysaas.dev", candidateLinks: [seed.sourceUrl],
        directoryHost: "tinysaas.dev", timestamp: 1, retryCount: 0,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) throw result.error;
      expect(result.value).toEqual([]);
      expect((await careerPageRepo.findByUrl(seed.sourceUrl))?.lastCheckedAt).toBe(123);
    });

    it("fails closed before writing when a directory page has more than twenty jobs", async () => {
      const html = Array.from({length: 250}, (_, i) =>
        `<section><h2>Senior Software Engineer ${i}</h2><a href="/jobs/${i}">Apply now</a></section>`).join("");
      globalThis.fetch = vi.fn(async () => new Response(html, {status: 200}));
      const write = vi.spyOn(jobRepo, "upsert");
      const result = await new JobExtractorAgent(jobRepo, logRepo).process({
        type: "EXTRACT_JOBS", traceId: seed.traceId, companyId: "remote_company",
        careerPageId: "page", careerPageUrl: seed.sourceUrl, pageType: "internal_page",
        directoryHost: "tinysaas.dev", timestamp: 1, retryCount: 0,
      });
      expect(result.ok).toBe(false);
      expect(write).not.toHaveBeenCalled();
    });

    it("rejects direct synchronous processing of the reserved directory source", async () => {
      await expect(new PipelineOrchestrator(db).processSeedAsync(seed.sourceUrl, "remote_directory")).rejects.toThrow(/reserved/i);
    });

    it("blocks cross-employer redirects at extraction as well", async () => {
      const fetchMock = vi.fn(async () => new Response(null, {status: 301, headers: { location: "https://other-employer.example/jobs" }}));
      globalThis.fetch = fetchMock;
      const result = await new JobExtractorAgent(jobRepo, logRepo).process({
        type: "EXTRACT_JOBS", traceId: seed.traceId, companyId: "remote_company",
        careerPageId: "page", careerPageUrl: seed.sourceUrl, pageType: "internal_page",
        directoryHost: "tinysaas.dev", timestamp: 1, retryCount: 0,
      });
      expect(result.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await jobRepo.count()).toBe(0);
    });
  });

  describe("End-to-End Pipeline Orchestration", () => {
    it("should run complete decoupled pipeline from seed to extracted jobs", async () => {
      const orchestrator = new PipelineOrchestrator(db);
      const result = await orchestrator.processSeedAsync("https://boutiquelab.vn", "seed_list");

      expect(result.companies.length).toBe(1);
      expect(result.companies[0]?.name).toBe("Boutique Lab");
      expect(result.companies[0]?.locationHint).toContain("Vietnam");

      expect(result.jobs.length).toBe(1);
      expect(result.jobs[0]?.title).toContain("Founding Full-Stack AI Engineer");
      expect(result.jobs[0]?.salaryMin).toBe(40000);
      expect(result.jobs[0]?.applyTarget).toContain("founder@boutiquelab.vn");

      // Verify D1 records count
      const compCount = await orchestrator.companyRepo.count();
      const jobCount = await orchestrator.jobRepo.count();
      expect(compCount).toBe(1);
      expect(jobCount).toBe(1);
    });
  });
});
