import { describe, expect, it } from "vitest";
import { inferIsTechRole } from "../src/public-data/sanitize.js";
import { nonJobReason } from "../src/quality/non-job-rules.js";

describe("inferIsTechRole (#124)", () => {
  it("recognizes engineering, software, security, ML, robotics, QA, and hyphenated roles", () => {
    const techTitles = [
      "Software Engineering Intern",
      "Machine Learning Engineering Intern",
      "Cybersecurity Intern - Summer 2027",
      "DevSecOps Intern",
      "Site Reliability Engineering Intern",
      "Applied Machine Learning Engineers",
      "Infrastructure Engineers",
      "2027 Applied Science Internship - Robotics - United States",
      "Front-End Software Engineering Intern (Summer 27')",
      "Back-End Java Developer",
      "Software Quality Assurance Specialist",
      "Software Development Intern",
      "Director of Engineering",
      "Summer Intern, Technology: Cyber Operations",
    ];
    for (const title of techTitles) {
      expect(inferIsTechRole(title), title).toBe(true);
    }
  });

  it("evaluates nonTechRe before techRe so non-tech roles mentioning tech stay false", () => {
    const nonTechTitles = [
      "Account Executive",
      "Account Executive, Cybersecurity",
      "Recruiter, Engineering",
      "Technical Recruiter",
      "Sr. Growth Copywriter (AI-native)",
      "Senior Technical Talent Acquisition Partner, Contract",
      "Field Sales Intern - Boston",
      "Legal lead",
      "Support Specialist",
      "Customer Success Manager",
      "Copywriter",
      "Growth Marketer",
      "Talent Acquisition Coordinator",
      "Executive Assistant",
    ];
    for (const title of nonTechTitles) {
      expect(inferIsTechRole(title), title).toBe(false);
    }
  });

  it("rejects page headings, marketing copy, /customers/ and /author/ pages flagged in PR #168 review", () => {
    const nonJobs = [
      { title: "Hire Remote Developers", applyTarget: "https://x-team.com/software-development-solutions/hire-remote-developers" },
      { title: "Loved by developers", applyTarget: "https://discord.gg/example" },
      { title: "Why the best engineering teams don't pick just one", applyTarget: "https://boldare.com/author/example/" },
      { title: "Built on the serverless platform developers already choose", applyTarget: "https://together.ai/link" },
      { title: "Frequently Asked Questions About Hiring Gaming Developers With X-Team", applyTarget: "https://x-team.com/industries/gaming-developers" },
      { title: "[DEVELOPERS]", applyTarget: "https://docs.blaxel.ai/Get-started" },
      { title: "We\u2019re a team of passionate engineers dedicated to advancing aerospace.", applyTarget: "info@example.com" },
      { title: "Assessment process for engineering", applyTarget: "info@example.com" },
      { title: "Perception Engineering saves 10+ hours each week with Toggl", applyTarget: "https://toggl.com/customers/example" },
      { title: "Capture every lead, win every customer", applyTarget: "https://avoca.ai/customers/example" },
    ];
    for (const row of nonJobs) {
      expect(nonJobReason(row), row.title).toBe("non_job_title");
    }

    expect(
      nonJobReason({
        title: "Software Engineering Intern",
        applyTarget: "https://jobs.ashbyhq.com/example/00000000-0000-4000-8000-000000000001",
      })
    ).toBeNull();
  });
});
