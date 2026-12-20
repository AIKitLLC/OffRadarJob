import { isBlockedApplyHost } from "../services/apply-url-guard.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { isDirectoryEmployerUrl, isHostedDirectoryPlatform } from "../services/remote-directory-policy.js";

export type DirectoryTable = "remote_companies" | "remote_job_boards";
export type SeedState = "pending" | "board_review" | "identity_review" | "quarantined";

export interface DirectorySeed {
  key: string;
  table: DirectoryTable;
  section: string;
  ordinal: number;
  name: string;
  rawUrl: string;
  description: string;
  hostHint: string | null;
  urlKey: string | null;
  state: SeedState;
  reason: string | null;
}

export interface VerifiedDirectory {
  version: string;
  hash: string;
  retrievedAt: number;
  seeds: DirectorySeed[];
}

export type RemoteDirectoryManifest = {
  source: string;
  license: string;
  upstream_version: string;
  sha256: string;
  retrieved_at: string;
  total_rows: number;
  proof: { diffs: number };
  tables: { name: DirectoryTable; rows: number; columns: string[] }[];
};

// ponytail: pinned TSV, no README parser, WASM, or extra runtime dependency.
const COLUMNS = "table,section,ordinal,name,url,description";
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
function unescapeField(value: string): string {
  return value.replace(/\\([\\trn]|.|$)/g, (_, c: string) => {
    switch (c) {
      case "\\": return "\\";
      case "t": return "\t";
      case "r": return "\r";
      case "n": return "\n";
      default: throw new Error("Unknown TSV escape");
    }
  });
}

function seedFromRow(table: DirectoryTable, section: string, ordinal: number,
  name: string, rawUrl: string, description: string): DirectorySeed {
  const key = table + ":" + name.normalize("NFKC").toLowerCase().trim();
  const seed: DirectorySeed = { key, table, section, ordinal, name, rawUrl,
    description, hostHint: null, urlKey: null, state: "quarantined", reason: "invalid_url" };
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return seed; }

  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username ||
      parsed.password || isBlockedApplyHost(parsed.hostname)) {
    return { ...seed, reason: "unsafe_url" };
  }

  const host = normalizeDomain(parsed.hostname);
  // Dedup key only. The original URL, including path, query and fragment, is retained.
  const dedup = new URL(parsed);
  for (const k of [...dedup.searchParams.keys()]) {
    if (/^utm_/i.test(k) || /^(gclid|fbclid)$/i.test(k)) dedup.searchParams.delete(k);
  }
  const pathname = dedup.pathname.replace(/\/$/, "") || "/";
  const urlKey = host + (dedup.port ? ":" + dedup.port : "") +
    pathname + dedup.search + dedup.hash;

  const base = { ...seed, hostHint: host, urlKey };
  if (isIgnoredSourceDomain(host)) return { ...base, reason: "source_policy" };
  if (table === "remote_job_boards") {
    return { ...base, state: "board_review", reason: "requires_board_adapter" };
  }
  if (isHostedDirectoryPlatform(host)) {
    return { ...base, state: "identity_review", reason: "shared_or_hosted_platform" };
  }
  if (parsed.protocol !== "https:") {
    return { ...base, state: "identity_review", reason: "http_requires_verification" };
  }
  if (!isDirectoryEmployerUrl(rawUrl, host)) return { ...base, reason: "unsafe_employer_url" };
  return { ...base, state: "pending", reason: null };
}

export function parseDirectoryTsv(tsv: string): DirectorySeed[] {
  if (!tsv.endsWith("\n") || tsv.includes("\r")) throw new Error("Noncanonical TSV");
  const seeds: DirectorySeed[] = [];
  const keys = new Set<string>();
  const rawUrls = new Set<string>();
  const ordinals = new Map<string, number>();
  for (const line of tsv.slice(0, -1).split("\n")) {
    const f = line.split("\t").map(unescapeField);
    if (f.length !== 6) throw new Error("Expected six TSV columns");
    const [table, section, ordinalRaw, name, url, description] = f;
    if ((table !== "remote_companies" && table !== "remote_job_boards") ||
        !section || !ordinalRaw || !name?.trim() || !url || description === undefined) {
      throw new Error("Invalid directory row");
    }
    if ((table === "remote_companies" && section !== 'Companies with "remote DNA"') ||
        (table === "remote_job_boards" && !["Job boards", "Job boards aggregators"].includes(section))) {
      throw new Error("Unknown directory section");
    }
    const ordinal = Number(ordinalRaw);
    if (!/^[1-9]\d*$/.test(ordinalRaw) || ordinal !== (ordinals.get(section) ?? 0) + 1) {
      throw new Error("Invalid section ordinal");
    }
    ordinals.set(section, ordinal);
    const seed = seedFromRow(table, section, ordinal, name, url, description);
    const rawKey = table + ":" + url.toLowerCase().replace(/\/+$/, "");
    if (keys.has(seed.key) || rawUrls.has(rawKey)) throw new Error("Duplicate directory row");
    keys.add(seed.key);
    rawUrls.add(rawKey);
    seeds.push(seed);
  }
  return seeds;
}

export async function verifyDirectorySnapshot(
  bytes: Uint8Array, manifest: RemoteDirectoryManifest, pinnedVersion: string, pinnedHash: string,
): Promise<VerifiedDirectory> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SNAPSHOT_BYTES ||
      manifest.source !== "awesome-remote-job" || manifest.license !== "CC0-1.0" ||
      manifest.proof?.diffs !== 0 || !/^[0-9a-f]{40}$/.test(pinnedVersion) ||
      !/^[0-9a-f]{64}$/.test(pinnedHash) ||
      manifest.upstream_version !== pinnedVersion || manifest.sha256 !== pinnedHash) {
    throw new Error("Untrusted directory manifest");
  }
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes).buffer);
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== pinnedHash) throw new Error("Directory checksum mismatch");
  const seeds = parseDirectoryTsv(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  const retrievedAt = Date.parse(manifest.retrieved_at);
  if (!Number.isFinite(retrievedAt) || retrievedAt <= 0 || seeds.length !== manifest.total_rows ||
      manifest.tables.length !== 2) throw new Error("Invalid snapshot counts or metadata");
  for (const table of ["remote_companies", "remote_job_boards"] as const) {
    const meta = manifest.tables.filter((t) => t.name === table);
    if (meta.length !== 1 || meta[0]?.columns.join(",") !== COLUMNS ||
        meta[0]?.rows !== seeds.filter((s) => s.table === table).length) {
      throw new Error("Directory table schema/count mismatch");
    }
  }
  return { version: pinnedVersion, hash, retrievedAt, seeds };
}
