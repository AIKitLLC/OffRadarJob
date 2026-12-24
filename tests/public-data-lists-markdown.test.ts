import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPublicDataset } from "../src/public-data/builder.js";
import {
  DEFAULT_OFFRADAR_API_COHORTS,
  gatherFromSource,
  gatherOffRadarPublicApi,
} from "../src/public-data/github-gather.js";
import {
  buildMarkdownLists,
  escapeMarkdownCell,
  formatMarkdownApplyCell,
  MARKDOWN_LIST_DEFINITIONS,
} from "../src/public-data/markdown-lists.js";
import {
  detectSecret,
  findPersonalEmails,
  findPhoneNumbers,
  hasTrackingParams,
} from "../src/public-data/sanitize.js";
import {
  MAX_PUBLISHED_BYTES,
  type PublicJobRecord,
  type SourceRegistryEntry,
} from "../src/public-data/schemas.js";

const NOW = "2026-12-24T12:00:00.000Z";
const COMBINED_SIZE_LIMIT_BYTES = Math.floor(3.5 * 1024 * 1024);

function makeJob(overrides: Partial<PublicJobRecord> = {}): PublicJobRecord {
  return {
    id: "job_acme_001",
    companyName: "Acme Corp",
    companyDomain: "acme.dev",
    title: "Senior Systems Engineer",
    location: "Remote (Worldwide)",
    isRemote: true,
    remoteScope: "worldwide",
    employmentType: "full-time",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    isAsyncFriendly: false,
    usRegion: "remote",
    applyType: "url",
    applyTarget: "https://acme.dev/jobs/systems-1",
    summary: "Build reliable distributed systems in Rust and TypeScript.",
    skills: ["Rust", "TypeScript"],
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    postedAt: NOW,
    sourceId: "test-source",
    sourceRepo: "AIKitLLC/OffRadarJob",
    sourceUrl: "https://github.com/AIKitLLC/OffRadarJob",
    license: "MIT",
    attribution: "Test Source (MIT)",
    contributor: null,
    verifiedAt: NOW,
    status: "open",
    ...overrides,
  };
}

function makeApiSource(overrides: Partial<SourceRegistryEntry> = {}): SourceRegistryEntry {
  return {
    id: "offradarjob-live-api",
    name: "OffRadarJob Public REST API",
    repo: "AIKitLLC/OffRadarJob",
    adapter: "offradar_public_api",
    kind: "both",
    enabled: true,
    license: "MIT",
    licenseUrl: "https://github.com/AIKitLLC/OffRadarJob/blob/main/LICENSE",
    licenseVerifiedAt: "2026-12-24",
    defaultBranch: "main",
    endpoint: "https://jobs.ai-kit.net",
    maxRecords: 900,
    maxAgeDays: 90,
    attribution: "OffRadarJob first-party public API (MIT)",
    homepageUrl: "https://jobs.ai-kit.net",
    ...overrides,
  };
}

describe("markdown-lists escaping & formatting", () => {
  it("escapes pipes, brackets, angle brackets, backslashes, and newlines", () => {
    const hostile = "Acme | <script>alert(1)</script>\n[click](evil)\\path";
    const escaped = escapeMarkdownCell(hostile, 200);
    expect(escaped).not.toContain("\n");
    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("\\|");
    expect(escaped).toContain("\\[click\\]");
    expect(escaped).toContain("&lt;script&gt;");
    expect(escaped).toContain("&lt;/script&gt;");
    expect(escaped).toContain("\\\\path");
    expect(escapeMarkdownCell("")).toBe("—");
    expect(escapeMarkdownCell(null)).toBe("—");
  });

  it("formats apply cells safely, strips tracking params, and blocks unsafe schemes", () => {
    expect(
      formatMarkdownApplyCell({
        applyType: "url",
        applyTarget: "https://jobs.lever.co/acme/role-1?utm_source=x&fbclid=y",
      })
    ).toBe("[Apply](https://jobs.lever.co/acme/role-1)");

    expect(
      formatMarkdownApplyCell({
        applyType: "url",
        applyTarget: "https://acme.dev/jobs/eng_(remote)",
      })
    ).toBe("[Apply](https://acme.dev/jobs/eng_%28remote%29)");

    expect(
      formatMarkdownApplyCell({
        applyType: "url",
        applyTarget: "javascript:alert(1)",
      })
    ).toBe("—");

    expect(
      formatMarkdownApplyCell({
        applyType: "email",
        applyTarget: "careers@acme.dev",
      })
    ).toBe("`careers@acme.dev`");

    expect(
      formatMarkdownApplyCell({
        applyType: "email",
        applyTarget: "john.doe@acme.dev",
      })
    ).toBe("—");
  });
});

