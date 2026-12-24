import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPublicDataset,
  loadContributionFiles,
  writePublishedDataset,
} from "../src/public-data/builder.js";
import {
  buildScaffoldTemplate,
  parseIssueFormBody,
  parseIssueSubmission,
  validateCompanySubmission,
  validateJobSubmission,
  validateRepositoryData,
  writeIssueSubmission,
} from "../src/public-data/contributor-validator.js";
import {
  assertPermissiveLicense,
  gatherFromSource,
  parseAwesomeRemoteTsv,
  parseGithubIssuesBoard,
  parseJsonListings,
  parseMarkdownTableOrList,
  parseOffRadarApiPayloads,
  parseRemoteInTechProfile,
  safeFetchText,
} from "../src/public-data/github-gather.js";
import {
  buildJsonSchemas,
  isPermissiveSpdxLicense,
  PERMISSIVE_SPDX_LICENSES,
  PublicDatasetManifestSchema,
  type SourceRegistryEntry,
} from "../src/public-data/schemas.js";
import {
  detectSecret,
  findPersonalEmails,
  findPhoneNumbers,
  hasTrackingParams,
  stripTrackingParams,
  truncateSummary,
  validatePublicCompanyUrl,
  validatePublicJobApplyUrl,
} from "../src/public-data/sanitize.js";

const NOW = "2026-12-24T12:00:00.000Z";

function makeSource(overrides: Partial<SourceRegistryEntry> = {}): SourceRegistryEntry {
  return {
    id: "test-source",
    name: "Test Source",
    repo: "example-org/open-jobs",
    adapter: "json_listings",
    kind: "both",
    enabled: true,
    license: "MIT",
    licenseUrl: "https://github.com/example-org/open-jobs/blob/main/LICENSE",
    licenseVerifiedAt: NOW,
    attribution: "Example Org (MIT)",
    homepageUrl: "https://github.com/example-org/open-jobs",
    ...overrides,
  };
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "offradar-pubdata-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("public-data schemas & SPDX allowlist", () => {
  it("allows only strictly permissive SPDX licenses", () => {
    for (const lic of PERMISSIVE_SPDX_LICENSES) {
      expect(isPermissiveSpdxLicense(lic)).toBe(true);
    }
    for (const bad of ["NOASSERTION", "GPL-3.0", "AGPL-3.0", "LGPL-2.1", "MPL-2.0", "Proprietary", "", null]) {
      expect(isPermissiveSpdxLicense(bad)).toBe(false);
    }
  });

  it("emits valid draft-2020-12 JSON schemas matching repo data/schemas files", () => {
    const schemas = buildJsonSchemas();
    expect(schemas.jobSubmission["$schema"]).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schemas.companySubmission["additionalProperties"]).toBe(false);
    expect(schemas.sourceRegistry["additionalProperties"]).toBe(false);

    const diskJob = JSON.parse(readFileSync("data/schemas/job-submission.schema.json", "utf8"));
    const diskCompany = JSON.parse(readFileSync("data/schemas/company-submission.schema.json", "utf8"));
    const diskRegistry = JSON.parse(readFileSync("data/schemas/source-registry.schema.json", "utf8"));
    expect(diskJob).toEqual(schemas.jobSubmission);
    expect(diskCompany).toEqual(schemas.companySubmission);
    expect(diskRegistry).toEqual(schemas.sourceRegistry);
  });

  it("fails closed on non-permissive licenses in assertPermissiveLicense and gatherFromSource", async () => {
    const badSource = makeSource({ license: "GPL-3.0" as SourceRegistryEntry["license"] });
    expect(() => assertPermissiveLicense(badSource)).toThrow(/fail-closed SPDX license gate/);
    await expect(gatherFromSource(badSource, { now: NOW })).rejects.toThrow(/fail-closed/);
  });
});

