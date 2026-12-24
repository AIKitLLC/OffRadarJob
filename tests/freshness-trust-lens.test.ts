import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  classifyFreshnessSla,
  renderFreshnessBadgeSvg,
} from "../src/ui/freshness-badge.js";
import {
  SourceTrustSnapshotSchema,
  collectSourceTrustRecord,
} from "../src/public-data/source-trust.js";
import { SOURCE_TRUST_SNAPSHOT } from "../src/public-data/source-trust-snapshot.js";
import {
  PublicDatasetManifestSchema,
  SourceRegistryFileSchema,
} from "../src/public-data/schemas.js";
import { renderCiSummaryMarkdown, renderUnicodeBar } from "../src/ci/job-summary-lens.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("Freshness SLA SVG badges (#122)", () => {
  const nowMs = Date.parse("2026-12-24T12:00:00Z");

  it("classifies <=7d FRESH, 8..30d AGING, >30d STALE, and null/invalid UNKNOWN", () => {
    expect(classifyFreshnessSla(nowMs - 2 * 86_400_000, nowMs)).toMatchObject({
      status: "FRESH",
      ageDays: 2,
      color: "#059669",
    });
    expect(classifyFreshnessSla(nowMs - 14 * 86_400_000, nowMs)).toMatchObject({
      status: "AGING",
      ageDays: 14,
      color: "#d97706",
    });
    expect(classifyFreshnessSla(nowMs - 45 * 86_400_000, nowMs)).toMatchObject({
      status: "STALE",
      ageDays: 45,
      color: "#dc2626",
    });
    expect(classifyFreshnessSla(null, nowMs)).toMatchObject({
      status: "UNKNOWN",
      ageDays: null,
      color: "#475569",
    });
    expect(classifyFreshnessSla("not-a-date", nowMs)).toMatchObject({
      status: "UNKNOWN",
      ageDays: null,
    });
  });

  it("escapes untrusted XML characters inside rendered SVG badges", () => {
    const svg = renderFreshnessBadgeSvg({
      label: `list:<script>`,
      value: `5 & "open"`,
      color: "#059669",
    });
    expect(svg).toContain("<svg ");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
    expect(svg).toContain("&quot;open&quot;");
  });
});

describe("Source trust collector & zero-fabrication rules (#128)", () => {
  const sampleSource = {
    id: "sample-source",
    name: "Sample Source",
    repo: "org/repo",
    adapter: "json_listings" as const,
    kind: "jobs" as const,
    enabled: true,
    license: "MIT" as const,
    licenseUrl: "https://github.com/org/repo/blob/main/LICENSE",
    licenseVerifiedAt: "2026-12-24",
    attribution: "org/repo (MIT)",
    homepageUrl: "https://github.com/org/repo",
  };

  it("records VERIFIED on HTTP 200 and Scorecard 200, never fabricates PASS on non-200", async () => {
    const okFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url.includes("api.github.com")) {
        return new Response(
          JSON.stringify({ archived: false, pushed_at: "2026-12-20T00:00:00Z", default_branch: "main" }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ score: 7.2, date: "2026-12-18" }), { status: 200 });
    };
    const ok = await collectSourceTrustRecord(sampleSource, { fetchImpl: okFetch });
    expect(ok.status).toBe("VERIFIED");
    expect(ok.sourceRepoReachable).toBe(true);
    expect(ok.scorecardStatus).toBe("VERIFIED");
    expect(ok.scorecardScore).toBe(7.2);

    const archivedFetch: typeof fetch = async (input) => {
      if (input.toString().includes("api.github.com")) {
        return new Response(JSON.stringify({ archived: true, pushed_at: "2024-01-01T00:00:00Z" }), { status: 200 });
      }
      return new Response("", { status: 404 });
    };
    const arch = await collectSourceTrustRecord(sampleSource, { fetchImpl: archivedFetch });
    expect(arch.status).toBe("ARCHIVED");
    expect(arch.scorecardStatus).toBe("UNATTESTED");
    expect(arch.scorecardScore).toBeNull();

    const notFoundFetch: typeof fetch = async () => new Response("", { status: 404 });
    const nf = await collectSourceTrustRecord(sampleSource, { fetchImpl: notFoundFetch });
    expect(nf.status).toBe("UNREACHABLE");
    expect(nf.sourceRepoReachable).toBe(false);
    expect(nf.scorecardStatus).toBe("UNATTESTED");

    const rlFetch: typeof fetch = async () => new Response("", { status: 429 });
    const rl = await collectSourceTrustRecord(sampleSource, { fetchImpl: rlFetch });
    expect(rl.status).toBe("RATE_LIMITED");
    expect(rl.sourceRepoReachable).toBeNull();
    expect(rl.scorecardStatus).toBe("RATE_LIMITED");

    const errFetch: typeof fetch = async () => {
      throw new Error("network down");
    };
    const unk = await collectSourceTrustRecord(sampleSource, { fetchImpl: errFetch });
    expect(unk.status).toBe("UNKNOWN");
    expect(unk.sourceRepoReachable).toBeNull();
    expect(unk.scorecardStatus).toBe("UNKNOWN");
  });

  it("keeps data/trust/source-trust-v1.json in exact sync with TS snapshot and all 12 sources", () => {
    const rawTrust = JSON.parse(
      readFileSync(join(process.cwd(), "data", "trust", "source-trust-v1.json"), "utf8")
    );
    const parsedTrust = SourceTrustSnapshotSchema.parse(rawTrust);
    expect(parsedTrust).toEqual(SOURCE_TRUST_SNAPSHOT);

    const rawSources = JSON.parse(
      readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8")
    );
    const registry = SourceRegistryFileSchema.parse(rawSources);
    const trustIds = new Set(parsedTrust.sources.map((s) => s.sourceId));
    expect(parsedTrust.summary.totalSources).toBe(registry.sources.length);
    for (const s of registry.sources) {
      expect(trustIds.has(s.id)).toBe(true);
    }
  });
});

