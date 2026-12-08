import { describe, expect, it } from "vitest";
import {
  locationHaystack,
  locationMatches,
  matchedLocation,
} from "../src/matching/location-match.js";
import { Job } from "../src/types/domain.js";

const NOW = 1_750_000_000_000;

function job(overrides: Partial<Job> & Pick<Job, "id">): Job {
  return {
    companyId: "comp_northwind",
    careerPageId: "page_northwind",
    title: "Software Engineer",
    seniorityLevel: "mid",
    techCategory: "fullstack",
    isTechRole: true,
    employmentType: "full-time",
    location: "",
    isRemote: false,
    remoteScope: "us",
    skills: ["TypeScript"],
    descriptionSummary: "Build reliable backend and web systems.",
    applyType: "url",
    applyTarget: `https://northwind.example/jobs/${overrides.id}`,
    status: "open",
    contentHash: `hash_${overrides.id}`,
    firstSeenAt: NOW - 86_400_000,
    lastSeenAt: NOW,
    ...overrides,
  };
}

describe("locationHaystack", () => {
  it("lowercases location and usRegion and appends midwest/remote flags when true", () => {
    const j = job({
      id: "haystack_full",
      location: "Madison, WI",
      usRegion: "west",
      isMidwest: true,
      isRemote: true,
    });
    expect(locationHaystack(j)).toBe("madison, wi west midwest remote");
  });

  it("handles missing or empty optional fields without midwest/remote markers", () => {
    const j = job({
      id: "haystack_empty",
      location: undefined as unknown as string,
      usRegion: undefined,
      isMidwest: false,
      isRemote: false,
    });
    expect(locationHaystack(j)).toBe("   ");
  });
});

describe("locationMatches and matchedLocation", () => {
  it("returns true for an empty locations constraint", () => {
    const j = job({ id: "empty_locs", location: "Austin, TX" });
    expect(locationMatches(j, [])).toBe(true);
  });

  it("returns the first matching trimmed entry in matchedLocation or null when none match", () => {
    const j = job({ id: "matched_first", location: "Chicago, IL" });
    expect(matchedLocation(j, ["  Seattle, WA  ", "  Chicago ", "IL"])).toBe("Chicago");
    expect(matchedLocation(j, ["Boston, MA", "   "])).toBeNull();
  });

  it("matches needles of length >= 3 as substrings and uses non-letter boundaries for length < 3", () => {
    const ilJob = job({ id: "il_job", location: "Chicago, IL" });
    expect(locationMatches(ilJob, ["Chicago"])).toBe(true);
    expect(locationMatches(ilJob, ["IL"])).toBe(true);

    // "la" must not falsely match inside "Atlanta" because length < 3 enforces word boundaries.
    const atlJob = job({ id: "atl_job", location: "Atlanta, GA" });
    expect(locationMatches(atlJob, ["LA"])).toBe(false);

    const laJob = job({ id: "la_job", location: "Los Angeles (LA)" });
    expect(locationMatches(laJob, ["LA"])).toBe(true);
  });

  it("matches NYC, Research Triangle, Twin Cities, and DFW metro synonyms bidirectionally", () => {
    for (const term of ["Manhattan, NY", "Brooklyn, NY", "Jersey City, NJ", "Hoboken, NJ"]) {
      const termJob = job({ id: `term_${term}`, location: term });
      expect(locationMatches(termJob, ["NYC"])).toBe(true);
      expect(locationMatches(termJob, ["New York City"])).toBe(true);
      expect(locationMatches(termJob, ["New York Metro"])).toBe(true);
    }
    const nycAliasJob = job({ id: "nyc_alias", location: "New York City" });
    expect(locationMatches(nycAliasJob, ["Brooklyn"])).toBe(true);

    for (const term of ["Raleigh, NC", "Durham, NC", "Chapel Hill, NC"]) {
      const rtpJob = job({ id: `rtp_${term}`, location: term });
      expect(locationMatches(rtpJob, ["Research Triangle"])).toBe(true);
      expect(locationMatches(rtpJob, ["RTP"])).toBe(true);
    }
    const rtpAliasJob = job({ id: "rtp_alias", location: "RTP Area" });
    expect(locationMatches(rtpAliasJob, ["Durham"])).toBe(true);

    for (const term of ["Minneapolis, MN", "St. Paul, MN", "Saint Paul, MN"]) {
      const twinJob = job({ id: `twin_${term}`, location: term });
      expect(locationMatches(twinJob, ["Twin Cities"])).toBe(true);
    }
    const twinAliasJob = job({ id: "twin_alias", location: "Twin Cities Metro" });
    expect(locationMatches(twinAliasJob, ["Minneapolis"])).toBe(true);

    for (const term of ["Dallas, TX", "Fort Worth, TX", "Plano, TX"]) {
      const dfwJob = job({ id: `dfw_${term}`, location: term });
      expect(locationMatches(dfwJob, ["DFW"])).toBe(true);
      expect(locationMatches(dfwJob, ["Dallas-Fort Worth"])).toBe(true);
    }
    const dfwAliasJob = job({ id: "dfw_alias", location: "DFW" });
    expect(locationMatches(dfwAliasJob, ["Plano"])).toBe(true);
  });

  it("matches whole US state names and abbreviations via us-states helpers", () => {
    const j = job({ id: "springfield_il", location: "Springfield, Illinois" });
    expect(locationMatches(j, ["IL"])).toBe(true);
    expect(locationMatches(j, ["Illinois"])).toBe(true);
  });

  it("matches City, ST needles when city appears in haystack and state matches location", () => {
    // Needle "Naperville, Illinois" is not a literal substring of "Naperville, IL",
    // so this exercises the City, ST (lastIndexOf(",")) fallback branch.
    const naperville = job({ id: "city_st_naperville", location: "Naperville, IL" });
    expect(locationMatches(naperville, ["Naperville, Illinois"])).toBe(true);

    const peoria = job({ id: "city_st", location: "Peoria, Illinois" });
    expect(locationMatches(peoria, ["Peoria, MO"])).toBe(false);

    // Formerly a known false positive (#101); #104 skips the majorCities fallback when the
    // location explicitly names another US state, so Springfield, Illinois no longer matches MO.
    const springfield = job({ id: "springfield_il_mo", location: "Springfield, Illinois" });
    expect(locationMatches(springfield, ["Springfield, MO"])).toBe(false);
  });

  it("rejects mismatched cities cleanly", () => {
    const atxJob = job({ id: "atx_negative", location: "Austin, TX", usRegion: "south" });
    expect(locationMatches(atxJob, ["Chicago, IL"])).toBe(false);
  });
});