describe("sanitize & security guards", () => {
  it("strips tracking query params and rejects SSRF / aggregator URLs", () => {
    expect(hasTrackingParams("https://acme.com/jobs/123?utm_source=x&fbclid=abc")).toBe(true);
    expect(stripTrackingParams("https://acme.com/jobs/123?utm_source=x&id=42&gclid=99")).toBe(
      "https://acme.com/jobs/123?id=42"
    );

    expect(validatePublicJobApplyUrl("http://127.0.0.1/jobs/1").ok).toBe(false);
    expect(validatePublicJobApplyUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validatePublicJobApplyUrl("https://evil.nip.io/jobs/1").ok).toBe(false);
    expect(validatePublicJobApplyUrl("https://www.linkedin.com/jobs/view/123").ok).toBe(false);
    expect(validatePublicJobApplyUrl("https://www.indeed.com/viewjob?jk=1").ok).toBe(false);
    expect(validatePublicJobApplyUrl("https://acme.com/careers").ok).toBe(false);
    expect(validatePublicJobApplyUrl("https://jobs.lever.co/acme/senior-rust-eng").ok).toBe(true);
    expect(validatePublicCompanyUrl("https://www.glassdoor.com/acme").ok).toBe(false);
    expect(validatePublicCompanyUrl("https://acme.dev/").ok).toBe(true);
  });

  it("detects secrets, personal emails, phone numbers, and truncates HTML summaries", () => {
    const fakeGhToken = ["ghp", "1234567890abcdefghijklmnop"].join("_");
    const fakeOrpToken = ["orp", "abcdefghijklmno123"].join("_");
    expect(detectSecret(`token=${fakeGhToken}`)).toBe("github_token");
    expect(detectSecret(`key=${fakeOrpToken}`)).toBe("offradar_token");
    expect(detectSecret("normal engineering description")).toBeNull();

    expect(findPersonalEmails("Email jane.doe@acme.io or jobs@acme.io")).toEqual(["jane.doe@acme.io"]);
    expect(findPhoneNumbers("Call +1 555-234-5678 today")).toEqual(["+1 555-234-5678"]);

    const html = "<p>Build <b>distributed</b> systems. Contact alice@acme.io or 555-123-4567. " + "word ".repeat(100) + "</p>";
    const summary = truncateSummary(html);
    expect(summary).not.toBeNull();
    expect(summary!.length).toBeLessThanOrEqual(320);
    expect(summary).not.toContain("<b>");
    expect(summary).not.toContain("alice@acme.io");
    expect(summary).not.toContain("555-123-4567");
  });

  it("blocks non-HTTPS and SSRF targets in safeFetchText", async () => {
    await expect(safeFetchText("http://raw.githubusercontent.com/a/b/main/README.md")).rejects.toThrow(
      /non-HTTPS/
    );
    await expect(safeFetchText("https://127.0.0.1/secret")).rejects.toThrow(/Blocked SSRF/);
  });

  it("enforces byte cap in safeFetchText", async () => {
    const mockFetch = async () =>
      new Response("x".repeat(500), {
        status: 200,
        headers: { "content-length": "500" },
      });
    await expect(
      safeFetchText("https://raw.githubusercontent.com/org/repo/main/file.txt", {
        fetchFn: mockFetch,
        maxBytes: 100,
      })
    ).rejects.toThrow(/max byte cap/);
  });
});

