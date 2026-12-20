import type { ID1Database } from "../db/types.js";
import type { DiscoveryMessage } from "../types/queues.js";
import { directoryManifest, directoryTsv } from "./remote-directory-data.js";
import { verifyDirectorySnapshot } from "./remote-directory-snapshot.js";
import { stageRemoteDirectory } from "./remote-directory-stage.js";
import { isDirectoryEmployerUrl } from "../services/remote-directory-policy.js";

export const REMOTE_DIRECTORY_CRON = "5 4 * * *";
const VERSION = "d7c1d773841358f72212c4c1a123adff6af56c78";
const SHA256 = "fdf0c6f36ac30ddfd423e575840a177af0115db3defc52b5ffd8ffd8e9f232c5";
const DAY = 86_400_000;
const DAILY_LIMIT = 10;
const RECHECK_MS = 7 * DAY;

interface DirectoryEnv {
  DB: ID1Database;
  REMOTE_DIRECTORY_ENABLED?: string;
  DISCOVERY_QUEUE?: { send(message: unknown): Promise<void> };
}

/** Reject forged/stale discovery work before it can leave the pinned catalogue. */
export async function hasDirectoryClaim(db: ID1Database, message: DiscoveryMessage): Promise<boolean> {
  if (message.source !== "remote_directory" || !Number.isSafeInteger(message.timestamp)) return false;
  const row = await db.prepare(`
    SELECT r.seed_key FROM remote_directory_rows r
      JOIN remote_directory_seed_state s ON s.seed_key = r.seed_key
    WHERE r.snapshot_id = ? AND r.table_name = 'remote_companies'
      AND r.review_state = 'pending' AND r.raw_url = ?
      AND s.last_dispatch_attempt_at = ?
  `).bind(VERSION + ":" + SHA256, message.sourceUrl, message.timestamp).first<{ seed_key: string }>();
  return Boolean(row && message.traceId === "remote_directory:" + (Math.floor(message.timestamp / DAY) * DAY) + ":" + row.seed_key);
}

export async function runRemoteDirectory(env: DirectoryEnv, now: number) {
  if (env.REMOTE_DIRECTORY_ENABLED !== "true") return { enabled: false, claimed: 0, sent: 0, failed: 0 };
  const queue = env.DISCOVERY_QUEUE;
  if (!queue) throw new Error("Remote directory requires DISCOVERY_QUEUE");
  const snapshot = await verifyDirectorySnapshot(new TextEncoder().encode(directoryTsv), directoryManifest, VERSION, SHA256);
  const id = VERSION + ":" + SHA256;
  const existing = await env.DB.prepare("SELECT id FROM remote_directory_snapshots WHERE id = ?").bind(id).first<{ id: string }>();
  if (!existing) await stageRemoteDirectory(env.DB, snapshot, now);

  const dayStart = Math.floor(now / DAY) * DAY;
  // One atomic claim statement across isolates. The daily budget counts attempts,
  // including ambiguous queue failures. A later cron retries after cooldown.
  const claims = await env.DB.prepare(`
    INSERT INTO remote_directory_seed_state(seed_key, last_dispatch_attempt_at, next_check_at, lease_until)
    SELECT r.seed_key, ?, ?, ? FROM remote_directory_rows r
    LEFT JOIN remote_directory_seed_state s ON s.seed_key = r.seed_key
    WHERE r.snapshot_id = ? AND r.table_name = 'remote_companies'
      AND r.review_state = 'pending'
      AND (s.next_check_at IS NULL OR s.next_check_at <= ?)
      AND (s.lease_until IS NULL OR s.lease_until <= ?)
    ORDER BY s.last_dispatch_attempt_at ASC, r.ordinal, r.seed_key
    LIMIT MAX(0, ? - (SELECT COUNT(*) FROM remote_directory_seed_state WHERE last_dispatch_attempt_at >= ?))
    ON CONFLICT(seed_key) DO UPDATE SET
      last_dispatch_attempt_at = excluded.last_dispatch_attempt_at,
      next_check_at = excluded.next_check_at,
      lease_until = excluded.lease_until
    RETURNING seed_key
  `).bind(now, now + RECHECK_MS, now + DAY, id, now, now, DAILY_LIMIT, dayStart).all<{ seed_key: string }>();
  if (!claims.success) throw new Error("Remote directory claim failed");

  let sent = 0;
  let failed = 0;
  const candidates = new Map(snapshot.seeds.map(seed => [seed.key, seed]));
  for (const claim of claims.results) {
    const seed = candidates.get(claim.seed_key);
    if (!seed?.hostHint || seed.state !== "pending" || !isDirectoryEmployerUrl(seed.rawUrl, seed.hostHint)) {
      failed++;
      continue;
    }
    const message: DiscoveryMessage = {
      type: "DISCOVER_SEED",
      traceId: "remote_directory:" + dayStart + ":" + seed.key,
      source: "remote_directory",
      sourceUrl: seed.rawUrl,
      timestamp: now,
      retryCount: 0,
    };
    try {
      await queue.send(message);
      sent++;
    } catch {
      failed++;
    }
  }
  return { enabled: true, claimed: claims.results.length, sent, failed };
}
