import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRawGithubUrl,
  gatherFromSource,
  parseMarkdownTableOrList,
  type FetchLike,
} from "../src/public-data/github-gather.js";
import {
  isPermissiveSpdxLicense,
  PublicCompanyRecordSchema,
  PublicJobRecordSchema,
  SourceRegistryFileSchema,
  type SourceRegistryEntry,
} from "../src/public-data/schemas.js";
import {
  detectSecret,
  findPersonalEmails,
  findPhoneNumbers,
} from "../src/public-data/sanitize.js";
import { isIgnoredSourceDomain } from "../src/utils/source-policy.js";

const NOW = "2026-12-29T13:30:00.000Z";

const NEW_CHANNEL_IDS = [
  "resumax-new-grad-tech-jobs",
  "jobbie-summer-2027-internships",
  "vagas-junior-estagio-companies",
  "remotejobsbr-design-ux-vagas",
] as const;

function loadRegistrySources(): Map<string, SourceRegistryEntry> {
  const raw = JSON.parse(
    readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8")
  );
  const parsed = SourceRegistryFileSchema.parse(raw);
  return new Map(parsed.sources.map((s) => [s.id, s]));
}

function makeFixtureFetch(routes: Readonly<Record<string, string>>): FetchLike {
  return async (input) => {
    const url = input.toString();
    const body = routes[url];
    if (body === undefined) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  };
}

function assertCleanRecord(record: unknown): void {
  const serialized = JSON.stringify(record);
  expect(detectSecret(serialized)).toBeNull();
  expect(findPersonalEmails(serialized)).toEqual([]);
  expect(findPhoneNumbers(serialized)).toEqual([]);
}

// ADR 0005 exception: follows its default branch, license re-verified on every gather.
const BRANCH_FOLLOWING_IDS: ReadonlySet<string> = new Set(["hiring-without-whiteboards"]);

