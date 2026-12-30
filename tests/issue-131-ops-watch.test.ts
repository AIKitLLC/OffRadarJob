import { describe, expect, it } from "vitest";
import {
  buildOpsWatchReport,
  classifyAtsProbeResult,
  classifyRepoWatchResult,
  classifyTagWatchResult,
  formatOpsWatchMarkdown,
  OPS_WATCH_TRACKER_MARKER,
} from "../src/public-data/ops-watch.js";

describe("Issue #131: ops-watch drift and zero-fabrication classifiers", () => {
  it("classifies repo statuses honestly across UNCHANGED, 304 ETag, DRIFT, ARCHIVED, LICENSE_CHANGE, 403, 404, and 429", () => {
    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: "1111111111111111111111111111111111111111",
        httpStatus: 200,
        archived: false,
        observedLicense: "MIT",
        observedSha: "1111111111111111111111111111111111111111",
      }).status
    ).toBe("UNCHANGED");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: "1111111111111111111111111111111111111111",
        httpStatus: 304,
        etag: "etag-alpha",
      }).status
    ).toBe("UNCHANGED");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: "1111111111111111111111111111111111111111",
        httpStatus: 200,
        observedLicense: "MIT",
        observedSha: "2222222222222222222222222222222222222222",
      }).status
    ).toBe("DRIFT");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: "1111111111111111111111111111111111111111",
        httpStatus: 200,
        archived: true,
        observedLicense: "MIT",
      }).status
    ).toBe("ARCHIVED");

    const licDrift = classifyRepoWatchResult({
      target: "alpha (org/alpha)",
      expectedLicense: "MIT",
      expectedSha: "1111111111111111111111111111111111111111",
      httpStatus: 200,
      observedLicense: "GPL-3.0",
      observedSha: "2222222222222222222222222222222222222222",
    });
    expect(licDrift.status).toBe("LICENSE_CHANGE");
    expect(licDrift.detail).toContain("Non-allowlisted");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: null,
        httpStatus: 403,
      }).status
    ).toBe("UNATTESTED");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: null,
        httpStatus: 404,
      }).status
    ).toBe("UNKNOWN");

    expect(
      classifyRepoWatchResult({
        target: "alpha (org/alpha)",
        expectedLicense: "MIT",
        expectedSha: null,
        httpStatus: 429,
      }).status
    ).toBe("RATE_LIMITED");
  });

  it("classifies dependency/MCP spec release tags and ATS JSON schemas accurately", () => {
    expect(
      classifyTagWatchResult({
        target: "AIKitLLC/rul-sqlite",
        category: "runtime_dependency",
        expectedTag: "0.3.0",
        httpStatus: 200,
        observedTag: "v0.3.0",
      }).status
    ).toBe("UNCHANGED");

    expect(
      classifyTagWatchResult({
        target: "modelcontextprotocol/modelcontextprotocol",
        category: "mcp_spec",
        expectedTag: "2026-07-28",
        httpStatus: 200,
        observedTag: "2026-09-01",
      }).status
    ).toBe("DRIFT");

    expect(
      classifyAtsProbeResult({
        target: "greenhouse-api",
        expectedArrayKey: "jobs",
        httpStatus: 200,
        payload: { jobs: [{ id: 1 }] },
      }).status
    ).toBe("UNCHANGED");

    expect(
      classifyAtsProbeResult({
        target: "greenhouse-api",
        expectedArrayKey: "jobs",
        httpStatus: 200,
        payload: { unexpected: true },
      }).status
    ).toBe("DRIFT");
  });

  it("renders a deterministic deduplicated markdown tracker with zero fabricated PASS", () => {
    const report = buildOpsWatchReport(
      [
        classifyRepoWatchResult({
          target: "repo-a",
          expectedLicense: "MIT",
          expectedSha: null,
          httpStatus: 429,
        }),
        classifyTagWatchResult({
          target: "AIKitLLC/rul-sqlite",
          category: "runtime_dependency",
          expectedTag: "0.3.0",
          httpStatus: 200,
          observedTag: "0.3.0",
        }),
      ],
      "2026-12-30T09:10:00.000Z"
    );

    expect(report.summary.RATE_LIMITED).toBe(1);
    expect(report.summary.UNCHANGED).toBe(1);
    const md = formatOpsWatchMarkdown(report);
    expect(md.startsWith(OPS_WATCH_TRACKER_MARKER)).toBe(true);
    expect(md).toContain("**RATE_LIMITED**");
    expect(md).toContain("UNCHANGED `1`");
    expect(md).not.toContain("PASS");
  });
});
