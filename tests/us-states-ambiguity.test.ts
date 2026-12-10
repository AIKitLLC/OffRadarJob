import { describe, it, expect } from "vitest";
import { matchesUsState } from "../src/utils/us-states.js";
import { locationMatches } from "../src/matching/location-match.js";
import type { Job } from "../src/types/domain.js";

function makeJob(location: string): Job {
  return {
    id: "j1",
    companyId: "c1",
    title: "Software Engineer",
    url: "https://example.com/jobs/1",
    location,
    isRemote: false,
    isMidwest: false,
    status: "open",
  } as unknown as Job;
}

describe("matchesUsState and locationMatches disambiguate shared city names across states", () => {
  it("does not match Springfield, Illinois or Springfield, IL against MO", () => {
    expect(matchesUsState("Springfield, Illinois", "MO")).toBe(false);
    expect(matchesUsState("Springfield, IL", "MO")).toBe(false);
    expect(matchesUsState("Springfield, Illinois", "IL")).toBe(true);
    expect(locationMatches(makeJob("Springfield, Illinois"), ["Springfield, MO"])).toBe(false);
    expect(locationMatches(makeJob("Springfield, IL"), ["Springfield, MO"])).toBe(false);
  });

  it("disambiguates other shared major city names when an explicit state is present", () => {
    expect(matchesUsState("Portland, ME", "OR")).toBe(false);
    expect(matchesUsState("Portland, Oregon", "ME")).toBe(false);
    expect(matchesUsState("Kansas City, KS", "MO")).toBe(false);
    expect(matchesUsState("Rochester, MN", "NY")).toBe(false);
    expect(matchesUsState("Columbia, SC", "MO")).toBe(false);
    expect(matchesUsState("Columbus, GA", "OH")).toBe(false);
  });

  it("still infers state from a bare major city when no other state is specified", () => {
    expect(matchesUsState("Springfield", "MO")).toBe(true);
    expect(matchesUsState("Remote in Springfield", "MO")).toBe(true);
    expect(matchesUsState("Chicago", "IL")).toBe(true);
    expect(matchesUsState("Kansas City", "MO")).toBe(true);
    expect(matchesUsState("Kansas City", "KS")).toBe(true);
    expect(matchesUsState("Washington", "DC")).toBe(true);
    expect(matchesUsState("Washington, D.C.", "DC")).toBe(true);
  });

  it("still matches multi-state locations that explicitly list the target state", () => {
    expect(matchesUsState("Chicago, IL / St. Louis, MO", "IL")).toBe(true);
    expect(matchesUsState("Chicago, IL / St. Louis, MO", "MO")).toBe(true);
    expect(matchesUsState("Kansas City, MO", "MO")).toBe(true);
    expect(matchesUsState("Kansas City, KS", "KS")).toBe(true);
    expect(matchesUsState("Kansas City, Kansas", "MO")).toBe(false);
    expect(matchesUsState("Seattle, Washington", "DC")).toBe(false);
  });
});