describe("buildMarkdownLists determinism & coverage", () => {
  it("emits byte-identical Markdown tables with expected headers and live counts", () => {
    const jobs: PublicJobRecord[] = [
      makeJob({
        id: "job_ww_1",
        companyName: "Zeta | Labs",
        companyDomain: "zeta.dev",
        title: "Staff Engineer <Rust>",
        location: "Remote Worldwide",
        remoteScope: "worldwide",
        isRemote: true,
        isAsyncFriendly: true,
        applyTarget: "https://zeta.dev/jobs/staff-rust?utm_campaign=test",
      }),
      makeJob({
        id: "job_mw_1",
        companyName: "Heartland Systems",
        companyDomain: "heartland.dev",
        title: "Backend Engineer",
        location: "Chicago, IL",
        remoteScope: "hybrid",
        isRemote: false,
        usRegion: "midwest",
        isTechRole: true,
        applyTarget: "https://heartland.dev/jobs/backend-2",
      }),
      makeJob({
        id: "job_ng_1",
        companyName: "LaunchPad",
        companyDomain: "launchpad.dev",
        title: "New Grad Software Engineer",
        location: "Remote (US)",
        remoteScope: "us_only",
        isRemote: true,
        seniorityLevel: "new_grad",
        employmentType: "full-time",
        applyTarget: "https://launchpad.dev/jobs/new-grad-1",
      }),
      makeJob({
        id: "job_ct_1",
        companyName: "FlexOps",
        companyDomain: "flexops.dev",
        title: "Platform Engineer (Contract)",
        location: "Remote (EMEA)",
        remoteScope: "emea_eu",
        isRemote: true,
        employmentType: "contract",
        applyTarget: "https://flexops.dev/jobs/platform-contract",
      }),
    ];

    const dataset = buildPublicDataset({ companies: [], jobs, generatedAt: NOW });
    const first = buildMarkdownLists(dataset.jobs, dataset.manifest);
    const second = buildMarkdownLists(dataset.jobs, dataset.manifest);

    expect(first.indexMarkdown).toBe(second.indexMarkdown);
    expect(first.files).toEqual(second.files);

    // Index checks
    expect(first.indexMarkdown).toContain("Submit a Job");
    expect(first.indexMarkdown).toContain("Download Jobs NDJSON");
    expect(first.indexMarkdown).toContain("MIT");
    expect(first.indexMarkdown).toContain("https://jobs.ai-kit.net/lists");

    const byName = new Map(first.files.map((f) => [f.filename, f]));
    expect(byName.get("WORLDWIDE-REMOTE.md")?.totalMatching).toBe(1);
    expect(byName.get("ALL-REMOTE.md")?.totalMatching).toBe(3);
    expect(byName.get("MIDWEST-TECH.md")?.totalMatching).toBe(1);
    expect(byName.get("NEW-GRAD-AND-INTERN.md")?.totalMatching).toBe(1);
    expect(byName.get("CONTRACT-AND-ASYNC.md")?.totalMatching).toBe(2);

    const ww = byName.get("WORLDWIDE-REMOTE.md")!.content;
    expect(ww).toContain("| Company | Role | Remote Scope | Employment | Location | Apply | License |");
    expect(ww).toContain("Zeta \\| Labs");
    expect(ww).toContain("Staff Engineer &lt;Rust&gt;");
    expect(ww).not.toContain("utm_campaign=");
  });
});

