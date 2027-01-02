import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nonJobReason } from "../src/quality/non-job-rules.js";
import { isAcceptableApplyTarget, validateApplyUrl } from "../src/services/apply-url-guard.js";
import { parseMarkdownTableOrList } from "../src/public-data/github-gather.js";
import { SourceRegistryFileSchema } from "../src/public-data/schemas.js";

const hwwSource = SourceRegistryFileSchema.parse(
  JSON.parse(readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8"))
).sources.find((s) => s.id === "hiring-without-whiteboards")!;

describe("PR #166 review quality guards (non-job, scheduling links & shared-ATS websiteUrl)", () => {
  it("rejects personal scheduling links in both validateApplyUrl and nonJobReason", () => {
    const calendly = "https://calendly.com/sample-user/30min";
    expect(validateApplyUrl(calendly)).toEqual({ ok: false, reason: "scheduling_link" });
    expect(isAcceptableApplyTarget("url", calendly)).toBe(false);
    expect(validateApplyUrl("https://cal.com/founder/intro")).toEqual({
      ok: false,
      reason: "scheduling_link",
    });
    expect(
      nonJobReason({
        title: "ChatGPT and Claude are eager interns. GovernGPT is your senior IR associate.",
        applyTarget: calendly,
        companyName: "GovernGPT",
        companyDomain: "governgpt.com",
      })
    ).toBe("non_job_title");
  });

  it("rejects marketing /services/ pages and marketing hero headlines without false positives on real jobs", () => {
    expect(
      nonJobReason({
        title: "GitHub Copilot (or similar tools) falls short in large backend systems",
        applyTarget: "https://boldare.com/services/claude-code-experts/",
        companyName: "Boldare",
        companyDomain: "boldare.com",
      })
    ).toBe("non_job_title");

    expect(
      nonJobReason({
        title: "Read thought leadership from XWP's team",
        applyTarget: "https://xwp.co/services",
        companyName: "XWP",
        companyDomain: "xwp.co",
      })
    ).toBe("non_job_title");

    expect(
      nonJobReason({
        title: "Built for International Students",
        applyTarget: "info@capital-placement.com",
        companyName: "Capital Placement",
        companyDomain: "capital-placement.com",
      })
    ).toBe("non_job_title");

    // Legitimate role titles & direct ATS URLs remain accepted
    expect(
      nonJobReason({
        title: "Senior Backend Engineer, Cloud Services",
        applyTarget: "https://boards.greenhouse.io/example/jobs/123456",
        companyName: "Example",
        companyDomain: "example.com",
      })
    ).toBeNull();
    expect(validateApplyUrl("https://boards.greenhouse.io/example/jobs/123456")).toEqual({
      ok: true,
    });
  });

  it("keeps shared-ATS employer board URL as websiteUrl instead of truncating to shared ATS root", () => {
    const md = [
      "## A - Z",
      "- [AvantStay](https://apply.workable.com/avantstay/) | Remote | Practical interview",
      "- [Acme Corp](https://acme.example/careers/engineering) | Remote | Pair programming",
    ].join("\n");

    const parsed = parseMarkdownTableOrList(
      md,
      hwwSource,
      "https://raw.githubusercontent.com/poteto/hiring-without-whiteboards/main/README.md",
      "2027-01-02T00:00:00.000Z"
    );

    const avant = parsed.companies.find((c) => c.name === "AvantStay");
    const acme = parsed.companies.find((c) => c.name === "Acme Corp");
    expect(avant?.websiteUrl).toBe("https://apply.workable.com/avantstay/");
    expect(avant?.careersUrl).toBe("https://apply.workable.com/avantstay/");
    expect(acme?.websiteUrl).toBe("https://acme.example/");
    expect(acme?.careersUrl).toBe("https://acme.example/careers/engineering");
  });
});
