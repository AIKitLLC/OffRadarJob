import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import { preferredCompanyName } from "../src/quality/company-display-name.js";
import { applyNonJobFilter } from "../src/quality/apply-non-job-filter.js";
import { nonJobReason } from "../src/quality/non-job-rules.js";
import type { Company, Job } from "../src/types/domain.js";
import worker from "../src/index.js";

const NOW = 1_700_000_000_000;

function company(partial: Partial<Company> = {}): Company {
  return {
    id: "co",
    domain: "doist.com",
    name: "Doist",
    websiteUrl: "https://doist.com",
    techStack: [],
    socialLinks: {},
    discoverySource: "seed",
    createdAt: NOW,
    updatedAt: NOW,
    ...partial,
  };
}

function job(partial: Partial<Job> & Pick<Job, "id" | "title" | "contentHash">): Job {
  return {
    companyId: "co",
    careerPageId: "page",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Remote",
    isRemote: true,
    remoteScope: "worldwide",
    skills: ["TypeScript"],
    applyType: "url",
    applyTarget: `https://doist.com/careers/${partial.id}`,
    status: "open",
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    ...partial,
  };
}

describe("nonJobReason", () => {
  it("rejects a title that equals the department", () => {
    expect(nonJobReason({ title: "Engineering", department: "engineering" })).toBe("title_equals_department");
    expect(nonJobReason({ title: "Engineering Manager", department: "Engineering" })).toBeNull();
  });

  it("rejects a question title", () => {
    expect(nonJobReason({ title: "Is the internship paid?" })).toBe("question_title");
    expect(nonJobReason({ title: "Is the internship paid" })).toBeNull();
  });

  it("rejects non-job path segments and keeps job paths", () => {
    expect(nonJobReason({ title: "A day in the life", applyTarget: "https://example.com/blog/day" })).toBe("non_job_path");
    expect(nonJobReason({ title: "About the team", applyTarget: "https://example.com/about-us" })).toBe("non_job_path");
    expect(nonJobReason({ title: "Engineer", applyTarget: "https://boards.greenhouse.io/acme/jobs/123" })).toBeNull();
  });

  it("rejects a generic company name only when no domain can repair it", () => {
    expect(nonJobReason({ title: "Engineer", companyName: "About Us", companyDomain: "" })).toBe("generic_company_name");
    expect(nonJobReason({ title: "Engineer", companyName: "About Us", companyDomain: "doist.com" })).toBeNull();
  });
});

describe("preferredCompanyName", () => {
  it("uses the domain stem for a tagline, a pipe, or a generic label", () => {
    expect(preferredCompanyName("About Us", "doist.com")).toEqual({ name: "Doist", revised: true, reason: "generic_label" });
    expect(preferredCompanyName("Free Stock APIs in JSON & Excel", "example.com").name).toBe("Example");
    expect(preferredCompanyName("Acme | Jobs", "acme.io").name).toBe("Acme");
    expect(preferredCompanyName("Acme", "acme.io").revised).toBe(false);
    expect(preferredCompanyName("Working at L3Harris Technologies", "jobs.l3harris.com").name).toBe("L3harris");
    expect(preferredCompanyName("Panasonic Careers | Create Today, Enrich Tomorrow", "careers.na.panasonic.com").name).toBe("Panasonic");
  });
});

describe("ingest and backfill", () => {
  it("stores each rule as rejected and hides it from the public count", async () => {
    const db = new InMemoryD1Database();
    const companies = new CompanyRepository(db);
    const jobs = new JobRepository(db);
    await companies.upsert(company());
    await jobs.upsert(job({ id: "dept", title: "Engineering", department: "Engineering", contentHash: "h1" }));
    await jobs.upsert(job({ id: "q", title: "Is the internship paid?", contentHash: "h2" }));
    await jobs.upsert(job({ id: "blog", title: "A day in the life", contentHash: "h3", applyTarget: "https://doist.com/blog/day" }));
    await jobs.upsert(job({ id: "real", title: "Backend Engineer", department: "Engineering", contentHash: "h4" }));

    expect(db.tables.get("jobs")!.get("dept")?.["status"]).toBe("rejected");
    expect(db.tables.get("jobs")!.get("dept")?.["rejected_reason"]).toBe("title_equals_department");
    expect(db.tables.get("jobs")!.get("q")?.["rejected_reason"]).toBe("question_title");
    expect(db.tables.get("jobs")!.get("blog")?.["rejected_reason"]).toBe("non_job_path");
    const page = await jobs.listPaged({ techOnly: false });
    expect(page.items.map((item) => item.id)).toEqual(["real"]);
    expect(page.pagination.total).toBe(await jobs.count());
  });

  it("keeps an allow-listed false positive", async () => {
    const db = new InMemoryD1Database();
    const jobs = new JobRepository(db);
    await db
      .prepare("INSERT INTO quality_allowlist (id, kind, value, created_at) VALUES (?, ?, ?, ?)")
      .bind("al1", "title", "Is the internship paid?", NOW)
      .run();
    await jobs.upsert(job({ id: "kept", title: "Is the internship paid?", contentHash: "h1" }));
    expect(db.tables.get("jobs")!.get("kept")?.["status"]).toBe("open");
    expect(await jobs.count()).toBe(1);
  });

  it("rewrites a tagline company name from the domain and can restore it", async () => {
    const db = new InMemoryD1Database();
    const companies = new CompanyRepository(db);
    await companies.upsert(company({ name: "About Us", domain: "doist.com" }));
    expect(db.tables.get("companies")!.get("co")?.["name"]).toBe("Doist");

    db.tables.get("companies")!.get("co")!["name"] = "About Us";
    const report = await applyNonJobFilter(db);
    expect(report.companyNamesRevised).toBe(1);
    expect(db.tables.get("companies")!.get("co")?.["name"]).toBe("Doist");
    expect(db.tables.get("companies")!.get("co")?.["previous_name"]).toBe("About Us");
  });
});

describe("POST /api/admin/quality/non-job", () => {
  it("rejects anonymous callers", async () => {
    const response = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/quality/non-job", { method: "POST" }),
      { DB: new InMemoryD1Database(), ADMIN_TOKEN: "test-admin-secret-0123456789abcdef" } as never,
      {} as ExecutionContext
    );
    expect(response.status).toBe(401);
  });
});
