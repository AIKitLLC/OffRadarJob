import { describe, expect, it } from "vitest";
import { parseSavedJobFilterInput } from "../src/alerts/saved-job-filter.js";

describe("parseSavedJobFilterInput", () => {
  it("fills defaults with only profileId and attaches userId", () => {
    const result = parseSavedJobFilterInput({ profileId: "prof_1" }, "user_1");
    expect(result).toEqual({
      ok: true,
      value: {
        profileId: "prof_1",
        userId: "user_1",
        keywords: [],
        seniorityLevels: [],
        locations: [],
        remote: "any",
        sponsorship: "any",
        minScore: 55,
        isActive: true,
      },
    });
    if (result.ok) {
      expect("id" in result.value).toBe(false);
    }
  });

  it("honors optional fields and trims keywords and locations", () => {
    const result = parseSavedJobFilterInput(
      {
        id: "filter_42",
        profileId: "prof_1",
        keywords: ["  Rust  ", " ", "Go"],
        seniorityLevels: ["senior", "lead"],
        locations: ["  Chicago, IL ", "   ", "Remote"],
        remote: "required",
        sponsorship: "required",
        minScore: 80,
        isActive: false,
      },
      "user_2"
    );
    expect(result).toEqual({
      ok: true,
      value: {
        id: "filter_42",
        profileId: "prof_1",
        userId: "user_2",
        keywords: ["Rust", "Go"],
        seniorityLevels: ["senior", "lead"],
        locations: ["Chicago, IL", "Remote"],
        remote: "required",
        sponsorship: "required",
        minScore: 80,
        isActive: false,
      },
    });
  });

  it("attaches empty userId when payload is otherwise valid", () => {
    const result = parseSavedJobFilterInput({ profileId: "prof_1" }, "");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.userId).toBe("");
    }
  });

  it("rejects missing profileId, unknown keys, invalid minScore, and unknown seniority", () => {
    const invalidInputs: unknown[] = [
      null,
      {},
      { profileId: "" },
      { profileId: "prof_1", extraField: true },
      { profileId: "prof_1", minScore: -1 },
      { profileId: "prof_1", minScore: 101 },
      { profileId: "prof_1", minScore: 72.5 },
      { profileId: "prof_1", seniorityLevels: ["principal_wizard"] },
      { profileId: "prof_1", sponsorship: "not_needed" },
    ];

    for (const input of invalidInputs) {
      const result = parseSavedJobFilterInput(input, "user_1");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(typeof result.error).toBe("string");
        expect(result.error.length).toBeGreaterThan(0);
      }
    }
  });
});
