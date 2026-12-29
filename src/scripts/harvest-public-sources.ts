/**
 * Autonomous Public Source Harvester CLI for OffRadarJob
 * Harvests micro-companies and open roles across Hacker News "Who is Hiring",
 * GitHub Open Directories, Free Public Remote Feeds (Jobicy + Himalayas + Employer Sitemap/JSON-LD),
 * and 6-provider Direct ATS Boards (Ashby, Greenhouse, Lever, SmartRecruiters, Recruitee, Workable).
 *
 * Usage:
 *   npx tsx src/scripts/harvest-public-sources.ts --source=hn --limit=20
 *   npx tsx src/scripts/harvest-public-sources.ts --source=github --limit=25
 *   npx tsx src/scripts/harvest-public-sources.ts --source=free-feeds --limit=30 --preview
 *   npx tsx src/scripts/harvest-public-sources.ts --source=ats --ats-url=https://jobs.smartrecruiters.com/Acme --preview
 *   npx tsx src/scripts/harvest-public-sources.ts --source=all --limit=30
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { InMemoryD1Database } from "../db/in-memory-db.js";
import type { ID1Database } from "../db/types.js";
import {
  CareerPageRepository,
  CompanyRepository,
  JobRepository,
} from "../db/repositories.js";
import {
  AtsHarvester,
  type AtsJobPosting,
  type AtsProvider,
} from "../harvesters/ats-harvester.js";
import {
  FreeFeedsHarvester,
  harvestAndPersistFreeFeeds,
  isKnownAtsHost,
  type EmployerHarvestTarget,
  type FreeFeedsPersistResult,
} from "../harvesters/free-feeds-harvester.js";
import {
  extractDomainFromUrl,
  GitHubDirectoryHarvester,
  HackerNewsHarvester,
} from "../harvesters/public-source-harvester.js";
import type { FetchLike } from "../services/guarded-apply-fetch.js";
import { isBlockedApplyHost } from "../services/apply-url-guard.js";
import type { Company, Job } from "../types/domain.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";

export type HarvesterCliSource =
  | "hn"
  | "github"
  | "remote"
  | "free-feeds"
  | "ats"
  | "all";

export interface HarvesterCliOptions {
  source: HarvesterCliSource;
  limit: number;
  endpoint: string;
  token: string;
  previewOnly: boolean;
  localDbOnly: boolean;
  atsUrls: string[];
  employerUrls: string[];
}

export interface LocalAtsTargetInput {
  companyDomain?: string | undefined;
  companyName?: string | undefined;
  careersUrl: string;
}

export interface LocalTenChannelHarvestResult {
  freeFeeds: FreeFeedsPersistResult | null;
  atsTargetsChecked: number;
  atsJobsFetched: number;
  atsJobsImported: number;
  atsByProvider: Partial<Record<AtsProvider, number>>;
}

const VALID_SOURCES = new Set<HarvesterCliSource>([
  "hn",
  "github",
  "remote",
  "free-feeds",
  "ats",
  "all",
]);

function splitCsvUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function parseHarvesterCliArgs(
  rawArgs: readonly string[] = process.argv.slice(2),
  envToken: string = process.env.OFFRADAR_ADMIN_TOKEN ?? ""
): HarvesterCliOptions {
  let source: HarvesterCliSource = "all";
  let limit = 20;
  let endpoint = "https://jobs.ai-kit.net";
  let token = envToken;
  let previewOnly = false;
  let localDbOnly = false;
  const atsUrls: string[] = [];
  const employerUrls: string[] = [];

  for (const arg of rawArgs) {
    if (arg.startsWith("--source=")) {
      const candidate = arg.slice("--source=".length).trim().toLowerCase() as HarvesterCliSource;
      if (VALID_SOURCES.has(candidate)) {
        source = candidate;
      }
    } else if (arg.startsWith("--limit=")) {
      const parsed = Number.parseInt(arg.slice("--limit=".length) || "20", 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = Math.min(100, Math.max(1, parsed));
      }
    } else if (arg.startsWith("--endpoint=")) {
      endpoint = arg.slice("--endpoint=".length).trim() || endpoint;
    } else if (arg.startsWith("--token=")) {
      token = arg.slice("--token=".length).trim() || token;
    } else if (arg.startsWith("--ats-url=")) {
      atsUrls.push(...splitCsvUrls(arg.slice("--ats-url=".length)));
    } else if (arg.startsWith("--employer-url=")) {
      employerUrls.push(...splitCsvUrls(arg.slice("--employer-url=".length)));
    } else if (arg === "--preview" || arg === "--dry-run") {
      previewOnly = true;
    } else if (arg === "--local-db") {
      localDbOnly = true;
    }
  }

  return {
    source,
    limit,
    endpoint,
    token,
    previewOnly,
    localDbOnly,
    atsUrls,
    employerUrls,
  };
}

function toEmployerTargets(rawUrls: readonly string[], maxItems = 3): EmployerHarvestTarget[] {
  const targets: EmployerHarvestTarget[] = [];
  const seenDomains = new Set<string>();

  for (const rawUrl of rawUrls) {
    if (targets.length >= maxItems) break;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:") continue;
    const domain = normalizeDomain(parsed.hostname);
    if (
      !domain ||
      seenDomains.has(domain) ||
      isBlockedApplyHost(domain) ||
      isIgnoredSourceDomain(domain) ||
      isKnownAtsHost(domain)
    ) {
      continue;
    }
    seenDomains.add(domain);
    const label = domain.split(".")[0] ?? domain;
    const companyName = label.charAt(0).toUpperCase() + label.slice(1);
    targets.push({
      companyDomain: domain,
      companyName,
      baseOrCareersUrl: parsed.toString(),
    });
  }

  return targets;
}

async function persistAtsBatchIntoDb(
  db: ID1Database,
  companyDomain: string,
  companyName: string,
  careersUrl: string,
  provider: AtsProvider,
  postings: readonly AtsJobPosting[]
): Promise<number> {
  if (postings.length === 0) return 0;

  const companyRepo = new CompanyRepository(db);
  const careerPageRepo = new CareerPageRepository(db);
  const jobRepo = new JobRepository(db);
  const now = Date.now();

  const safeSlug = companyDomain.replace(/[^a-z0-9]/g, "_").slice(0, 60);
  const existingCompany = await companyRepo.findByDomain(companyDomain);
  const companyId = existingCompany?.id ?? `comp_ats_${provider}_${safeSlug}`;
  const websiteUrl = existingCompany?.websiteUrl ?? `https://${companyDomain}`;

  const company: Company = {
    id: companyId,
    domain: companyDomain,
    name: existingCompany?.name ?? companyName,
    websiteUrl,
    techStack: Array.from(
      new Set([...(existingCompany?.techStack ?? []), ...postings.flatMap((p) => p.skills)])
    ).slice(0, 12),
    socialLinks: existingCompany?.socialLinks ?? {},
    discoverySource: existingCompany?.discoverySource ?? `ats_${provider}`,
    createdAt: existingCompany?.createdAt ?? now,
    updatedAt: now,
  };
  await companyRepo.upsert(company);

  const existingPage = await careerPageRepo.findByUrl(careersUrl);
  const careerPageId = existingPage?.id ?? `page_ats_${provider}_${safeSlug}`;
  await careerPageRepo.upsert({
    id: careerPageId,
    companyId: existingPage?.companyId ?? companyId,
    url: careersUrl,
    pageType: "ats_embed",
    status: "active",
    lastCheckedAt: now,
    createdAt: existingPage?.createdAt ?? now,
  });

  let imported = 0;
  for (const posting of postings) {
    const rawKey = `${companyId}:${posting.title.toLowerCase()}:${posting.applyUrl.toLowerCase()}`;
    const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawKey));
    const contentHash = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const job: Job = {
      id: `job_${companyId}_${contentHash.slice(0, 12)}`,
      companyId,
      careerPageId,
      title: posting.title,
      department: posting.department,
      seniorityLevel: posting.seniorityLevel,
      techCategory: posting.techCategory,
      isTechRole: posting.techCategory !== "other_tech" || posting.skills.length > 0,
      employmentType: posting.employmentType,
      location: posting.location,
      isRemote: posting.isRemote,
      remoteScope: posting.remoteScope ?? (posting.isRemote ? "worldwide" : "onsite"),
      skills: posting.skills,
      descriptionSummary: posting.descriptionSummary,
      applyType: "url",
      applyTarget: posting.applyUrl,
      status: "open",
      contentHash,
      firstSeenAt: now,
      lastSeenAt: now,
      ...(posting.postedAt !== undefined && posting.postedAt !== null
        ? { postedAt: posting.postedAt }
        : {}),
    };

    if (await jobRepo.upsert(job)) {
      imported += 1;
    }
  }

  return imported;
}

/**
 * Runs 6-provider Direct ATS Auto-Router + FreeFeedsHarvester (Jobicy, Himalayas, Employer Sitemap/JSON-LD)
 * directly against a provided ID1Database (e.g. InMemoryD1Database for CLI `--local-db` or integration tests).
 */
