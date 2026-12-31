import { describe, expect, it } from "vitest";
import {
  appendQualityTrendHistory,
  compactPayloadGzipBase64,
  createEmptyTrendHistory,
  dedupeDiagnosticBlocks,
  expandPayloadGzipBase64,
  pruneQualityTrendHistory,
} from "../src/ci/trend-store.js";

describe("Issue #123: CI Lens trend store, SHA-256 dedup & gzip+base64 compaction", () => {
  it("appends idempotently, preserves null metrics honestly, and enforces >=90-day retention", () => {
    const empty = createEmptyTrendHistory(30);
    expect(empty.retentionDays).toBe(90);

    const oldPoint = {
      recordedAt: "2026-09-01T00:00:00.000Z",
      commitSha: "aaaa111",
      companiesCount: 1200,
      jobsCount: 1500,
      cleanPct: null,
      duplicatePct: null,
      nonJobPct: null,
      unverified14dPct: null,
      deadLinkPct: null,
    };
    const recentPoint = {
      recordedAt: "2026-12-30T00:00:00.000Z",
      commitSha: "bbbb222",
      companiesCount: 1331,
      jobsCount: 1882,
      cleanPct: 68.5,
      duplicatePct: 8.5,
      nonJobPct: 0.2,
      unverified14dPct: 12.1,
      deadLinkPct: 0.4,
    };

    const h1 = appendQualityTrendHistory(empty, oldPoint, Date.parse("2026-09-02T00:00:00.000Z"));
    const h2 = appendQualityTrendHistory(h1, recentPoint, Date.parse("2026-12-30T12:00:00.000Z"));
    expect(h2.entries).toHaveLength(1);
    expect(h2.entries[0]?.commitSha).toBe("bbbb222");

    // Duplicate append is a no-op
    const h3 = appendQualityTrendHistory(h2, recentPoint, Date.parse("2026-12-30T12:00:00.000Z"));
    expect(h3.entries).toHaveLength(1);

    // Null metrics remain null (never fabricated to 0)
    const nullCheck = pruneQualityTrendHistory(h1, Date.parse("2026-09-05T00:00:00.000Z"));
    expect(nullCheck.entries[0]?.cleanPct).toBeNull();
  });

  it("deduplicates repeated diagnostic blocks with SHA-256 and preserves order references", () => {
    const res = dedupeDiagnosticBlocks(["warn-a", "warn-b", "warn-a", "warn-a", "warn-b"]);
    expect(res.originalCount).toBe(5);
    expect(res.uniqueCount).toBe(2);
    expect(res.collapsedCount).toBe(3);
    expect(res.references).toHaveLength(5);
    expect(res.references[0]).toBe(res.references[2]);
    expect(res.references[1]).toBe(res.references[4]);
    expect(res.uniqueBlocks.find((b) => b.content === "warn-a")?.count).toBe(3);
  });

  it("compacts and round-trips payloads via gzip+base64 with SHA-256 integrity and size budget", () => {
    const raw = JSON.stringify({ note: "repeated diagnostic ".repeat(100) });
    const compacted = compactPayloadGzipBase64(raw, 2048);
    expect(compacted.encoding).toBe("gzip+base64");
    expect(compacted.encodedBytes).toBeLessThan(compacted.rawBytes);
    expect(expandPayloadGzipBase64(compacted)).toBe(raw);

    expect(() =>
      expandPayloadGzipBase64({ ...compacted, sha256: "0".repeat(64) })
    ).toThrow(/checksum mismatch/);
    expect(() => compactPayloadGzipBase64(raw, 10)).toThrow(/exceeds budget/);
  });
});