describe("offradar_public_api multi-cohort pagination", () => {
  it("paginates across all configured cohorts and multiple company pages with deduplication", async () => {
    const requestedUrls: string[] = [];

    const mockFetch = async (input: string | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();
      requestedUrls.push(urlStr);
      const parsed = new URL(urlStr);
      const page = Number(parsed.searchParams.get("page") ?? "1");
      const limit = Number(parsed.searchParams.get("limit") ?? "100");
      expect(limit).toBeLessThanOrEqual(100);

      if (parsed.pathname === "/api/companies") {
        if (page === 1) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  name: "Alpha Co",
                  websiteUrl: "https://alpha.example.com",
                  contactEmail: "private.ceo@alpha.example.com",
                  locationHint: "Chicago, IL",
                },
              ],
              pagination: { page: 1, limit, total: 2, totalPages: 2, hasNext: true, hasPrev: false },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                name: "Alpha Duplicate",
                websiteUrl: "https://alpha.example.com",
                locationHint: "Chicago, IL",
              },
              {
                name: "Beta Co",
                websiteUrl: "https://beta.example.com",
                locationHint: "Remote",
              },
            ],
            pagination: { page: 2, limit, total: 2, totalPages: 2, hasNext: false, hasPrev: true },
          }),
          { status: 200 }
        );
      }

      // Jobs cohorts
      const remoteScope = parsed.searchParams.get("remote_scope");
      const region = parsed.searchParams.get("region");
      const grade = parsed.searchParams.get("grade");
      const employmentType = parsed.searchParams.get("employment_type");
      const cohortTag = remoteScope ?? region ?? grade ?? employmentType ?? "all";

      if (cohortTag === "worldwide" && page === 1) {
        return new Response(
          JSON.stringify({
            items: [
              {
                companyName: "SharedCo",
                companyWebsite: "https://shared.example.com",
                title: "Senior Platform Engineer",
                location: "Remote Worldwide",
                isRemote: true,
                remoteScope: "worldwide",
                employmentType: "full-time",
                applyType: "url",
                applyTarget: "https://shared.example.com/jobs/platform-1?utm_source=api",
                status: "open",
              },
            ],
            pagination: { page: 1, limit, total: 2, totalPages: 2, hasNext: true, hasPrev: false },
          }),
          { status: 200 }
        );
      }

      // Return overlapping job on page 1 of all_remote to test deduplication
      if (cohortTag === "all_remote") {
        return new Response(
          JSON.stringify({
            items: [
              {
                companyName: "SharedCo",
                companyWebsite: "https://shared.example.com",
                title: "Senior Platform Engineer",
                location: "Remote Worldwide",
                isRemote: true,
                remoteScope: "worldwide",
                employmentType: "full-time",
                applyType: "url",
                applyTarget: "https://shared.example.com/jobs/platform-1",
                status: "open",
              },
            ],
            pagination: { page: 1, limit, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          items: [
            {
              companyName: `Co-${cohortTag}-p${page}`,
              companyWebsite: `https://${cohortTag.replace(/[^a-z0-9]/g, "")}${page}.example.com`,
              title: `Engineer (${cohortTag} p${page})`,
              location: cohortTag === "midwest" ? "Madison, WI" : "Remote (US)",
              isRemote: cohortTag !== "midwest",
              remoteScope: cohortTag === "worldwide" ? "worldwide" : "us_only",
              employmentType: cohortTag === "contract" ? "contract" : "full-time",
              applyType: "url",
              applyTarget: `https://${cohortTag.replace(/[^a-z0-9]/g, "")}${page}.example.com/jobs/eng-1`,
              status: "open",
            },
          ],
          pagination: { page, limit, total: 1, totalPages: page, hasNext: false, hasPrev: page > 1 },
        }),
        { status: 200 }
      );
    };

    const source = makeApiSource();
    const res = await gatherFromSource(source, { fetchFn: mockFetch, now: NOW });

    // Confirm all 6 cohorts were hit
    expect(DEFAULT_OFFRADAR_API_COHORTS.map((c) => c.label)).toEqual([
      "worldwide",
      "all_remote",
      "midwest",
      "senior",
      "new_grad",
      "contract",
    ]);
    expect(requestedUrls.some((u) => u.includes("remote_scope=worldwide") && u.includes("page=2"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("remote_scope=all_remote"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("region=midwest"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("grade=senior"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("grade=new_grad"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("employment_type=contract"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("/api/companies") && u.includes("page=2"))).toBe(true);

    // Companies deduplicated and contactEmail stripped
    expect(res.companies).toHaveLength(2);
    expect(JSON.stringify(res.companies)).not.toContain("private.ceo@alpha.example.com");

    // Overlapping job between worldwide p1 and all_remote p1 deduplicated
    expect(res.jobs.filter((j) => j.companyDomain === "shared.example.com")).toHaveLength(1);
    expect(res.jobs.length).toBe(6); // 1 shared + 1 ww p2 + 4 other cohorts (midwest, senior, new_grad, contract)
    expect(res.warnings).toEqual([]);
  });

  it("records warnings and continues if one cohort request fails", async () => {
    const mockFetch = async (input: string | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.includes("cohort-fail")) {
        return new Response("error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              companyName: "OkCo",
              companyWebsite: "https://ok.example.com",
              title: "Software Engineer",
              location: "Remote Worldwide",
              isRemote: true,
              remoteScope: "worldwide",
              employmentType: "full-time",
              applyType: "url",
              applyTarget: "https://ok.example.com/jobs/swe-1",
              status: "open",
            },
          ],
          pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
        }),
        { status: 200 }
      );
    };

    const res = await gatherOffRadarPublicApi(
      makeApiSource({ kind: "jobs" }),
      { fetchFn: mockFetch, now: NOW },
      {
        cohorts: [
          { label: "broken", query: { remote_scope: "cohort-fail" }, maxPages: 1 },
          { label: "healthy", query: { remote_scope: "worldwide" }, maxPages: 1 },
        ],
      }
    );
    expect(res.jobs).toHaveLength(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("cohort=broken");
  });
});