describe("Badge & source-trust HTTP endpoints + CI lens summary (#122, #123, #128)", () => {
  it("serves /badge/list/:slug.svg, /badge/source/:id.svg, /api/public-data/source-trust.json, and manifest link", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    await companyRepo.upsert({
      id: "comp_b1",
      domain: "badgelabs.example",
      name: "Badge Labs",
      websiteUrl: "https://badgelabs.example",
      techStack: ["TypeScript"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: false,
      usRegion: "remote",
      createdAt: now,
      updatedAt: now,
    });
    await jobRepo.upsert({
      id: "job_b1",
      companyId: "comp_b1",
      careerPageId: "page_b1",
      companyName: "Badge Labs",
      title: "Senior Platform Engineer",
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
      skills: ["TypeScript"],
      descriptionSummary: "Build distributed edge services.",
      applyType: "url",
      applyTarget: "https://job-boards.greenhouse.io/badgelabs/jobs/123456",
      status: "open",
      contentHash: "hash_b1",
      firstSeenAt: now,
      lastSeenAt: now,
      lastVerifiedAt: now,
      linkStatus: "ok",
      usRegion: "remote",
      isMidwest: false,
    });

    const listBadge = await worker.fetch(
      new Request("https://jobs.ai-kit.net/badge/list/worldwide-remote.svg"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(listBadge.status).toBe(200);
    expect(listBadge.headers.get("Content-Type")).toContain("image/svg+xml");
    const listSvg = await listBadge.text();
    expect(listSvg).toContain("list:worldwide-remote");
    expect(listSvg).toContain("1 role");

    const listMissing = await worker.fetch(
      new Request("https://jobs.ai-kit.net/badge/list/does-not-exist.svg"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(listMissing.status).toBe(404);

    const srcBadge = await worker.fetch(
      new Request("https://jobs.ai-kit.net/badge/source/awesome-remote-job.svg"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(srcBadge.status).toBe(200);
    expect(srcBadge.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(await srcBadge.text()).toContain("awesome-remote-job");

    const srcMissing = await worker.fetch(
      new Request("https://jobs.ai-kit.net/badge/source/missing.svg"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(srcMissing.status).toBe(404);

    const trustRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/public-data/source-trust.json"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(trustRes.status).toBe(200);
    const trustJson = SourceTrustSnapshotSchema.parse(await trustRes.json());
    expect(trustJson.summary.totalSources).toBe(12);

    const manifestRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/public-data/manifest"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(manifestRes.status).toBe(200);
    const manifestJson = (await manifestRes.json()) as { sourceTrustUrl?: string };
    expect(manifestJson.sourceTrustUrl).toBe(
      "https://jobs.ai-kit.net/api/public-data/source-trust.json"
    );
  });

  it("renders deterministic zero-secret CI Lens summary with Mermaid and Unicode bars", () => {
    const datasetManifest = PublicDatasetManifestSchema.parse(
      JSON.parse(readFileSync(join(process.cwd(), "data", "published", "manifest.json"), "utf8"))
    );
    const md = renderCiSummaryMarkdown({
      datasetManifest,
      sourceTrust: SOURCE_TRUST_SNAPSHOT,
    });
    expect(md).toContain("```mermaid");
    expect(md).toContain("pie showData");
    expect(md).toContain("xychart-beta");
    expect(md).toContain("█");
    expect(renderUnicodeBar(50, 10)).toBe("█████░░░░░");
    expect(md).not.toMatch(/BEARER\s+[A-Za-z0-9]{12,}/i);
  });
});
