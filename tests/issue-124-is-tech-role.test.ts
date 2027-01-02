import { describe, expect, it } from "vitest";
import { inferIsTechRole } from "../src/public-data/sanitize.js";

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

  it("keeps clearly non-tech titles false", () => {
    const nonTechTitles = [
      "Account Executive",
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
});
