import { describe, expect, it } from "vitest";
import { normalizeAtsEmploymentType } from "../src/harvesters/ats-harvester.js";
import { parseJsonListings, parseMarkdownTableOrList } from "../src/public-data/github-gather.js";
import type { SourceRegistryEntry } from "../src/public-data/schemas.js";

const NOW = "2027-01-02T09:00:00.000Z";

function makeSource(overrides: Partial<SourceRegistryEntry> = {}): SourceRegistryEntry {
  return {
    id: "international-remote-test",
    name: "International Remote Jobs",
    repo: "example/international-remote-jobs",
    adapter: "json_listings",
    kind: "jobs",
    enabled: true,
    license: "MIT",
    licenseUrl: "https://example.com/LICENSE",
    licenseVerifiedAt: "2027-01-01",
    defaultBranch: "main",
    maxRecords: 50,
    maxAgeDays: 90,
    attribution: "Example (MIT)",
    homepageUrl: "https://example.com",
    logoId: "github",
    accentColor: "#0ea5e9",
    ...overrides,
  };
}

describe("word-bounded internship employmentType classification (#124)", () => {
  it("normalizeAtsEmploymentType does not mis-tag international or internal roles as internship", () => {
    expect(normalizeAtsEmploymentType("international_full_time", "senior")).toBe("full-time");
    expect(normalizeAtsEmploymentType("internal_transfer", "mid")).toBe("other");
    expect(normalizeAtsEmploymentType("internet_services", "mid")).toBe("other");
    expect(normalizeAtsEmploymentType("international", "lead")).toBe("other");

    expect(normalizeAtsEmploymentType("internship", "mid")).toBe("internship");
    expect(normalizeAtsEmploymentType("intern_summer", "mid")).toBe("internship");
    expect(normalizeAtsEmploymentType("co_op", "mid")).toBe("internship");
    expect(normalizeAtsEmploymentType("Werkstudent", "mid")).toBe("internship");
    expect(normalizeAtsEmploymentType("", "intern")).toBe("internship");
  });

  it("parseJsonListings and parseMarkdownTableOrList do not match 'intern' inside 'International'", () => {
    const jsonRes = parseJsonListings(
      JSON.stringify([
        {
          companyName: "ExampleCo",
          companyWebsite: "https://example.com",
          title: "Senior Software Engineer, International Growth",
          location: "Remote",
          applyUrl: "https://jobs.ashbyhq.com/example/00000000-0000-4000-8000-000000000001",
        },
        {
          companyName: "ExampleCo",
          companyWebsite: "https://example.com",
          title: "Software Engineering Intern",
          location: "Remote",
          applyUrl: "https://jobs.ashbyhq.com/example/00000000-0000-4000-8000-000000000002",
        },
      ]),
      makeSource(),
      NOW
    );
    expect(jsonRes.jobs).toHaveLength(2);
    expect(jsonRes.jobs.find((j) => j.title.includes("International"))?.employmentType).toBe("full-time");
    expect(jsonRes.jobs.find((j) => j.title === "Software Engineering Intern")?.employmentType).toBe("internship");

    const md = [
      "<table><tbody>",
      "<tr><td><a href=\"https://example.com\">ExampleCo</a></td><td>Senior Engineer, International Products</td><td>Remote</td><td><a href=\"https://jobs.ashbyhq.com/example/00000000-0000-4000-8000-000000000003\">Apply</a></td><td>1d</td></tr>",
      "<tr><td><a href=\"https://example.com\">ExampleCo</a></td><td>Software Engineering Intern</td><td>Remote</td><td><a href=\"https://jobs.ashbyhq.com/example/00000000-0000-4000-8000-000000000004\">Apply</a></td><td>1d</td></tr>",
      "</tbody></table>",
    ].join("\n");
    const mdRes = parseMarkdownTableOrList(
      md,
      makeSource({ adapter: "markdown_table_or_list" }),
      "https://example.com/README.md",
      NOW
    );
    expect(mdRes.jobs).toHaveLength(2);
    expect(mdRes.jobs.find((j) => j.title.includes("International"))?.employmentType).toBe("full-time");
    expect(mdRes.jobs.find((j) => j.title === "Software Engineering Intern")?.employmentType).toBe("internship");
  });
});
