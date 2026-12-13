import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { scoreCohort } from "../src/quality/shadow/score-cohort.js";
import type { ShadowListing } from "../src/quality/shadow/types.js";

interface FixtureJob extends ShadowListing {}

const NOW = Date.parse("2026-12-04T06:36:00-06:00");

function inflate(bytes: Buffer): string {
  // Workers types declare a different gunzipSync. Tests run on Node.
  const decode = gunzipSync as (input: Buffer) => Buffer;
  return decode(bytes).toString();
}

function loadPull(): FixtureJob[] {
  const packed = readFileSync(new URL("./fixtures/shadow-score-2026-12-04.json.gz", import.meta.url));
  const parsed = JSON.parse(inflate(packed)) as { jobs: FixtureJob[] };
  return parsed.jobs.map((job) => ({
    ...job,
    descriptionLength: job.descriptionLength ?? 0,
    applyTarget: job.applyTarget ?? "",
    applyType: job.applyType ?? "url",
  }));
}

describe("shadow score on the 2026-12-04 pull", () => {
  it("matches the published scored count, median, and company count", () => {
    const cohort = scoreCohort(loadPull(), NOW);
    const scored = cohort.jobs.filter((job) => job.score.evaluable);
    const values = scored.map((job) => job.score.score ?? 0).sort((a, b) => a - b);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const grades = { A: 0, B: 0, C: 0, D: 0, E: 0 };
    for (const job of scored) {
      const grade = job.score.grade;
      if (grade !== "N/A") grades[grade] += 1;
    }
    const companies = cohort.companies.filter((company) => company.score.score != null).length;
    expect(scored.length).toBe(4601);
    expect(cohort.jobs.length - scored.length).toBe(694);
    expect(Math.round(mean * 10) / 10).toBe(50.1);
    expect(values[Math.floor(values.length / 2)]).toBe(55);
    expect(values[0]).toBe(10);
    expect(values[values.length - 1]).toBe(96);
    expect(grades.A).toBe(2);
    expect(values.filter((value) => value === 10).length).toBe(359);
    expect(values.filter((value) => value >= 80).length).toBe(30);
    expect(values.filter((value) => value >= 90).length).toBe(2);
    expect(companies).toBe(148);
    expect(grades).toEqual({ A: 2, B: 274, C: 2141, D: 1097, E: 1087 });
  });
});