export async function runLocalTenChannelHarvest(
  db: ID1Database,
  opts: {
    limitPerFeed?: number | undefined;
    includeFreeFeeds?: boolean | undefined;
    atsTargets?: readonly LocalAtsTargetInput[] | undefined;
    employerUrls?: readonly string[] | undefined;
    fetchFn?: FetchLike | undefined;
  }
): Promise<LocalTenChannelHarvestResult> {
  const atsHarvester = new AtsHarvester();
  const boundedLimit = Math.min(50, Math.max(1, Math.trunc(opts.limitPerFeed ?? 25)));
  const employers = toEmployerTargets(opts.employerUrls ?? [], 3);

  let freeFeeds: FreeFeedsPersistResult | null = null;
  if (opts.includeFreeFeeds !== false) {
    freeFeeds = await harvestAndPersistFreeFeeds(db, {
      limitPerFeed: boundedLimit,
      employers,
      fetchFn: opts.fetchFn,
    });
  }

  let atsTargetsChecked = 0;
  let atsJobsFetched = 0;
  let atsJobsImported = 0;
  const atsByProvider: Partial<Record<AtsProvider, number>> = {};
  const seenBoards = new Set<string>();

  for (const target of (opts.atsTargets ?? []).slice(0, 10)) {
    const detected = atsHarvester.detectAtsProvider(target.careersUrl);
    if (!detected) continue;
    const dedupKey = `${detected.provider}:${detected.boardToken.toLowerCase()}`;
    if (seenBoards.has(dedupKey)) continue;
    seenBoards.add(dedupKey);

    atsTargetsChecked += 1;
    const safeTokenSlug = detected.boardToken
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .slice(0, 60);
    const domain =
      normalizeDomain(target.companyDomain ?? "") ||
      extractDomainFromUrl(target.companyDomain ?? "") ||
      `${safeTokenSlug || "board"}.${detected.provider}.ats`;
    const name = target.companyName?.trim() || detected.boardToken;

    const postings = await atsHarvester.harvestFromCareersUrl(
      domain,
      name,
      target.careersUrl
    );
    atsJobsFetched += postings.length;
    atsByProvider[detected.provider] =
      (atsByProvider[detected.provider] ?? 0) + postings.length;

    const imported = await persistAtsBatchIntoDb(
      db,
      domain,
      name,
      target.careersUrl,
      detected.provider,
      postings
    );
    atsJobsImported += imported;
  }

  return {
    freeFeeds,
    atsTargetsChecked,
    atsJobsFetched,
    atsJobsImported,
    atsByProvider,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiCall<T = Record<string, unknown>>(
  endpoint: string,
  routePath: string,
  token: string,
  method = "GET",
  body?: unknown
): Promise<T> {
  const url = `${endpoint}${routePath}`;
  const headers: Record<string, string> = {
    "x-admin-token": token,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const reqInit: RequestInit = {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };

  const res = await fetch(url, reqInit);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${routePath} failed (${res.status}): ${text}`);
  }

  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const opts = parseHarvesterCliArgs();
  if (!opts.previewOnly && !opts.localDbOnly && !opts.token) {
    console.error("Missing admin token: set OFFRADAR_ADMIN_TOKEN or pass --token=...");
    process.exit(1);
  }

  const atsHarvester = new AtsHarvester();
  const freeFeedsHarvester = new FreeFeedsHarvester();

  console.log("\n===================================================================");
  console.log("OffRadarJob Public Source & Ten-Channel Harvester CLI");
  console.log("===================================================================");
  console.log(`Selected Source:  ${opts.source.toUpperCase()}`);
  console.log(`Limit:            ${opts.limit}`);
  console.log(`Target Cluster:   ${opts.endpoint}`);
  console.log(
    `Execution Mode:   ${
      opts.previewOnly
        ? "PREVIEW ONLY (no cluster write)"
        : opts.localDbOnly
          ? "LOCAL IN-MEMORY D1 VERIFICATION"
          : "LIVE CLUSTER DISPATCH"
    }`
  );
  console.log("===================================================================\n");

  const discoveredAtsTargets: LocalAtsTargetInput[] = opts.atsUrls.map((careersUrl) => ({
    careersUrl,
  }));

  console.log("[1/3] Inspecting public sources...");
  if (opts.source === "hn" || opts.source === "all") {
    const hnH = new HackerNewsHarvester();
    const story = await hnH.fetchLatestHiringStory();
    if (story) {
      console.log(
        `  Hacker News thread: "${story.title}" (Story ID: ${story.id}, ${story.numComments} comments)`
      );
    } else {
      console.log("  Could not fetch latest Hacker News hiring story.");
    }
  }

  if (opts.source === "github" || opts.source === "all") {
    console.log(
      "  GitHub Open Directories: 16 permissive-SPDX sources + established-remote & remoteintech"
    );
  }

  if (opts.source === "free-feeds" || opts.source === "remote" || opts.source === "all") {
    console.log(
      "  Free Public Feeds: Jobicy v2 JSON + Himalayas JSON + First-Party Employer sitemap.xml/JSON-LD"
    );
  }

  if (opts.source === "ats" || opts.source === "all") {
    console.log(
      "  6-Provider Direct ATS Auto-Router: Ashby, Greenhouse, Lever, SmartRecruiters, Recruitee, Workable"
    );
  }

  if (opts.previewOnly || opts.localDbOnly) {
    if (opts.source === "hn" || opts.source === "all") {
      const hnH = new HackerNewsHarvester();
      const story = await hnH.fetchLatestHiringStory();
      if (story) {
        const sample = await hnH.harvestStoryComments(story.id, Math.min(opts.limit, 5));
        console.log(`\n--- Sample HN Companies (${sample.length}) ---`);
        for (const c of sample) {
          console.log(`- ${c.name} (${c.domain}) -> Website: ${c.websiteUrl}`);
          if (c.careersUrl && atsHarvester.detectAtsProvider(c.careersUrl)) {
            discoveredAtsTargets.push({
              companyDomain: c.domain,
              companyName: c.name,
              careersUrl: c.careersUrl,
            });
          }
        }
      }
    }

    if (opts.source === "github" || opts.source === "all") {
      const ghH = new GitHubDirectoryHarvester();
      const sample = await ghH.harvestEstablishedRemote(Math.min(opts.limit, 8));
      console.log(`\n--- Sample GitHub Companies (${sample.length}) ---`);
      for (const c of sample) {
        console.log(`- ${c.name} (${c.domain}) -> Careers: ${c.careersUrl ?? c.websiteUrl}`);
        if (c.careersUrl && atsHarvester.detectAtsProvider(c.careersUrl)) {
          discoveredAtsTargets.push({
            companyDomain: c.domain,
            companyName: c.name,
            careersUrl: c.careersUrl,
          });
        }
      }
    }

    if (opts.localDbOnly) {
      const localDb = new InMemoryD1Database();
      const localResult = await runLocalTenChannelHarvest(localDb, {
        limitPerFeed: opts.limit,
        includeFreeFeeds:
          opts.source === "free-feeds" || opts.source === "remote" || opts.source === "all",
        atsTargets:
          opts.source === "ats" || opts.source === "all" ? discoveredAtsTargets : [],
        employerUrls: opts.employerUrls,
      });
      console.log("\n--- Local In-Memory D1 Harvest Summary ---");
      if (localResult.freeFeeds) {
        console.log(
          `Free Feeds: ${localResult.freeFeeds.jobsImported} imported (Jobicy=${localResult.freeFeeds.jobicyCount}, Himalayas=${localResult.freeFeeds.himalayasCount}, EmployerJsonLd=${localResult.freeFeeds.employerJsonLdCount})`
        );
      }
      console.log(
        `6-Provider ATS Auto-Router: ${localResult.atsJobsImported}/${localResult.atsJobsFetched} jobs imported across ${localResult.atsTargetsChecked} boards`,
        localResult.atsByProvider
      );
      return;
    }

    if (opts.source === "free-feeds" || opts.source === "remote" || opts.source === "all") {
      const previewLimit = Math.min(opts.limit, 10);
      const [jobicySample, himalayasSample] = await Promise.all([
        freeFeedsHarvester.fetchJobicyJobs({ count: previewLimit }),
        freeFeedsHarvester.fetchHimalayasJobs({ limit: previewLimit }),
      ]);
      console.log(
        `\n--- Sample Free Feeds (Jobicy: ${jobicySample.length}, Himalayas: ${himalayasSample.length}) ---`
      );
      for (const j of [...jobicySample.slice(0, 3), ...himalayasSample.slice(0, 3)]) {
        console.log(`- [${j.source}] ${j.companyName}: ${j.title} (${j.location}) -> ${j.applyUrl}`);
      }

      const employerTargets = toEmployerTargets(opts.employerUrls, 3);
      for (const emp of employerTargets) {
        const empJobs = await freeFeedsHarvester.harvestEmployerSitemapAndJsonLd(
          emp.companyDomain,
          emp.companyName,
          emp.baseOrCareersUrl
        );
        console.log(
          `- [employer_jsonld] ${emp.companyName} (${emp.baseOrCareersUrl}): ${empJobs.length} structured postings`
        );
      }
    }

    if (opts.source === "ats" || opts.source === "all") {
      console.log(`\n--- 6-Provider ATS Auto-Router Preview (${discoveredAtsTargets.length} targets) ---`);
      for (const target of discoveredAtsTargets.slice(0, 6)) {
        const detected = atsHarvester.detectAtsProvider(target.careersUrl);
        if (!detected) {
          console.log(`- Skipped unrecognized ATS URL: ${target.careersUrl}`);
          continue;
        }
        const domain =
          normalizeDomain(target.companyDomain ?? "") ||
          `${detected.boardToken.toLowerCase()}.${detected.provider}.ats`;
        const postings = await atsHarvester.harvestFromCareersUrl(
          domain,
          target.companyName ?? detected.boardToken,
          target.careersUrl
        );
        console.log(
          `- [${detected.provider}:${detected.boardToken}] ${postings.length} open postings`
        );
      }
    }

    console.log("\nPreview complete. Run without --preview to dispatch on the cluster.");
    return;
  }

  console.log(`\n[2/3] Triggering harvest on cluster (${opts.endpoint})...`);
  try {
    if (opts.source === "all") {
      const [publicRes, remoteRes, atsRes] = await Promise.all([
        apiCall<{ message?: string }>(
          opts.endpoint,
          "/api/admin/harvest/all",
          opts.token,
          "POST",
          { limit: opts.limit }
        ),
        apiCall<{ message?: string }>(
          opts.endpoint,
          "/api/admin/harvest/remote",
          opts.token,
          "POST",
          { limit: opts.limit, employerUrls: opts.employerUrls }
        ),
        apiCall<{ message?: string }>(
          opts.endpoint,
          "/api/admin/harvest/ats",
          opts.token,
          "POST",
          { limit: Math.min(opts.limit, 10), careersUrls: opts.atsUrls }
        ),
      ]);
      console.log(`  Public sources: ${publicRes.message ?? "Dispatched."}`);
      console.log(`  Remote & free feeds: ${remoteRes.message ?? "Dispatched."}`);
      console.log(`  6-provider ATS boards: ${atsRes.message ?? "Dispatched."}`);
    } else if (opts.source === "free-feeds") {
      const res = await apiCall<{ message?: string }>(
        opts.endpoint,
        "/api/admin/harvest/free-feeds",
        opts.token,
        "POST",
        { limit: opts.limit, employerUrls: opts.employerUrls }
      );
      console.log(`  Server response: ${res.message ?? "Free feeds harvest dispatched."}`);
    } else if (opts.source === "ats") {
      const res = await apiCall<{ message?: string }>(
        opts.endpoint,
        "/api/admin/harvest/ats",
        opts.token,
        "POST",
        { limit: Math.min(opts.limit, 10), careersUrls: opts.atsUrls }
      );
      console.log(`  Server response: ${res.message ?? "ATS harvest dispatched."}`);
    } else {
      const harvestRes = await apiCall<{ message?: string }>(
        opts.endpoint,
        `/api/admin/harvest/${opts.source}`,
        opts.token,
        "POST",
        { limit: opts.limit }
      );
      console.log(`  Server response: ${harvestRes.message ?? "Harvest dispatched."}`);
    }
  } catch (err) {
    console.error("  Failed to trigger harvest endpoint:", err);
    process.exit(1);
  }

  if (opts.source === "remote" || opts.source === "free-feeds" || opts.source === "ats") {
    await sleep(1500);
    try {
      const stats = await apiCall<{ companiesCount?: number; jobsCount?: number }>(
        opts.endpoint,
        "/api/stats",
        opts.token
      );
      console.log(
        `\nCluster Metrics -> Tracked Companies: ${stats.companiesCount ?? "n/a"} | Open Jobs: ${stats.jobsCount ?? "n/a"}`
      );
    } catch {
      // Ignore optional metrics read errors
    }
    return;
  }

  console.log("\n[3/3] Monitoring crawl tasks on cluster (polling /api/admin/tasks)...");
  const pollInterval = 4000;

  for (let poll = 0; poll < 15; poll++) {
    await sleep(pollInterval);

    try {
      const tasks = await apiCall<
        Array<{
          id: string;
          targetUrl: string;
          sourceType: string;
          status: string;
          jobsFound: number;
          errorMessage?: string;
        }>
      >(opts.endpoint, "/api/admin/tasks?limit=25", opts.token);

      const harvestTasks = tasks.filter((t) => t.sourceType.startsWith("harvest_"));
      const totalTracked = harvestTasks.length;
      const completedOrFailed = harvestTasks.filter(
        (t) => t.status === "completed" || t.status === "failed"
      ).length;

      const runningCount = harvestTasks.filter((t) => t.status === "running").length;
      const pendingCount = harvestTasks.filter((t) => t.status === "pending").length;
      const totalJobs = harvestTasks.reduce((acc, t) => acc + (t.jobsFound || 0), 0);

      console.log(
        `[Poll ${poll + 1}/15] Harvest Tasks: ${completedOrFailed}/${totalTracked} finished | ` +
          `Pending: ${pendingCount} | Running: ${runningCount} | Jobs Found: ${totalJobs}`
      );

      if (
        totalTracked > 0 &&
        completedOrFailed === totalTracked &&
        pendingCount === 0 &&
        runningCount === 0
      ) {
        console.log("\nAll public source harvest & crawl tasks have finished!");
        break;
      }
    } catch (err) {
      console.warn("  Polling update failed:", err);
    }
  }

  try {
    const stats = await apiCall<{ companiesCount?: number; jobsCount?: number }>(
      opts.endpoint,
      "/api/stats",
      opts.token
    );
    console.log("\n===================================================================");
    console.log("Updated Cluster Database Metrics:");
    console.log(`Total Tracked Companies: ${stats.companiesCount ?? 0}`);
    console.log(`Total Extracted Jobs:    ${stats.jobsCount ?? 0}`);
    console.log("===================================================================\n");
  } catch {
    // Ignore optional stats polling errors
  }
}

const isDirectCliExecution =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