describe("on-disk data/lists/*.md hygiene & size budgets", () => {
  it("contains all expected Markdown lists with zero PII, secrets, or tracking params", () => {
    const listsDir = join(process.cwd(), "data", "lists");
    const publishedDir = join(process.cwd(), "data", "published");
    const expectedFiles = [
      "README.md",
      ...MARKDOWN_LIST_DEFINITIONS.map((d) => d.filename),
    ];

    let listsBytes = 0;
    for (const file of expectedFiles) {
      const fullPath = join(listsDir, file);
      expect(existsSync(fullPath), `Missing ${fullPath}`).toBe(true);
      const content = readFileSync(fullPath, "utf8");
      listsBytes += Buffer.byteLength(content, "utf8");

      expect(findPersonalEmails(content), `Personal email found in ${file}`).toEqual([]);
      expect(findPhoneNumbers(content), `Phone number found in ${file}`).toEqual([]);
      expect(detectSecret(content), `Secret detected in ${file}`).toBeNull();

      // Ensure no tracking params appear in any emitted markdown link
      const urls = content.match(/https?:\/\/[^\s)>"']+/g) ?? [];
      for (const u of urls) {
        expect(hasTrackingParams(u), `Tracking param in ${file}: ${u}`).toBe(false);
      }

      if (file !== "README.md") {
        expect(content).toContain("| Company | Role | Remote Scope | Employment | Location | Apply | License |");
      }
    }

    const publishedBytes =
      Buffer.byteLength(readFileSync(join(publishedDir, "companies.ndjson"), "utf8"), "utf8") +
      Buffer.byteLength(readFileSync(join(publishedDir, "jobs.ndjson"), "utf8"), "utf8") +
      Buffer.byteLength(readFileSync(join(publishedDir, "manifest.json"), "utf8"), "utf8");

    expect(publishedBytes).toBeLessThan(MAX_PUBLISHED_BYTES);
    expect(publishedBytes + listsBytes).toBeLessThan(COMBINED_SIZE_LIMIT_BYTES);
  });
});
