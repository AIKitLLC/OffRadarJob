import { describe, expect, it } from "vitest";
import {
  detectRemotePreference,
  detectSeniority,
  detectSponsorshipPreference,
} from "../src/matching/candidate-profile.js";

describe("detectSeniority", () => {
  it("detects each seniority level from representative phrases", () => {
    expect(detectSeniority("Founding Software Engineer")).toBe("founding");
    expect(detectSeniority("Summer Engineering Intern")).toBe("intern");
    expect(detectSeniority("Platform Engineering Internship")).toBe("intern");
    expect(detectSeniority("New Grad Software Engineer")).toBe("new_grad");
    expect(detectSeniority("Entry-Level Backend Developer")).toBe("new_grad");
    expect(detectSeniority("Engineering Graduate Program")).toBe("new_grad");
    expect(detectSeniority("Tech Lead, Core Systems")).toBe("lead");
    expect(detectSeniority("Staff Infrastructure Engineer")).toBe("lead");
    expect(detectSeniority("Principal Systems Architect")).toBe("lead");
    expect(detectSeniority("Senior Full-Stack Engineer")).toBe("senior");
    expect(detectSeniority("Sr. Product Engineer")).toBe("senior");
    expect(detectSeniority("sr backend engineer")).toBe("senior");
    expect(detectSeniority("Junior Frontend Engineer")).toBe("junior");
    expect(detectSeniority("Jr. Data Engineer")).toBe("junior");
    expect(detectSeniority("Mid-Level Full-Stack Engineer")).toBe("mid");
    expect(detectSeniority("Mid Backend Engineer")).toBe("mid");
  });

  it("returns null when no seniority pattern matches", () => {
    expect(detectSeniority("")).toBeNull();
    expect(detectSeniority("Full-Stack Product Engineer building APIs")).toBeNull();
  });

  it("follows the fixed first-match pattern order when multiple match", () => {
    expect(detectSeniority("Senior Intern")).toBe("intern");
    expect(detectSeniority("Senior Staff Engineer")).toBe("lead");
    expect(detectSeniority("Founding Senior Principal Engineer")).toBe("founding");
    expect(detectSeniority("Junior Mid-Level Developer")).toBe("junior");
  });
});

describe("detectRemotePreference", () => {
  it("returns required for explicit remote-only phrasing", () => {
    expect(detectRemotePreference("Looking for fully remote roles")).toBe("required");
    expect(detectRemotePreference("Prefers a remote-first engineering team")).toBe("required");
    expect(detectRemotePreference("Open to remote only positions")).toBe("required");
    expect(detectRemotePreference("Remote-Only within US")).toBe("required");
  });

  it("returns preferred for bare remote mentions", () => {
    expect(detectRemotePreference("Open to remote or hybrid roles")).toBe("preferred");
    expect(detectRemotePreference("REMOTE")).toBe("preferred");
  });

  it("returns any when no remote wording is present", () => {
    expect(detectRemotePreference("")).toBe("any");
    expect(detectRemotePreference("Based in Chicago, IL for on-site teams")).toBe("any");
  });
});

describe("detectSponsorshipPreference", () => {
  it("returns not_needed for work-authorization and no-sponsorship phrases", () => {
    expect(detectSponsorshipPreference("No sponsorship required")).toBe("not_needed");
    expect(detectSponsorshipPreference("Do not require sponsorship")).toBe("not_needed");
    expect(detectSponsorshipPreference("Authorized to work in the US")).toBe("not_needed");
    expect(detectSponsorshipPreference("US citizen")).toBe("not_needed");
    expect(detectSponsorshipPreference("Green card holder")).toBe("not_needed");
  });

  it("returns required for visa and sponsorship-needed phrases", () => {
    expect(detectSponsorshipPreference("Sponsorship required for employment")).toBe("required");
    expect(detectSponsorshipPreference("Need visa sponsorship")).toBe("required");
    expect(detectSponsorshipPreference("F-1 OPT student seeking roles")).toBe("required");
    expect(detectSponsorshipPreference("STEM OPT eligible")).toBe("required");
    expect(detectSponsorshipPreference("Currently on H-1B visa")).toBe("required");
  });

  it("returns any for empty or unrelated text", () => {
    expect(detectSponsorshipPreference("")).toBe("any");
    expect(detectSponsorshipPreference("Backend engineer working with TypeScript and SQL")).toBe("any");
  });

  it("prefers not_needed when both groups match in a single string", () => {
    expect(detectSponsorshipPreference("Authorized to work without visa sponsorship")).toBe("not_needed");
    expect(detectSponsorshipPreference("H-1B holder now US citizen")).toBe("not_needed");
  });
});