describe("github-gather adapters", () => {
  it("parses awesome_remote_tsv and skips job boards + aggregators", () => {
    const tsv = [
      'remote_companies\tCompanies with "remote DNA"\t1\tAcme Dev\thttps://acme.dev/careers\tRemote developer tools team.',
      'remote_companies\tCompanies with "remote DNA"\t2\tLinkedInCo\thttps://linkedin.com/company/x\tShould be skipped.',
      'remote_job_boards\tJob boards\t1\tSomeBoard\thttps://someboard.io\tSkipped board.',
    ].join("\n") + "\n";

    const res = parseAwesomeRemoteTsv(tsv, makeSource({ adapter: "awesome_remote_tsv", license: "CC0-1.0" }), NOW);
    expect(res.companies).toHaveLength(1);
    expect(res.companies[0]?.domain).toBe("acme.dev");
    expect(res.skipped).toBe(2);
  });

  it("parses remoteintech_profiles markdown", () => {
    const md = `# WidgetWorks
## Blurb
Building calm collaboration software for remote teams.
## Region
Worldwide
## Company size
25-50
## Company technologies
- TypeScript
- Rust
- PostgreSQL
## Office locations
Chicago, IL
## How to apply
Apply directly at [WidgetWorks Careers](https://widgetworks.dev/careers).
`;
    const company = parseRemoteInTechProfile(
      md,
      makeSource({ adapter: "remoteintech_profiles", license: "MIT" }),
      "https://github.com/remoteintech/remote-jobs/blob/main/company-profiles/widgetworks.md",
      NOW
    );
    expect(company).not.toBeNull();
    expect(company?.domain).toBe("widgetworks.dev");
    expect(company?.techStack).toEqual(["PostgreSQL", "Rust", "TypeScript"]);
    expect(company?.usRegion).toBe("midwest");
  });

  it("parses HTML tables (SimplifyJobs style) and skips locked rows + aggregators", () => {
    const html = `
      <table>
        <tr>
          <td><a href="https://modal.com">Modal Labs</a></td>
          <td>Software Engineer Intern</td>
          <td>Remote (US)</td>
          <td><a href="https://jobs.ashbyhq.com/modal/123?utm_source=github">Apply</a></td>
          <td>2d</td>
        </tr>
        <tr>
          <td>↳</td>
          <td>Closed Intern Role</td>
          <td>NYC</td>
          <td>🔒</td>
          <td>9d</td>
        </tr>
        <tr>
          <td>SpamCo</td>
          <td>Engineer</td>
          <td>Remote</td>
          <td><a href="https://www.indeed.com/viewjob?jk=abc">Apply</a></td>
          <td>1d</td>
        </tr>
      </table>
    `;
    const res = parseMarkdownTableOrList(
      html,
      makeSource({ adapter: "markdown_table_or_list", kind: "jobs", name: "Summer Internships", license: "MIT" }),
      "https://github.com/example/internships",
      NOW
    );
    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0]?.companyName).toBe("Modal Labs");
    expect(res.jobs[0]?.remoteScope).toBe("us_only");
    expect(res.jobs[0]?.applyTarget).toBe("https://jobs.ashbyhq.com/modal/123");
    expect(res.skipped).toBe(2);
  });

  it("parses github_issues_board, ignores PRs & personal emails, allows role mailbox", () => {
    const issues = [
      {
        number: 1,
        title: "[Remote] Senior Backend Engineer @ FastCorp",
        body: "Great team. Apply at https://fastcorp.io/jobs/backend-1?utm_campaign=gh",
        state: "open",
        html_url: "https://github.com/org/vagas/issues/1",
        created_at: NOW,
        labels: [{ name: "Remote" }, { name: "Go" }],
      },
      {
        number: 2,
        title: "[Remote] Designer @ MailCorp",
        body: "Send portfolio to careers@mailcorp.io or personal bob@mailcorp.io",
        state: "open",
        html_url: "https://github.com/org/vagas/issues/2",
        created_at: NOW,
        labels: [{ name: "Remote" }],
      },
      {
        number: 3,
        title: "[Remote] Engineer @ PersonalOnly",
        body: "Reach out to alice.smith@personalonly.io",
        state: "open",
        created_at: NOW,
      },
      {
        number: 4,
        title: "[Remote] PR item",
        body: "https://prcorp.io/jobs/1",
        state: "open",
        pull_request: {},
      },
    ];
    const res = parseGithubIssuesBoard(
      JSON.stringify(issues),
      makeSource({ adapter: "github_issues_board", kind: "jobs" }),
      NOW
    );
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[0]?.applyTarget).toBe("https://fastcorp.io/jobs/backend-1");
    expect(res.jobs[1]?.applyType).toBe("email");
    expect(res.jobs[1]?.applyTarget).toBe("careers@mailcorp.io");
    expect(res.skipped).toBe(2);
  });

  it("parses json_listings and offradar_public_api safely", () => {
    const jsonRes = parseJsonListings(
      JSON.stringify({
        jobs: [
          {
            companyName: "Orbital",
            title: "Systems Engineer",
            location: "Remote - Worldwide",
            applyUrl: "https://orbital.dev/jobs/systems-1",
            summary: "Work on Rust cloud storage.",
          },
        ],
      }),
      makeSource({ adapter: "json_listings", kind: "jobs" }),
      NOW
    );
    expect(jsonRes.jobs).toHaveLength(1);
    expect(jsonRes.jobs[0]?.remoteScope).toBe("worldwide");

    const apiRes = parseOffRadarApiPayloads(
      {
        jobsJson: JSON.stringify({
          data: [
            {
              companyName: "TinyLabs",
              companyWebsite: "https://tinylabs.dev",
              title: "Fullstack Engineer",
              location: "Remote (US)",
              applyType: "url",
              applyTarget: "https://tinylabs.dev/jobs/fullstack-1",
              status: "open",
              isRemote: true,
              remoteScope: "us_only",
            },
            {
              companyName: "WithheldCo",
              title: "Engineer",
              applyType: "email",
              applyTarget: "email-only",
              status: "open",
            },
          ],
        }),
      },
      makeSource({ adapter: "offradar_public_api", kind: "jobs" }),
      NOW
    );
    expect(apiRes.jobs).toHaveLength(1);
    expect(apiRes.skipped).toBe(1);
  });
});

