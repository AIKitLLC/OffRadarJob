import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import { PUBLIC_READ_ONLY_MCP_TOOLS } from "../src/mcp/mcp-server.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";
import {
  buildProvenanceGraph,
  buildTrustSummary,
  querySourceProvenance,
} from "../src/public-data/provenance-graph.js";
import type { SourceTrustSnapshot } from "../src/public-data/source-trust.js";
import type { Company, Job } from "../src/types/domain.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const BASE_SNAPSHOT: SourceTrustSnapshot = {
  schemaVersion: 1,
  format: "offradar-source-trust/v1",
  generatedAt: "2026-12-29T13:00:00.000Z",
  policy: {
    zeroAuthTier1Only: true,
    noFabricatedPass: true,
    wasmNetworkFree: true,
  },
  summary: {
    totalSources: 2,
    VERIFIED: 2,
    ARCHIVED: 0,
    UNREACHABLE: 0,
    RATE_LIMITED: 0,
    UNATTESTED: 0,
    UNKNOWN: 0,
    scorecardVerified: 1,
  },
  sources: [
    {
      sourceId: "src-alpha",
      name: "Alpha Jobs",
      repo: "example-org/alpha-jobs",
      license: "MIT",
      licenseVerifiedAt: "2026-12-29",
      status: "VERIFIED",
      httpStatus: 200,
      sourceRepoReachable: true,
      archived: false,
      pushedAt: "2026-12-28T00:00:00Z",
      pinnedSha: "1111111111111111111111111111111111111111",
      defaultBranch: "main",
      scorecardScore: 7.5,
      scorecardStatus: "VERIFIED",
      scorecardDate: "2026-12-20",
      checkedAt: "2026-12-29T13:00:00.000Z",
    },
    {
      sourceId: "src-beta",
      name: "Beta Companies",
      repo: "example-org/beta-companies",
      license: "CC0-1.0",
      licenseVerifiedAt: "2026-12-29",
      status: "VERIFIED",
      httpStatus: 200,
      sourceRepoReachable: true,
      archived: false,
      pushedAt: "2026-12-27T00:00:00Z",
      pinnedSha: "2222222222222222222222222222222222222222",
      defaultBranch: "main",
      scorecardScore: null,
      scorecardStatus: "UNATTESTED",
      scorecardDate: null,
      checkedAt: "2026-12-29T13:00:00.000Z",
    },
  ],
};

