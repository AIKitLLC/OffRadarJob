import { describe, expect, it } from "vitest";
import {
  US_STATES,
  buildStateSqlCondition,
  getUsState,
  matchesUsState,
} from "../src/utils/us-states.js";

const ALLOWED_REGIONS = new Set(["midwest", "west", "northeast", "south", "mountain"]);

describe("us-states helpers", () => {
  it("resolves codes and names case-insensitively and rejects unknown or blank inputs", () => {
    const expected = US_STATES.IL;
    expect(getUsState("IL")).toBe(expected);
    expect(getUsState("il")).toBe(expected);
    expect(getUsState(" Illinois ")).toBe(expected);
    expect(getUsState("dc")?.code).toBe("DC");
    expect(getUsState("")).toBeNull();
    expect(getUsState("   ")).toBeNull();
    expect(getUsState("XX")).toBeNull();
  });

  it("matches locations by full name, code boundaries, or major city", () => {
    expect(matchesUsState("Springfield, Illinois", "IL")).toBe(true);
    expect(matchesUsState("Chicago, IL", "IL")).toBe(true);
    expect(matchesUsState("Chicago (IL)", "IL")).toBe(true);
    expect(matchesUsState("Remote, IN, US", "IN")).toBe(true);
    expect(matchesUsState("Indianapolis", "IN")).toBe(true);
    expect(matchesUsState("Austin, Texas", "tx")).toBe(true);

    expect(matchesUsState(null, "IL")).toBe(false);
    expect(matchesUsState(undefined, "IL")).toBe(false);
    expect(matchesUsState("", "IL")).toBe(false);
    expect(matchesUsState("IL", "")).toBe(false);
    expect(matchesUsState("Engineering", "IN")).toBe(false);
  });

  it("builds a parameterized SQL condition with matching placeholder count", () => {
    const defaultCol = buildStateSqlCondition("IL");
    expect(defaultCol.bindings).toEqual(["il", "il", "il", "il", "il", "il", "illinois"]);
    expect(defaultCol.sql.match(/\?/g)?.length).toBe(defaultCol.bindings.length);
    expect(defaultCol.sql).toContain("location_hint");

    const customCol = buildStateSqlCondition("California", "job_location");
    expect(customCol.bindings).toEqual(["ca", "ca", "ca", "ca", "ca", "ca", "california"]);
    expect(customCol.sql.match(/\?/g)?.length).toBe(customCol.bindings.length);
    expect(customCol.sql).toContain("job_location");
  });

  it("maintains consistent state keys, codes, and valid regions across US_STATES", () => {
    const entries = Object.entries(US_STATES);
    expect(entries.length).toBe(51);
    for (const [key, info] of entries) {
      expect(info.code).toBe(key);
      expect(info.name.length).toBeGreaterThan(0);
      expect(ALLOWED_REGIONS.has(info.region)).toBe(true);
      expect(Array.isArray(info.majorCities)).toBe(true);
    }
  });
});