describe("builder & deterministic published output", () => {
  it("deduplicates, prunes stale jobs, sorts deterministically, and produces valid checksums", () => {
    const src = makeSource();
    const freshJob = parseJsonListings(
      JSON.stringify([
        {
          companyName: "Beta",
          title: "Backend Engineer",
          location: "Remote (US)",
          applyUrl: "https://beta.dev/jobs/backend?utm_source=a",
          postedAt: "2026-12-20T00:00:00Z",
        },
        {
          companyName: "Beta",
          title: "Backend Engineer",
          location: "Remote (US)",
          applyUrl: "https://beta.dev/jobs/backend?utm_source=b",
          postedAt: "2026-12-20T00:00:00Z",
        },
        {
          companyName: "OldCorp",
          title: "Legacy Role",
          location: "Remote",
          applyUrl: "https://oldcorp.dev/jobs/legacy-1",
          postedAt: "2025-01-01T00:00:00Z",
        },
      ]),
      src,
      NOW
    ).jobs;

    const jobSub = buildScaffoldTemplate("job");
    jobSub["companyName"] = "Alpha";
    jobSub["companyWebsite"] = "https://alpha.dev/";
    jobSub["applyUrl"] = "https://alpha.dev/jobs/ts-eng";
    jobSub["submittedAt"] = NOW;
    const validJobSub = validateJobSubmission(jobSub);
    expect(validJobSub.ok).toBe(true);

    const out = buildPublicDataset({
      companies: [],
      jobs: freshJob,
      jobSubmissions: validJobSub.ok ? [validJobSub.value] : [],
      generatedAt: NOW,
      maxJobAgeDays: 90,
    });

    expect(out.manifest.counts.jobs).toBe(2);
    expect(out.manifest.counts.deduplicatedJobs).toBe(1);
    expect(out.manifest.counts.prunedStaleJobs).toBe(1);
    expect(out.jobs[0]?.companyDomain).toBe("alpha.dev");
    expect(out.jobs[1]?.companyDomain).toBe("beta.dev");
    expect(PublicDatasetManifestSchema.safeParse(out.manifest).success).toBe(true);

    const tmp = makeTempDir();
    writePublishedDataset(tmp, out);
    const validation = validateRepositoryData(tmp);
    expect(validation.ok).toBe(true);
    expect(validation.checked.publishedJobs).toBe(2);
  });
});