describe("Issue #130: Employer/ATS/Tech-Stack provenance graph & get_source_provenance MCP tool", () => {
  it("reports honest PASS / WARN (stale/rate-limited) / FAIL (unreachable) / UNATTESTED (missing snapshot)", () => {
    const freshNow = Date.parse("2026-12-29T18:00:00.000Z");
    const fresh = buildTrustSummary(BASE_SNAPSHOT, freshNow);
    expect(fresh.status).toBe("PASS");
    expect(fresh.stale).toBe(false);
    expect(fresh.totalSources).toBe(2);

    const staleNow = Date.parse("2027-01-20T00:00:00.000Z");
    const stale = buildTrustSummary(BASE_SNAPSHOT, staleNow);
    expect(stale.status).toBe("WARN");
    expect(stale.stale).toBe(true);

    expect(buildTrustSummary(null, freshNow).status).toBe("UNATTESTED");

    const deadSnap: SourceTrustSnapshot = {
      ...BASE_SNAPSHOT,
      summary: { ...BASE_SNAPSHOT.summary, VERIFIED: 1, UNREACHABLE: 1 },
      sources: [
        BASE_SNAPSHOT.sources[0]!,
        { ...BASE_SNAPSHOT.sources[1]!, status: "UNREACHABLE", sourceRepoReachable: false, httpStatus: 404 },
      ],
    };
    expect(buildTrustSummary(deadSnap, freshNow).status).toBe("FAIL");

    const rlSnap: SourceTrustSnapshot = {
      ...BASE_SNAPSHOT,
      summary: { ...BASE_SNAPSHOT.summary, VERIFIED: 1, RATE_LIMITED: 1 },
      sources: [
        BASE_SNAPSHOT.sources[0]!,
        { ...BASE_SNAPSHOT.sources[1]!, status: "RATE_LIMITED", sourceRepoReachable: null, httpStatus: 429 },
      ],
    };
    expect(buildTrustSummary(rlSnap, freshNow).status).toBe("WARN");
  });

  it("builds deterministic provenance graph edges across sources, ATS brands, and tech stack", () => {
    const g1 = buildProvenanceGraph({
      snapshot: BASE_SNAPSHOT,
      companies: [
        { sourceId: "src-beta", techStack: ["TypeScript", "SQLite"], careersUrl: "https://jobs.ashbyhq.com/beta" },
      ],
      jobs: [
        { sourceId: "src-alpha", applyTarget: "https://boards.greenhouse.io/alpha/jobs/1", skills: ["TypeScript", "Rust"] },
        { sourceId: "src-alpha", applyTarget: "https://jobs.smartrecruiters.com/alpha/2", skills: ["Rust"] },
      ],
      nowMs: Date.parse("2026-12-29T18:00:00.000Z"),
    });

    expect(g1.sources.find((s) => s.sourceId === "src-alpha")?.linkedJobs).toBe(2);
    expect(g1.sources.find((s) => s.sourceId === "src-beta")?.linkedCompanies).toBe(1);
    expect(g1.atsDistribution.map((b) => b.id)).toEqual(["ashby", "greenhouse", "smartrecruiters"]);
    expect(g1.topTech[0]).toEqual({ id: "rust", count: 2 });
    expect(g1.topTech[1]).toEqual({ id: "typescript", count: 2 });

    const missing = querySourceProvenance({ source_id: "nonexistent-source" }, BASE_SNAPSHOT);
    expect(missing.found).toBe(false);
    expect(missing.status).toBe("UNKNOWN");
  });

  it("exposes get_source_provenance publicly on MCP and adds backwards-compatible trustSummary to search_jobs/list_companies", async () => {
    expect(PUBLIC_READ_ONLY_MCP_TOOLS.has("get_source_provenance")).toBe(true);

    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const postAnon = async (body: unknown) => {
      const res = await worker.fetch(
        new Request("https://jobs.ai-kit.net/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        tgEnv({ DB: db }),
        mockCtx
      );
      expect(res.status).toBe(200);
      return (await res.json()) as { result: Record<string, any> };
    };

    const company: Company = {
      id: "comp_prov_1",
      domain: "provlabs.example",
      name: "Prov Labs",
      websiteUrl: "https://provlabs.example",
      techStack: ["TypeScript", "Cloudflare"],
      socialLinks: {},
      locationHint: "Chicago, IL",
      discoverySource: "seed",
      createdAt: 1000,
      updatedAt: 1000,
    };
    const job: Job = {
      id: "job_prov_1",
      companyId: company.id,
      careerPageId: "cp_prov_1",
      title: "Staff Platform Engineer",
      status: "open",
      employmentType: "full-time",
      seniorityLevel: "senior",
      techCategory: "backend_systems",
      skills: ["TypeScript", "Rust"],
      isRemote: true,
      remoteScope: "us_only",
      location: "Remote (US)",
      isTechRole: true,
      applyType: "url",
      applyTarget: "https://jobs.ashbyhq.com/provlabs/00000000-0000-4000-8000-000000000001",
      contentHash: "hash_prov_1",
      firstSeenAt: 2000,
      lastSeenAt: 2000,
    };
    await companyRepo.upsert(company);
    await jobRepo.upsert(job);

    const listRes = await postAnon({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const tools = listRes.result.tools as Array<{ name: string; annotations?: Record<string, boolean> }>;
    const provTool = tools.find((t) => t.name === "get_source_provenance");
    expect(provTool).toBeDefined();
    expect(provTool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });

    const allProv = await postAnon({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_source_provenance", arguments: { include_graph: true } },
    });
    expect(allProv.result.structuredContent.found).toBe(true);
    expect(allProv.result.structuredContent.sources.length).toBe(16);
    expect(allProv.result.structuredContent.graph.atsDistribution[0]?.id).toBe("ashby");

    const oneProv = await postAnon({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_source_provenance", arguments: { source_id: "resumax-new-grad-tech-jobs" } },
    });
    expect(oneProv.result.structuredContent.found).toBe(true);
    expect(oneProv.result.structuredContent.source.license).toBe("MIT");

    const missingProv = await postAnon({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_source_provenance", arguments: { source_id: "does-not-exist" } },
    });
    expect(missingProv.result.structuredContent.found).toBe(false);
    expect(missingProv.result.structuredContent.status).toBe("UNKNOWN");

    const searchRes = await postAnon({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "search_jobs", arguments: { query: "Platform" } },
    });
    expect(searchRes.result.structuredContent.jobs.length).toBe(1);
    expect(searchRes.result.structuredContent.trustSummary.totalSources).toBe(16);

    const compRes = await postAnon({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "list_companies", arguments: { search: "Prov" } },
    });
    expect(compRes.result.structuredContent.companies.length).toBe(1);
    expect(compRes.result.structuredContent.trustSummary.totalSources).toBe(16);
  });
});
