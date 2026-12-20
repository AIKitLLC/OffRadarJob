// Run with Node >= 22.15 (native TS stripping + node:sqlite).
// Not a production bootstrap or network operation.
import { registerHooks } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
      const candidate = new URL(specifier.slice(0, -3) + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return next(candidate.href, context);
    }
    return next(specifier, context);
  }
});

const { verifyDirectorySnapshot, parseDirectoryTsv } = await import("../src/seeds/remote-directory-snapshot.ts");
const { stageRemoteDirectory } = await import("../src/seeds/remote-directory-stage.ts");
const { runRemoteDirectory, hasDirectoryClaim, lookupDirectoryClaim } = await import("../src/seeds/remote-directory-runner.ts");
const { directoryTsv, directoryManifest } = await import("../src/seeds/remote-directory-data.ts");
const bytes = readFileSync(new URL("../vendor/jobs-offline-api/canonical.tsv", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../vendor/jobs-offline-api/manifest.json", import.meta.url), "utf8"));
const VERSION = "d7c1d773841358f72212c4c1a123adff6af56c78";
const HASH = "fdf0c6f36ac30ddfd423e575840a177af0115db3defc52b5ffd8ffd8e9f232c5";
const verified = await verifyDirectorySnapshot(bytes, manifest, VERSION, HASH);

test("pinned bytes, proof, and table counts", () => {
  assert.equal(bytes.length, 49712);
  assert.deepEqual(Buffer.from(directoryTsv), bytes);
  assert.equal(directoryManifest.sha256, HASH);
  assert.equal(verified.seeds.length, 321);
  assert.equal(verified.seeds.filter(s => s.table === "remote_companies").length, 232);
  assert.equal(verified.seeds.filter(s => s.section === "Job boards").length, 74);
  assert.equal(verified.seeds.filter(s => s.section === "Job boards aggregators").length, 15);
});
test("tampered bytes, proof, count or version fail", async () => {
  const broken = Buffer.from(bytes); broken[100] ^= 1;
  await assert.rejects(verifyDirectorySnapshot(broken, manifest, VERSION, HASH), /checksum/);
  await assert.rejects(verifyDirectorySnapshot(bytes, {...manifest, proof: {diffs: 1}}, VERSION, HASH));
  await assert.rejects(verifyDirectorySnapshot(bytes, {...manifest, total_rows: 320}, VERSION, HASH), /counts/);
  await assert.rejects(verifyDirectorySnapshot(bytes, manifest, "0".repeat(40), HASH), /manifest/);
});
test("real invalid URL, source policy, non-HTTPS and board separation", () => {
  const byName = name => verified.seeds.find(s => s.name === name);
  assert.equal(byName("devtooljobs").reason, "invalid_url");
  assert.equal(byName("StyleSeat").state, "identity_review");
  assert.equal(byName("Sourcegraph").reason, "source_policy");
  assert.equal(byName("ZipRecruiter").reason, "source_policy");
  assert.ok(verified.seeds.filter(s => s.table === "remote_job_boards").every(s => s.state === "board_review" || s.state === "quarantined"));
});
test("Workable shared hostname does not merge distinct employers", () => {
  const workable = verified.seeds.filter(s => s.hostHint === "apply.workable.com");
  assert.equal(workable.length, 3);
  assert.ok(workable.every(s => s.state === "identity_review"));
  assert.equal(new Set(workable.map(s => s.key)).size, 3);
  assert.equal(new Set(workable.map(s => s.urlKey)).size, 3);
});
test("preserve raw URL, remove tracking only from dedup key", () => {
  const a = verified.seeds.find(s => s.name === "Remotees");
  const b = verified.seeds.find(s => s.name === "We Work Remotely");
  assert.ok(a.rawUrl.includes("utm_source"));
  assert.equal(a.urlKey, b.urlKey);
  const square = verified.seeds.find(s => s.name === "Square");
  assert.ok(square.urlKey.includes("businessUnits"));
  const ghost = verified.seeds.find(s => s.name === "Ghost");
  assert.ok(ghost.urlKey.endsWith("#careers"));
});
const row = (ordinal, name, url, desc = "") =>
  ["remote_companies", 'Companies with "remote DNA"', ordinal, name, url, desc].join("\t") + "\n";
test("strict columns/ordinals, escaped TSV, duplicate and unsafe URL cases", () => {
  assert.throws(() => parseDirectoryTsv("bad\trow\n"));
  assert.throws(() => parseDirectoryTsv(row(2, "A", "https://example.org")));
  assert.throws(() => parseDirectoryTsv(row(1,"A","https://example.org")+row(2,"a","https://other.org")));
  assert.throws(() => parseDirectoryTsv(row(1,"A","https://example.org","bad\\q")));
  assert.equal(parseDirectoryTsv(row(1, "A", "https://example.org", "a\\tb"))[0].description, "a\tb");
  for (const url of ["https://127.0.0.1", "https://[::1]", "https://foo.nip.io", "https://u:p@example.org", "file:///etc/passwd"]) {
    assert.equal(parseDirectoryTsv(row(1, "A", url))[0].state, "quarantined");
  }
});
test("SQLite stage atomic, idempotent and never publishes jobs or resets verified state", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE companies(id TEXT PRIMARY KEY); CREATE TABLE jobs(id TEXT PRIMARY KEY); CREATE TABLE career_pages(id TEXT PRIMARY KEY); INSERT INTO companies VALUES ('existing'); INSERT INTO jobs VALUES ('old-job');");
  db.exec(readFileSync(new URL("../migrations/0025_remote_directory_staging.sql", import.meta.url), "utf8"));
  const adapter = sqliteAdapter(db);
  const result = await stageRemoteDirectory(adapter, verified, 100);
  db.prepare("INSERT INTO remote_directory_seed_state(seed_key,company_id,last_checked_at) VALUES(?,?,?)")
    .run(verified.seeds[0].key,"existing",42);
  await stageRemoteDirectory(adapter, verified, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM remote_directory_rows").get().n,321);
  assert.equal(db.prepare("SELECT imported_at FROM remote_directory_snapshots WHERE id=?").get(result.id).imported_at,100);
  assert.equal(db.prepare("SELECT last_checked_at FROM remote_directory_seed_state").get().last_checked_at,42);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM jobs").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM career_pages").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM companies").get().n,1);
  const invalid = {...verified, version:"broken", seeds: [{...verified.seeds[0], state:"unexpected"}]};
  await assert.rejects(stageRemoteDirectory(adapter, invalid, 300));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM remote_directory_snapshots").get().n,1);
  db.close();
});
console.log("review states", Object.fromEntries([...new Set(verified.seeds.map(s=>s.state))].map(state => [state, verified.seeds.filter(s=>s.state===state).length])));

function sqliteAdapter(db) {
  return {
    prepare(sql) { return { bind(...args) {
      return {
        sql, args,
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return { success: true, results: db.prepare(sql).all(...args) }; },
        async run() { db.prepare(sql).run(...args); return {success:true}; }
      };
    } }; },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        for (const s of statements) db.prepare(s.sql).run(...s.args);
        db.exec("COMMIT");
        return statements.map(() => ({success: true, results: []}));
      } catch(e) { db.exec("ROLLBACK"); throw e; }
    }
  };
}
function createDirectoryDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE companies(id TEXT PRIMARY KEY);");
  db.exec(readFileSync(new URL("../migrations/0025_remote_directory_staging.sql", import.meta.url), "utf8"));
  return db;
}
test("directory cron defaults off, fails closed without queue and claims ten per UTC day", async () => {
  const db = createDirectoryDb();
  const adapter = sqliteAdapter(db);
  const sent = [];
  const now = Date.UTC(2026, 11, 20, 4, 5);
  const queue = { send: async (message) => { sent.push(message); } };
  assert.deepEqual(await runRemoteDirectory({ DB: adapter, DISCOVERY_QUEUE: queue }, now),
    { enabled: false, claimed: 0, sent: 0, failed: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM remote_directory_snapshots").get().n, 0);
  await assert.rejects(runRemoteDirectory({ DB: adapter, REMOTE_DIRECTORY_ENABLED: "true" }, now), /DISCOVERY_QUEUE/);
  const env = { DB: adapter, REMOTE_DIRECTORY_ENABLED: "true", DISCOVERY_QUEUE: queue };
  const results = await Promise.all([runRemoteDirectory(env, now), runRemoteDirectory(env, now + 1)]);
  assert.equal(results.reduce((n, r) => n + r.claimed, 0), 10);
  assert.equal(sent.length, 10);
  assert.equal(new Set(sent.map(m => m.traceId)).size, 10);
  assert.ok(sent.every(m => m.source === "remote_directory" && m.type === "DISCOVER_SEED"));
  assert.ok(sent.every(m => verified.seeds.some(seed => seed.state === "pending" && seed.rawUrl === m.sourceUrl)));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM remote_directory_seed_state WHERE last_checked_at IS NOT NULL").get().n, 0);
  assert.equal((await runRemoteDirectory(env, now + 3_600_000)).claimed, 0);
  assert.equal((await runRemoteDirectory(env, now + 86_400_000)).claimed, 10);
  assert.equal(new Set(sent.map(m => m.sourceUrl)).size, 20);
  db.close();
});
test("ambiguous send failure consumes daily budget and never marks a seed verified", async () => {
  const db = createDirectoryDb();
  const env = { DB: sqliteAdapter(db), REMOTE_DIRECTORY_ENABLED: "true",
    DISCOVERY_QUEUE: { send: async () => { throw new Error("queue unavailable"); } } };
  const now = Date.UTC(2026, 11, 20, 4, 5);
  assert.deepEqual(await runRemoteDirectory(env, now), { enabled: true, claimed: 10, sent: 0, failed: 10 });
  assert.equal((await runRemoteDirectory(env, now + 1)).claimed, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM remote_directory_seed_state WHERE last_success_at IS NOT NULL").get().n, 0);
  db.close();
});

test("bounded refresh rotates every eligible seed without starving later ordinals", async () => {
  const db = createDirectoryDb();
  const sent = [];
  const env = { DB: sqliteAdapter(db), REMOTE_DIRECTORY_ENABLED: "true",
    DISCOVERY_QUEUE: { send: async (message) => { sent.push(message); } } };
  const now = Date.UTC(2026, 11, 20, 4, 5);
  for (let day = 0; day < 44; day++) {
    assert.equal((await runRemoteDirectory(env, now + day * 86_400_000)).sent, 10);
  }
  const eligible = verified.seeds.filter(s => s.state === "pending").length;
  assert.equal(eligible, 220);
  assert.equal(new Set(sent.slice(0, eligible).map(m => m.sourceUrl)).size, eligible);
  assert.equal(new Set(sent.slice(eligible).map(m => m.sourceUrl)).size, eligible);
  db.close();
});

test("only a currently claimed pinned URL and trace can enter discovery", async () => {
  const db = createDirectoryDb();
  const adapter = sqliteAdapter(db);
  const sent = [];
  const now = Date.UTC(2026, 11, 20, 4, 5);
  const env = {DB:adapter,REMOTE_DIRECTORY_ENABLED:"true",DISCOVERY_QUEUE:{send:async message=>{sent.push(message);}}};
  await runRemoteDirectory(env,now);
  assert.equal(await hasDirectoryClaim(adapter,sent[0]),true);
  const downstream = await lookupDirectoryClaim(adapter,sent[0].traceId);
  assert.ok(downstream && downstream.raw_url === sent[0].sourceUrl && downstream.host_hint);
  assert.equal(await lookupDirectoryClaim(adapter,"remote_directory:0:forged"),null);
  for (const forged of [
    {...sent[0],sourceUrl:"https://example.org/jobs"},
    {...sent[0],traceId:"remote_directory:forged"},
    {...sent[0],timestamp:now-1},
  ]) assert.equal(await hasDirectoryClaim(adapter,forged),false);
  db.close();
});

test("D1 invocation budget counts atomic batch statements and refuses an oversized batch before writes", async () => {
  const { statementBudget } = await import("../src/db/statement-budget.ts");
  const db = createDirectoryDb();
  const budget = statementBudget(sqliteAdapter(db), 2);
  const a = budget.db.prepare("INSERT INTO companies VALUES (?)").bind("a");
  const b = budget.db.prepare("INSERT INTO companies VALUES (?)").bind("b");
  await budget.db.batch([a,b]);
  assert.equal(budget.remaining(),0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM companies").get().n,2);
  await assert.rejects(budget.db.batch([budget.db.prepare("INSERT INTO companies VALUES (?)").bind("c")]),/budget exhausted/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM companies").get().n,2);
  db.close();
});
