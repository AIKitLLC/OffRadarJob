import type { ID1Database } from "../db/types.js";

export const HOUSEKEEPING_DEFAULTS = {
  batchLimit: 200,
  logRetentionDays: 30,
  sessionRetentionDays: 7,
  taskRetentionDays: 30,
} as const;

export const TERMINAL_TASK_STATUSES = ["completed", "failed"] as const;

export interface HousekeepingOptions {
  nowMs?: number | undefined;
  batchLimit?: number | undefined;
  logRetentionDays?: number | undefined;
  sessionRetentionDays?: number | undefined;
  taskRetentionDays?: number | undefined;
}

export interface HousekeepingResult {
  deletedLogs: number;
  deletedSessions: number;
  deletedTerminalTasks: number;
  cutoffs: {
    logsBefore: number;
    sessionsBefore: number;
    tasksBefore: number;
  };
  batchLimit: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function readChanges(res: { meta?: { changes?: number } } | undefined): number {
  return typeof res?.meta?.changes === "number" && Number.isFinite(res.meta.changes) ? res.meta.changes : 0;
}

/**
 * Bounded, terminal-only database housekeeping for long-lived D1 / SQLite storage.
 *
 * Invariants (metrics-sqlite pattern):
 * - Every DELETE is bounded by `LIMIT ?` (never unbounded table locks or deletes).
 * - `crawl_tasks` pruning deletes ONLY terminal statuses ('completed', 'failed');
 *   'pending', 'queued', and 'running' tasks are NEVER removed regardless of age.
 */
export async function runDatabaseHousekeeping(
  db: ID1Database,
  options: HousekeepingOptions = {}
): Promise<HousekeepingResult> {
  const nowMs = options.nowMs ?? Date.now();
  const batchLimit = Math.min(1000, Math.max(1, Math.round(options.batchLimit ?? HOUSEKEEPING_DEFAULTS.batchLimit)));
  const logRetentionDays = Math.max(1, options.logRetentionDays ?? HOUSEKEEPING_DEFAULTS.logRetentionDays);
  const sessionRetentionDays = Math.max(1, options.sessionRetentionDays ?? HOUSEKEEPING_DEFAULTS.sessionRetentionDays);
  const taskRetentionDays = Math.max(1, options.taskRetentionDays ?? HOUSEKEEPING_DEFAULTS.taskRetentionDays);

  const logsBefore = nowMs - logRetentionDays * DAY_MS;
  const sessionsBefore = nowMs - sessionRetentionDays * DAY_MS;
  const tasksBefore = nowMs - taskRetentionDays * DAY_MS;

  const logRes = await db
    .prepare(
      `DELETE FROM crawl_logs WHERE id IN (
         SELECT id FROM crawl_logs WHERE created_at < ? ORDER BY created_at ASC LIMIT ?
       )`
    )
    .bind(logsBefore, batchLimit)
    .run();

  const sessionRes = await db
    .prepare(
      `DELETE FROM auth_sessions WHERE token IN (
         SELECT token FROM auth_sessions WHERE created_at < ? ORDER BY created_at ASC LIMIT ?
       )`
    )
    .bind(sessionsBefore, batchLimit)
    .run();

  const taskRes = await db
    .prepare(
      `DELETE FROM crawl_tasks WHERE id IN (
         SELECT id FROM crawl_tasks
         WHERE status IN ('completed', 'failed')
           AND COALESCE(completed_at, created_at) < ?
         ORDER BY COALESCE(completed_at, created_at) ASC
         LIMIT ?
       )`
    )
    .bind(tasksBefore, batchLimit)
    .run();

  return {
    deletedLogs: readChanges(logRes),
    deletedSessions: readChanges(sessionRes),
    deletedTerminalTasks: readChanges(taskRes),
    cutoffs: {
      logsBefore,
      sessionsBefore,
      tasksBefore,
    },
    batchLimit,
  };
}
