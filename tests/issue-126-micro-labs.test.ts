import { describe, expect, it } from "vitest";
import {
  renderLabsMermaidMarkdown,
  renderLabsTsv,
  runAllMicroLabs,
} from "../labs/micro-labs.js";

describe("Issue #126: deterministic offline 2x2 micro-labs", () => {
  it("runs all 3 labs completely offline with bare floors, exact parity, 0 false merges, and 0 verifier false positives", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("External network access is forbidden inside labs/");
    }) as typeof fetch;

    try {
      const report = await runAllMicroLabs(process.cwd());

      expect(report.offlineOnly).toBe(true);
      expect(report.analytics.corpusJobs).toBeGreaterThan(100);
      expect(report.analytics.parityExact).toBe(true);
      expect(report.analytics.bareFloor.samples).toBeGreaterThan(0);
      expect(report.analytics.variants.wasmWarm.samples).toBeGreaterThan(0);
      expect(report.analytics.variants.jsLinearWarm.samples).toBeGreaterThan(0);

      // Golden dedup: canonical multi-signal catches more true dups than naive URL with 0 false merges
      expect(report.dedup.golden.canonicalMultiSignal.markedDuplicates).toBeGreaterThan(
        report.dedup.golden.naiveUrlOnly.markedDuplicates
      );
      expect(report.dedup.golden.canonicalMultiSignal.falseMerges).toBe(0);
      expect(report.dedup.golden.canonicalMultiSignal.falseMergeRate).toBe(0);

      // Verifier: naive HTTP 200 promotes bad links; replayVerify promotes 0 bad links (0% FP)
      expect(report.verifier.variants.naiveHttp200Warm.falsePositives).toBeGreaterThan(0);
      expect(report.verifier.variants.replayGateWarm.falsePositives).toBe(0);
      expect(report.verifier.variants.replayGateWarm.falsePositiveRate).toBe(0);
      expect(report.verifier.variants.replayGateWarm.promoted).toBe(1);
      expect(report.verifier.variants.replayGateWarm.caughtBadFixtures).toBe(6);

      // Renderers produce valid TSV + Mermaid summary markdown
      const tsv = renderLabsTsv(report);
      expect(tsv.startsWith("lab\tvariant\tmetric\tvalue")).toBe(true);
      expect(tsv.trim().split("\n").length).toBeGreaterThanOrEqual(10);

      const md = renderLabsMermaidMarkdown(report);
      expect(md).toContain("```mermaid");
      expect(md).toContain("xychart-beta");
      expect(md).toContain("replay_gate_warm");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
