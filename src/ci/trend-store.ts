/**
 * Zero-secret CI Lens quality trend store & diagnostic deduplication (#123).
 *
 * Node/CI-only helpers (not imported by the Cloudflare Worker bundle):
 * - Append-only versioned trend history with configurable >= 90-day retention.
 * - SHA-256 deduplication of repeated CI diagnostic blocks.
 * - gzip+base64 payload compaction with bounded size verification.
 * - Zero fabrication: missing metrics stay null (never coerced to 0 or PASS).
 */

import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export const DEFAULT_RETENTION_DAYS = 90;
export const DEFAULT_MAX_COMPACTED_BYTES = 16_384;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface QualityTrendPoint {
  recordedAt: string;
  commitSha: string;
  companiesCount: number;
  jobsCount: number;
  cleanPct: number | null;
  duplicatePct: number | null;
  nonJobPct: number | null;
  unverified14dPct: number | null;
  deadLinkPct: number | null;
}

export interface QualityTrendHistory {
  schemaVersion: 1;
  retentionDays: number;
  entries: QualityTrendPoint[];
}

export function createEmptyTrendHistory(
  retentionDays: number = DEFAULT_RETENTION_DAYS
): QualityTrendHistory {
  return {
    schemaVersion: 1,
    retentionDays: Math.max(DEFAULT_RETENTION_DAYS, Math.floor(retentionDays)),
    entries: [],
  };
}

export function pruneQualityTrendHistory(
  history: QualityTrendHistory,
  nowMs: number = Date.now(),
  retentionDays: number = history.retentionDays
): QualityTrendHistory {
  const safeDays = Math.max(DEFAULT_RETENTION_DAYS, Math.floor(retentionDays));
  const cutoffMs = nowMs - safeDays * DAY_MS;
  const kept = history.entries.filter((entry) => {
    const ts = Date.parse(entry.recordedAt);
    return Number.isFinite(ts) && ts >= cutoffMs;
  });
  kept.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  return {
    schemaVersion: 1,
    retentionDays: safeDays,
    entries: kept,
  };
}

export function appendQualityTrendHistory(
  history: QualityTrendHistory,
  point: QualityTrendPoint,
  nowMs: number = Date.parse(point.recordedAt)
): QualityTrendHistory {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const pruned = pruneQualityTrendHistory(history, safeNow, history.retentionDays);
  const exists = pruned.entries.some(
    (e) => e.recordedAt === point.recordedAt && e.commitSha === point.commitSha
  );
  if (exists) {
    return pruned;
  }
  const nextEntries = [...pruned.entries, point].sort(
    (a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt)
  );
  return {
    schemaVersion: 1,
    retentionDays: pruned.retentionDays,
    entries: nextEntries,
  };
}

export interface DedupedDiagnosticResult {
  uniqueBlocks: Array<{ sha256: string; count: number; content: string }>;
  references: string[];
  originalCount: number;
  uniqueCount: number;
  collapsedCount: number;
}

/**
 * Collapses identical diagnostic text blocks using SHA-256 content addressing
 * while preserving original step/order references.
 */
export function dedupeDiagnosticBlocks(blocks: readonly string[]): DedupedDiagnosticResult {
  const byHash = new Map<string, { sha256: string; count: number; content: string }>();
  const references: string[] = [];

  for (const raw of blocks) {
    const sha256 = createHash("sha256").update(raw, "utf8").digest("hex");
    references.push(sha256);
    const existing = byHash.get(sha256);
    if (existing) {
      existing.count += 1;
    } else {
      byHash.set(sha256, { sha256, count: 1, content: raw });
    }
  }

  const uniqueBlocks = [...byHash.values()];
  return {
    uniqueBlocks,
    references,
    originalCount: blocks.length,
    uniqueCount: uniqueBlocks.length,
    collapsedCount: blocks.length - uniqueBlocks.length,
  };
}

export interface CompactedPayload {
  encoding: "gzip+base64";
  sha256: string;
  rawBytes: number;
  encodedBytes: number;
  data: string;
}

export function compactPayloadGzipBase64(
  payload: string,
  maxEncodedBytes: number = DEFAULT_MAX_COMPACTED_BYTES
): CompactedPayload {
  const rawBuf = Buffer.from(payload, "utf8");
  const sha256 = createHash("sha256").update(rawBuf).digest("hex");
  const compressed = gzipSync(rawBuf, { level: 9 });
  const data = (compressed as unknown as { toString(encoding: string): string }).toString("base64");
  const encodedBytes = Buffer.byteLength(data, "utf8");
  if (encodedBytes > maxEncodedBytes) {
    throw new Error(
      `Compacted CI payload (${encodedBytes} bytes) exceeds budget (${maxEncodedBytes} bytes)`
    );
  }
  return {
    encoding: "gzip+base64",
    sha256,
    rawBytes: rawBuf.byteLength,
    encodedBytes,
    data,
  };
}

export function expandPayloadGzipBase64(compacted: CompactedPayload): string {
  const rawBuf = gunzipSync(Buffer.from(compacted.data, "base64"));
  const actualSha = createHash("sha256").update(rawBuf).digest("hex");
  if (actualSha !== compacted.sha256) {
    throw new Error(`Compacted CI payload checksum mismatch: expected ${compacted.sha256}, got ${actualSha}`);
  }
  return new TextDecoder("utf-8").decode(rawBuf);
}