describe("contributor-validator & Issue Form parser", () => {
  it("parses valid submit-job.yml, submit-company.yml, and submit-github-source.yml issues", () => {
    const tmp = makeTempDir();
    const jobBody = `
### Company Name
Acme Tools

### Company Website
https://acmetools.dev

### Job Title
Staff Rust Engineer

### Location
Remote (Worldwide)

### Remote Scope
worldwide

### Employment Type
full-time

### Seniority Level
lead

### Tech Category
backend_systems

### Direct Apply URL
https://acmetools.dev/jobs/staff-rust

### Short Summary
Build fast cross-platform Rust developer CLIs with an async-first team.

### Skills
Rust, CLI, SQLite

### Salary Range (optional)
150000-190000 USD

### Public Domain Waiver (CC0-1.0)
- [x] I dedicate this factual submission under CC0-1.0.
`;

    const fields = parseIssueFormBody(jobBody);
    expect(fields.get("company name")).toBe("Acme Tools");

    const parsedJob = parseIssueSubmission(
      {
        title: "[Job] Staff Rust Engineer at Acme Tools",
        body: jobBody,
        labels: ["submission", "submission:job"],
        author: "octocat",
        issueNumber: 42,
      },
      tmp,
      NOW
    );
    expect(parsedJob.ok).toBe(true);
    expect(parsedJob.kind).toBe("job");
    expect(parsedJob.filePath).toMatch(/^data\/contributions\/jobs\/acme-tools-staff-rust-engineer\.json$/);
    const written = writeIssueSubmission(tmp, parsedJob);
    expect(written).toBe(parsedJob.filePath);

    // Duplicate submission must now fail!
    const dupeJob = parseIssueSubmission(
      {
        title: "[Job] Staff Rust Engineer at Acme Tools",
        body: jobBody,
        labels: ["submission:job"],
        author: "octocat",
      },
      tmp,
      NOW
    );
    expect(dupeJob.ok).toBe(false);
    expect(dupeJob.errors.some((e) => e.includes("duplicate"))).toBe(true);

    // Load contribution files check
    const loaded = loadContributionFiles(tmp);
    expect(loaded.errors).toEqual([]);
    expect(loaded.jobSubmissions).toHaveLength(1);

    // Company issue form
    const companyBody = `
### Company Name
CalmCo

### Website URL
https://calmco.dev

### Careers Page URL
https://calmco.dev/careers

### Headquarters / Location
Madison, WI / Remote

### Remote-Friendly
yes

### Short Description
Profitable independent SaaS team shipping calm project tools.

### Tech Stack
Ruby, TypeScript

### Team Size Estimate
20-40

### Public Domain Waiver (CC0-1.0)
- [x] I dedicate this factual submission under CC0-1.0.
`;
    const parsedCompany = parseIssueSubmission(
      {
        title: "[Company] CalmCo",
        body: companyBody,
        labels: ["submission:company"],
        author: "builder1",
      },
      tmp,
      NOW
    );
    expect(parsedCompany.ok).toBe(true);
    expect(parsedCompany.kind).toBe("company");

    // Source issue form rejects non-permissive license
    const badSourceBody = `
### Source Name
Closed List

### GitHub Repository
example/closed-jobs

### SPDX License
Other / Unclear

### Data Format / Adapter
markdown_table_or_list

### Record Kind
jobs

### File Path(s) or Endpoint
README.md

### Attribution / Notes
Some list on GitHub

### License Verification
- [x] Verified license
`;
    const parsedBadSource = parseIssueSubmission(
      {
        title: "[Source] Closed List",
        body: badSourceBody,
        labels: ["submission:source"],
      },
      tmp,
      NOW
    );
    expect(parsedBadSource.ok).toBe(false);
    expect(parsedBadSource.errors.some((e) => e.includes("SPDX License"))).toBe(true);

    // Valid source issue produces enabled: false entry
    const goodSourceBody = badSourceBody.replace("Other / Unclear", "CC0-1.0");
    const parsedGoodSource = parseIssueSubmission(
      {
        title: "[Source] Open List",
        body: goodSourceBody,
        labels: ["submission:source"],
      },
      tmp,
      NOW
    );
    expect(parsedGoodSource.ok).toBe(true);
    expect(parsedGoodSource.filePath).toBeNull();
    expect((parsedGoodSource.submission as SourceRegistryEntry).enabled).toBe(false);
  });

  it("rejects PII, secrets, tracking params, and unchecked CC0 waiver", () => {
    const tmp = makeTempDir();
    mkdirSync(join(tmp, "contributions", "companies"), { recursive: true });
    writeFileSync(
      join(tmp, "contributions", "companies", "bad.json"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "company",
        name: "BadCo",
        websiteUrl: "https://badco.dev/?utm_source=spam",
        careersUrl: "https://www.linkedin.com/company/badco",
        locationHint: "Remote",
        remoteFriendly: true,
        description: "Email ceo.person@badco.dev with ghp_1234567890abcdefghijklmnop",
        license: "CC0-1.0",
        submittedAt: NOW,
      }),
      "utf8"
    );
    const res = validateRepositoryData(tmp);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("tracking"))).toBe(true);
    expect(res.errors.some((e) => e.includes("ignored_aggregator_domain"))).toBe(true);
    expect(res.errors.some((e) => e.includes("secret/token"))).toBe(true);
    expect(res.errors.some((e) => e.includes("personal email"))).toBe(true);
    expect(validateCompanySubmission({ invalid: true }).ok).toBe(false);
  });
});
