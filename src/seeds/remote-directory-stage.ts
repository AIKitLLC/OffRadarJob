import type { ID1Database } from "../db/types.js";
import type { VerifiedDirectory } from "./remote-directory-snapshot.js";

// Stages immutable rows atomically; never touches companies, career_pages or jobs.
export async function stageRemoteDirectory(db: ID1Database, snapshot: VerifiedDirectory, now: number) {
  if (!db.batch) throw new Error("Atomic D1 batch required");
  const id = snapshot.version + ":" + snapshot.hash;
  const statements = [
    db.prepare(`INSERT INTO remote_directory_snapshots
      (id, upstream_version, sha256, retrieved_at, imported_at, rows_count)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .bind(id, snapshot.version, snapshot.hash, snapshot.retrievedAt, now, snapshot.seeds.length),
    db.prepare(`INSERT INTO remote_directory_rows
      (snapshot_id, seed_key, table_name, section, ordinal, source_name,
       raw_url, description, host_hint, url_key, review_state, reason)
      SELECT ?, json_extract(value, '$.key'), json_extract(value, '$.table'),
        json_extract(value, '$.section'), json_extract(value, '$.ordinal'),
        json_extract(value, '$.name'), json_extract(value, '$.rawUrl'),
        json_extract(value, '$.description'), json_extract(value, '$.hostHint'),
        json_extract(value, '$.urlKey'), json_extract(value, '$.state'),
        json_extract(value, '$.reason')
      FROM json_each(?) WHERE 1 ON CONFLICT(snapshot_id, seed_key) DO NOTHING`)
      .bind(id, JSON.stringify(snapshot.seeds)),
  ];
  const result = await db.batch(statements);
  if (result.some((r) => !r.success)) throw new Error("Directory staging failed");
  return { id, rows: snapshot.seeds.length };
}
