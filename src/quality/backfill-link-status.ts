/**
 * Every job gets an explicit link status.
 * Email applies are email_only and are not fetched.
 * URL and form jobs that have never been checked are pending until the cron reaches them.
 */

import type { ID1Database } from "../db/types.js";

export interface LinkStatusBackfill {
  emailOnly: number;
  pending: number;
}

function changes(result: { meta?: { changes?: number } }): number {
  return Number(result.meta?.changes ?? 0);
}

export async function backfillExplicitLinkStatus(db: ID1Database): Promise<LinkStatusBackfill> {
  const email = await db
    .prepare(
      `UPDATE jobs SET link_status = 'email_only'
       WHERE apply_type = 'email' AND COALESCE(link_status, '') != 'email_only'
       /* link_status_email_only */`
    )
    .run();
  const pending = await db
    .prepare(
      `UPDATE jobs SET link_status = 'pending'
       WHERE apply_type IN ('url', 'form') AND link_status IS NULL
       /* link_status_pending */`
    )
    .run();
  return { emailOnly: changes(email), pending: changes(pending) };
}