describe("Channels 7-10 public GitHub source registry expansion", () => {
  it("registers 16 strictly permissive-SPDX sources with unique IDs/repos and 40-hex pinned SHAs (except branch-following sources)", () => {
    const raw = JSON.parse(
      readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8")
    );
    const registry = SourceRegistryFileSchema.parse(raw);
    expect(registry.sources).toHaveLength(16);

    const ids = new Set<string>();
    const repos = new Set<string>();
    for (const src of registry.sources) {
      expect(ids.has(src.id)).toBe(false);
      ids.add(src.id);
      expect(repos.has(src.repo.toLowerCase())).toBe(false);
      repos.add(src.repo.toLowerCase());
      expect(isPermissiveSpdxLicense(src.license)).toBe(true);
      expect(src.enabled).toBe(true);

      if (src.adapter !== "offradar_public_api") {
        if (BRANCH_FOLLOWING_IDS.has(src.id)) expect(src.pinnedSha).toBeUndefined();
        else expect(src.pinnedSha).toMatch(/^[0-9a-f]{40}$/);
        expect(src.defaultBranch?.length).toBeGreaterThan(0);
      }
    }

    for (const id of NEW_CHANNEL_IDS) {
      expect(ids.has(id)).toBe(true);
    }
  });

  it("gathers Channel #7 (resumax-new-grad-tech-jobs) direct-ATS jobs and filters aggregators/locked rows", async () => {
    const source = loadRegistrySources().get("resumax-new-grad-tech-jobs");
    expect(source).toBeDefined();
    const entry = source!;
    const rawUrl = buildRawGithubUrl(entry.repo, entry.pinnedSha!, "README.md");

    const fixture = [
      "# New Grad Tech Jobs",
      "",
      "| Company | Role | Location | Apply | Posted |",
      "| --- | --- | --- | --- | --- |",
      "| [Cloudflare](https://cloudflare.com) | Systems Engineer (New Grad) | Austin, TX / Remote | [Apply](https://boards.greenhouse.io/cloudflare/jobs/6211044?utm_source=github) | 2026-12-28 |",
      "| ↳ | Distributed Storage Engineer | Remote (US) | [Apply](https://jobs.ashbyhq.com/cloudflare-edge/role-991?fbclid=track1) | 2026-12-29 |",
      "| LockedCo | Software Engineer | NYC | 🔒 | 2026-12-20 |",
      "| AggregatorCo | Backend Developer | Remote | [Apply](https://www.linkedin.com/jobs/view/999111) | 2026-12-28 |",
    ].join("\n");

    const result = await gatherFromSource(entry, {
      now: NOW,
      fetchFn: makeFixtureFetch({ [rawUrl]: fixture }),
    });

    expect(result.warnings).toEqual([]);
    expect(result.jobs).toHaveLength(2);
    expect(result.skipped).toBe(2);

    for (const job of result.jobs) {
      expect(PublicJobRecordSchema.safeParse(job).success).toBe(true);
      expect(isIgnoredSourceDomain(job.companyDomain)).toBe(false);
      expect(job.applyTarget).not.toContain("utm_source");
      expect(job.applyTarget).not.toContain("fbclid");
      assertCleanRecord(job);
    }
    expect(result.jobs[0]?.companyName).toBe("Cloudflare");
    expect(result.jobs[1]?.companyName).toBe("Cloudflare");
  });

  it("gathers Channel #8 (jobbie-summer-2027-internships) HTML/Markdown internship tables cleanly", async () => {
    const source = loadRegistrySources().get("jobbie-summer-2027-internships");
    expect(source).toBeDefined();
    const entry = source!;
    const rawUrl = buildRawGithubUrl(entry.repo, entry.pinnedSha!, "README.md");

    const fixture = `
      <table>
        <tr>
          <td><a href="https://databricks.com">Databricks</a></td>
          <td>Software Engineering Intern (Summer 2027)</td>
          <td>San Francisco, CA</td>
          <td><a href="https://boards.greenhouse.io/databricks/jobs/7712345?utm_medium=readme">Apply</a></td>
          <td>1d</td>
        </tr>
        <tr>
          <td>↳</td>
          <td>ML Infrastructure Intern</td>
          <td>Remote - US</td>
          <td><a href="https://jobs.lever.co/databricks/intern-ml-2027">Apply</a></td>
          <td>1d</td>
        </tr>
        <tr>
          <td>IndeedSpam</td>
          <td>SWE Intern</td>
          <td>Remote</td>
          <td><a href="https://www.indeed.com/viewjob?jk=bad123">Apply</a></td>
          <td>3d</td>
        </tr>
      </table>
    `;

    const result = await gatherFromSource(entry, {
      now: NOW,
      fetchFn: makeFixtureFetch({ [rawUrl]: fixture }),
    });

    expect(result.warnings).toEqual([]);
    expect(result.jobs).toHaveLength(2);
    expect(result.skipped).toBe(1);
    expect(result.jobs[0]?.employmentType).toBe("internship");
    expect(result.jobs[0]?.applyTarget).toBe(
      "https://boards.greenhouse.io/databricks/jobs/7712345"
    );
    expect(result.jobs[1]?.remoteScope).toBe("us_only");
    for (const job of result.jobs) {
      expect(PublicJobRecordSchema.safeParse(job).success).toBe(true);
      assertCleanRecord(job);
    }
  });

  it("gathers Channel #9 (vagas-junior-estagio-companies) direct employer profiles and skips aggregators", async () => {
    const source = loadRegistrySources().get("vagas-junior-estagio-companies");
    expect(source).toBeDefined();
    const entry = source!;
    const rawUrl = buildRawGithubUrl(entry.repo, entry.pinnedSha!, "README.md");

    const fixture = [
      "# Empresas que contratam Junior e Estagio",
      "",
      "- [Nubank](https://nubank.com.br/carreiras?utm_source=github) - Remote-friendly fintech engineering teams.",
      "- [Creditas](https://careers.creditas.com/) - Product and platform engineering across Brazil and Spain.",
      "- [GlassdoorMirror](https://www.glassdoor.com/Overview/Working-at-Spam) - Aggregator link must be rejected.",
    ].join("\n");

    const result = await gatherFromSource(entry, {
      now: NOW,
      fetchFn: makeFixtureFetch({ [rawUrl]: fixture }),
    });

    expect(result.warnings).toEqual([]);
    expect(result.companies).toHaveLength(2);
    expect(result.skipped).toBe(1);
    expect(result.companies[0]?.domain).toBe("nubank.com.br");
    expect(result.companies[0]?.careersUrl).toBe("https://nubank.com.br/carreiras");
    expect(result.companies[1]?.domain).toBe("careers.creditas.com");

    for (const company of result.companies) {
      expect(PublicCompanyRecordSchema.safeParse(company).success).toBe(true);
      expect(isIgnoredSourceDomain(company.domain)).toBe(false);
      assertCleanRecord(company);
    }
  });

  it("gathers Channel #10 (remotejobsbr-design-ux-vagas) open issues while rejecting PRs, closed labels, and personal PII", async () => {
    const source = loadRegistrySources().get("remotejobsbr-design-ux-vagas");
    expect(source).toBeDefined();
    const entry = source!;
    const apiUrl = `https://api.github.com/repos/${entry.repo}/issues?state=open&per_page=${entry.maxRecords}&sort=updated&direction=desc`;

    const issuesPayload = [
      {
        number: 101,
        title: "[Remoto] Senior Product Designer @ Igma",
        body: "Design systems & UX research. Apply at https://jobs.quickin.io/igma/jobs/ux-101?utm_source=gh or contact maria.personal@igma.com.br (+55 11 98765-4321).",
        state: "open",
        html_url: "https://github.com/remotejobsbr/design-ux-vagas/issues/101",
        created_at: "2026-12-27T10:00:00Z",
        labels: [{ name: "Remoto" }, { name: "Senior" }, { name: "UX" }],
      },
      {
        number: 102,
        title: "[Remote] UX Designer @ StudioCalm",
        body: "Send your portfolio to jobs@studiocalm.design (never personal).",
        state: "open",
        html_url: "https://github.com/remotejobsbr/design-ux-vagas/issues/102",
        created_at: "2026-12-28T11:00:00Z",
        labels: [{ name: "Remote" }],
      },
      {
        number: 103,
        title: "[Remoto] Product Designer @ PersonalMailOnly",
        body: "Email joao.silva@personalmailonly.com.br directly.",
        state: "open",
        html_url: "https://github.com/remotejobsbr/design-ux-vagas/issues/103",
        created_at: "2026-12-28T11:00:00Z",
        labels: [{ name: "Remoto" }],
      },
      {
        number: 104,
        title: "[Remoto] Filled UX Role @ ClosedCorp",
        body: "Apply https://closedcorp.design/jobs/ux-1",
        state: "open",
        labels: [{ name: "Vaga Encerrada" }],
      },
      {
        number: 105,
        title: "[Remoto] PR Designer @ PullReqCo",
        body: "Apply https://pullreqco.design/jobs/ux-1",
        state: "open",
        pull_request: { url: "https://api.github.com/repos/x/y/pulls/105" },
      },
    ];

    const result = await gatherFromSource(entry, {
      now: NOW,
      fetchFn: makeFixtureFetch({ [apiUrl]: JSON.stringify(issuesPayload) }),
    });

    expect(result.warnings).toEqual([]);
    expect(result.jobs).toHaveLength(2);
    expect(result.skipped).toBe(3);
    expect(result.jobs[0]?.applyTarget).toBe("https://jobs.quickin.io/igma/jobs/ux-101");
    expect(result.jobs[0]?.techCategory).toBe("product_design");
    expect(result.jobs[1]?.applyType).toBe("email");
    expect(result.jobs[1]?.applyTarget).toBe("jobs@studiocalm.design");

    for (const job of result.jobs) {
      expect(PublicJobRecordSchema.safeParse(job).success).toBe(true);
      assertCleanRecord(job);
    }
  });

  it("extracts clean URLs without trailing %22 quotes from Markdown pipe cells containing raw HTML <a> tags", () => {
    const sources = loadRegistrySources();
    const jobSource = sources.get("resumax-new-grad-tech-jobs")!;
    const companySource = sources.get("vagas-junior-estagio-companies")!;

    const jobMdWithHtmlAnchors = [
      "| Company | Role | Location | Apply |",
      "| --- | --- | --- | --- |",
      '| Linear | Frontend Engineer | Remote | <a href="https://linear.app/careers/frontend-eng">Apply</a> |',
    ].join("\n");

    const jobRes = parseMarkdownTableOrList(
      jobMdWithHtmlAnchors,
      jobSource,
      jobSource.homepageUrl,
      NOW
    );
    expect(jobRes.jobs).toHaveLength(1);
    expect(jobRes.jobs[0]?.applyTarget).toBe("https://linear.app/careers/frontend-eng");
    expect(jobRes.jobs[0]?.applyTarget).not.toContain("%22");

    const companyMdWithHtmlAnchors = [
      "| Company | Careers | Region |",
      "| --- | --- | --- |",
      '| Raycast | <a href="https://www.raycast.com/careers">Careers</a> | Remote - EU |',
    ].join("\n");

    const compRes = parseMarkdownTableOrList(
      companyMdWithHtmlAnchors,
      companySource,
      companySource.homepageUrl,
      NOW
    );
    expect(compRes.companies).toHaveLength(1);
    expect(compRes.companies[0]?.careersUrl).toBe("https://www.raycast.com/careers");
    expect(compRes.companies[0]?.careersUrl).not.toContain("%22");
  });
});
