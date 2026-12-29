import { renderDashboardHtml, type PublicDashboardStats } from "./ui/dashboard.js";
import { renderOgCardSvg } from "./ui/og-card.js";
import { buildBrandIconsCatalogPayload } from "./ui/brand-icons.js";
import { classifyFreshnessSla, renderFreshnessBadgeSvg } from "./ui/freshness-badge.js";
import { SOURCE_TRUST_SNAPSHOT } from "./public-data/source-trust-snapshot.js";
import {
  JOB_CHANNELS,
  readJobChannel,
  syncJobChannelToDb,
} from "./channels/job-channel-connector.js";
import {
  buildLinkedInCohortPreview,
  getLinkedInPublisherStatus,
  publishLinkedInPost,
  type LinkedInCohort,
} from "./marketing/linkedin-publisher.js";
import {
  callStudioMcp,
  getStudioMcpStatus,
  pushCheckpointToStudioMcp,
  type StudioMcpConfig,
} from "./integrations/aikit-studio-mcp-client.js";
import { renderAdminDashboardHtml, renderAdminLoginHtml } from "./ui/admin-dashboard.js";
import { ID1Database } from "./db/types.js";
import { statementBudget } from "./db/statement-budget.js";
import {
  CompanyRepository,
  CareerPageRepository,
  JobRepository,
  LogRepository,
  CrawlTaskRepository,
  UserRepository,
  CvRepository,
  AuthSessionRepository,
  SystemSettingsRepository,
  LlmFeedbackRepository,
  UserSubscriptionRepository,
} from "./db/repositories.js";
import { McpServerHandler, DEFAULT_MCP_PROTOCOL_VERSION } from "./mcp/mcp-server.js";
import {
  rulJobAnalyticsCache,
  REGION_KEYS,
  TECH_CATEGORY_KEYS,
  type MarketAnalyticsQueryOptions,
} from "./analytics/rul-job-analytics.js";
import {
  RUL_SQLITE_ENGINE_HEADER,
  registerRulSqliteWasm,
} from "./analytics/rul-sqlite-runtime.js";
import rulSqliteWasmModule from "./vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm";

registerRulSqliteWasm(rulSqliteWasmModule);
import { runDatabaseHousekeeping } from "./services/db-housekeeping.js";
import { RemoteFeedsHarvester } from "./harvesters/remote-feeds-harvester.js";
import {
  AtsHarvester,
  type AtsJobPosting,
  type AtsProvider,
} from "./harvesters/ats-harvester.js";
import {
  harvestAndPersistFreeFeeds,
  isKnownAtsHost,
  type EmployerHarvestTarget,
  type FreeFeedsPersistResult,
} from "./harvesters/free-feeds-harvester.js";
import {
  EMPLOYMENT_TYPE_KEYS,
  REMOTE_SCOPE_FILTER_KEYS,
  isValidEmploymentType,
  isValidRemoteScopeFilter,
} from "./utils/remote-classifier.js";
import { isIgnoredSourceDomain, normalizeDomain } from "./utils/source-policy.js";
import {
  buildDiscoveryLinkHeader,
  buildOpenApiSpec,
  renderAgentsHtml,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from "./ax/agent-discovery.js";
import {
  AdminAuthLimiter,
  ADMIN_AUTH_MAX_FAILURES,
  ADMIN_AUTH_WINDOW_MS,
  type LimiterNamespaceLike,
} from "./durable/admin-auth-limiter.js";
import {
  MatchScanLimiter,
  MATCH_SCAN_LIMIT,
  MATCH_SCAN_WINDOW_MS,
  consumeUserMatchScan,
  resetMatchScanRateLimit,
} from "./durable/match-scan-limiter.js";

export { AdminAuthLimiter, ADMIN_AUTH_MAX_FAILURES, ADMIN_AUTH_WINDOW_MS };
export { MatchScanLimiter, MATCH_SCAN_LIMIT, MATCH_SCAN_WINDOW_MS, resetMatchScanRateLimit };
import { PipelineOrchestrator } from "./orchestrator/dispatcher.js";
import {
  DiscoveryMessage,
  ProfileMessage,
  HuntMessage,
  ExtractMessage,
  DiscoveryMessageSchema,
  ProfileMessageSchema,
  HuntMessageSchema,
  ExtractMessageSchema,
} from "./types/queues.js";
import {
  Company,
  CrawlTaskStatus,
  User,
  CvVersion,
  Job,
  LlmFeedback,
  FeedbackStatus,
  UserSubscription,
  TargetGroup,
  TARGET_GROUPS,
} from "./types/domain.js";
import { CURATED_SEEDS } from "./seeds/seed-catalogue.js";
import { REMOTE_DIRECTORY_CRON, hasDirectoryClaim, lookupDirectoryClaim, runRemoteDirectory } from "./seeds/remote-directory-runner.js";
import { PublicSourceManager } from "./harvesters/public-source-harvester.js";
import { NewGradHarvester } from "./harvesters/newgrad-harvester.js";
import { SmbHarvester, SMB_CATALOGUE } from "./harvesters/smb-harvester.js";
import { JdRerankerService } from "./services/jd-reranker.js";
import { DecisionApiService } from "./services/decision-api.js";
import { CvTagCloudService } from "./services/cv-tag-cloud.js";
import { handleCandidateMatchRoutes } from "./http/candidate-match-routes.js";
import { handleCommunityRoutes } from "./http/community-routes.js";
import {
  buildWeeklyDigest,
  clampDigestDays,
  clampDigestLimit,
} from "./community/weekly-digest.js";
import { buildAllCuratedLists } from "./community/curated-lists.js";
import {
  DEFAULT_STATEMENT_BUDGET,
  MAX_INGEST_BATCH_SIZE,
  ingestPublicDataRecords,
} from "./services/public-data-ingestor.js";
import type { PublicCompanyRecord, PublicJobRecord } from "./public-data/schemas.js";
import { CURATED_LIST_SLUGS } from "./community/curated-lists.js";
import { CandidateMatchService } from "./pipeline/candidate-match-service.js";
import { LINK_CHECK_CRON, runLinkQualityCron } from "./services/link-quality-cron.js";
import { runLinkCheckBatch } from "./services/link-checker.js";
import { recoverBrokenLinksData } from "./services/broken-link-recovery.js";
import { applyPostingDedup } from "./quality/apply-posting-dedup.js";
import { applyNonJobFilter } from "./quality/apply-non-job-filter.js";
import { backfillExplicitLinkStatus } from "./quality/backfill-link-status.js";
import { applyApplyTargetFix } from "./quality/apply-apply-target-fix.js";
import { captureScoreSnapshots } from "./quality/score-snapshot.js";
import { readShadowScoreSummary } from "./quality/shadow/admin-score-report.js";
import { DENYLISTED_ADMIN_TOKEN_HASHES } from "./admin-token-denylist.js";
import { isBlockedApplyHost } from "./services/apply-url-guard.js";

const CANONICAL_SITE_URL = "https://jobs.ai-kit.net";
const GITHUB_REPO_URL = "https://github.com/AIKitLLC/OffRadarJob";
const PUBLIC_DATA_CONTRIBUTION_URLS = {
  submitJob: `${GITHUB_REPO_URL}/issues/new?template=submit-job.yml`,
  submitCompany: `${GITHUB_REPO_URL}/issues/new?template=submit-company.yml`,
  submitGithubSource: `${GITHUB_REPO_URL}/issues/new?template=submit-github-source.yml`,
  publishedDataset: `${GITHUB_REPO_URL}/tree/main/data/published`,
} as const;

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "fbclid",
  "mc_cid",
  "mc_eid",
]);

const MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS = 3;
const DEFAULT_SCHEDULED_EMPLOYER_JSONLD_TARGETS = 2;
const MAX_SCHEDULED_TRACKED_ATS_TARGETS = 10;
const DEFAULT_SCHEDULED_TRACKED_ATS_TARGETS = 4;

export interface ExplicitAtsHarvestTarget {
  companyDomain?: string | undefined;
  companyName?: string | undefined;
  careersUrl: string;
}

export interface TrackedAtsHarvestResult {
  targetsChecked: number;
  jobsFetched: number;
  jobsImported: number;
  byProvider: Partial<Record<AtsProvider, number>>;
}

export interface ScheduledFreeChannelsHarvestSummary {
  remoteFeedsImported: number;
  freeFeeds: FreeFeedsPersistResult | null;
  trackedAts: TrackedAtsHarvestResult;
  employerJsonLdTargetsCount: number;
}

function selectRotatingSlice<T>(
  items: readonly T[],
  maxItems: number,
  rotationKey: number
): T[] {
  if (items.length === 0 || maxItems <= 0) return [];
  const take = Math.min(items.length, maxItems);
  const start = ((Math.trunc(rotationKey) % items.length) + items.length) % items.length;
  const selected: T[] = [];
  for (let i = 0; i < take; i += 1) {
    const item = items[(start + i) % items.length];
    if (item !== undefined) {
      selected.push(item);
    }
  }
  return selected;
}

function isEligibleFirstPartyHttpsUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = normalizeDomain(parsed.hostname);
  if (!host) return null;
  if (host.endsWith(".remote-source") || host.endsWith(".ats")) return null;
  if (isBlockedApplyHost(host) || isIgnoredSourceDomain(host) || isKnownAtsHost(host)) {
    return null;
  }
  return parsed;
}

/**
 * Selects a strictly bounded rotating slice (<= 3, default 2) of tracked non-ATS HTTPS companies
 * for Channel #6 zero-LLM `sitemap.xml` + Schema.org `JobPosting` JSON-LD harvesting.
 */
export async function selectRotatingEmployerSitemapTargets(
  db: ID1Database,
  opts?: {
    maxEmployers?: number | undefined;
    rotationKey?: number | undefined;
    explicitEmployerUrls?: readonly string[] | undefined;
  }
): Promise<EmployerHarvestTarget[]> {
  const maxEmployers = Math.min(
    MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS,
    Math.max(0, Math.trunc(opts?.maxEmployers ?? DEFAULT_SCHEDULED_EMPLOYER_JSONLD_TARGETS))
  );
  if (maxEmployers === 0) return [];

  const atsHarvester = new AtsHarvester();
  const candidates: EmployerHarvestTarget[] = [];
  const seenDomains = new Set<string>();

  for (const rawUrl of opts?.explicitEmployerUrls ?? []) {
    if (atsHarvester.detectAtsProvider(rawUrl) !== null) continue;
    const validUrl = isEligibleFirstPartyHttpsUrl(rawUrl);
    if (!validUrl) continue;
    const domain = normalizeDomain(validUrl.hostname);
    if (!domain || seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    const label = domain.split(".")[0] ?? domain;
    candidates.push({
      companyDomain: domain,
      companyName: label.charAt(0).toUpperCase() + label.slice(1),
      baseOrCareersUrl: validUrl.toString(),
    });
    if (candidates.length >= maxEmployers) {
      return candidates;
    }
  }

  const companyRepo = new CompanyRepository(db);
  const careerPageRepo = new CareerPageRepository(db);
  const tracked = await companyRepo.list(80, undefined, true);
  const sortedCompanies = [...tracked].sort((a, b) => a.domain.localeCompare(b.domain));

  for (const comp of sortedCompanies) {
    const compDomain = normalizeDomain(comp.domain);
    if (
      !compDomain ||
      seenDomains.has(compDomain) ||
      compDomain.endsWith(".remote-source") ||
      compDomain.endsWith(".ats") ||
      comp.discoverySource.startsWith("remote_feed_") ||
      comp.discoverySource.startsWith("free_feed_") ||
      isBlockedApplyHost(compDomain) ||
      isIgnoredSourceDomain(compDomain) ||
      isKnownAtsHost(compDomain)
    ) {
      continue;
    }

    const pages = await careerPageRepo.findByCompanyId(comp.id);
    const activePages = pages.filter((p) => p.status === "active");
    if (activePages.some((p) => atsHarvester.detectAtsProvider(p.url) !== null)) {
      continue;
    }
    if (atsHarvester.detectAtsProvider(comp.websiteUrl) !== null) {
      continue;
    }

    let chosenUrl: string | null = null;
    for (const page of activePages) {
      const validPageUrl = isEligibleFirstPartyHttpsUrl(page.url);
      if (validPageUrl) {
        chosenUrl = validPageUrl.toString();
        break;
      }
    }
    if (!chosenUrl) {
      const validSiteUrl = isEligibleFirstPartyHttpsUrl(comp.websiteUrl);
      if (validSiteUrl) {
        chosenUrl = validSiteUrl.toString();
      }
    }
    if (!chosenUrl) continue;

    seenDomains.add(compDomain);
    candidates.push({
      companyDomain: compDomain,
      companyName: comp.name,
      baseOrCareersUrl: chosenUrl,
    });
  }

  const rotationKey = opts?.rotationKey ?? new Date().getUTCDate();
  return selectRotatingSlice(candidates, maxEmployers, rotationKey);
}

/**
 * Sweeps a bounded rotating slice of tracked or explicit career URLs across all 6 Direct ATS
 * providers (`ashby`, `greenhouse`, `lever`, `smartrecruiters`, `recruitee`, `workable`)
 * via `AtsHarvester.detectAtsProvider` + `harvestFromCareersUrl` and persists postings into D1.
 */
export async function harvestTrackedAtsCareerPages(
  db: ID1Database,
  opts?: {
    maxTargets?: number | undefined;
    rotationKey?: number | undefined;
    explicitTargets?: readonly ExplicitAtsHarvestTarget[] | undefined;
  }
): Promise<TrackedAtsHarvestResult> {
  const maxTargets = Math.min(
    MAX_SCHEDULED_TRACKED_ATS_TARGETS,
    Math.max(0, Math.trunc(opts?.maxTargets ?? DEFAULT_SCHEDULED_TRACKED_ATS_TARGETS))
  );
  if (maxTargets === 0) {
    return { targetsChecked: 0, jobsFetched: 0, jobsImported: 0, byProvider: {} };
  }

  const atsHarvester = new AtsHarvester();
  const companyRepo = new CompanyRepository(db);
  const careerPageRepo = new CareerPageRepository(db);
  const jobRepo = new JobRepository(db);
  const logRepo = new LogRepository(db);

  interface ResolvedAtsBoardTarget {
    companyId?: string | undefined;
    careerPageId?: string | undefined;
    companyDomain: string;
    companyName: string;
    careersUrl: string;
    provider: AtsProvider;
    boardToken: string;
  }

  const allAtsCandidates: ResolvedAtsBoardTarget[] = [];
  const seenBoardKeys = new Set<string>();

  if (opts?.explicitTargets && opts.explicitTargets.length > 0) {
    for (const item of opts.explicitTargets) {
      const detected = atsHarvester.detectAtsProvider(item.careersUrl);
      if (!detected) continue;
      const boardKey = `${detected.provider}:${detected.boardToken.toLowerCase()}`;
      if (seenBoardKeys.has(boardKey)) continue;
      seenBoardKeys.add(boardKey);

      const safeSlug = detected.boardToken
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .slice(0, 60);
      const domain =
        normalizeDomain(item.companyDomain ?? "") ||
        `${safeSlug || "board"}.${detected.provider}.ats`;
      const name = item.companyName?.trim() || detected.boardToken;
      allAtsCandidates.push({
        companyDomain: domain,
        companyName: name,
        careersUrl: item.careersUrl,
        provider: detected.provider,
        boardToken: detected.boardToken,
      });
    }
  } else {
    const tracked = await companyRepo.list(100, undefined, true);
    const sortedCompanies = [...tracked].sort((a, b) => a.domain.localeCompare(b.domain));

    for (const comp of sortedCompanies) {
      const pages = await careerPageRepo.findByCompanyId(comp.id);
      const candidateUrls: Array<{ url: string; careerPageId?: string }> = [
        ...pages
          .filter((p) => p.status === "active")
          .map((p) => ({ url: p.url, careerPageId: p.id })),
        { url: comp.websiteUrl },
      ];

      for (const entry of candidateUrls) {
        const detected = atsHarvester.detectAtsProvider(entry.url);
        if (!detected) continue;
        const boardKey = `${detected.provider}:${detected.boardToken.toLowerCase()}`;
        if (seenBoardKeys.has(boardKey)) continue;
        seenBoardKeys.add(boardKey);

        allAtsCandidates.push({
          companyId: comp.id,
          ...(entry.careerPageId !== undefined ? { careerPageId: entry.careerPageId } : {}),
          companyDomain: comp.domain,
          companyName: comp.name,
          careersUrl: entry.url,
          provider: detected.provider,
          boardToken: detected.boardToken,
        });
        break;
      }
    }
  }

  const rotationKey = opts?.rotationKey ?? new Date().getUTCDate();
  const selectedTargets =
    opts?.explicitTargets && opts.explicitTargets.length > 0
      ? allAtsCandidates.slice(0, maxTargets)
      : selectRotatingSlice(allAtsCandidates, maxTargets, rotationKey);

  let jobsFetched = 0;
  let jobsImported = 0;
  const byProvider: Partial<Record<AtsProvider, number>> = {};
  const startedAt = Date.now();

  for (const target of selectedTargets) {
    try {
      const postings: AtsJobPosting[] = await atsHarvester.harvestFromCareersUrl(
        target.companyDomain,
        target.companyName,
        target.careersUrl
      );
      jobsFetched += postings.length;
      byProvider[target.provider] = (byProvider[target.provider] ?? 0) + postings.length;
      if (postings.length === 0) continue;

      const now = Date.now();
      const safeDomainSlug = target.companyDomain.replace(/[^a-z0-9]/g, "_").slice(0, 60);

      let companyId = target.companyId;
      if (!companyId) {
        const existingCompany = await companyRepo.findByDomain(target.companyDomain);
        companyId = existingCompany?.id ?? `comp_ats_${target.provider}_${safeDomainSlug}`;
        const companyRecord: Company = {
          id: companyId,
          domain: target.companyDomain,
          name: existingCompany?.name ?? target.companyName,
          websiteUrl: existingCompany?.websiteUrl ?? `https://${target.companyDomain}`,
          techStack: Array.from(
            new Set([
              ...(existingCompany?.techStack ?? []),
              ...postings.flatMap((p) => p.skills),
            ])
          ).slice(0, 12),
          socialLinks: existingCompany?.socialLinks ?? {},
          discoverySource: existingCompany?.discoverySource ?? `ats_${target.provider}`,
          createdAt: existingCompany?.createdAt ?? now,
          updatedAt: now,
        };
        await companyRepo.upsert(companyRecord);
      }

      let careerPageId = target.careerPageId;
      if (!careerPageId) {
        const existingPage = await careerPageRepo.findByUrl(target.careersUrl);
        careerPageId = existingPage?.id ?? `page_ats_${target.provider}_${safeDomainSlug}`;
        await careerPageRepo.upsert({
          id: careerPageId,
          companyId: existingPage?.companyId ?? companyId,
          url: target.careersUrl,
          pageType: "ats_embed",
          status: "active",
          lastCheckedAt: now,
          createdAt: existingPage?.createdAt ?? now,
        });
      }

      let companyJobsImported = 0;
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
          jobsImported += 1;
          companyJobsImported += 1;
        }
      }

      if (companyJobsImported > 0) {
        await companyRepo.recalculateDepartmentWeights(companyId).catch(() => null);
      }
    } catch (err) {
      console.error(
        `[AtsAutoRouter] Failed harvesting ${target.provider} board (${target.careersUrl}):`,
        err
      );
    }
  }

  if (selectedTargets.length > 0) {
    await logRepo
      .log({
        id: `log_ats_autorouter_${Date.now()}`,
        agentName: "ats_auto_router_harvester",
        targetUrl: "harvest://ats-auto-router",
        status: "success",
        durationMs: Math.max(0, Date.now() - startedAt),
        message: `6-provider ATS auto-router swept ${selectedTargets.length} boards (${jobsFetched} fetched, ${jobsImported} jobs ingested).`,
        metadata: {
          targetsChecked: selectedTargets.length,
          jobsFetched,
          jobsImported,
          byProvider,
        },
        createdAt: Date.now(),
      })
      .catch(() => undefined);
  }

  return {
    targetsChecked: selectedTargets.length,
    jobsFetched,
    jobsImported,
    byProvider,
  };
}

/**
 * End-to-end bounded cron/admin harvester for RemoteFeedsHarvester + Channels #1-#6:
 * - Remotive & Arbeitnow (`RemoteFeedsHarvester`, 2 subrequests)
 * - Channels #4 & #5: Jobicy & Himalayas (`harvestAndPersistFreeFeeds`, 2 subrequests)
 * - Channel #6: Rotating 2-3 HTTPS employers via `harvestEmployerSitemapAndJsonLd` (<= 10-15 subrequests)
 * - Channels #1-#3 + Ashby/Greenhouse/Lever: Tracked 6-provider ATS career pages (<= 4 subrequests)
 * Each channel family is isolated in its own try/catch so transient upstream failures never abort siblings.
 */
export async function runScheduledFreeChannelsHarvest(
  db: ID1Database,
  opts?: {
    rotationKey?: number | undefined;
    limitPerFeed?: number | undefined;
    maxEmployerJsonLdTargets?: number | undefined;
    maxTrackedAtsTargets?: number | undefined;
    includeRemoteFeeds?: boolean | undefined;
    explicitEmployerUrls?: readonly string[] | undefined;
    explicitAtsTargets?: readonly ExplicitAtsHarvestTarget[] | undefined;
  }
): Promise<ScheduledFreeChannelsHarvestSummary> {
  const rotationKey = opts?.rotationKey ?? new Date().getUTCDate();
  const boundedFeedLimit = Math.min(50, Math.max(5, Math.trunc(opts?.limitPerFeed ?? 35)));

  let remoteFeedsImported = 0;
  if (opts?.includeRemoteFeeds !== false) {
    try {
      const remoteHarvester = new RemoteFeedsHarvester();
      const remoteJobs = await remoteHarvester.harvestAll(boundedFeedLimit);
      const persistedRemote = await remoteHarvester.ingestIntoDatabase(db, remoteJobs);
      remoteFeedsImported = persistedRemote.jobsImported;
    } catch (remoteErr) {
      console.error("[ScheduledFreeChannels] RemoteFeedsHarvester failed:", remoteErr);
    }
  }

  let employerTargets: EmployerHarvestTarget[] = [];
  let freeFeeds: FreeFeedsPersistResult | null = null;
  try {
    employerTargets = await selectRotatingEmployerSitemapTargets(db, {
      maxEmployers: opts?.maxEmployerJsonLdTargets ?? DEFAULT_SCHEDULED_EMPLOYER_JSONLD_TARGETS,
      rotationKey,
      explicitEmployerUrls: opts?.explicitEmployerUrls,
    });
    freeFeeds = await harvestAndPersistFreeFeeds(db, {
      limitPerFeed: boundedFeedLimit,
      employers: employerTargets,
    });
  } catch (freeFeedsErr) {
    console.error("[ScheduledFreeChannels] FreeFeedsHarvester failed:", freeFeedsErr);
  }

  let trackedAts: TrackedAtsHarvestResult = {
    targetsChecked: 0,
    jobsFetched: 0,
    jobsImported: 0,
    byProvider: {},
  };
  try {
    trackedAts = await harvestTrackedAtsCareerPages(db, {
      maxTargets: opts?.maxTrackedAtsTargets ?? DEFAULT_SCHEDULED_TRACKED_ATS_TARGETS,
      rotationKey,
      explicitTargets: opts?.explicitAtsTargets,
    });
  } catch (atsErr) {
    console.error("[ScheduledFreeChannels] Tracked 6-provider ATS sweep failed:", atsErr);
  }

  return {
    remoteFeedsImported,
    freeFeeds,
    trackedAts,
    employerJsonLdTargetsCount: employerTargets.length,
  };
}

function stripTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

function redactEmails(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function toIsoOrNull(epochMs: number | null | undefined): string | null {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  return new Date(epochMs).toISOString();
}

function extractDomainOrNull(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return normalizeDomain(new URL(rawUrl).hostname) || null;
  } catch {
    return null;
  }
}

function toPublicJobNdjsonRecord(job: Job): Record<string, unknown> {
  const isEmailApply = job.applyType === "email" || /^mailto:/i.test(job.applyTarget);
  const safeApplyTarget = isEmailApply ? null : stripTrackingParams(job.applyTarget) || null;
  const safeCompanyWebsite = job.companyWebsite ? stripTrackingParams(job.companyWebsite) || null : null;
  const summary = redactEmails(job.descriptionSummary);
  return {
    id: job.id,
    companyName: job.companyName ?? null,
    companyDomain: extractDomainOrNull(safeCompanyWebsite),
    title: job.title,
    location: redactEmails(job.location),
    isRemote: job.isRemote,
    remoteScope: job.remoteScope,
    employmentType: job.employmentType,
    seniorityLevel: job.seniorityLevel,
    techCategory: job.techCategory,
    isTechRole: job.isTechRole,
    isAsyncFriendly: job.isAsyncFriendly ?? false,
    usRegion: job.usRegion ?? "other",
    applyType: job.applyType === "form" ? "form" : isEmailApply ? "email" : "url",
    applyTarget: safeApplyTarget,
    summary: summary ? summary.slice(0, 320) : null,
    skills: Array.isArray(job.skills) ? job.skills.slice(0, 20) : [],
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryCurrency: job.salaryCurrency ?? null,
    postedAt: toIsoOrNull(job.postedAt ?? null),
    sourceId: "offradar_live",
    sourceRepo: "AIKitLLC/OffRadarJob",
    sourceUrl: safeApplyTarget ?? safeCompanyWebsite,
    license: "MIT / CC0-1.0 / Open Permissive",
    attribution: "OffRadarJob Public Directory",
    contributor: null,
    verifiedAt: toIsoOrNull(job.lastVerifiedAt ?? job.lastSeenAt) ?? new Date().toISOString(),
    status: "open",
  };
}

function toPublicCompanyNdjsonRecord(company: Record<string, unknown> & {
  id: string;
  domain: string;
  name: string;
  websiteUrl: string;
}): Record<string, unknown> {
  const description = typeof company["description"] === "string" ? redactEmails(company["description"]) : null;
  const locationHint = typeof company["locationHint"] === "string" ? redactEmails(company["locationHint"]) : null;
  const safeWebsite = stripTrackingParams(company.websiteUrl) || `https://${company.domain}`;
  const usRegion = typeof company["usRegion"] === "string" ? company["usRegion"] : "other";
  const remoteFriendly =
    usRegion === "remote" ||
    (locationHint ?? "").toLowerCase().includes("remote") ||
    (typeof company["companyTier"] === "string" && company["companyTier"].toLowerCase().includes("remote"));
  const updatedIso =
    toIsoOrNull(typeof company["updatedAt"] === "number" ? company["updatedAt"] : undefined) ??
    toIsoOrNull(typeof company["createdAt"] === "number" ? company["createdAt"] : undefined) ??
    new Date().toISOString();
  return {
    id: company.id,
    name: company.name,
    domain: company.domain,
    websiteUrl: safeWebsite,
    careersUrl: null,
    description: description ? description.slice(0, 320) : null,
    locationHint,
    techStack: Array.isArray(company["techStack"]) ? company["techStack"].slice(0, 25) : [],
    headcountEstimate: typeof company["headcountEstimate"] === "string" ? company["headcountEstimate"] : null,
    usRegion,
    remoteFriendly,
    sourceId: typeof company["discoverySource"] === "string" ? company["discoverySource"] : "offradar_live",
    sourceRepo: "AIKitLLC/OffRadarJob",
    sourceUrl: safeWebsite,
    license: "MIT / CC0-1.0 / Open Permissive",
    attribution: "OffRadarJob Public Directory",
    contributor: null,
    verifiedAt: updatedIso,
    updatedAt: updatedIso,
  };
}

/**
 * Resolves the canonical public origin for discovery documents.
 * Requests arriving on a *.workers.dev origin (e.g. behind ai-kit-edge-proxy)
 * advertise https://jobs.ai-kit.net while local/test origins keep url.origin.
 */
function resolvePublicOrigin(url: URL): string {
  if (url.hostname.endsWith(".workers.dev")) {
    return CANONICAL_SITE_URL;
  }
  return url.origin;
}

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

async function readJsonBody<T = Record<string, any>>(
  request: Request
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  try {
    return { ok: true, data: (await request.json()) as T };
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Invalid JSON request body" }, { status: 400 }),
    };
  }
}

function buildUserTokenCookie(token: string, requestUrl: URL, maxAgeSeconds: number): string {
  const secureAttr = requestUrl.protocol === "https:" ? "; Secure" : "";
  const expiresAttr = maxAgeSeconds === 0 ? "; Expires=Thu, 01 Jan 1970 00:00:00 GMT" : "";
  return `user_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${expiresAttr}${secureAttr}`;
}

export interface KvNamespace {
  get(key: string, type?: "text" | "json"): Promise<any>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Env {
  DB: ID1Database;
  CACHE?: KvNamespace;
  AI?: {
    run(model: string, inputs: Record<string, unknown>): Promise<any>;
  };
  ADMIN_TOKEN?: string;
  /** Dedicated HMAC key for admin session cookies (>= 32 chars). Sessions fail closed without it. */
  ADMIN_SESSION_SECRET?: string;
  /** SQLite-backed Durable Object namespace that stores failed admin auth attempts. */
  ADMIN_AUTH_LIMITER?: LimiterNamespaceLike;
  /** SQLite-backed Durable Object namespace that rate-limits match-alert scans per user. */
  MATCH_SCAN_LIMITER?: LimiterNamespaceLike;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string;
  /** Comma-separated numeric Telegram user IDs that have bot admin rights. */
  TELEGRAM_ADMIN_IDS?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  /** Secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token on every webhook call. Required. */
  TELEGRAM_WEBHOOK_SECRET?: string;
  /** Max age (seconds) of a Telegram Login Widget auth_date. Default 86400. */
  TELEGRAM_AUTH_MAX_AGE_SECONDS?: string;
  /** "true" re-enables the deprecated /mcp?token= query auth. Default off. */
  MCP_ALLOW_QUERY_TOKEN?: string;
  /** "true" enables the demo-only /api/auth/telegram/confirm-session endpoint. Default off. */
  ENABLE_DEMO_CONFIRM_SESSION?: string;
  LINK_CHECK_BATCH_SIZE?: string;
  LINK_CHECK_MAX_SUBREQUESTS?: string;
  JOB_STALE_DAYS?: string;
  REMOTE_DIRECTORY_ENABLED?: string;
  /** Optional opt-in GA4 Measurement ID (G-XXXXXXXXXX). Unset renders zero scripts. */
  GA4_MEASUREMENT_ID?: string;
  /** Optional opt-in Google Search Console verification token. Unset renders zero meta tags. */
  GOOGLE_SITE_VERIFICATION?: string;
  /** Optional LinkedIn REST API OAuth token (secret). Unset keeps publisher fail-closed. */
  LINKEDIN_ACCESS_TOKEN?: string;
  /** Optional LinkedIn author URN (urn:li:person:... or urn:li:organization:...). */
  LINKEDIN_AUTHOR_URN?: string;
  /** "true" enables live LinkedIn publishing when token + author URN + confirmPublish=true are all present. */
  LINKEDIN_PUBLISH_ENABLED?: string;
  /** Optional LinkedIn-Version header (YYYYMM, defaults to 202505). */
  LINKEDIN_API_VERSION?: string;
  /** Optional AI Kit Studio MCP endpoint URL (HTTPS only, SSRF-guarded). */
  AIKIT_STUDIO_MCP_URL?: string;
  /** Optional AI Kit Studio MCP Bearer token (secret). Unset keeps bridge fail-closed. */
  AIKIT_STUDIO_MCP_TOKEN?: string;
  /** "true" enables live outbound calls to AI Kit Studio MCP when URL + token are set. */
  AIKIT_STUDIO_MCP_ENABLED?: string;
  /** Optional default AI Kit Studio Knowledge Base ID for checkpoint uploads (default 22). */
  AIKIT_STUDIO_KB_ID?: string;
  DISCOVERY_QUEUE?: {
    send(message: unknown): Promise<void>;
  };
  PROFILE_QUEUE?: {
    send(message: unknown): Promise<void>;
  };
  HUNT_QUEUE?: {
    send(message: unknown): Promise<void>;
  };
  EXTRACT_QUEUE?: {
    send(message: unknown): Promise<void>;
  };
  DLQ?: {
    send(message: unknown): Promise<void>;
  };
}

function buildStudioMcpConfig(env: Env): StudioMcpConfig {
  const parsedKbId =
    typeof env.AIKIT_STUDIO_KB_ID === "string" && /^\d+$/.test(env.AIKIT_STUDIO_KB_ID.trim())
      ? Number.parseInt(env.AIKIT_STUDIO_KB_ID.trim(), 10)
      : undefined;
  return {
    serverUrl: env.AIKIT_STUDIO_MCP_URL,
    apiToken: env.AIKIT_STUDIO_MCP_TOKEN,
    enabled: env.AIKIT_STUDIO_MCP_ENABLED === "true",
    defaultKnowledgeBaseId: parsedKbId && parsedKbId > 0 ? parsedKbId : undefined,
  };
}

// In-memory session store fallback for development / tests or KV fallback
export const memoryAuthSessions = new Map<string, {
  status: "pending" | "authenticated";
  user?: User;
  apiToken?: string;
  createdAt?: number;
  authenticatedAt?: number;
}>();

async function getOrSetKvCache<T>(
  env: Env,
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>
): Promise<T> {
  if (env.CACHE && typeof env.CACHE.get === "function") {
    try {
      const cached = await env.CACHE.get(key, "json");
      if (cached !== null && cached !== undefined) {
        return cached as T;
      }
    } catch (err) {
      console.warn(`[KV Cache] Failed reading key ${key}:`, err);
    }
  }

  const data = await fetcher();

  if (env.CACHE && typeof env.CACHE.put === "function" && data !== null && data !== undefined) {
    try {
      await env.CACHE.put(key, JSON.stringify(data), { expirationTtl: ttlSeconds });
    } catch (err) {
      console.warn(`[KV Cache] Failed writing key ${key}:`, err);
    }
  }

  return data;
}

/**
 * SHA-256 of the admin token that used to be hardcoded (and public in git history).
 * It is rejected even if someone sets it as the ADMIN_TOKEN secret again.
 */
export const LEAKED_ADMIN_TOKEN_SHA256 = "8def82a2adab551529187ce033d1da734c0483c2cb4c6756110957314cabfbb1";

DENYLISTED_ADMIN_TOKEN_HASHES.add(LEAKED_ADMIN_TOKEN_SHA256);

export const ADMIN_COOKIE_NAME = "admin_session";

async function sha256Bytes(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison: both sides are hashed to 32 bytes, then XOR-compared. */
export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i]! ^ hb[i]!;
  return diff === 0;
}

/** The configured admin secret, or null when admin must stay closed (unset, too short, or the leaked value). */
export async function getAdminSecret(env?: Pick<Env, "ADMIN_TOKEN">): Promise<string | null> {
  const secret = (env?.ADMIN_TOKEN ?? "").trim();
  if (secret.length < 32) return null;
  if (DENYLISTED_ADMIN_TOKEN_HASHES.has(toHex(await sha256Bytes(secret)))) return null;
  return secret;
}

export async function isAdminConfigured(env?: Pick<Env, "ADMIN_TOKEN">): Promise<boolean> {
  return (await getAdminSecret(env)) !== null;
}

/** Validate a candidate token against the ADMIN_TOKEN secret. Fails closed. */
export async function verifyAdminToken(env: Pick<Env, "ADMIN_TOKEN"> | undefined, candidate: string | null | undefined): Promise<boolean> {
  const secret = await getAdminSecret(env);
  if (!secret || !candidate) return false;
  return timingSafeEqualStr(candidate, secret);
}

export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(value: string): Uint8Array | null {
  try {
    const norm = value.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(norm + "=".repeat((4 - (norm.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export const ADMIN_SESSION_SECRET_MIN_LENGTH = 32;

/** The dedicated session signing secret, or null (fail closed) when unset, too short, or equal to ADMIN_TOKEN. */
export function getAdminSessionSecret(env?: Pick<Env, "ADMIN_SESSION_SECRET" | "ADMIN_TOKEN">): string | null {
  const secret = (env?.ADMIN_SESSION_SECRET ?? "").trim();
  if (secret.length < ADMIN_SESSION_SECRET_MIN_LENGTH) return null;
  if (secret === (env?.ADMIN_TOKEN ?? "").trim()) return null;
  return secret;
}

async function adminSessionKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** Create a signed admin session value `<b64url(payload)>.<b64url(hmac)>` with payload {iat, exp} (seconds). */
export async function createAdminSession(env: Pick<Env, "ADMIN_TOKEN" | "ADMIN_SESSION_SECRET"> | undefined, nowMs = Date.now()): Promise<string | null> {
  if (!(await getAdminSecret(env))) return null;
  const secret = getAdminSessionSecret(env);
  if (!secret) return null;
  const iat = Math.floor(nowMs / 1000);
  const payload = b64urlEncode(new TextEncoder().encode(JSON.stringify({ iat, exp: iat + ADMIN_SESSION_TTL_SECONDS })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await adminSessionKey(secret), new TextEncoder().encode(payload)));
  return `${payload}.${b64urlEncode(sig)}`;
}

/** Verify a signed admin session (constant-time signature check, expiry enforced). Fails closed. */
export async function verifyAdminSession(env: Pick<Env, "ADMIN_TOKEN" | "ADMIN_SESSION_SECRET"> | undefined, value: string | null | undefined, nowMs = Date.now()): Promise<boolean> {
  if (!(await getAdminSecret(env))) return false;
  const secret = getAdminSessionSecret(env);
  if (!secret || !value) return false;
  const parts = value.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const given = b64urlDecode(parts[1]);
  if (!given) return false;
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", await adminSessionKey(secret), new TextEncoder().encode(parts[0])));
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= expected[i]! ^ (given[i] ?? 0);
  if (diff !== 0) return false;
  try {
    const raw = b64urlDecode(parts[0]);
    if (!raw) return false;
    const payload = JSON.parse(new TextDecoder().decode(raw)) as { iat?: unknown; exp?: unknown };
    if (typeof payload.iat !== "number" || typeof payload.exp !== "number") return false;
    const now = Math.floor(nowMs / 1000);
    if (payload.exp <= now) return false;
    if (payload.iat > now + 60) return false;
    if (payload.exp - payload.iat > ADMIN_SESSION_TTL_SECONDS) return false;
    return true;
  } catch {
    return false;
  }
}

export interface EffectiveConfig {
  telegramBotToken: string;
  telegramBotUsername: string;
  telegramAdminIds: string;
  telegramAdminChatId: string;
  adminToken: string;
}

export async function getEffectiveConfig(env: Env, settingsRepo?: SystemSettingsRepository): Promise<EffectiveConfig> {
  const dynamicMap = settingsRepo
    ? await getOrSetKvCache(env, "sys:settings:v1", 60, () => settingsRepo.getAll())
    : {};
  return {
    telegramBotToken: dynamicMap["telegram_bot_token"] || env.TELEGRAM_BOT_TOKEN || "",
    telegramBotUsername: dynamicMap["telegram_bot_username"] || env.TELEGRAM_BOT_USERNAME || "OffRadarJobBot",
    // Bot admin identity comes only from the TELEGRAM_ADMIN_IDS secret/var (numeric IDs), never D1 settings.
    telegramAdminIds: env.TELEGRAM_ADMIN_IDS || "",
    telegramAdminChatId: dynamicMap["telegram_admin_chat_id"] || env.TELEGRAM_ADMIN_CHAT_ID || "",
    // Admin token comes ONLY from the ADMIN_TOKEN Cloudflare secret (never D1 settings, never a default).
    adminToken: "",
  };
}

/**
 * Admin auth: `x-admin-token` / `Authorization: Bearer` header, or the HttpOnly
 * session cookie set by POST /admin/login. Query-string tokens are not accepted.
 * Returns false whenever the ADMIN_TOKEN secret is unset (fail closed).
 */
/**
 * Rate limit on failed admin auth attempts, keyed per client IP.
 * ADMIN_AUTH_MAX_FAILURES failures inside ADMIN_AUTH_WINDOW_MS => 429 until the window expires.
 * Production state lives in the ADMIN_AUTH_LIMITER Durable Object (SQLite). The in-memory map is only
 * used when that binding is absent (unit tests / bare local runs).
 */
const memoryAuthFailures = new Map<string, { count: number; resetAt: number }>();

/** Client IP as reported by Cloudflare. Returns null when CF-Connecting-IP is absent. */
export function clientIp(request: Request): string | null {
  const ip = request.headers.get("CF-Connecting-IP")?.trim();
  return ip ? ip : null;
}

async function limiterCall(env: Pick<Env, "ADMIN_AUTH_LIMITER"> | undefined, op: "check" | "fail", key: string): Promise<boolean> {
  const ns = env?.ADMIN_AUTH_LIMITER;
  if (ns) {
    try {
      const stub = ns.get(ns.idFromName(key));
      const res = await stub.fetch("https://admin-auth-limiter/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, key }),
      });
      if (!res.ok) return true;
      return Boolean(((await res.json()) as { limited?: unknown }).limited);
    } catch (err) {
      console.warn("[AdminAuthLimiter] unavailable, failing closed:", (err as Error)?.message);
      return true; // fail closed
    }
  }
  const now = Date.now();
  const entry = memoryAuthFailures.get(key);
  if (op === "check") {
    if (!entry) return false;
    if (now >= entry.resetAt) {
      memoryAuthFailures.delete(key);
      return false;
    }
    return entry.count >= ADMIN_AUTH_MAX_FAILURES;
  }
  if (!entry || now >= entry.resetAt) memoryAuthFailures.set(key, { count: 1, resetAt: now + ADMIN_AUTH_WINDOW_MS });
  else entry.count++;
  if (memoryAuthFailures.size > 10_000) {
    for (const [k, v] of memoryAuthFailures) if (now >= v.resetAt) memoryAuthFailures.delete(k);
  }
  return (memoryAuthFailures.get(key)?.count ?? 0) >= ADMIN_AUTH_MAX_FAILURES;
}

export function isAdminAuthRateLimited(request: Request, env?: Pick<Env, "ADMIN_AUTH_LIMITER">): Promise<boolean> {
  const ip = clientIp(request);
  if (!ip) return Promise.resolve(true);
  return limiterCall(env, "check", `ip:${ip}`);
}

export function recordAdminAuthFailure(request: Request, env?: Pick<Env, "ADMIN_AUTH_LIMITER">): Promise<boolean> {
  const ip = clientIp(request);
  if (!ip) return Promise.resolve(true);
  return limiterCall(env, "fail", `ip:${ip}`);
}

/** Test helper: clears the in-memory fallback store. */
export function resetAdminAuthRateLimit(): void {
  memoryAuthFailures.clear();
}

/** Routes that require admin auth (and get the CSRF origin check on writes). */
export function isAdminRoute(path: string): boolean {
  return path.startsWith("/admin") || path.startsWith("/api/admin/") || path === "/api/telegram/setup-webhook" || path === "/api/crawl/seed";
}

/**
 * CSRF guard for state-changing admin requests. Browsers send Sec-Fetch-Site and/or Origin on
 * POST/PUT/PATCH/DELETE; anything cross-site is rejected. Requests with neither header (non-browser
 * clients) are allowed only when authenticated by an explicit header token, never by the cookie alone.
 */
export function isCrossSiteAdminWrite(request: Request, url: URL): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return true;
  if (!site && !origin) {
    const auth = request.headers.get("Authorization") ?? "";
    const hasHeaderToken = !!request.headers.get("x-admin-token") || auth.startsWith("Bearer ");
    const hasCookie = new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE_NAME}=`).test(request.headers.get("Cookie") || "");
    if (hasCookie && !hasHeaderToken) return true;
  }
  return false;
}

function rateLimitedResponse(): Response {
  return Response.json(
    { error: "Too many failed admin auth attempts. Try again later." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(ADMIN_AUTH_WINDOW_MS / 1000)) } }
  );
}

function presentedAdminCredential(request: Request): { header: string; cookie: string } {
  const auth = request.headers.get("Authorization") ?? "";
  const header = request.headers.get("x-admin-token") || (auth.startsWith("Bearer ") ? auth.slice(7) : "");
  const cookieHeader = request.headers.get("Cookie") || "";
  const matchCookie = cookieHeader.match(new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE_NAME}=([^;]+)`));
  const cookie = matchCookie ? decodeURIComponent(matchCookie[1]!) : "";
  return { header, cookie };
}

/**
 * Whether this request already has a valid admin session or header token.
 * Does not record a failed attempt: loading the public homepage must not
 * count toward the admin auth limiter.
 */
export async function viewerIsAdmin(request: Request, env?: Env): Promise<boolean> {
  const { header, cookie } = presentedAdminCredential(request);
  if (header) return verifyAdminToken(env, header);
  if (!cookie) return false;
  return verifyAdminSession(env, cookie);
}

export async function isAuthorized(request: Request, _url?: URL, env?: Env): Promise<boolean> {
  const { header: tokenHeader, cookie: tokenCookie } = presentedAdminCredential(request);
  const provided = tokenHeader || tokenCookie;
  const ok = tokenHeader ? await verifyAdminToken(env, tokenHeader) : await verifyAdminSession(env, tokenCookie);
  // Only count attempts that actually presented a credential.
  if (!ok && provided) await recordAdminAuthFailure(request, env);
  return ok;
}

/** Admin listings must not leak user API tokens; keep only the prefix and the last 4 characters. */
export function maskApiToken(token: string | null | undefined): string {
  if (!token) return "";
  return token.length > 8 ? `${token.slice(0, 4)}…${token.slice(-4)}` : "****";
}

export function maskUserApiToken<T extends { apiToken?: string }>(user: T): Omit<T, "apiToken"> & { apiTokenHint: string } {
  const { apiToken, ...rest } = user;
  return { ...rest, apiTokenHint: maskApiToken(apiToken) };
}

/** Parse TELEGRAM_ADMIN_IDS into numeric Telegram user IDs; non-numeric entries are ignored. */
export function parseTelegramAdminIds(raw: string | undefined): Set<string> {
  return new Set(
    (raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d{1,20}$/.test(s))
  );
}

/**
 * Bot admin check: numeric Telegram user ID listed in TELEGRAM_ADMIN_IDS only. D1 role=admin is not
 * trusted, and usernames are never used (they can be changed/claimed).
 */
export function isTelegramAdmin(
  env: Env,
  from: { id: number | string; username?: string },
  userRole?: string,
  config?: EffectiveConfig
): boolean {
  // role=admin stored in D1 is deliberately ignored: bot admin comes only from TELEGRAM_ADMIN_IDS.
  void userRole;
  const id = String(from.id ?? "").trim();
  if (!/^\d{1,20}$/.test(id)) return false;
  return parseTelegramAdminIds(config?.telegramAdminIds || env.TELEGRAM_ADMIN_IDS).has(id);
}

/** Constant-time check of the X-Telegram-Bot-Api-Secret-Token header. Fails closed when unset. */
export async function verifyTelegramWebhookSecret(request: Request, env: Pick<Env, "TELEGRAM_WEBHOOK_SECRET">): Promise<boolean> {
  const expected = (env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
  if (expected.length < 16) return false;
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!provided) return false;
  return timingSafeEqualStr(provided, expected);
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string | number,
  text: string
): Promise<boolean> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      }),
    });
    return res.ok;
  } catch (err) {
    console.warn("[Telegram Send] Error:", err);
    return false;
  }
}

export async function notifyTelegramAdmin(
  env: Env,
  text: string,
  config?: EffectiveConfig
): Promise<void> {
  const botToken = config?.telegramBotToken || env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return;

  const adminChatId = config?.telegramAdminChatId || env.TELEGRAM_ADMIN_CHAT_ID;
  const adminIdsStr = config?.telegramAdminIds || env.TELEGRAM_ADMIN_IDS || "";
  const adminChatIds = [
    adminChatId,
    ...(adminIdsStr ? adminIdsStr.split(",") : []),
  ].filter(Boolean);

  for (const chatId of adminChatIds) {
    if (chatId) {
      await sendTelegramMessage(botToken, chatId.trim(), text);
    }
  }
}

export const TELEGRAM_AUTH_DEFAULT_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * Verify Telegram Login Widget data: HMAC-SHA256(data_check_string, key = SHA256(bot_token)),
 * compared in constant time, plus auth_date freshness. Always requires hash and auth_date.
 */
export async function verifyTelegramAuth(
  data: Record<string, unknown>,
  botToken: string,
  maxAgeSeconds = TELEGRAM_AUTH_DEFAULT_MAX_AGE_SECONDS,
  nowMs = Date.now()
): Promise<boolean> {
  if (!botToken) return false;
  const checkHash = typeof data["hash"] === "string" ? (data["hash"] as string).toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(checkHash)) return false;

  const authDate = Number(data["auth_date"]);
  if (!Number.isFinite(authDate) || authDate <= 0) return false;
  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec - authDate > maxAgeSeconds || authDate - nowSec > 60) return false;

  const dataCheckArr: string[] = [];
  for (const key of Object.keys(data).sort()) {
    const v = data[key];
    if (key === "hash" || v === undefined || v === null) continue;
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return false;
    dataCheckArr.push(`${key}=${v}`);
  }
  const enc = new TextEncoder();
  const secretKeyHash = await crypto.subtle.digest("SHA-256", enc.encode(botToken));
  const hmacKey = await crypto.subtle.importKey("raw", secretKeyHash, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", hmacKey, enc.encode(dataCheckArr.join("\n")));
  return timingSafeEqualStr(toHex(new Uint8Array(signature)), checkHash);
}

function telegramAuthMaxAge(env: Env): number {
  const n = Number(env.TELEGRAM_AUTH_MAX_AGE_SECONDS);
  return Number.isFinite(n) && n > 0 ? n : TELEGRAM_AUTH_DEFAULT_MAX_AGE_SECONDS;
}

async function getAuthenticatedUser(
  request: Request,
  userRepo: UserRepository,
  opts: { allowQueryToken?: boolean } = {}
): Promise<User | null> {
  const authHeader = request.headers.get("Authorization") || request.headers.get("x-api-token");
  let token = authHeader ? authHeader.replace(/^Bearer\s+/i, "").trim() : null;

  // Deprecated: ?token= in the URL (leaks into logs/history). Only when explicitly enabled.
  if (!token && opts.allowQueryToken) {
    const url = new URL(request.url);
    token = url.searchParams.get("token");
  }

  if (!token) {
    const cookie = request.headers.get("Cookie") || "";
    const match = cookie.match(/user_token=([^;]+)/);
    if (match && match[1]) token = match[1];
  }

  if (!token) return null;
  return await userRepo.findByApiToken(token);
}

export default {
  /**
   * HTTP Request Handler: Web Dashboard & REST API
   */
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    const companyRepo = new CompanyRepository(env.DB);
    const jobRepo = new JobRepository(env.DB);
    const logRepo = new LogRepository(env.DB);
    const taskRepo = new CrawlTaskRepository(env.DB);
    const userRepo = new UserRepository(env.DB);
    const cvRepo = new CvRepository(env.DB);
    const sessionRepo = new AuthSessionRepository(env.DB);
    const settingsRepo = new SystemSettingsRepository(env.DB);
    const feedbackRepo = new LlmFeedbackRepository(env.DB);
    const subscriptionRepo = new UserSubscriptionRepository(env.DB);
    let cachedEffectiveConfigPromise: Promise<EffectiveConfig> | null = null;
    const loadEffectiveConfig = (): Promise<EffectiveConfig> => {
      if (!cachedEffectiveConfigPromise) {
        cachedEffectiveConfigPromise = getEffectiveConfig(env, settingsRepo);
      }
      return cachedEffectiveConfigPromise;
    };
    const decisionApi = new DecisionApiService({ ai: env.AI });
    const rerankerService = new JdRerankerService();
    const cvTagCloudService = new CvTagCloudService();
    const mcpHandler = new McpServerHandler(
      jobRepo,
      companyRepo,
      cvRepo,
      feedbackRepo,
      async (feedback, u) => {
        const effectiveConfig = await loadEffectiveConfig();
        const isCriticalOrBroken = feedback.sentiment === "critical" || feedback.feedbackType === "broken_link";
        const icon = isCriticalOrBroken ? "🚨" : "💡";
        const alertLines = [
          `${icon} *OFFRADARJOB - NEW LLM FEEDBACK (MCP)*`,
          `👤 *User:* ${u.firstName} (@${u.username || u.telegramId})`,
          `🏷️ *Type:* \`${feedback.feedbackType}\` | *Severity:* \`${feedback.sentiment}\``,
          feedback.jobId ? `💼 *Job ID:* \`${feedback.jobId}\`` : "",
          feedback.companyId ? `🏢 *Company ID:* \`${feedback.companyId}\`` : "",
          `📝 *Details:* ${feedback.comment}`,
          feedback.suggestedAction ? `🎯 *Suggested Action:* ${feedback.suggestedAction}` : "",
        ].filter(Boolean);

        await notifyTelegramAdmin(env, alertLines.join("\n"), effectiveConfig);
      },
      subscriptionRepo,
      decisionApi,
      rerankerService,
      CandidateMatchService.fromDatabase(env.DB, env.AI),
      {
        linkedin: {
          accessToken: env.LINKEDIN_ACCESS_TOKEN,
          authorUrn: env.LINKEDIN_AUTHOR_URN,
          publishEnabled: env.LINKEDIN_PUBLISH_ENABLED === "true",
          apiVersion: env.LINKEDIN_API_VERSION,
        },
        cacheKv: env.CACHE,
        studioMcp: buildStudioMcpConfig(env),
      }
    );

    // Rate limit admin auth attempts per IP (applies to /admin*, /api/admin/*, and admin-gated APIs).
    if (isAdminRoute(path)) {
      if (isCrossSiteAdminWrite(request, url)) {
        return Response.json({ error: "Cross-site request rejected" }, { status: 403 });
      }
      if (await isAdminAuthRateLimited(request, env)) return rateLimitedResponse();
    }

    // 0. Healthcheck & US Search Engine Discovery Endpoints
    if (path === "/healthz" && request.method === "GET") {
      return Response.json(
        { status: "ok", service: "offradarjob-us", timestamp: Date.now() },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (path === "/robots.txt" && request.method === "GET") {
      const body = [
        "User-agent: *",
        "Allow: /",
        "Disallow: /admin",
        "Disallow: /api/admin/",
        `Sitemap: ${CANONICAL_SITE_URL}/sitemap.xml`,
      ].join("\n");
      return new Response(body, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600, s-maxage=86400",
        },
      });
    }

    if (path === "/llms.txt" && request.method === "GET") {
      return new Response(renderLlmsTxt(resolvePublicOrigin(url)), {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Cache-Control": "public, max-age=300, s-maxage=1800",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    if (path === "/llms-full.txt" && request.method === "GET") {
      return new Response(renderLlmsFullTxt(resolvePublicOrigin(url)), {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Cache-Control": "public, max-age=300, s-maxage=1800",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    if (path === "/openapi.json" && request.method === "GET") {
      return Response.json(buildOpenApiSpec(resolvePublicOrigin(url)), {
        headers: {
          "Cache-Control": "public, max-age=300, s-maxage=1800",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    if (path === "/agents.html" && request.method === "GET") {
      return new Response(renderAgentsHtml(resolvePublicOrigin(url)), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300, s-maxage=1800",
          "X-Content-Type-Options": "nosniff",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    const loadCommunityDataset = () =>
      getOrSetKvCache(env, "community:lists:dataset:v1", 300, async () => {
        const [jobs, companies] = await Promise.all([
          jobRepo.list({ limit: 500, techOnly: false, includeRawContent: false }),
          companyRepo.list(500),
        ]);
        return { jobs, companies };
      });

    if (path === "/favicon.svg" && request.method === "GET") {
      const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="OffRadarJob">
  <rect width="64" height="64" rx="16" fill="#0f172a"/>
  <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="2"/>
  <g fill="none" stroke="#38bdf8" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="32" cy="32" r="19"/>
    <circle cx="32" cy="32" r="10.5"/>
    <path d="M32 32l13-13"/>
    <circle cx="32" cy="32" r="3.2" fill="#38bdf8" stroke="none"/>
  </g>
</svg>`;
      return new Response(svg, {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400, s-maxage=604800",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (path === "/favicon.ico" && request.method === "GET") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/favicon.svg",
          "Cache-Control": "public, max-age=86400, s-maxage=604800",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (path === "/sitemap.xml" && request.method === "GET") {
      const xml = await getOrSetKvCache(env, "seo:sitemap:v4", 600, async () => {
        let indexableListSlugs: readonly string[] = CURATED_LIST_SLUGS;
        try {
          const { jobs, companies } = await loadCommunityDataset();
          const { summaries } = buildAllCuratedLists({ jobs, companies });
          indexableListSlugs = summaries.filter((s) => s.count > 0).map((s) => s.slug);
        } catch {
          // Fallback to declared slugs only if dataset load fails unexpectedly.
        }
        const urls = [
          `${CANONICAL_SITE_URL}/`,
          `${CANONICAL_SITE_URL}/lists`,
          ...indexableListSlugs.map((slug) => `${CANONICAL_SITE_URL}/lists/${slug}`),
          `${CANONICAL_SITE_URL}/agents.html`,
        ];
        const entries = urls
          .map(
            (loc) =>
              `  <url><loc>${loc}</loc><changefreq>daily</changefreq><priority>${loc === `${CANONICAL_SITE_URL}/` ? "1.0" : "0.8"}</priority></url>`
          )
          .join("\n");
        return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>`;
      });
      return new Response(xml, {
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=600, s-maxage=3600",
        },
      });
    }

    // Shared stats loader (KV-cached) used by /api/stats and the server-rendered dashboard.
    // v10: adds remoteCount, worldwideCount, and regionalBreakdown.remote.
    // v9: public payload has no crawl logs. Operational logs stay on GET /api/admin/stats.
    const loadPublicStats = () => getOrSetKvCache(env, "api:stats:v10", 60, async () => {
      const [companiesCount, jobsCount, allOpenJobsCount, jobSummary, freshness] = await Promise.all([
        companyRepo.count(),
        jobRepo.count({ techOnly: true }),
        jobRepo.count(),
        jobRepo.getStatsSummary(),
        jobRepo.getFreshnessMetrics(),
      ]);
      const midwestPct = jobSummary.total > 0 ? Math.round((jobSummary.midwestCount / jobSummary.total) * 100) : 100;
      return {
        companiesCount,
        jobsCount,
        allOpenJobsCount,
        seniorCount: jobSummary.seniorCount,
        remoteCount: jobSummary.remoteCount,
        worldwideCount: jobSummary.worldwideCount,
        midwestPercent: midwestPct,
        regionalBreakdown: {
          midwest: jobSummary.midwestCount,
          west: jobSummary.westCount,
          northeast: jobSummary.northeastCount,
          south: jobSummary.southCount,
          mountain: jobSummary.mountainCount,
          remote: jobSummary.remoteCount,
        },
        freshness: {
          ...freshness,
          cronSchedule: "Daily 02:00 UTC & Weekly Mon 03:00 UTC",
        },
      };
    });

    // 0. Branded 1200x630 OpenGraph SVG card
    if (path === "/og-image.svg" && request.method === "GET") {
      let statsText = "Direct-hire US-Midwest & worldwide remote roles · Free MCP + Open Data";
      try {
        const stats = await loadPublicStats();
        if (stats && stats.jobsCount > 0) {
          statsText = `${stats.jobsCount.toLocaleString("en-US")} tech jobs · ${stats.companiesCount.toLocaleString("en-US")} companies · ${stats.midwestPercent}% Midwest priority`;
        }
      } catch {
        // Use static tagline when stats cache/D1 is unavailable.
      }
      return new Response(
        renderOgCardSvg({
          title: "OffRadarJob — Direct-Hire & Remote Tech Jobs",
          subtitle: "Verified employer & ATS links outside mainstream boards. No-login MCP & CC0/MIT Open Data.",
          statsText,
          badge: "OPEN DATA + NO-LOGIN MCP",
          siteLabel: "jobs.ai-kit.net",
        }),
        {
          headers: {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "public, max-age=600",
            "X-Content-Type-Options": "nosniff",
          },
        }
      );
    }

    // 1. Public Dashboard UI
    if (path === "/" || path === "/index.html") {
      let dashboardStats: PublicDashboardStats | null = null;
      let jobsJsonLd: Record<string, unknown> | null = null;
      try {
        const [loadedStats, topJobsRes] = await Promise.all([
          loadPublicStats().catch(() => null),
          jobRepo.listPaged({ page: 1, limit: 15, techOnly: true }).catch(() => null),
        ]);
        dashboardStats = loadedStats;
        if (topJobsRes && topJobsRes.items.length > 0) {
          const publicOrigin = resolvePublicOrigin(url);
          // Emit plain ListItem entries (JobPosting belongs only on single-job detail pages).
          const itemListElement = topJobsRes.items
            .filter((j) => j.status === "open" && j.applyTarget && j.applyType === "url")
            .slice(0, 12)
            .map((j, idx) => ({
              "@type": "ListItem",
              position: idx + 1,
              name: j.companyName ? `${j.title} at ${j.companyName}` : j.title,
              url: j.applyTarget || publicOrigin,
            }));
          if (itemListElement.length > 0) {
            jobsJsonLd = {
              "@context": "https://schema.org",
              "@type": "ItemList",
              name: "Latest Verified Direct-Hire Tech Roles",
              url: `${publicOrigin}/`,
              numberOfItems: itemListElement.length,
              itemListElement,
            };
          }
        }
      } catch (err) {
        console.warn("Dashboard SSR stats unavailable:", err);
      }
      const includeAdminLink = await viewerIsAdmin(request, env);
      return new Response(
        renderDashboardHtml(dashboardStats, {
          includeAdminLink,
          ga4MeasurementId: env.GA4_MEASUREMENT_ID,
          googleSiteVerification: env.GOOGLE_SITE_VERIFICATION,
          jobsJsonLd,
        }),
        {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store",
            Vary: "Cookie",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "X-Frame-Options": "DENY",
            Link: buildDiscoveryLinkHeader(),
          },
        }
      );
    }

    // 2. Admin Control Center UI
    // Never sets a cookie on GET. 404 when the ADMIN_TOKEN secret is not configured.
    if (path === "/admin" || path === "/admin/") {
      if (!(await isAdminConfigured(env))) return new Response("Not Found", { status: 404 });
      if (!(await isAuthorized(request, url, env))) {
        return new Response(renderAdminLoginHtml(), {
          status: 401,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "X-Frame-Options": "DENY",
          },
        });
      }
      return new Response(renderAdminDashboardHtml(), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "X-Frame-Options": "DENY",
        },
      });
    }

    // Explicit admin login: POST the token; on success set a strict HttpOnly session cookie.
    if (path === "/admin/login" && request.method === "POST") {
      if (!(await isAdminConfigured(env))) return new Response("Not Found", { status: 404 });
      let candidate = "";
      const ct = request.headers.get("Content-Type") ?? "";
      try {
        if (ct.includes("application/json")) {
          candidate = String(((await request.json()) as { token?: unknown }).token ?? "");
        } else {
          candidate = String((await request.formData()).get("token") ?? "");
        }
      } catch {
        candidate = "";
      }
      if (!(await verifyAdminToken(env, candidate))) {
        if (await recordAdminAuthFailure(request, env)) return rateLimitedResponse();
        return new Response(renderAdminLoginHtml("Invalid token."), {
          status: 401,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      const session = await createAdminSession(env);
      if (!session) {
        return new Response(renderAdminLoginHtml("Admin sessions are not configured (ADMIN_SESSION_SECRET)."), {
          status: 503,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/admin",
          "Cache-Control": "no-store",
          "Set-Cookie": `${ADMIN_COOKIE_NAME}=${session}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN_SESSION_TTL_SECONDS}`,
        },
      });
    }

    if (path === "/admin/logout" && request.method === "POST") {
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/",
          "Set-Cookie": `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
        },
      });
    }

    // Lets the public dashboard decide whether to render admin-only controls.
    if (path === "/api/admin/session" && request.method === "GET") {
      return Response.json({ admin: await isAuthorized(request, url, env) }, { headers: { "Cache-Control": "no-store" } });
    }

    // 3. API: List Gathered Jobs (Supports Paging & KV Caching)
    if (path === "/api/jobs" && request.method === "GET") {
      const pageParam = url.searchParams.get("page");
      const paged = pageParam !== null || url.searchParams.get("paged") === "true";
      const page = parseBoundedInt(pageParam, 1, 1, 10_000);
      const limit = parseBoundedInt(url.searchParams.get("limit"), paged ? 30 : 50, 1, 100);
      const grade = url.searchParams.get("grade") ?? url.searchParams.get("seniority") ?? undefined;
      const techCategory = url.searchParams.get("tech_category") ?? undefined;
      const region = url.searchParams.get("region") ?? undefined;
      const state = url.searchParams.get("state") ?? undefined;
      const rawRemoteScope = url.searchParams.get("remote_scope") ?? url.searchParams.get("work_mode");
      const rawEmploymentType = url.searchParams.get("employment_type") ?? url.searchParams.get("job_type");
      const remoteScope =
        rawRemoteScope && rawRemoteScope !== "all" && isValidRemoteScopeFilter(rawRemoteScope)
          ? rawRemoteScope
          : undefined;
      if (rawRemoteScope && rawRemoteScope !== "all" && !remoteScope) {
        return Response.json(
          { error: `Invalid remote_scope: must be one of ${REMOTE_SCOPE_FILTER_KEYS.join(", ")}` },
          { status: 400 }
        );
      }
      const employmentType =
        rawEmploymentType && rawEmploymentType !== "all" && isValidEmploymentType(rawEmploymentType)
          ? rawEmploymentType
          : undefined;
      if (rawEmploymentType && rawEmploymentType !== "all" && !employmentType) {
        return Response.json(
          { error: `Invalid employment_type: must be one of ${EMPLOYMENT_TYPE_KEYS.join(", ")}` },
          { status: 400 }
        );
      }
      const search = url.searchParams.get("search") ?? url.searchParams.get("q") ?? undefined;
      const techOnlyParam = url.searchParams.get("tech_only");
      const techOnly = techOnlyParam === "false" ? false : true;

      const cacheKey = `api:jobs:v8:p${page}:l${limit}:g${grade || "all"}:tc${techCategory || "all"}:r${region || "all"}:rs${remoteScope || "all"}:et${employmentType || "all"}:st${state || "all"}:s${search || ""}:to${techOnly ? 1 : 0}:paged${paged ? 1 : 0}`;

      const data = await getOrSetKvCache(env, cacheKey, 120, async () => {
        if (paged) {
          return await jobRepo.listPaged({
            page,
            limit,
            grade,
            techCategory,
            region,
            remoteScope,
            employmentType,
            state,
            techOnly,
            search,
          });
        }
        return await jobRepo.list({
          limit,
          grade,
          techCategory,
          region,
          remoteScope,
          employmentType,
          techOnly,
          search,
        });
      });

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    // 4. API: List Micro-Companies (Supports Paging & Stage/Department/State Filters & KV Caching)
    if (path === "/api/companies" && request.method === "GET") {
      const pageParam = url.searchParams.get("page");
      const paged = pageParam !== null || url.searchParams.get("paged") === "true";
      const page = parseBoundedInt(pageParam, 1, 1, 10_000);
      const limit = parseBoundedInt(url.searchParams.get("limit"), paged ? 30 : 50, 1, 100);
      const search = url.searchParams.get("search") ?? url.searchParams.get("q") ?? undefined;
      const region = url.searchParams.get("region") ?? undefined;
      const state = url.searchParams.get("state") ?? undefined;
      const fundingStage = url.searchParams.get("funding_stage") ?? url.searchParams.get("stage") ?? undefined;
      const primaryDepartment = url.searchParams.get("primary_department") ?? url.searchParams.get("department") ?? undefined;

      const cacheKey = `api:companies:v9:p${page}:l${limit}:r${region || "all"}:st${state || "all"}:fs${fundingStage || "all"}:pd${primaryDepartment || "all"}:s${search || ""}:paged${paged ? 1 : 0}`;

      const data = await getOrSetKvCache(env, cacheKey, 300, async () => {
        if (paged) {
          return await companyRepo.listPaged({ page, limit, search, region, state, fundingStage, primaryDepartment });
        }
        return await companyRepo.list(limit, region);
      });

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=120, s-maxage=600, stale-while-revalidate=1200",
        },
      });
    }

    // 5. API: Stats & Telemetry Logs
    if (path === "/api/stats" && request.method === "GET") {
      const data = await loadPublicStats();

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=30, s-maxage=120, stale-while-revalidate=300",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    // 5b. API: Real-time Continuous JD Reranking Report
    if (path === "/api/reports/realtime-jd-ranking" && request.method === "GET") {
      const targetGroup = url.searchParams.get("target_group") || "all";
      const limit = parseBoundedInt(url.searchParams.get("limit"), 20, 1, 100);

      const cacheKey = `report:rerank:live:${targetGroup}:${limit}`;
      const data = await getOrSetKvCache(env, cacheKey, 180, async () => {
        const jobsRes = await jobRepo.listPaged({ page: 1, limit: 200, techOnly: true });
        const companiesMap = await companyRepo.findByIds(jobsRes.items.map((j) => j.companyId));

        const report = rerankerService.generateRealtimeReport(jobsRes.items, companiesMap);
        let topJobs = report.topRankedJobs;
        if (targetGroup !== "all") {
          topJobs = topJobs.filter(
            (j) => j.rerank.primaryTargetGroup === targetGroup || (j.rerank.targetGroupFit[targetGroup as TargetGroup] || 0) >= 60
          );
        }

        return {
          generatedAt: report.generatedAt,
          totalJdsAnalyzed: report.totalJdsAnalyzed,
          marketSummary: report.marketSummary,
          targetGroupBreakdown: report.targetGroupBreakdown,
          trendingSkills: report.trendingSkills,
          topRankedJobs: topJobs.slice(0, limit),
          analytics: report.analytics,
        };
      });

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=180, stale-while-revalidate=300",
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
        },
      });
    }

    // 5b-2. API: Columnar Market Analytics powered by rul-sqlite v0.3.0 WASM
    if (path === "/api/analytics/market" && request.method === "GET") {
      const limit = parseBoundedInt(url.searchParams.get("limit"), 300, 10, 500);
      const rawMinScore = url.searchParams.get("min_score");
      const rawSalaryMin = url.searchParams.get("salary_min");
      const rawSalaryMax = url.searchParams.get("salary_max");
      const rawRegion = url.searchParams.get("region");
      const rawTechCategory = url.searchParams.get("tech_category");
      const rawRemoteScope = url.searchParams.get("remote_scope");
      const rawEmploymentType = url.searchParams.get("employment_type");

      const queryOpts: MarketAnalyticsQueryOptions = {};
      if (rawMinScore !== null && rawMinScore.trim() !== "") {
        const parsed = Number(rawMinScore);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          return Response.json({ error: "Invalid min_score: must be a number between 0 and 100" }, { status: 400 });
        }
        queryOpts.minScore = parsed;
      }
      if (rawSalaryMin !== null && rawSalaryMin.trim() !== "") {
        const parsed = Number(rawSalaryMin);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2_000_000) {
          return Response.json({ error: "Invalid salary_min: must be between 0 and 2000000" }, { status: 400 });
        }
        queryOpts.salaryMin = parsed;
      }
      if (rawSalaryMax !== null && rawSalaryMax.trim() !== "") {
        const parsed = Number(rawSalaryMax);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 2_000_000) {
          return Response.json({ error: "Invalid salary_max: must be between 1 and 2000000" }, { status: 400 });
        }
        queryOpts.salaryMax = parsed;
      }
      if (queryOpts.salaryMin !== undefined && queryOpts.salaryMax !== undefined && queryOpts.salaryMax <= queryOpts.salaryMin) {
        return Response.json({ error: "Invalid salary range: salary_max must be greater than salary_min" }, { status: 400 });
      }
      if (rawRegion !== null && rawRegion.trim() !== "") {
        if (!(REGION_KEYS as readonly string[]).includes(rawRegion)) {
          return Response.json({ error: `Invalid region: must be one of ${REGION_KEYS.join(", ")}` }, { status: 400 });
        }
        queryOpts.region = rawRegion as (typeof REGION_KEYS)[number];
      }
      if (rawTechCategory !== null && rawTechCategory.trim() !== "") {
        if (!(TECH_CATEGORY_KEYS as readonly string[]).includes(rawTechCategory)) {
          return Response.json({ error: `Invalid tech_category: must be one of ${TECH_CATEGORY_KEYS.join(", ")}` }, { status: 400 });
        }
        queryOpts.techCategory = rawTechCategory as (typeof TECH_CATEGORY_KEYS)[number];
      }
      if (rawRemoteScope !== null && rawRemoteScope.trim() !== "") {
        if (!isValidRemoteScopeFilter(rawRemoteScope)) {
          return Response.json({ error: `Invalid remote_scope: must be one of ${REMOTE_SCOPE_FILTER_KEYS.join(", ")}` }, { status: 400 });
        }
        queryOpts.remoteScope = rawRemoteScope;
      }
      if (rawEmploymentType !== null && rawEmploymentType.trim() !== "") {
        if (!isValidEmploymentType(rawEmploymentType)) {
          return Response.json({ error: `Invalid employment_type: must be one of ${EMPLOYMENT_TYPE_KEYS.join(", ")}` }, { status: 400 });
        }
        queryOpts.employmentType = rawEmploymentType;
      }

      const cacheKey = `analytics:market:v2:${limit}:${queryOpts.minScore ?? ""}:${queryOpts.salaryMin ?? ""}:${queryOpts.salaryMax ?? ""}:${queryOpts.region ?? ""}:${queryOpts.techCategory ?? ""}:${queryOpts.remoteScope ?? ""}:${queryOpts.employmentType ?? ""}`;
      const data = await getOrSetKvCache(env, cacheKey, 120, async () => {
        const jobsRes = await jobRepo.listPaged({ page: 1, limit, techOnly: true });
        const companiesMap = await companyRepo.findByIds(jobsRes.items.map((j) => j.companyId));
        const report = rerankerService.generateRealtimeReport(jobsRes.items, companiesMap);
        const hasFilter = Object.keys(queryOpts).length > 0;
        if (hasFilter) {
          return rerankerService.analyzeScoredJobs(report.topRankedJobs, report.generatedAt, queryOpts);
        }
        return report.analytics ?? rerankerService.analyzeScoredJobs(report.topRankedJobs, report.generatedAt);
      });

      const engineHeader =
        data.telemetry.engine === "rul-sqlite-wasm"
          ? `rul-sqlite-wasm/${data.telemetry.version}`
          : "fallback";

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=120, stale-while-revalidate=300",
          "X-Analytics-Engine": engineHeader,
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    // 5c. API: Market-wide Tag Cloud Analysis (All Live JDs)
    if (path === "/api/reports/tag-cloud-market" && request.method === "GET") {
      const limit = parseBoundedInt(url.searchParams.get("limit"), 25, 5, 100);
      const data = await getOrSetKvCache(env, `report:tag-cloud:v1:${limit}`, 180, async () => {
        const jobsRes = await jobRepo.listPaged({ page: 1, limit: 150, techOnly: true });
        const allText = jobsRes.items
          .map((j) => `${j.title} ${(j.skills || []).join(" ")} ${j.descriptionSummary || ""}`)
          .join(" ");
        const marketTags = cvTagCloudService.extractTagCloudFromText(allText).slice(0, limit);
        const topSkills = marketTags.slice(0, 15).map((t) => t.name);
        const categories: Record<string, number> = {};
        for (const t of marketTags) {
          categories[t.category] = (categories[t.category] || 0) + 1;
        }

        return {
          success: true,
          totalJdsAnalyzed: jobsRes.items.length,
          marketTags,
          marketTagCloud: {
            totalJobsSampled: jobsRes.items.length,
            topSkills,
            categories,
            tags: marketTags,
          },
        };
      });

      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=120, s-maxage=300",
        },
      });
    }

    // 5c. API: Target Groups Directory
    if (path === "/api/target-groups" && request.method === "GET") {
      return Response.json({
        total: Object.keys(TARGET_GROUPS).length,
        groups: Object.values(TARGET_GROUPS),
      });
    }

    // 5c. Canonical Brand Icons & Project Logos Open Data API
    if (path === "/api/brand-icons" && request.method === "GET") {
      return Response.json(buildBrandIconsCatalogPayload(), {
        headers: {
          "Cache-Control": "public, max-age=3600",
          "Access-Control-Allow-Origin": "*",
          "X-Brand-Icons-Schema": "1",
        },
      });
    }

    // 5c-2. Source Freshness SLA SVG Badge: GET /badge/source/:id.svg
    if (path.startsWith("/badge/source/") && request.method === "GET") {
      const m = path.match(/^\/badge\/source\/([^/]+)\.svg$/);
      let sourceId = "";
      if (m?.[1]) {
        try {
          sourceId = decodeURIComponent(m[1]);
        } catch {
          sourceId = "";
        }
      }
      const record = sourceId
        ? SOURCE_TRUST_SNAPSHOT.sources.find((s) => s.sourceId === sourceId)
        : undefined;
      if (!record) {
        return new Response("Source badge not found", {
          status: 404,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      const sla = classifyFreshnessSla(record.pushedAt ?? record.licenseVerifiedAt);
      const badgeColor =
        record.status === "ARCHIVED" || record.status === "UNREACHABLE" ? "#dc2626" : sla.color;
      const value = `${record.license} · ${record.status} · ${sla.text}`;
      const svg = renderFreshnessBadgeSvg({
        label: record.sourceId,
        value,
        color: badgeColor,
        ariaLabel: `${record.name}: ${value}`,
      });
      return new Response(svg, {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // 5c-3. Source Trust Snapshot Open Data API: GET /api/public-data/source-trust.json
    if (path === "/api/public-data/source-trust.json" && request.method === "GET") {
      return Response.json(SOURCE_TRUST_SNAPSHOT, {
        headers: {
          "Cache-Control": "public, max-age=1800",
          "Access-Control-Allow-Origin": "*",
          "X-Source-Trust-Format": "offradar-source-trust/v1",
        },
      });
    }

    // 5c-4. Direct Read-Only Job Channel Connectors (no auth, SSRF-safe allowlist)
    if (path === "/api/channels" && request.method === "GET") {
      return Response.json(
        {
          schemaVersion: 1,
          channels: JOB_CHANNELS,
        },
        {
          headers: {
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
          },
        }
      );
    }

    if (path.startsWith("/api/channels/") && path.endsWith("/jobs") && request.method === "GET") {
      const m = path.match(/^\/api\/channels\/([^/]+)\/jobs$/);
      const channelId = m?.[1] ? decodeURIComponent(m[1]) : "";
      const limit = parseBoundedInt(url.searchParams.get("limit"), 20, 1, 50);
      const board = url.searchParams.get("board");
      const search = url.searchParams.get("search");
      const result = await readJobChannel({ channelId, board, limit, search });
      const status =
        result.status === "OK"
          ? 200
          : result.status === "INVALID_BOARD"
            ? 400
            : result.status === "NOT_FOUND"
              ? 404
              : result.status === "RATE_LIMITED"
                ? 429
                : 502;
      return Response.json(result, {
        status,
        headers: {
          "Cache-Control": result.status === "OK" ? "public, max-age=120" : "no-store",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    // 5d. Public Open Data Exports (read-only, no auth, PII stripped, bounded limits)
    if (path === "/api/public-data/manifest" && request.method === "GET") {
      const origin = resolvePublicOrigin(url);
      const stats = await loadPublicStats();
      return Response.json(
        {
          schemaVersion: 1,
          format: "offradar-open-data/v1",
          license: "MIT / CC0-1.0 / Open Permissive",
          counts: {
            companies: stats.companiesCount,
            techJobs: stats.jobsCount,
            openJobs: stats.allOpenJobsCount,
            remoteJobs: stats.remoteCount,
            worldwideJobs: stats.worldwideCount,
          },
          endpoints: {
            manifest: `${origin}/api/public-data/manifest`,
            jobsNdjson: `${origin}/api/public-data/jobs.ndjson`,
            companiesNdjson: `${origin}/api/public-data/companies.ndjson`,
            brandIcons: `${origin}/api/brand-icons`,
            sourceTrust: `${origin}/api/public-data/source-trust.json`,
          },
          brandIconsUrl: `${origin}/api/brand-icons`,
          sourceTrustUrl: `${origin}/api/public-data/source-trust.json`,
          githubRepository: GITHUB_REPO_URL,
          contributionUrls: PUBLIC_DATA_CONTRIBUTION_URLS,
          engine: RUL_SQLITE_ENGINE_HEADER,
          generatedAt: new Date().toISOString(),
        },
        {
          headers: {
            "Cache-Control": "public, max-age=300",
            "X-Public-Data-Format": "offradar-open-data/v1",
            "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
            Link: buildDiscoveryLinkHeader(),
          },
        }
      );
    }

    if (path === "/api/public-data/jobs.ndjson" && request.method === "GET") {
      const limit = parseBoundedInt(url.searchParams.get("limit"), 200, 1, 500);
      const regionParam = url.searchParams.get("region");
      const region = regionParam && regionParam !== "all" ? regionParam : undefined;
      if (region && !(REGION_KEYS as readonly string[]).includes(region)) {
        return Response.json(
          { error: `Invalid region: must be one of ${REGION_KEYS.join(", ")}` },
          { status: 400 }
        );
      }
      const rawRemoteScope = url.searchParams.get("remote_scope");
      const remoteScope =
        rawRemoteScope && rawRemoteScope !== "all" && isValidRemoteScopeFilter(rawRemoteScope)
          ? rawRemoteScope
          : undefined;
      if (rawRemoteScope && rawRemoteScope !== "all" && !remoteScope) {
        return Response.json(
          { error: `Invalid remote_scope: must be one of ${REMOTE_SCOPE_FILTER_KEYS.join(", ")}` },
          { status: 400 }
        );
      }
      const techOnlyParam = url.searchParams.get("tech_only");
      const techOnly = techOnlyParam === "false" ? false : true;

      const jobs = await jobRepo.list({
        limit,
        region,
        remoteScope,
        techOnly,
      });
      const lines = jobs
        .filter((j) => j.status === "open")
        .map((j) => JSON.stringify(toPublicJobNdjsonRecord(j)));
      const body = lines.length > 0 ? `${lines.join("\n")}\n` : "";

      return new Response(body, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Public-Data-Format": "offradar-jobs-ndjson/v1",
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
          "X-Content-Type-Options": "nosniff",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    if (path === "/api/public-data/companies.ndjson" && request.method === "GET") {
      const limit = parseBoundedInt(url.searchParams.get("limit"), 200, 1, 500);
      const regionParam = url.searchParams.get("region");
      const region = regionParam && regionParam !== "all" ? regionParam : undefined;
      if (region && !(REGION_KEYS as readonly string[]).includes(region)) {
        return Response.json(
          { error: `Invalid region: must be one of ${REGION_KEYS.join(", ")}` },
          { status: 400 }
        );
      }

      const fetchLimit = region === "remote" ? 500 : limit;
      let companies = await companyRepo.list(fetchLimit, region === "remote" ? undefined : region);
      if (region === "remote") {
        companies = companies
          .filter(
            (c) =>
              c.usRegion === "remote" ||
              (c.locationHint ?? "").toLowerCase().includes("remote") ||
              (c.companyTier ?? "").toLowerCase().includes("remote")
          )
          .slice(0, limit);
      }
      const lines = companies.map((c) => JSON.stringify(toPublicCompanyNdjsonRecord(c as Record<string, unknown> & { id: string; domain: string; name: string; websiteUrl: string })));
      const body = lines.length > 0 ? `${lines.join("\n")}\n` : "";

      return new Response(body, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Public-Data-Format": "offradar-companies-ndjson/v1",
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
          "X-Content-Type-Options": "nosniff",
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    // 5e. Curated Public Job Lists (SSR HTML, JSON API, RSS 2.0 feeds)
    const communityResponse = await handleCommunityRoutes({
      request,
      path,
      origin: resolvePublicOrigin(url),
      loadDataset: loadCommunityDataset,
    });
    if (communityResponse) return communityResponse;

    // 6a. Telegram Bot Auth: Create or Poll Auth Session
    if (path === "/api/auth/telegram/session" && request.method === "GET") {
      const effectiveConfig = await loadEffectiveConfig();
      const token = url.searchParams.get("token");
      const botUsername = effectiveConfig.telegramBotUsername || env.TELEGRAM_BOT_USERNAME || "OffRadarJobBot";

      if (token) {
        // Check session status (poll)
        let sessionData: any = memoryAuthSessions.get(token);

        // If not found or status is still pending in memory, query strongly-consistent D1 database
        if (!sessionData || sessionData.status === "pending") {
          try {
            const dbSession = await sessionRepo.findByToken(token);
            if (dbSession) {
              sessionData = {
                status: dbSession.status,
                user: dbSession.userJson ? JSON.parse(dbSession.userJson) : undefined,
                apiToken: dbSession.apiToken,
                createdAt: dbSession.createdAt,
              };
              memoryAuthSessions.set(token, sessionData);
            }
          } catch (err) {
            console.warn("[Session D1] Failed polling session:", err);
          }
        }

        // Fallback to KV if needed
        if (!sessionData && env.CACHE && typeof env.CACHE.get === "function") {
          try {
            sessionData = await env.CACHE.get(`tg_session:${token}`, "json");
            if (sessionData) {
              memoryAuthSessions.set(token, sessionData);
            }
          } catch {}
        }

        if (!sessionData) {
          return Response.json({ status: "expired" }, { status: 404 });
        }

        if (sessionData.status === "authenticated" && sessionData.user) {
          const apiToken = sessionData.apiToken || sessionData.user.apiToken;
          return Response.json(
            { status: "authenticated", user: sessionData.user, token: apiToken },
            {
              headers: {
                "Set-Cookie": buildUserTokenCookie(apiToken, url, 2592000),
              },
            }
          );
        }

        return Response.json({ status: "pending" });
      }

      // Generate new session token
      const sessionToken = "auth_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const sessionRecord = {
        status: "pending" as const,
        createdAt: Date.now(),
      };

      memoryAuthSessions.set(sessionToken, sessionRecord);
      try {
        await sessionRepo.create(sessionToken, sessionRecord.createdAt);
      } catch (err) {
        console.warn("[Session D1] Failed creating session:", err);
      }
      if (env.CACHE && typeof env.CACHE.put === "function") {
        try {
          await env.CACHE.put(`tg_session:${sessionToken}`, JSON.stringify(sessionRecord), { expirationTtl: 600 });
        } catch (err) {
          console.warn("[Session KV] Failed storing session:", err);
        }
      }

      const deepLink = `https://t.me/${botUsername}?start=login_${sessionToken}`;
      const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(deepLink)}`;

      return Response.json({
        sessionToken,
        botUsername,
        deepLink,
        qrUrl,
        expiresIn: 600,
      });
    }

    // 6b. Telegram Bot Webhook: Handles user auth, deep-linking & Admin operations
    if (path === "/api/telegram/webhook" && request.method === "POST") {
      if (!(await verifyTelegramWebhookSecret(request, env))) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
      try {
        const update = (await request.json()) as Record<string, any>;
        const msg = update.message;
        if (!msg || !msg.from) {
          return Response.json({ ok: true });
        }

        const effectiveConfig = await loadEffectiveConfig();
        const from = msg.from;
        const text = String(msg.text || "").trim();
        const chatId = msg.chat?.id;
        const tgId = String(from.id);
        const existingUser = await userRepo.findByTelegramId(tgId);
        const isAdmin = isTelegramAdmin(env, from, existingUser?.role, effectiveConfig);
        const botToken = effectiveConfig.telegramBotToken;
        const botUsername = effectiveConfig.telegramBotUsername || "OffRadarJobBot";

        // A. /start command (with or without login_<token>)
        if (text.startsWith("/start")) {
          const payload = text.replace(/^\/start\s*/i, "").trim().replace(/^login_/i, "");

          const now = Date.now();
          const apiToken = existingUser?.apiToken || `orp_${crypto.randomUUID().replace(/-/g, "")}`;
          // /start never grants admin; admin is TELEGRAM_ADMIN_IDS only (evaluated live).
          const role = existingUser?.role || "user";

          const userRecord: User = {
            id: existingUser?.id || `usr_${tgId}`,
            telegramId: tgId,
            username: from.username ? String(from.username) : undefined,
            firstName: String(from.first_name || from.username || "Telegram User"),
            apiToken,
            role,
            createdAt: existingUser?.createdAt || now,
            updatedAt: now,
          };

          await userRepo.upsert(userRecord);

          if (payload) {
            const authData = {
              status: "authenticated" as const,
              user: userRecord,
              apiToken,
              authenticatedAt: now,
            };

            memoryAuthSessions.set(payload, authData);
            try {
              await sessionRepo.markAuthenticated(payload, userRecord, apiToken, now);
            } catch (err) {
              console.warn("[Session D1] Failed updating session in webhook:", err);
            }
            if (env.CACHE && typeof env.CACHE.put === "function") {
              try {
                await env.CACHE.put(`tg_session:${payload}`, JSON.stringify(authData), { expirationTtl: 600 });
              } catch (err) {
                console.warn("[Session KV] Failed updating session:", err);
              }
            }
          }

          // Reply back to user via Telegram Bot API if configured
          if (botToken && chatId) {
            const welcomeLines = [
              `🎉 *Welcome, ${from.first_name || "there"}!*`,
              `Your Telegram account is now connected to *OffRadarJob* 🚀`,
              ``,
              `🔑 *Your Personal MCP API Token:*`,
              `\`${apiToken}\``,
              ``,
              `🌐 *Your web browser will sign in automatically!*`,
              `You can close this window or use the token above to connect Cursor, Claude Desktop, or Antigravity via MCP.`,
            ];

            if (isAdmin) {
              welcomeLines.push(
                ``,
                `👑 *You are authenticated with Admin privileges!*`,
                `Type \`/admin\` to open the crawl and job management menu.`
              );
            }

            welcomeLines.push(
              ``,
              `🔔 *Get new off-radar US tech jobs every morning:*`,
              `Type \`/subscribe\` to receive the daily curated job digest via Telegram!`
            );

            await sendTelegramMessage(botToken, chatId, welcomeLines.join("\n"));
          }

          return Response.json({ ok: true, authenticated: true, isAdmin });
        }

        // B. /admin auth <token> - retired. Admin tokens are never accepted over chat and D1 roles do not
        // grant bot admin; bot admins are configured only via the TELEGRAM_ADMIN_IDS secret/var.
        if (text.startsWith("/admin auth") && chatId) {
          if (botToken) {
            await sendTelegramMessage(
              botToken,
              chatId,
              `ℹ️ /admin auth is no longer supported. Bot admins are configured by numeric Telegram user ID (TELEGRAM_ADMIN_IDS). Your ID: \`${tgId}\``
            );
          }
          return Response.json({ ok: false, error: "admin_auth_disabled" });
        }

        // C. /admin or /admin help or /help
        if ((text === "/admin" || text === "/admin help" || text === "/help") && chatId) {
          if (!isAdmin) {
            if (text === "/help") {
              const helpText = [
                `ℹ️ *OffRadarJob Bot Guide*`,
                ``,
                `• Web Sign-In: Click "Telegram Login" on the website or scan the QR code.`,
                `• \`/newgrad\` - Browse New Grad 2026/2027 roles (type \`/newgrad midwest\` to filter the US Midwest)`,
                `• \`/subscribe [midwest|remote|all]\` - Subscribe to daily morning job alerts on Telegram`,
                `• \`/unsubscribe\` - Pause daily job alerts`,
                `• \`/digest\` - View today's curated US tech job digest`,
                `• \`/mcp\` - Get your MCP endpoint and Personal API Token`,
                `• \`/stats\` - View live job & company counts across US regions`,
                `• Admins are configured by numeric Telegram user ID (TELEGRAM_ADMIN_IDS).`,
              ].join("\n");
              if (botToken) await sendTelegramMessage(botToken, chatId, helpText);
              return Response.json({ ok: true });
            } else {
              const deniedText = [
                `⛔ *Access Denied*`,
                `Your Telegram account (@${from.username || tgId}) does not have Admin privileges.`,
                ``,
                `🔑 *If you are the system owner:*`,
                `Add your numeric Telegram user ID (${tgId}) to TELEGRAM_ADMIN_IDS.`,
              ].join("\n");
              if (botToken) await sendTelegramMessage(botToken, chatId, deniedText);
              return Response.json({ ok: true });
            }
          }

          const menuText = [
            `🛡️ *OFFRADARJOB - ADMIN CONTROL PANEL*`,
            `Welcome back, Admin *${from.first_name || "Admin"}* (@${from.username || tgId})!`,
            ``,
            `📋 *Available Telegram Admin Commands:*`,
            `🎓 \`/newgrad [midwest|remote]\` - Search New Grad & entry-level roles`,
            `🌅 \`/digest\` - Preview today's daily job digest`,
            `🔔 \`/subscribe [midwest|remote|all]\` - Subscribe to automatic daily alerts`,
            `🔕 \`/unsubscribe\` - Pause daily job alerts`,
            `📊 \`/stats\` - Live report (Jobs, Companies, Midwest & US regional breakdown)`,
            `🕷️ \`/crawl <url>\` - Enqueue an immediate career page crawl`,
            `⚡ \`/sweep\` - Enqueue a bulk sweep across curated seed companies`,
            `🌾 \`/harvest [hn|github|newgrad|all]\` - Harvest jobs from Hacker News, GitHub, or New Grad 2026/2027`,
            `👥 \`/users\` - View user stats & MCP accounts`,
            `💡 \`/feedbacks\` - View recent LLM & user feedback submitted via MCP`,
            `🛠️ \`/fixlinks\` - Run link recovery for broken URLs (\`cdn-cgi\`, generic pages)`,
            `🔗 \`/adminlink\` - Get the link to the Web Admin Control Center`,
            `🔔 \`/testalert\` - Send a test notification alert`,
            `❓ \`/admin help\` - Show this menu again`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, menuText);
          return Response.json({ ok: true });
        }

        // C.1 /newgrad [midwest|west|northeast|south|mountain|remote|keyword] - Query new grad roles
        if (text.startsWith("/newgrad") && chatId) {
          const arg = text.replace(/^\/newgrad\s*/i, "").trim().toLowerCase();
          const region = (arg === "midwest" || arg === "west" || arg === "northeast" || arg === "south" || arg === "mountain" || arg === "remote") ? arg : undefined;
          const search = (!region && arg.length > 1) ? arg : undefined;

          const newGradJobs = await jobRepo.list({
            grade: "new_grad",
            region,
            search,
            limit: 5,
          });

          if (newGradJobs.length === 0) {
            const noJobsMsg = [
              `🎓 *OFFRADARJOB - NEW GRAD & ENTRY-LEVEL ROLES*`,
              ``,
              `No matching New Grad roles found for filter: \`${arg || "all"}\`.`,
              ``,
              `💡 *Tip:* Admins can run \`/harvest newgrad\` to import 400+ New Grad 2026/2027 roles from SimplifyJobs and US Midwest tech hubs.`,
              ``,
              `🔔 Type \`/subscribe\` to receive new roles every morning!`,
            ].join("\n");
            if (botToken) await sendTelegramMessage(botToken, chatId, noJobsMsg);
            return Response.json({ ok: true, count: 0 });
          }

          const jobItems = newGradJobs.map((j, idx) => {
            const locText = j.isMidwest ? "📍 *Midwest*" : `🌐 ${j.location || "US / Remote"}`;
            const comp = j.companyName || "Tech Company";
            const salary = j.salaryMin && j.salaryMax ? ` | 💰 $${Math.round(j.salaryMin / 1000)}k-$${Math.round(j.salaryMax / 1000)}k` : "";
            return [
              `*${idx + 1}. ${j.title}*`,
              `🏢 *${comp}* | ${locText}${salary}`,
              `🔗 [Apply Directly on ATS](${j.applyTarget})`,
            ].join("\n");
          }).join("\n\n");

          const responseText = [
            `🎓 *OFFRADARJOB - LATEST NEW GRAD 2026/2027 ROLES*`,
            region ? `*(Region: ${region.toUpperCase()})*` : `*(US Midwest Focus & Nationwide)*`,
            ``,
            jobItems,
            ``,
            `🌐 *Browse full list & filters:*`,
            `${CANONICAL_SITE_URL}/?grade=new_grad`,
            ``,
            `🔔 *Get daily job alerts:* Type \`/subscribe\`!`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, responseText);
          return Response.json({ ok: true, count: newGradJobs.length });
        }

        // C.2 /subscribe [midwest|remote|all|keyword] - Activate daily alerts
        if (text.startsWith("/subscribe") && chatId) {
          const arg = text.replace(/^\/subscribe\s*/i, "").trim().toLowerCase();
          const region = (arg === "midwest" || arg === "west" || arg === "northeast" || arg === "south" || arg === "mountain" || arg === "remote" || arg === "all")
            ? arg
            : "midwest";
          const targetRoles = (!["midwest", "west", "northeast", "south", "mountain", "remote", "all", ""].includes(arg))
            ? [arg]
            : [];

          const userId = existingUser?.id || `usr_${tgId}`;
          const sub = await subscriptionRepo.upsert({
            userId,
            telegramId: tgId,
            isActive: true,
            frequency: "daily",
            regions: region === "all" ? ["midwest", "remote", "west", "northeast", "south"] : [region, "remote"],
            targetRoles,
          });

          const subConfirmLines = [
            `🔔 *DAILY JOB DIGEST SUBSCRIPTION ACTIVATED!*`,
            ``,
            `Hi *${from.first_name || "there"}*! You will automatically receive newly discovered boutique US tech roles every morning via Telegram.`,
            ``,
            `📋 *Your Preferences:*`,
            `• Status: 🟢 *Active*`,
            `• Frequency: *Daily (Morning Briefing)*`,
            `• Preferred Regions: *${sub.regions.map((r) => r.toUpperCase()).join(", ")}*`,
            targetRoles.length > 0 ? `• Target Role Filter: *${targetRoles.join(", ")}*` : `• Scope: *All Verified US Tech Roles*`,
            ``,
            `👉 Type \`/digest\` to view today's briefing right away.`,
            `👉 Type \`/unsubscribe\` anytime to pause notifications.`,
          ];

          if (botToken) await sendTelegramMessage(botToken, chatId, subConfirmLines.join("\n"));
          return Response.json({ ok: true, subscribed: true, subscription: sub });
        }

        // C.3 /unsubscribe - Pause daily alerts
        if (text.startsWith("/unsubscribe") && chatId) {
          const userId = existingUser?.id || `usr_${tgId}`;
          await subscriptionRepo.toggleActive(userId, false);

          const unsubLines = [
            `🔕 *DAILY JOB ALERTS PAUSED*`,
            ``,
            `Your account has been unsubscribed from automated Daily Digest messages.`,
            `You can continue browsing the dashboard or using MCP tools at any time.`,
            ``,
            `💡 To re-enable alerts later, type: \`/subscribe\`.`,
          ];

          if (botToken) await sendTelegramMessage(botToken, chatId, unsubLines.join("\n"));
          return Response.json({ ok: true, unsubscribed: true });
        }

        // C.4 /digest - Manually trigger daily digest briefing immediately
        if (text.startsWith("/digest") && chatId) {
          const userId = existingUser?.id || `usr_${tgId}`;
          const sub = await subscriptionRepo.getByUserId(userId);
          const region = sub && sub.regions.length > 0 ? sub.regions[0] : "midwest";
          const targetRole = sub && sub.targetRoles.length > 0 ? sub.targetRoles[0] : undefined;

          const digestJobs = await jobRepo.listPaged({
            page: 1,
            limit: 5,
            region: region === "all" ? undefined : region,
            search: targetRole,
            techOnly: true,
          });

          if (digestJobs.items.length === 0) {
            const emptyMsg = `🌅 *OFFRADARJOB - TODAY'S BRIEFING*\n\nNo new open positions matched your current filters today. Browse all US roles at: ${CANONICAL_SITE_URL}`;
            if (botToken) await sendTelegramMessage(botToken, chatId, emptyMsg);
            return Response.json({ ok: true, count: 0 });
          }

          const jobItems = digestJobs.items.map((j, idx) => {
            const locText = j.isMidwest ? "📍 *Midwest*" : `🌐 ${j.location || "Remote"}`;
            const comp = j.companyName || "Tech Boutique";
            const salary = j.salaryMin && j.salaryMax ? ` | 💰 $${Math.round(j.salaryMin / 1000)}k-$${Math.round(j.salaryMax / 1000)}k` : "";
            return [
              `*${idx + 1}. ${j.title}*`,
              `🏢 *${comp}* | ${locText}${salary}`,
              `🔗 [Apply Directly on ATS](${j.applyTarget})`,
            ].join("\n");
          }).join("\n\n");

          const digestText = [
            `🌅 *OFFRADARJOB - TODAY'S JOB DIGEST*`,
            `Prepared for *${from.first_name || "you"}* (Focus: ${(region || "midwest").toUpperCase()}):`,
            ``,
            jobItems,
            ``,
            `🌐 *Explore all roles & optimize your US resume:*`,
            `${CANONICAL_SITE_URL}`,
            ``,
            `💡 Subscribe for automatic morning alerts: \`/subscribe\``,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, digestText);
          return Response.json({ ok: true, count: digestJobs.items.length });
        }

        // D. /stats - Telemetry and region metrics
        if (text === "/stats" && chatId) {
          const [companiesCount, jobsCount, jobSummary, usersCount, adminsCount, recentTasks, freshness, subscriberStats] = await Promise.all([
            companyRepo.count(),
            jobRepo.count(),
            jobRepo.getStatsSummary(),
            userRepo.count(),
            userRepo.count("admin"),
            taskRepo.list({ limit: 3 }),
            jobRepo.getFreshnessMetrics(),
            subscriptionRepo.countSubscribers(),
          ]);

          const midwestPct = jobSummary.total > 0 ? Math.round((jobSummary.midwestCount / jobSummary.total) * 100) : 100;

          const taskSnippets = recentTasks.length > 0
            ? recentTasks.map((t) => `• \`${t.id.slice(-8)}\`: *${t.status.toUpperCase()}* (${t.jobsFound} jobs)`).join("\n")
            : "No recent tasks";

          let freshnessSnippet = "• Status: Active monitoring";
          if (freshness.latestLastSeen) {
            const minsAgo = Math.max(0, Math.round((Date.now() - freshness.latestLastSeen) / 60000));
            const timeAgoStr = minsAgo < 60 ? `${minsAgo}m ago` : `${Math.round(minsAgo / 60)}h ago`;
            const dateStr = new Date(freshness.latestLastSeen).toISOString().replace("T", " ").substring(0, 16) + " UTC";
            freshnessSnippet = [
              `⏱️ *Last crawl:* ${timeAgoStr} (${dateStr})`,
              `🔄 *24h activity:* \`${freshness.updatedLast24h}\` updated (new: \`${freshness.createdLast24h}\`)`,
              `⏰ *Schedule:* Daily 02:00 UTC | Weekly Mon 03:00 UTC`,
            ].join("\n");
          }

          const statsText = [
            `📊 *OFFRADARJOB - REALTIME TELEMETRY*`,
            ``,
            `💼 *Open Tech Jobs:* \`${jobsCount.toLocaleString()}\``,
            `🏢 *Tracked Companies:* \`${companiesCount.toLocaleString()}\``,
            `🌽 *Midwest Focus:* \`${jobSummary.midwestCount}\` jobs (*${midwestPct}%*)`,
            `🌲 *West Coast:* \`${jobSummary.westCount}\` jobs`,
            `🗽 *Northeast:* \`${jobSummary.northeastCount}\` jobs`,
            `☀️ *South & DC:* \`${jobSummary.southCount}\` jobs`,
            `🏔️ *Mountain West:* \`${jobSummary.mountainCount}\` jobs`,
            `👥 *Connected Users:* \`${usersCount}\` (Admins: \`${adminsCount}\`)`,
            `🔔 *Subscribers:* \`${subscriberStats.active}\` active (\`${subscriberStats.total}\` total)`,
            ``,
            `🕒 *Data Freshness & Cadence:*`,
            freshnessSnippet,
            ``,
            `⚙️ *Recent Crawl Tasks:*`,
            taskSnippets,
            ``,
            `🌐 *Dashboard:* ${CANONICAL_SITE_URL}`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, statsText);
          return Response.json({ ok: true });
        }

        // E. /crawl <url> - Admin trigger crawl task
        if (text.startsWith("/crawl") && chatId) {
          if (!isAdmin) {
            if (botToken) {
              await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to run /crawl.");
            }
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          let rawUrl = text.replace(/^\/crawl\s*/i, "").trim();
          if (!rawUrl) {
            if (botToken) {
              await sendTelegramMessage(botToken, chatId, "⚠️ Please specify a URL to crawl:\nExample: `/crawl https://careers.example.com`");
            }
            return Response.json({ ok: false });
          }
          if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            rawUrl = "https://" + rawUrl;
          }

          let parsedCrawlUrl: URL;
          try {
            parsedCrawlUrl = new URL(rawUrl);
          } catch {
            if (botToken) {
              await sendTelegramMessage(botToken, chatId, "⚠️ Invalid URL format. Example: `/crawl https://careers.example.com`");
            }
            return Response.json({ ok: false, error: "invalid_url" });
          }
          if ((parsedCrawlUrl.protocol !== "http:" && parsedCrawlUrl.protocol !== "https:") || isBlockedApplyHost(parsedCrawlUrl.hostname)) {
            if (botToken) {
              await sendTelegramMessage(botToken, chatId, "⛔ Blocked or unsupported crawl URL host.");
            }
            return Response.json({ ok: false, error: "blocked_url" });
          }

          const taskId = `tsk_tg_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
          await taskRepo.create({
            id: taskId,
            targetUrl: rawUrl,
            sourceType: "telegram_admin",
            status: "pending",
            jobsFound: 0,
            metadata: { triggeredBy: from.username || String(from.id) },
            createdAt: Date.now(),
          });

          if (env.DISCOVERY_QUEUE) {
            try {
              const discoveryMsg: DiscoveryMessage = {
                type: "DISCOVER_SEED",
                traceId: taskId,
                source: "manual",
                sourceUrl: rawUrl,
                domainHint: parsedCrawlUrl.hostname.replace(/^www\./, ""),
                timestamp: Date.now(),
                retryCount: 0,
              };
              await env.DISCOVERY_QUEUE.send(discoveryMsg);
            } catch (err) {
              console.warn("[Telegram Crawl Queue] Failed:", err);
            }
          }

          if (botToken) {
            const replyMsg = [
              `🚀 *Crawl Task Queued Successfully!*`,
              ``,
              `📋 *Task ID:* \`${taskId}\``,
              `🔗 *Target URL:* \`${rawUrl}\``,
              `👤 *Admin:* @${from.username || tgId}`,
              ``,
              `Monitor progress in the Admin Center:`,
              `${CANONICAL_SITE_URL}/admin`,
            ].join("\n");
            await sendTelegramMessage(botToken, chatId, replyMsg);
          }

          return Response.json({ ok: true, taskId });
        }

        // F. /sweep - Admin trigger bulk sweep across seeds
        if (text === "/sweep" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to run /sweep.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          const seeds = CURATED_SEEDS.slice(0, 20);
          let count = 0;
          for (const s of seeds) {
            const taskId = `tsk_sw_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
            await taskRepo.create({
              id: taskId,
              targetUrl: s.url,
              sourceType: "telegram_admin_sweep",
              status: "pending",
              jobsFound: 0,
              metadata: { companyName: s.name, triggeredBy: from.username || String(from.id) },
              createdAt: Date.now(),
            });
            if (env.DISCOVERY_QUEUE) {
              try {
                const seedMsg: DiscoveryMessage = {
                  type: "DISCOVER_SEED",
                  traceId: taskId,
                  source: "seed_list",
                  sourceUrl: s.url,
                  timestamp: Date.now(),
                  retryCount: 0,
                };
                await env.DISCOVERY_QUEUE.send(seedMsg);
              } catch {}
            }
            count++;
          }

          if (botToken) {
            await sendTelegramMessage(
              botToken,
              chatId,
              `⚡ *Queued bulk sweep across ${count} curated seed companies!*\nTasks are running in the background queue. Check progress in the Web Admin dashboard.`
            );
          }
          return Response.json({ ok: true, tasksCount: count });
        }

        // G. /harvest [hn|github|all] - Admin trigger public harvest
        if (text.startsWith("/harvest") && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to run /harvest.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          const sub = text.replace(/^\/harvest\s*/i, "").trim().toLowerCase();

          if (sub === "newgrad") {
            if (botToken) {
              await sendTelegramMessage(
                botToken,
                chatId,
                `🎓 *Harvesting 400+ New Grad 2026/2027 positions from SimplifyJobs & US Midwest Tech Hubs...*`
              );
            }
            try {
              const newGradHarvester = new NewGradHarvester();
              const result = await newGradHarvester.importNewGradRoles(env.DB);
              if (botToken) {
                const harvestMsg = [
                  `🎓 *New Grad Harvest Complete!*`,
                  ``,
                  `• *Total roles parsed:* \`${result.totalParsed}\``,
                  `• *Jobs imported into D1:* \`${result.importedJobs}\``,
                  `• *US Midwest roles:* \`${result.midwestJobs}\``,
                  ``,
                  `👉 Type \`/newgrad\` to inspect the latest openings!`,
                ].join("\n");
                await sendTelegramMessage(botToken, chatId, harvestMsg);
              }
              return Response.json({ ok: true, result });
            } catch (err: any) {
              if (botToken) {
                await sendTelegramMessage(botToken, chatId, `❌ Error harvesting newgrad: ${err?.message}`);
              }
              return Response.json({ ok: false, error: err?.message });
            }
          }

          const source = (sub === "hn" || sub === "github") ? sub : "all";

          if (botToken) {
            await sendTelegramMessage(botToken, chatId, `⏳ *Triggering harvest from [${source.toUpperCase()}]...*`);
          }

          try {
            const manager = new PublicSourceManager(env.DB);
            const orchestrator = new PipelineOrchestrator(env.DB);
            const res = await manager.harvestAndGatherAsync(source as any, 15, orchestrator);

            if (botToken) {
              const totalJobs = res.directJobsCount + res.crawledJobsCount;
              const harvestMsg = [
                `🌾 *Public Source Harvest Complete!*`,
                ``,
                `• *Source:* ${source.toUpperCase()}`,
                `• *Companies harvested:* \`${res.companiesHarvested}\``,
                `• *Jobs discovered:* \`${totalJobs}\``,
                `• *Crawl tasks created:* \`${res.taskIds.length}\``,
              ].join("\n");
              await sendTelegramMessage(botToken, chatId, harvestMsg);
            }
            return Response.json({ ok: true, result: res });
          } catch (err: any) {
            if (botToken) {
              await sendTelegramMessage(botToken, chatId, `❌ Harvest error: ${err?.message}`);
            }
            return Response.json({ ok: false, error: err?.message });
          }
        }

        // H. /users - Admin list users & MCP connections
        if (text === "/users" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to view /users.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          const [users, total, admins] = await Promise.all([
            userRepo.list(5),
            userRepo.count(),
            userRepo.count("admin"),
          ]);

          const userRows = users.map((u) => `• ${u.role === "admin" ? "👑" : "👤"} *${u.firstName}* (@${u.username || u.telegramId})`).join("\n");

          const reply = [
            `👥 *USERS & MCP TOKENS*`,
            ``,
            `• *Total users:* \`${total}\``,
            `• *Admins:* \`${admins}\``,
            ``,
            `*5 most recent users:*`,
            userRows || "No users connected yet",
            ``,
            `Manage users in the Web Admin panel: ${CANONICAL_SITE_URL}/admin`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, reply);
          return Response.json({ ok: true });
        }

        // I. /adminlink - Admin magic login link generator
        if (text === "/adminlink" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to access /adminlink.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          // No token in links: tokens in URLs leak via chat history, logs and Referer.
          const msg = [
            `🔑 *Web Admin Control Center*`,
            ``,
            `Open ${CANONICAL_SITE_URL}/admin and sign in with the admin token (the ADMIN_TOKEN Cloudflare secret).`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, msg);
          return Response.json({ ok: true });
        }

        // J. /testalert - Admin test alert notification
        if (text === "/testalert" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }

          if (botToken) {
            await sendTelegramMessage(
              botToken,
              chatId,
              `🔔 *[TEST ALERT] OffRadarJob System Notification*\n` +
              `Telegram Bot notification delivery is operational! Connected for Admin @${from.username || tgId}.`
            );
          }
          return Response.json({ ok: true });
        }

        // K. /mcp - MCP Token helper
        if (text.startsWith("/mcp") && chatId && botToken) {
          const user = await userRepo.findByTelegramId(tgId);
          const reply = user
            ? `🔌 *MCP Endpoint:* \`${CANONICAL_SITE_URL}/mcp\`\n🔑 *Token:* \`${user.apiToken}\``
            : `Please open ${CANONICAL_SITE_URL} and sign in with Telegram to activate your MCP token.`;
          await sendTelegramMessage(botToken, chatId, reply);
          return Response.json({ ok: true });
        }

        // L. /feedbacks - Admin list recent LLM feedbacks
        if (text === "/feedbacks" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to view /feedbacks.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }
          const stats = await feedbackRepo.getStats();
          const listRes = await feedbackRepo.listPaged({ limit: 5 });
          const items = listRes.items;

          const snippet = items.length > 0
            ? items.map((f, i) => {
                const statusIcon = f.status === "actioned" ? "✅" : (f.status === "reviewed" ? "👀" : "🆕");
                const sentimentIcon = f.sentiment === "critical" ? "🚨" : (f.sentiment === "positive" ? "⭐" : "💬");
                const userStr = f.username ? `@${f.username}` : f.userId.slice(-6);
                const shortComment = f.comment.length > 90 ? f.comment.slice(0, 90) + "..." : f.comment;
                return `${i + 1}. ${statusIcon} ${sentimentIcon} *[${f.feedbackType.toUpperCase()}]* (${userStr})\n   📝 "${shortComment}"${f.suggestedAction ? `\n   🎯 *Suggested Action:* ${f.suggestedAction}` : ""}`;
              }).join("\n\n")
            : "No feedback submitted yet.";

          const reply = [
            `💡 *OFFRADARJOB - LLM & USER FEEDBACK*`,
            ``,
            `📊 *Summary:*`,
            `• Total: \`${stats.total}\` | New: \`${stats.newCount}\``,
            `• Critical alerts: \`${stats.criticalCount}\``,
            `• Broken links: \`${stats.brokenLinkCount}\``,
            `• Preference signals: \`${stats.userPrefCount}\``,
            ``,
            `*5 most recent items:*`,
            snippet,
            ``,
            `🌐 Review & triage details in the Web Admin Dashboard.`,
          ].join("\n");

          if (botToken) await sendTelegramMessage(botToken, chatId, reply);
          return Response.json({ ok: true });
        }

        // M. /fixlinks - Admin trigger async broken-links data repair
        if (text === "/fixlinks" && chatId) {
          if (!isAdmin) {
            if (botToken) await sendTelegramMessage(botToken, chatId, "⛔ Admin privileges are required to run /fixlinks.");
            return Response.json({ ok: false, error: "Unauthorized" });
          }
          const repair = await recoverBrokenLinksData(env.DB, (input, init) => fetch(input, init));
          const reply = [
            `🛠️ *OFFRADARJOB - BROKEN LINK RECOVERY COMPLETE*`,
            ``,
            `• *Invalid jobs scanned:* \`${repair.scannedJobs}\``,
            `• *Cloudflare cdn-cgi emails decoded:* \`${repair.decodedEmails}\``,
            `• *Jobs recovered from source:* \`${repair.recoveredJobsFromSource}\` (reopened: \`${repair.reopenedJobs}\`)`,
            `• *Unrecoverable jobs quarantined (non-destructive):* \`${repair.closedInvalidJobs}\``,
            `• *Company contact emails fixed:* \`${repair.fixedCompanies}\` (from homepage: \`${repair.recoveredCompaniesFromSource}\`)`,
            `• *Career pages recovered:* \`${repair.recoveredCareerPages}\` / deactivated (preserved): \`${repair.deactivatedCareerPages}\``,
          ].join("\n");
          if (botToken) await sendTelegramMessage(botToken, chatId, reply);
          return Response.json({ ok: true, repair });
        }

        return Response.json({ ok: true });
      } catch (err: any) {
        return Response.json({ ok: false, error: err?.message }, { status: 500 });
      }
    }

    // 6c. Quick Confirm Session (for 1-click testing or local demo without Telegram app)
    if (path === "/api/auth/telegram/confirm-session" && request.method === "POST") {
      if (env.ENABLE_DEMO_CONFIRM_SESSION !== "true") return new Response("Not Found", { status: 404 });
      try {
        const body = (await request.json()) as Record<string, any>;
        const token = String(body.token || "").trim();
        if (!token) {
          return Response.json({ error: "Missing session token" }, { status: 400 });
        }

        const username = body.username ? String(body.username) : "telegram_user";
        const firstName = body.first_name ? String(body.first_name) : "Telegram User";
        const tgId = String(body.id || `tg_${username}`);

        const now = Date.now();
        const existingUser = await userRepo.findByTelegramId(tgId);
        const apiToken = existingUser?.apiToken || `orp_${crypto.randomUUID().replace(/-/g, "")}`;

        const userRecord: User = {
          id: existingUser?.id || `usr_${tgId}`,
          telegramId: tgId,
          username,
          firstName,
          apiToken,
          createdAt: existingUser?.createdAt || now,
          updatedAt: now,
        };

        await userRepo.upsert(userRecord);

        const authData = {
          status: "authenticated" as const,
          user: userRecord,
          apiToken,
          authenticatedAt: now,
        };

        memoryAuthSessions.set(token, authData);
        try {
          await sessionRepo.markAuthenticated(token, userRecord, apiToken, now);
        } catch (err) {
          console.warn("[Session D1] Failed updating session in confirm-session:", err);
        }
        if (env.CACHE && typeof env.CACHE.put === "function") {
          try {
            await env.CACHE.put(`tg_session:${token}`, JSON.stringify(authData), { expirationTtl: 600 });
          } catch {}
        }

        return Response.json(
          { success: true, user: userRecord, token: apiToken },
          {
            headers: {
              "Set-Cookie": buildUserTokenCookie(apiToken, url, 2592000),
            },
          }
        );
      } catch (err: any) {
        return Response.json({ error: err?.message || "Failed to confirm session" }, { status: 500 });
      }
    }

    // 6d. Telegram Webhook Setup Helper (admin only; registers the webhook secret with Telegram)
    if (path === "/api/telegram/setup-webhook" && request.method !== "POST") {
      return Response.json({ error: "Method Not Allowed" }, { status: 405, headers: { Allow: "POST" } });
    }
    if (path === "/api/telegram/setup-webhook" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const effectiveConfig = await loadEffectiveConfig();
      const botToken = effectiveConfig.telegramBotToken;
      if (!botToken) {
        return Response.json({ error: "TELEGRAM_BOT_TOKEN not configured yet." }, { status: 400 });
      }
      const webhookSecret = (env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
      if (webhookSecret.length < 16) {
        return Response.json({ error: "TELEGRAM_WEBHOOK_SECRET secret is not configured (min 16 chars)." }, { status: 400 });
      }
      const webhookUrl = `${url.origin}/api/telegram/webhook`;
      const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: webhookUrl, secret_token: webhookSecret }),
      });
      const data = await res.json();
      return Response.json({ webhookUrl, result: data });
    }

    // 6e. Legacy Telegram Auth: Login via Telegram WebApp / Widget
    if (path === "/api/auth/telegram" && request.method === "POST") {
      try {
        const parsedBody = await readJsonBody(request);
        if (!parsedBody.ok) return parsedBody.response;
        const body = parsedBody.data;
        const effectiveConfig = await loadEffectiveConfig();
        const botToken = effectiveConfig.telegramBotToken;
        if (!botToken) {
          return Response.json({ error: "Telegram login is not configured" }, { status: 503 });
        }
        if (!body || typeof body.hash !== "string" || !body.hash) {
          return Response.json({ error: "Missing Telegram authentication hash" }, { status: 401 });
        }
        if (!(await verifyTelegramAuth(body, botToken, telegramAuthMaxAge(env)))) {
          return Response.json({ error: "Invalid or expired Telegram authentication" }, { status: 403 });
        }
        const tgId = String(body.id ?? "");
        if (!/^\d{1,20}$/.test(tgId)) {
          return Response.json({ error: "Missing Telegram ID" }, { status: 400 });
        }

        const now = Date.now();
        const existingUser = await userRepo.findByTelegramId(tgId);
        const apiToken = existingUser?.apiToken || `orp_${crypto.randomUUID().replace(/-/g, "")}`;

        const userRecord: User = {
          id: existingUser?.id || `usr_${tgId}`,
          telegramId: tgId,
          username: body.username ? String(body.username) : undefined,
          firstName: String(body.first_name || body.username || "Telegram User"),
          photoUrl: body.photo_url ? String(body.photo_url) : undefined,
          apiToken,
          createdAt: existingUser?.createdAt || now,
          updatedAt: now,
        };

        await userRepo.upsert(userRecord);

        return Response.json(
          { success: true, user: userRecord },
          {
            headers: {
              "Set-Cookie": buildUserTokenCookie(apiToken, url, 2592000),
            },
          }
        );
      } catch (err: any) {
        return Response.json({ error: err?.message || "Telegram authentication failed" }, { status: 500 });
      }
    }

    // 7. Auth: Get Current Authenticated User & MCP Details
    if (path === "/api/user/me" && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized", user: null }, { status: 401 });
      return Response.json({ user });
    }

    // 8. Auth: Logout
    if (path === "/api/auth/logout" && request.method === "POST") {
      return Response.json(
        { success: true },
        {
          headers: {
            "Set-Cookie": buildUserTokenCookie("", url, 0),
          },
        }
      );
    }

    // 9. CV Versions Management API
    if (path === "/api/user/cvs" && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const cvs = await cvRepo.listByUser(user.id);
      return Response.json({ items: cvs });
    }

    if (path === "/api/user/cvs" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const body = (await request.json()) as Record<string, any>;
      const now = Date.now();
      const newCv: CvVersion = {
        id: `cv_${now}_${Math.random().toString(36).slice(2, 7)}`,
        userId: user.id,
        jobId: body.job_id || body.jobId || undefined,
        title: String(body.title || "New CV Version"),
        targetRole: body.target_role || body.targetRole || undefined,
        content: String(body.content || ""),
        skills: Array.isArray(body.skills) ? body.skills : [],
        matchScore: body.match_score !== undefined ? Number(body.match_score) : (body.matchScore !== undefined ? Number(body.matchScore) : undefined),
        tailoredNotes: body.tailored_notes || body.tailoredNotes || undefined,
        createdAt: now,
        updatedAt: now,
      };

      await cvRepo.create(newCv);
      const saved = await cvRepo.getById(newCv.id, user.id);
      return Response.json({ success: true, cv: saved }, { status: 201 });
    }

    // 9a. User CV: Import Document & Parse Tag Cloud
    if (path === "/api/user/cvs/import" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      let fileName = "uploaded-cv.md";
      let fileContent = "";
      let contentType = "text/plain";
      let saveAsVersion = true;
      let versionTitle: string | undefined = undefined;
      let targetRole: string | undefined = undefined;
      let targetGroup: TargetGroup | undefined = undefined;

      const reqContentType = request.headers.get("content-type") || "";
      if (reqContentType.includes("multipart/form-data")) {
        const formData = await request.formData();
        const file = formData.get("file");
        saveAsVersion = formData.get("save_as_version") !== "false";
        versionTitle = (formData.get("version_title") as string) || undefined;
        targetRole = (formData.get("target_role") as string) || undefined;
        targetGroup = ((formData.get("target_group") as string) || undefined) as TargetGroup | undefined;

        if (file && typeof file === "object" && "name" in file) {
          fileName = (file as File).name;
          contentType = (file as File).type || contentType;
          fileContent = await (file as File).text();
        } else if (typeof file === "string") {
          fileContent = file;
        }
      } else {
        const body = (await request.json().catch(() => ({}))) as Record<string, any>;
        fileName = body.file_name || body.fileName || "uploaded-cv.md";
        fileContent = body.file_content || body.fileContent || body.content || "";
        contentType = body.content_type || body.contentType || "text/plain";
        saveAsVersion = body.save_as_version !== false && body.saveAsVersion !== false;
        versionTitle = body.version_title || body.versionTitle || undefined;
        targetRole = body.target_role || body.targetRole || undefined;
        targetGroup = (body.target_group || body.targetGroup) as TargetGroup | undefined;
      }

      if (!fileContent || !fileContent.trim()) {
        return Response.json({ error: "No CV file content received" }, { status: 400 });
      }

      const parsed = cvTagCloudService.parseUploadedDocument(fileName, fileContent, contentType);
      const title = versionTitle || parsed.title;
      const role = targetRole || parsed.targetRole;
      const primaryGroup = targetGroup || parsed.tagCloud.primaryTargetGroup;

      let savedCv: CvVersion | null = null;
      if (saveAsVersion) {
        const now = Date.now();
        const newCvId = `cv_${now}_${Math.random().toString(36).slice(2, 7)}`;
        const cvRecord: CvVersion = {
          id: newCvId,
          userId: user.id,
          title,
          targetRole: role,
          targetGroup: primaryGroup,
          content: parsed.content,
          skills: parsed.skills,
          matchScore: 85,
          tailoredNotes: `Imported from ${fileName}. Primary Archetype: ${TARGET_GROUPS[primaryGroup]?.name || primaryGroup}.`,
          decisionSuggestions: { tagCloud: parsed.tagCloud },
          createdAt: now,
          updatedAt: now,
        };
        await cvRepo.create(cvRecord);
        savedCv = await cvRepo.getById(newCvId, user.id);
      }

      return Response.json({
        success: true,
        cv: savedCv,
        parsed: {
          ...parsed,
          title,
          targetRole: role,
          primaryTargetGroup: primaryGroup,
          totalTags: parsed.tagCloud.totalTags,
        },
      }, { status: 201 });
    }

    // 9b. User CV: Synchronized Tag Cloud Comparison (CV vs. JD / Market)
    if (path === "/api/user/cvs/compare-tags" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;

      let cvContent = body.cv_content || body.cvContent || "";
      let cvId = body.cv_id || body.cvId;

      if (!cvContent && cvId && user) {
        const cv = await cvRepo.getById(cvId, user.id);
        if (cv) cvContent = cv.content;
      }
      if (!cvContent && user) {
        const cvs = await cvRepo.listByUser(user.id);
        if (cvs.length > 0 && cvs[0]) {
          cvContent = cvs[0].content;
          cvId = cvs[0].id;
        }
      }
      if (!cvContent) {
        cvContent = `# Software Engineer\n\n## Skills\nTypeScript, Node.js, Python, PostgreSQL, Docker, React, Cloudflare Workers`;
      }

      let job: Job | undefined = undefined;
      const jobId = body.job_id || body.jobId;
      if (jobId) {
        const found = await jobRepo.getById(jobId);
        if (found) job = found;
      }

      const targetGroup = (body.target_group || body.targetGroup) as TargetGroup | undefined;

      const jobsRes = await jobRepo.listPaged({ page: 1, limit: 80, techOnly: true });
      const report = rerankerService.generateRealtimeReport(jobsRes.items);

      const comparison = cvTagCloudService.compareCvWithJd(cvContent, {
        job,
        targetGroup,
        report,
      });

      return Response.json({
        success: true,
        cvId,
        comparison,
      });
    }

    // 9c. User CV: Get Tag Cloud for Specific Stored CV
    if (path.startsWith("/api/user/cvs/") && path.endsWith("/tag-cloud") && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const cvId = path.replace("/api/user/cvs/", "").replace("/tag-cloud", "").trim();
      const cv = await cvRepo.getById(cvId, user.id);
      if (!cv) return Response.json({ error: "CV not found" }, { status: 404 });

      const tagCloud = cvTagCloudService.analyzeCv(cv.content, { cvId: cv.id, title: cv.title });
      return Response.json({ success: true, cvId: cv.id, tagCloud, analysis: tagCloud });
    }

    if (
      path.startsWith("/api/user/cvs/") &&
      !["/api/user/cvs/tailor", "/api/user/cvs/import", "/api/user/cvs/compare-tags", "/api/user/cvs/optimize-decision"].includes(path) &&
      !path.endsWith("/tag-cloud")
    ) {
      const cvId = path.replace("/api/user/cvs/", "").trim();
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      if (request.method === "GET") {
        const cv = await cvRepo.getById(cvId, user.id);
        if (!cv) return Response.json({ error: "CV not found" }, { status: 404 });
        return Response.json({ success: true, cv });
      }

      if (request.method === "PUT") {
        const body = (await request.json()) as Record<string, any>;
        await cvRepo.update(cvId, user.id, {
          title: body.title !== undefined ? String(body.title) : undefined,
          targetRole: body.target_role !== undefined ? String(body.target_role) : (body.targetRole !== undefined ? String(body.targetRole) : undefined),
          content: body.content !== undefined ? String(body.content) : undefined,
          skills: Array.isArray(body.skills) ? body.skills : undefined,
          matchScore: body.match_score !== undefined ? Number(body.match_score) : (body.matchScore !== undefined ? Number(body.matchScore) : undefined),
          tailoredNotes: body.tailored_notes !== undefined ? String(body.tailored_notes) : (body.tailoredNotes !== undefined ? String(body.tailoredNotes) : undefined),
          jobId: body.job_id !== undefined ? String(body.job_id) : (body.jobId !== undefined ? String(body.jobId) : undefined),
        });
        const updated = await cvRepo.getById(cvId, user.id);
        return Response.json({ success: true, cv: updated });
      }

      if (request.method === "DELETE") {
        const deleted = await cvRepo.delete(cvId, user.id);
        return Response.json({ success: deleted });
      }
    }

    if (path === "/api/user/cvs/tailor" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const body = (await request.json()) as Record<string, any>;
      const jobId = String(body.job_id || body.jobId || "");
      if (!jobId) {
        return Response.json({ error: "Missing jobId" }, { status: 400 });
      }

      const result = await mcpHandler.handleJsonRpc(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "tailor_cv_for_job",
            arguments: {
              job_id: jobId,
              base_cv_id: body.base_cv_id || body.baseCvId,
              custom_cv_content: body.custom_cv_content || body.customCvContent,
            },
          },
        },
        user
      );

      const parsed = JSON.parse(result.result.content[0].text);
      if (parsed.error) {
        return Response.json({ error: parsed.error }, { status: 400 });
      }
      return Response.json({ success: true, analysis: parsed });
    }

    // 9a2. User CV: Optimize via Cloudflare Decision API for Target Groups
    if (path === "/api/user/cvs/optimize-decision" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const targetGroup = (body.target_group || body.targetGroup || "early_stage_startups") as TargetGroup;
      if (!TARGET_GROUPS[targetGroup]) {
        return Response.json({ error: `Invalid targetGroup '${targetGroup}'` }, { status: 400 });
      }

      let baseContent = body.custom_cv_content || body.customCvContent;
      if (!baseContent && (body.base_cv_id || body.baseCvId)) {
        const baseCv = await cvRepo.getById(body.base_cv_id || body.baseCvId, user.id);
        if (baseCv) baseContent = baseCv.content;
      }
      if (!baseContent) {
        const userCvs = await cvRepo.listByUser(user.id);
        if (userCvs.length > 0 && userCvs[0]) {
          baseContent = userCvs[0].content;
        }
      }
      if (!baseContent) {
        baseContent = `# ${user.firstName} - Software Engineer\n\n## Experience\n- Full Stack Software Engineer.\n\n## Skills\nTypeScript, Node.js, Python, PostgreSQL`;
      }

      const jobsRes = await jobRepo.listPaged({ page: 1, limit: 120, techOnly: true });
      const report = rerankerService.generateRealtimeReport(jobsRes.items);
      const decision = await decisionApi.optimizeCvForTargetGroup(baseContent, targetGroup, report);

      let savedCv = null;
      if (body.save_as_version || body.saveAsVersion) {
        const id = `cv_dec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const title = body.version_title || body.versionTitle || `${user.firstName} - ${decision.targetGroupName} CV`;
        const now = Date.now();
        const cvRecord = {
          id,
          userId: user.id,
          title,
          targetRole: decision.targetGroupName,
          targetGroup,
          content: decision.optimizedCvContent,
          skills: decision.topDemandedSkillsInSegment,
          matchScore: decision.projectedMatchScore,
          tailoredNotes: decision.targetGroupStrategy,
          decisionSuggestions: decision,
          createdAt: now,
          updatedAt: now,
        };
        await cvRepo.create(cvRecord);
        savedCv = await cvRepo.getById(id, user.id);
      }

      return Response.json({
        success: true,
        decision,
        savedCv,
      });
    }

    // 9b. User Feedbacks API (View & Submit Feedbacks directly or from extensions)
    if (path === "/api/user/feedbacks" && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const items = await feedbackRepo.listByUser(user.id, 50);
      return Response.json({ success: true, items });
    }

    if (path === "/api/user/feedbacks" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const comment = String(body.comment || "").trim();
      if (!comment) {
        return Response.json({ error: "Missing required 'comment'" }, { status: 400 });
      }

      const id = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();

      const feedbackRecord: LlmFeedback = {
        id,
        userId: user.id,
        feedbackType: body.feedback_type || body.feedbackType || "general_suggestion",
        sentiment: body.sentiment || "neutral",
        rating: body.rating != null ? Number(body.rating) : undefined,
        comment,
        jobId: body.job_id || body.jobId || undefined,
        companyId: body.company_id || body.companyId || undefined,
        contextSummary: body.context_summary || body.contextSummary || undefined,
        suggestedAction: body.suggested_action || body.suggestedAction || undefined,
        metadata: typeof body.metadata === "object" && body.metadata !== null ? body.metadata : { client: "WebDashboard" },
        status: "new",
        createdAt: now,
        updatedAt: now,
      };

      await feedbackRepo.create(feedbackRecord);

      // Notify Telegram admin if critical or broken link
      if (feedbackRecord.sentiment === "critical" || feedbackRecord.feedbackType === "broken_link") {
        const effectiveConfig = await loadEffectiveConfig();
        const alertMsg = [
          `🚨 *OFFRADARJOB - CRITICAL FEEDBACK FROM WEB USER*`,
          `👤 *User:* ${user.firstName} (@${user.username || user.telegramId})`,
          `🏷️ *Type:* \`${feedbackRecord.feedbackType}\` | *Severity:* \`${feedbackRecord.sentiment}\``,
          `📝 *Details:* ${feedbackRecord.comment}`,
          feedbackRecord.suggestedAction ? `🎯 *Suggested Action:* ${feedbackRecord.suggestedAction}` : "",
        ].filter(Boolean).join("\n");
        await notifyTelegramAdmin(env, alertMsg, effectiveConfig);
      }

      return Response.json({ success: true, feedback: feedbackRecord });
    }

    // 9c. Candidate Job Alert Subscription API (Get and Update user subscriptions)
    if (path === "/api/user/subscription" && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const sub = await subscriptionRepo.getByUserId(user.id);
      return Response.json({ success: true, subscription: sub || null });
    }

    if (path === "/api/user/subscription" && request.method === "POST") {
      const user = await getAuthenticatedUser(request, userRepo);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const existing = await subscriptionRepo.getByUserId(user.id);

      const targetRole = body.target_role !== undefined ? body.target_role : (body.targetRole !== undefined ? body.targetRole : undefined);
      const targetRoles = Array.isArray(body.target_roles)
        ? (body.target_roles as string[])
        : (targetRole ? [String(targetRole).trim()] : (existing?.targetRoles ?? []));

      const targetRegion = body.target_region !== undefined ? body.target_region : (body.targetRegion !== undefined ? body.targetRegion : undefined);
      const regions = Array.isArray(body.regions)
        ? (body.regions as string[])
        : (targetRegion ? [String(targetRegion).trim()] : (existing?.regions ?? ["midwest", "remote"]));

      const frequency = body.frequency || existing?.frequency || "daily";
      const isActive = body.is_active !== undefined ? Boolean(body.is_active) : (body.isActive !== undefined ? Boolean(body.isActive) : (existing ? existing.isActive : true));

      const updatedSub = await subscriptionRepo.upsert({
        userId: user.id,
        telegramId: user.telegramId || (existing?.telegramId ?? ""),
        targetRoles,
        regions,
        frequency: frequency as any,
        isActive,
      });

      return Response.json({ success: true, subscription: updatedSub });
    }

    // 10. MCP (Model Context Protocol) Endpoints for AI Agents (Cursor, Claude Desktop, Antigravity)
    if (path === "/.well-known/mcp/server-card.json" && request.method === "GET") {
      return Response.json(mcpHandler.getServerCard(resolvePublicOrigin(url)), {
        headers: {
          "Cache-Control": "public, max-age=300",
          "MCP-Protocol-Version": DEFAULT_MCP_PROTOCOL_VERSION,
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
          Link: buildDiscoveryLinkHeader(),
        },
      });
    }

    if (path === "/mcp" && request.method === "POST") {
      const allowQueryToken = env.MCP_ALLOW_QUERY_TOKEN === "true";
      if (url.searchParams.has("token") && !allowQueryToken) {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: "Unauthorized. Query token authentication is disabled. Send Authorization: Bearer orp_... header.",
            },
          },
          { status: 401, headers: { "MCP-Protocol-Version": DEFAULT_MCP_PROTOCOL_VERSION } }
        );
      }

      const hasExplicitCredentials =
        Boolean(request.headers.get("Authorization") || request.headers.get("x-api-token")) ||
        (allowQueryToken && url.searchParams.has("token"));
      const user = await getAuthenticatedUser(request, userRepo, { allowQueryToken });
      if (hasExplicitCredentials && !user) {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: "Unauthorized. Invalid or expired API token.",
            },
          },
          { status: 401, headers: { "MCP-Protocol-Version": DEFAULT_MCP_PROTOCOL_VERSION } }
        );
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32700,
              message: "Parse error: invalid JSON body",
            },
          },
          {
            status: 400,
            headers: {
              "MCP-Protocol-Version": DEFAULT_MCP_PROTOCOL_VERSION,
              "Cache-Control": "private, no-store",
            },
          }
        );
      }

      const { response, protocolVersion, httpStatus } = await mcpHandler.handleJsonRpcWithMeta(body, user, {
        headerProtocolVersion: request.headers.get("MCP-Protocol-Version"),
      });
      return Response.json(response, {
        status: httpStatus ?? 200,
        headers: {
          "MCP-Protocol-Version": protocolVersion,
          "X-MCP-Auth-Mode": user ? "authenticated" : "anonymous",
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
          "Cache-Control": user ? "private, no-store" : "no-store",
        },
      });
    }

    if (path === "/mcp/sse" && request.method === "GET") {
      const user = await getAuthenticatedUser(request, userRepo, { allowQueryToken: env.MCP_ALLOW_QUERY_TOKEN === "true" });
      if (!user) {
        return new Response("Unauthorized. Send your token as an Authorization: Bearer orp_... header.", { status: 401 });
      }

      // The client keeps sending its Authorization header; the token is never placed in a URL.
      const endpointUrl = `/mcp`;
      return new Response(`event: endpoint\ndata: ${endpointUrl}\n\n`, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
        },
      });
    }

    // 11. Admin API: Stats & Task Metrics
    if (path === "/api/admin/stats" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const [companiesCount, jobsCount, recentLogs, tasksStats, freshness, subscriberStats] = await Promise.all([
        companyRepo.count(),
        jobRepo.count(),
        logRepo.getRecent(30),
        taskRepo.getStats(),
        jobRepo.getFreshnessMetrics(),
        subscriptionRepo.countSubscribers(),
      ]);
      return Response.json(
        {
          companiesCount,
          jobsCount,
          logsCount: recentLogs.length,
          recentLogs,
          tasks: tasksStats,
          subscribers: subscriberStats,
          freshness: {
            ...freshness,
            cronSchedule: "Daily 02:00 UTC (Rotating Seeds + Public Sources) & Weekly Mon 03:00 UTC (Full Re-crawl)",
          },
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // 7. Admin API: List Crawl Tasks
    if (path === "/api/admin/tasks" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const statusParam = url.searchParams.get("status");
      const status = statusParam && statusParam !== "all" ? (statusParam as CrawlTaskStatus) : undefined;
      const limit = parseBoundedInt(url.searchParams.get("limit"), 50, 1, 100);

      const tasks = await taskRepo.list({ status, limit });
      return Response.json(tasks);
    }

    // 8. Admin API: Dispatch Single Crawl Task
    if (path === "/api/admin/tasks/create" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json()) as { url?: string; source?: string };
        if (body.source === "remote_directory") return Response.json({ error: "Reserved directory source" }, { status: 400 });
        if (!body.url) {
          return Response.json({ error: "Missing 'url'" }, { status: 400 });
        }

        const taskId = `task_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        await taskRepo.create({
          id: taskId,
          targetUrl: body.url,
          sourceType: body.source ?? "manual",
          status: "pending",
          jobsFound: 0,
          metadata: {},
          createdAt: Date.now(),
        });

        if (env.DISCOVERY_QUEUE) {
          await env.DISCOVERY_QUEUE.send({
            type: "DISCOVER_SEED",
            traceId: taskId,
            source: body.source ?? "manual",
            sourceUrl: body.url,
            timestamp: Date.now(),
            retryCount: 0,
          });
        } else {
          const orchestrator = new PipelineOrchestrator(env.DB);
          ctx.waitUntil(
            orchestrator.processSeedAsync(body.url, body.source ?? "manual", taskId).catch((err) => {
              console.error("[AdminTask] Background crawl failed:", err);
            })
          );
        }

        return Response.json({ success: true, taskId, status: "dispatched" });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 9. Admin API: Dispatch Batch Crawl Tasks
    if (path === "/api/admin/tasks/batch" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json()) as { urls?: string[]; source?: string };
        if (body.source === "remote_directory") return Response.json({ error: "Reserved directory source" }, { status: 400 });
        if (!body.urls || !Array.isArray(body.urls) || body.urls.length === 0) {
          return Response.json({ error: "Missing or invalid 'urls' array" }, { status: 400 });
        }

        const orchestrator = new PipelineOrchestrator(env.DB);
        const taskIds: string[] = [];

        const urls = body.urls;
        const source = body.source ?? "batch_admin";

        for (const rawUrl of urls) {
          const cleanUrl = rawUrl.trim();
          if (!cleanUrl) continue;
          const taskId = `task_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          taskIds.push(taskId);

          await taskRepo.create({
            id: taskId,
            targetUrl: cleanUrl,
            sourceType: source,
            status: "pending",
            jobsFound: 0,
            metadata: {},
            createdAt: Date.now(),
          });
        }

        ctx.waitUntil(
          (async () => {
            for (let i = 0; i < urls.length; i++) {
              const u = urls[i]?.trim();
              const tId = taskIds[i];
              if (u && tId) {
                await orchestrator.processSeedAsync(u, source, tId).catch((err) => {
                  console.error(`[BatchAdmin] Failed for ${u}:`, err);
                });
              }
            }
          })()
        );

        return Response.json({ success: true, dispatchedCount: taskIds.length, taskIds });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 10. Admin API: Trigger Preset Sweeps
    if (path === "/api/admin/tasks/preset" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json()) as { preset?: string };
        const preset = body.preset ?? "midwest";

        let presetUrls: string[] = [];
        if (preset === "midwest") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "midwest_boutique").map((s) => s.url);
        } else if (preset === "texas_southwest") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "texas_southwest").map((s) => s.url);
        } else if (preset === "east_coast") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "east_coast").map((s) => s.url);
        } else if (preset === "west_coast") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "west_coast").map((s) => s.url);
        } else if (preset === "ai_ml") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "ai_ml").map((s) => s.url);
        } else if (preset === "systems") {
          presetUrls = CURATED_SEEDS.filter((s) => s.category === "systems_infra").map((s) => s.url);
        } else if (preset === "all_us") {
          presetUrls = CURATED_SEEDS.map((s) => s.url);
        } else {
          presetUrls = CURATED_SEEDS.slice(0, 10).map((s) => s.url);
        }

        const orchestrator = new PipelineOrchestrator(env.DB);
        const taskIds: string[] = [];

        for (const u of presetUrls) {
          const taskId = `task_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          taskIds.push(taskId);

          await taskRepo.create({
            id: taskId,
            targetUrl: u,
            sourceType: `${preset}_preset`,
            status: "pending",
            jobsFound: 0,
            metadata: { preset },
            createdAt: Date.now(),
          });
        }

        ctx.waitUntil(
          (async () => {
            for (let i = 0; i < presetUrls.length; i++) {
              const u = presetUrls[i];
              const tId = taskIds[i];
              if (u && tId) {
                await orchestrator.processSeedAsync(u, `${preset}_preset`, tId).catch((err) => {
                  console.error(`[PresetSweep] Failed for ${u}:`, err);
                });
              }
            }
          })()
        );

        return Response.json({ success: true, preset, count: presetUrls.length, taskIds });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 11. Admin API: Bulk Heavy Seeder (Enqueues full curated catalogue into Cloudflare Queues/Runner)
    if (path === "/api/admin/tasks/bulk-seed" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { category?: string; limit?: number };
        let targets = CURATED_SEEDS;
        if (body.category) {
          targets = targets.filter((s) => s.category === body.category);
        }
        if (body.limit && body.limit > 0) {
          targets = targets.slice(0, body.limit);
        }

        const taskIds: string[] = [];
        const orchestrator = new PipelineOrchestrator(env.DB);

        for (const seed of targets) {
          const taskId = `task_bulk_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          taskIds.push(taskId);

          await taskRepo.create({
            id: taskId,
            targetUrl: seed.url,
            sourceType: "bulk_catalogue",
            status: "pending",
            jobsFound: 0,
            metadata: { name: seed.name, region: seed.region, category: seed.category },
            createdAt: Date.now(),
          });

          if (env.DISCOVERY_QUEUE) {
            await env.DISCOVERY_QUEUE.send({
              type: "DISCOVER_SEED",
              traceId: taskId,
              source: "bulk_catalogue",
              sourceUrl: seed.url,
              timestamp: Date.now(),
              retryCount: 0,
            });
          }
        }

        // If no queue binding, process asynchronously in background
        if (!env.DISCOVERY_QUEUE) {
          ctx.waitUntil(
            (async () => {
              for (let i = 0; i < targets.length; i++) {
                const s = targets[i];
                const tId = taskIds[i];
                if (s && tId) {
                  await orchestrator.processSeedAsync(s.url, "bulk_catalogue", tId).catch((err) => {
                    console.error(`[BulkCatalogue] Failed for ${s.url}:`, err);
                  });
                }
              }
            })()
          );
        }

        return Response.json({
          success: true,
          totalEnqueued: taskIds.length,
          seeds: targets.map((t) => t.name),
          message: env.DISCOVERY_QUEUE
            ? "Dispatched to Cloudflare Queues for serverless multi-hour processing"
            : "Dispatched to background runner",
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 11b. Admin API: Massive Simultaneous Bulk Sweep across all tracked companies
    if (path === "/api/admin/tasks/bulk-sweep-all" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 200, 1), 500);

        const allCompanies = await companyRepo.list(limit, undefined, true);
        const orchestrator = new PipelineOrchestrator(env.DB);
        const taskIds: string[] = [];

        for (const comp of allCompanies) {
          const taskId = `task_bulk_all_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          taskIds.push(taskId);

          await taskRepo.create({
            id: taskId,
            targetUrl: comp.websiteUrl,
            sourceType: "bulk_all_companies",
            status: "pending",
            companyId: comp.id,
            jobsFound: 0,
            metadata: { companyName: comp.name, domain: comp.domain },
            createdAt: Date.now(),
          });

          if (env.DISCOVERY_QUEUE) {
            await env.DISCOVERY_QUEUE.send({
              type: "DISCOVER_SEED",
              traceId: taskId,
              source: "seed_list",
              sourceUrl: comp.websiteUrl,
              timestamp: Date.now(),
              retryCount: 0,
            });
          }
        }

        if (!env.DISCOVERY_QUEUE) {
          ctx.waitUntil(
            (async () => {
              for (let i = 0; i < allCompanies.length; i++) {
                const c = allCompanies[i];
                const tId = taskIds[i];
                if (c && tId) {
                  await orchestrator.processSeedAsync(c.websiteUrl, "bulk_all_companies", tId).catch((err) => {
                    console.error(`[BulkAllCompanies] Failed for ${c.websiteUrl}:`, err);
                  });
                }
              }
            })()
          );
        }

        return Response.json({
          success: true,
          totalCompanies: allCompanies.length,
          dispatchedTasks: taskIds.length,
          message: `Dispatched simultaneous sweep across all ${allCompanies.length} tracked companies.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 11c. Admin API: Weekly Continuous Sweep across tracked companies & ATS boards
    if (path === "/api/admin/tasks/weekly-sweep" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 250, 10), 1000);

        const allCompanies = await companyRepo.list(limit, undefined, true);
        const taskIds: string[] = [];

        for (const comp of allCompanies) {
          const taskId = `task_weekly_manual_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          taskIds.push(taskId);

          await taskRepo.create({
            id: taskId,
            targetUrl: comp.websiteUrl,
            sourceType: "weekly_scheduled_manual",
            status: "pending",
            companyId: comp.id,
            jobsFound: 0,
            metadata: { companyName: comp.name, domain: comp.domain },
            createdAt: Date.now(),
          });

          if (env.DISCOVERY_QUEUE) {
            await env.DISCOVERY_QUEUE.send({
              type: "DISCOVER_SEED",
              traceId: taskId,
              source: "weekly_scheduled_manual",
              sourceUrl: comp.websiteUrl,
              timestamp: Date.now(),
              retryCount: 0,
            });
          }
        }

        // Also sweep direct ATS boards (SMB catalogue + tracked 6-provider ATS auto-router) in background
        const smbHarvester = new SmbHarvester();
        ctx.waitUntil(
          (async () => {
            const [smbRes, trackedAtsRes] = await Promise.all([
              smbHarvester.syncWithDatabase(env.DB).catch((err) => {
                console.error("[WeeklySweep] Direct SMB ATS sweep error:", err);
                return { jobsAdded: 0 };
              }),
              harvestTrackedAtsCareerPages(env.DB, { maxTargets: 6 }).catch((err) => {
                console.error("[WeeklySweep] Tracked 6-provider ATS sweep error:", err);
                return { targetsChecked: 0, jobsFetched: 0, jobsImported: 0, byProvider: {} };
              }),
            ]);
            const totalAtsJobs = smbRes.jobsAdded + trackedAtsRes.jobsImported;
            await logRepo.log({
              id: `log_weekly_sweep_${Date.now()}`,
              agentName: "weekly_sweep_orchestrator",
              targetUrl: "cron://weekly-sweep-manual",
              status: "success",
              durationMs: 0,
              message: `Weekly sweep successfully synchronized ${totalAtsJobs} jobs and dispatched ${taskIds.length} company re-crawls.`,
              metadata: {
                dispatched: taskIds.length,
                jobsAdded: totalAtsJobs,
                smbJobsAdded: smbRes.jobsAdded,
                trackedAtsImported: trackedAtsRes.jobsImported,
              },
              createdAt: Date.now(),
            });
          })().catch((err) => {
            console.error("[WeeklySweep] Direct ATS sweep error:", err);
          })
        );

        return Response.json({
          success: true,
          totalCompanies: allCompanies.length,
          dispatchedTasks: taskIds.length,
          atsBoardsCount: SMB_CATALOGUE.length,
          schedule: "0 3 * * 1 (Mondays 03:00 UTC) + Daily 1/7th partition",
          message: `Dispatched weekly sweep across ${allCompanies.length} tracked companies and ${SMB_CATALOGUE.length} direct ATS boards.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 11d. Admin API: Backfill Department Hiring Weights & Primary Departments
    if (path === "/api/admin/companies/backfill-weights" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const result = await companyRepo.backfillAllDepartmentWeights();
        return Response.json({
          success: true,
          message: `Successfully recalculated hiring department weights for ${result.updatedCount} companies.`,
          updatedCount: result.updatedCount,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 11e. Admin API: Weekly Schedule Status
    if (path === "/api/admin/weekly-schedule/status" && request.method === "GET") {
      const now = new Date();
      const currentDay = now.getUTCDay(); // 0=Sunday, 1=Monday
      const daysUntilMonday = (8 - currentDay) % 7 || 7;
      const nextMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday, 3, 0, 0));
      const totalCount = await companyRepo.count();

      return Response.json({
        cronSchedule: "0 3 * * 1 (Every Monday at 03:00 UTC)",
        nextScheduledRunUtc: nextMonday.toISOString(),
        currentDayOfWeek: currentDay,
        trackedCompanies: totalCount,
        rollingPartitionDailyLimit: Math.ceil(totalCount / 7),
        rollingCoverageStrategy: "1/7th partition swept daily (100% refreshed every 7 days) + Monday Full Priority Sweep",
        supportedDirectAtsBoards: SMB_CATALOGUE.length,
      });
    }

    // 12. Admin API: Moderation - Update Job Status
    const jobStatusMatch = path.match(/^\/api\/admin\/jobs\/([^/]+)\/status$/);
    if (jobStatusMatch && request.method === "PATCH") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const jobId = jobStatusMatch[1]!;
      const body = (await request.json()) as { status?: "open" | "closed" };
      if (body.status !== "open" && body.status !== "closed") {
        return Response.json({ error: "Invalid status, must be 'open' or 'closed'" }, { status: 400 });
      }

      await jobRepo.updateStatus(jobId, body.status);
      rulJobAnalyticsCache.invalidate();
      return Response.json({ success: true, id: jobId, status: body.status });
    }

    // 12. Admin API: Moderation - Delete Job
    const jobDeleteMatch = path.match(/^\/api\/admin\/jobs\/([^/]+)$/);
    if (jobDeleteMatch && request.method === "DELETE") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const jobId = jobDeleteMatch[1]!;
      await jobRepo.delete(jobId);
      rulJobAnalyticsCache.invalidate();
      return Response.json({ success: true, id: jobId, deleted: true });
    }

    // 12b. Admin API: Continuous JD Reranker Trigger
    if (path === "/api/admin/rerank" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      rulJobAnalyticsCache.invalidate();
      const jobsRes = await jobRepo.listPaged({ page: 1, limit: 250, techOnly: true });
      const companiesMap = await companyRepo.findByIds(jobsRes.items.map((j) => j.companyId));

      const report = rerankerService.generateRealtimeReport(jobsRes.items, companiesMap);

      if (env.CACHE && typeof env.CACHE.put === "function") {
        await env.CACHE.put("cache_realtime_jd_ranking_report", JSON.stringify(report), { expirationTtl: 600 });
      }

      return Response.json({
        success: true,
        message: "Continuous JD Reranker executed successfully.",
        totalAnalyzed: report.totalJdsAnalyzed,
        topJob: report.topRankedJobs[0]?.job.title || "None",
        trendingSkillsCount: report.trendingSkills.length,
        targetGroupBreakdown: report.targetGroupBreakdown,
      });
    }

    // 13. Admin API: Harvest from Hacker News "Who is Hiring"
    if (path === "/api/admin/harvest/hn" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 20, 1), 50);

        const manager = new PublicSourceManager(env.DB);
        const orchestrator = new PipelineOrchestrator(env.DB);

        ctx.waitUntil(
          manager.harvestAndGatherAsync("hn", limit, orchestrator).catch((err) => {
            console.error("[AdminHarvestHN] Background harvest failed:", err);
          })
        );

        return Response.json({
          success: true,
          source: "hn",
          limit,
          status: "harvest_started",
          message: `Harvesting up to ${limit} companies from Hacker News 'Who is hiring' thread in the background. Check Tasks tab for progress.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 14. Admin API: Harvest from GitHub Open Directories (remoteintech & established-remote)
    if (path === "/api/admin/harvest/github" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 20, 1), 50);

        const manager = new PublicSourceManager(env.DB);
        const orchestrator = new PipelineOrchestrator(env.DB);

        ctx.waitUntil(
          manager.harvestAndGatherAsync("github", limit, orchestrator).catch((err) => {
            console.error("[AdminHarvestGitHub] Background harvest failed:", err);
          })
        );

        return Response.json({
          success: true,
          source: "github",
          limit,
          status: "harvest_started",
          message: `Harvesting up to ${limit} companies from GitHub Open Directories in the background. Check Tasks tab for progress.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 15. Admin API: Harvest from All Public Sources
    if (path === "/api/admin/harvest/all" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 30, 1), 60);

        const manager = new PublicSourceManager(env.DB);
        const orchestrator = new PipelineOrchestrator(env.DB);

        ctx.waitUntil(
          manager.harvestAndGatherAsync("all", limit, orchestrator).catch((err) => {
            console.error("[AdminHarvestAll] Background harvest failed:", err);
          })
        );

        return Response.json({
          success: true,
          source: "all",
          limit,
          status: "harvest_started",
          message: `Harvesting up to ${limit} companies from Hacker News and GitHub Open Directories in the background. Check Tasks tab for progress.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 15b. Admin API: Harvest New Grad Roles (SimplifyJobs & Midwest programs)
    if (path === "/api/admin/harvest/newgrad" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { limit?: number };
        const limit = Math.min(Math.max(body.limit ?? 350, 10), 500);

        const harvester = new NewGradHarvester();
        const result = await harvester.importNewGradRoles(env.DB, limit);

        return Response.json({
          success: true,
          source: "new_grad_positions",
          limit,
          ...result,
          message: `Successfully harvested ${result.importedJobs} New Grad positions (${result.midwestJobs} Midwest US roles).`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 15e. Admin API: Weekly Off-Radar Community Digest (Issue #38)
    if (path === "/api/admin/community/weekly-digest" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const rawDays = Number(url.searchParams.get("days") ?? "7");
      const rawLimit = Number(url.searchParams.get("limit") ?? "10");
      const days = clampDigestDays(Number.isFinite(rawDays) ? rawDays : 7);
      const limit = clampDigestLimit(Number.isFinite(rawLimit) ? rawLimit : 10);
      const nowMs = Date.now();
      const jobsRes = await jobRepo.listPaged({ page: 1, limit: 250, techOnly: true });
      const companiesMap = await companyRepo.findByIds(jobsRes.items.map((j) => j.companyId));
      const reranker = new JdRerankerService();
      const report = reranker.generateRealtimeReport(jobsRes.items, companiesMap, nowMs);
      const allLists = buildAllCuratedLists({
        jobs: jobsRes.items,
        companies: Array.from(companiesMap.values()),
        nowMs,
      });
      const curatedListCounts: Record<string, number> = {};
      for (const summary of allLists.summaries) {
        curatedListCounts[summary.slug] = summary.count;
      }
      const digest = await buildWeeklyDigest({
        jobs: jobsRes.items,
        companiesMap,
        days,
        limit,
        nowMs,
        curatedListCounts,
        analytics: report.analytics,
        baseUrl: resolvePublicOrigin(url),
      });
      return Response.json(digest, {
        headers: {
          "Cache-Control": "private, no-store",
          "X-Analytics-Engine": RUL_SQLITE_ENGINE_HEADER,
        },
      });
    }

    // 15e-2. Admin API: Direct Job Channel -> D1 Sync (Bounded, dryRun default true)
    if (path.startsWith("/api/admin/channels/") && path.endsWith("/sync") && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const m = path.match(/^\/api\/admin\/channels\/([^/]+)\/sync$/);
      const channelId = m?.[1] ? decodeURIComponent(m[1]) : "";
      const parsedBody = await readJsonBody<{
        board?: string;
        limit?: number;
        search?: string;
        dryRun?: boolean;
      }>(request);
      if (!parsedBody.ok) return parsedBody.response;
      const body = parsedBody.data;
      const res = await syncJobChannelToDb({
        db: env.DB,
        channelId,
        board: typeof body.board === "string" ? body.board : undefined,
        limit: typeof body.limit === "number" ? body.limit : undefined,
        search: typeof body.search === "string" ? body.search : undefined,
        dryRun: body.dryRun !== false,
      });
      const status =
        res.read.status === "OK"
          ? 200
          : res.read.status === "INVALID_BOARD"
            ? 400
            : res.read.status === "NOT_FOUND"
              ? 404
              : res.read.status === "RATE_LIMITED"
                ? 429
                : 502;
      return Response.json(res, { status });
    }

    // 15e-3. Admin API: Official LinkedIn REST Publisher (fail-closed, dryRun default true)
    if (path === "/api/admin/linkedin/status" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      return Response.json(
        getLinkedInPublisherStatus({
          accessToken: env.LINKEDIN_ACCESS_TOKEN,
          authorUrn: env.LINKEDIN_AUTHOR_URN,
          publishEnabled: env.LINKEDIN_PUBLISH_ENABLED === "true",
          apiVersion: env.LINKEDIN_API_VERSION,
        })
      );
    }

    if (path === "/api/admin/linkedin/publish" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const parsedBody = await readJsonBody<{
        text?: string;
        cohort?: string;
        dryRun?: boolean;
        confirmPublish?: boolean;
        verifyUrlsLive?: boolean;
      }>(request);
      if (!parsedBody.ok) return parsedBody.response;
      const body = parsedBody.data;
      let text = typeof body.text === "string" ? body.text : "";
      if (!text && typeof body.cohort === "string") {
        const validCohort =
          body.cohort === "worldwide-remote" ||
          body.cohort === "midwest-gems" ||
          body.cohort === "new-grad-off-radar"
            ? (body.cohort as LinkedInCohort)
            : null;
        if (!validCohort) {
          return Response.json({ error: "Invalid LinkedIn cohort" }, { status: 400 });
        }
        const jobsRes = await jobRepo.listPaged({ page: 1, limit: 300, techOnly: true });
        text = buildLinkedInCohortPreview({ jobs: jobsRes.items, cohort: validCohort }).text;
      }
      const result = await publishLinkedInPost({
        text,
        config: {
          accessToken: env.LINKEDIN_ACCESS_TOKEN,
          authorUrn: env.LINKEDIN_AUTHOR_URN,
          publishEnabled: env.LINKEDIN_PUBLISH_ENABLED === "true",
          apiVersion: env.LINKEDIN_API_VERSION,
        },
        dryRun: body.dryRun !== false,
        confirmPublish: body.confirmPublish === true,
        verifyUrlsLive: body.verifyUrlsLive === true,
        kv: env.CACHE,
      });
      const httpStatus =
        result.status === "DRY_RUN_READY" || result.status === "PUBLISHED"
          ? 200
          : result.status === "VALIDATION_FAILED" || result.status === "LIVE_URL_FAILED"
            ? 400
            : result.status === "DUPLICATE_SKIPPED"
              ? 409
              : result.status === "NOT_CONFIGURED" || result.status === "CONFIRMATION_REQUIRED"
                ? 412
                : 502;
      return Response.json(result, { status: httpStatus });
    }

    // 15e-4. Admin API: Direct AI Kit Studio MCP Bridge (fail-closed, SSRF-safe, dryRun default true for writes)
    if (path === "/api/admin/studio-mcp/status" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      return Response.json(getStudioMcpStatus(buildStudioMcpConfig(env)), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (path === "/api/admin/studio-mcp/discover" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const parsedBody = await readJsonBody<{
        query?: string;
        limit?: number;
        dryRun?: boolean;
      }>(request);
      if (!parsedBody.ok) return parsedBody.response;
      const body = parsedBody.data;
      const query = typeof body.query === "string" ? body.query.trim() : "";
      const limit =
        typeof body.limit === "number" && Number.isFinite(body.limit)
          ? Math.min(Math.max(1, Math.trunc(body.limit)), 25)
          : undefined;
      const result = await callStudioMcp({
        config: buildStudioMcpConfig(env),
        method: "tools/call",
        toolName: query ? "studio_search" : "studio_get_started",
        toolArguments: query
          ? limit !== undefined
            ? { query, limit }
            : { query }
          : {},
        dryRun: body.dryRun === true,
      });
      const httpStatus =
        result.status === "OK" || result.status === "DRY_RUN_READY"
          ? 200
          : result.status === "VALIDATION_FAILED"
            ? 400
            : result.status === "NOT_CONFIGURED" || result.status === "CONFIRMATION_REQUIRED"
              ? 412
              : 502;
      return Response.json(result, {
        status: httpStatus,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (path === "/api/admin/studio-mcp/call" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const parsedBody = await readJsonBody<{
        method?: "tools/list" | "tools/call";
        toolName?: string;
        arguments?: Record<string, unknown>;
        dryRun?: boolean;
        confirmWrite?: boolean;
      }>(request);
      if (!parsedBody.ok) return parsedBody.response;
      const body = parsedBody.data;
      const method = body.method ?? "tools/call";
      if (method !== "tools/list" && method !== "tools/call") {
        return Response.json({ error: "Invalid method; allowed: tools/list, tools/call" }, { status: 400 });
      }
      if (method === "tools/call" && (typeof body.toolName !== "string" || !body.toolName.trim())) {
        return Response.json({ error: "Missing 'toolName' for tools/call" }, { status: 400 });
      }
      const result = await callStudioMcp({
        config: buildStudioMcpConfig(env),
        method,
        toolName: body.toolName,
        toolArguments: body.arguments,
        dryRun: body.dryRun !== false,
        confirmWrite: body.confirmWrite === true,
      });
      const httpStatus =
        result.status === "OK" || result.status === "DRY_RUN_READY"
          ? 200
          : result.status === "VALIDATION_FAILED"
            ? 400
            : result.status === "NOT_CONFIGURED" || result.status === "CONFIRMATION_REQUIRED"
              ? 412
              : 502;
      return Response.json(result, {
        status: httpStatus,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (path === "/api/admin/studio-mcp/checkpoint" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const parsedBody = await readJsonBody<{
        knowledgeBaseId?: number;
        name?: string;
        content?: string;
        dryRun?: boolean;
        confirmWrite?: boolean;
      }>(request);
      if (!parsedBody.ok) return parsedBody.response;
      const body = parsedBody.data;
      const result = await pushCheckpointToStudioMcp({
        config: buildStudioMcpConfig(env),
        knowledgeBaseId: body.knowledgeBaseId,
        name: typeof body.name === "string" ? body.name : "",
        content: typeof body.content === "string" ? body.content : "",
        dryRun: body.dryRun !== false,
        confirmWrite: body.confirmWrite === true,
      });
      const httpStatus =
        result.status === "OK" || result.status === "DRY_RUN_READY"
          ? 200
          : result.status === "VALIDATION_FAILED"
            ? 400
            : result.status === "NOT_CONFIGURED" || result.status === "CONFIRMATION_REQUIRED"
              ? 412
              : 502;
      return Response.json(result, {
        status: httpStatus,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (path === "/api/admin/sync/public-data" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const body = (await request.json().catch(() => null)) as {
        companies?: unknown;
        jobs?: unknown;
        dryRun?: unknown;
        statementBudgetLimit?: unknown;
      } | null;
      if (!body || typeof body !== "object") {
        return Response.json({ error: "Invalid JSON body" }, { status: 400 });
      }
      const rawCompanies = Array.isArray(body.companies) ? body.companies : [];
      const rawJobs = Array.isArray(body.jobs) ? body.jobs : [];
      if (rawCompanies.length > MAX_INGEST_BATCH_SIZE || rawJobs.length > MAX_INGEST_BATCH_SIZE) {
        return Response.json(
          { error: `Batch exceeds MAX_INGEST_BATCH_SIZE (${MAX_INGEST_BATCH_SIZE})` },
          { status: 400 }
        );
      }
      const dryRun = body.dryRun === true;
      const statementBudgetLimit =
        typeof body.statementBudgetLimit === "number" && Number.isFinite(body.statementBudgetLimit)
          ? body.statementBudgetLimit
          : DEFAULT_STATEMENT_BUDGET;

      const ingestInput = {
        db: env.DB,
        companies: rawCompanies as PublicCompanyRecord[],
        jobs: rawJobs as PublicJobRecord[],
        dryRun,
        statementBudgetLimit,
      };

      if (dryRun) {
        const result = await ingestPublicDataRecords(ingestInput);
        return Response.json({ success: true, result }, { status: 200 });
      }

      ctx.waitUntil(
        (async () => {
          const result = await ingestPublicDataRecords(ingestInput);
          rulJobAnalyticsCache.invalidate();
          await logRepo.log({
            id: `log_sync_pubdata_${Date.now()}`,
            agentName: "PublicDataIngestor",
            targetUrl: "github:AIKitLLC/OffRadarJob/data/published",
            status: "success",
            message: `Synced public data: ${result.companiesUpserted} companies, ${result.jobsUpserted} jobs (${result.rejected.length} rejected, ${result.statementsUsed} statements).`,
            durationMs: result.durationMs,
            createdAt: Date.now(),
          });
        })().catch((err) => {
          console.error("[AdminSyncPublicData] Background public-data ingest failed:", err);
        })
      );

      return Response.json(
        {
          success: true,
          status: "accepted",
          companiesReceived: rawCompanies.length,
          jobsReceived: rawJobs.length,
          statementBudgetLimit,
        },
        { status: 202 }
      );
    }

    // 15d. Admin API: Harvest All-Type Remote & Free Feeds (Remotive, Arbeitnow, Jobicy, Himalayas, Employer JSON-LD) — True Async 202
    if (path === "/api/admin/harvest/remote" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const rawBody: unknown = await request.json().catch(() => ({}));
      const body: Record<string, unknown> =
        rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
      const rawLimit =
        typeof body["limit"] === "number" && Number.isFinite(body["limit"]) ? body["limit"] : 40;
      const limit = Math.min(Math.max(Math.round(rawLimit), 5), 100);
      const explicitEmployerUrls = Array.isArray(body["employerUrls"])
        ? body["employerUrls"]
            .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
            .slice(0, MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS)
        : undefined;
      const harvester = new RemoteFeedsHarvester();

      ctx.waitUntil(
        (async () => {
          try {
            const jobs = await harvester.harvestAll(limit);
            await harvester.ingestIntoDatabase(env.DB, jobs);
          } catch (remoteErr) {
            console.error("[AdminHarvestRemote] Remotive/Arbeitnow feed harvest failed:", remoteErr);
          }

          try {
            const employers = await selectRotatingEmployerSitemapTargets(env.DB, {
              maxEmployers: DEFAULT_SCHEDULED_EMPLOYER_JSONLD_TARGETS,
              explicitEmployerUrls,
            });
            await harvestAndPersistFreeFeeds(env.DB, {
              limitPerFeed: Math.min(limit, 50),
              employers,
            });
          } catch (freeFeedsErr) {
            console.error("[AdminHarvestRemote] Jobicy/Himalayas/JSON-LD harvest failed:", freeFeedsErr);
          }

          rulJobAnalyticsCache.invalidate();
        })().catch((err) => {
          console.error("[AdminHarvestRemote] Background remote feed harvest failed:", err);
        })
      );

      return Response.json(
        {
          success: true,
          source: "remote_feeds",
          limitPerFeed: limit,
          channels: ["remotive", "arbeitnow", "jobicy", "himalayas", "employer_jsonld"],
          status: "accepted",
          message: `Dispatched background harvest for up to ${limit} remote roles per feed (Remotive, Arbeitnow, Jobicy, Himalayas & Employer JSON-LD).`,
        },
        { status: 202 }
      );
    }

    // 15d-2. Admin API: Harvest Free Public Feeds (Channels #4 Jobicy, #5 Himalayas, #6 Employer Sitemap/JSON-LD) — True Async 202
    if (path === "/api/admin/harvest/free-feeds" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const rawBody: unknown = await request.json().catch(() => ({}));
      const body: Record<string, unknown> =
        rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
      const rawLimit =
        typeof body["limit"] === "number" && Number.isFinite(body["limit"]) ? body["limit"] : 40;
      const limitPerFeed = Math.min(Math.max(Math.round(rawLimit), 5), 50);
      const explicitEmployerUrls = Array.isArray(body["employerUrls"])
        ? body["employerUrls"]
            .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
            .slice(0, MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS)
        : undefined;

      ctx.waitUntil(
        (async () => {
          const employers = await selectRotatingEmployerSitemapTargets(env.DB, {
            maxEmployers: MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS,
            explicitEmployerUrls,
          });
          await harvestAndPersistFreeFeeds(env.DB, {
            limitPerFeed,
            employers,
          });
          rulJobAnalyticsCache.invalidate();
        })().catch((err) => {
          console.error("[AdminHarvestFreeFeeds] Background free-feeds harvest failed:", err);
        })
      );

      return Response.json(
        {
          success: true,
          source: "free_feeds",
          limitPerFeed,
          channels: ["jobicy", "himalayas", "employer_jsonld"],
          status: "accepted",
          message: `Dispatched background harvest for Jobicy, Himalayas, and up to ${MAX_SCHEDULED_EMPLOYER_JSONLD_TARGETS} first-party employer sitemap/JSON-LD targets.`,
        },
        { status: 202 }
      );
    }

    // 15d-3. Admin API: Harvest 6-Provider Direct ATS Auto-Router (Channels #1-#3 + Ashby/Greenhouse/Lever) — True Async 202
    if (path === "/api/admin/harvest/ats" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const rawBody: unknown = await request.json().catch(() => ({}));
      const body: Record<string, unknown> =
        rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
      const rawLimit =
        typeof body["limit"] === "number" && Number.isFinite(body["limit"])
          ? body["limit"]
          : DEFAULT_SCHEDULED_TRACKED_ATS_TARGETS;
      const maxTargets = Math.min(
        Math.max(Math.round(rawLimit), 1),
        MAX_SCHEDULED_TRACKED_ATS_TARGETS
      );
      const explicitTargets: ExplicitAtsHarvestTarget[] | undefined = Array.isArray(
        body["careersUrls"]
      )
        ? body["careersUrls"]
            .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
            .slice(0, MAX_SCHEDULED_TRACKED_ATS_TARGETS)
            .map((careersUrl) => ({ careersUrl: careersUrl.trim() }))
        : undefined;

      ctx.waitUntil(
        (async () => {
          await harvestTrackedAtsCareerPages(env.DB, {
            maxTargets,
            explicitTargets,
          });
          rulJobAnalyticsCache.invalidate();
        })().catch((err) => {
          console.error("[AdminHarvestAts] Background 6-provider ATS harvest failed:", err);
        })
      );

      return Response.json(
        {
          success: true,
          source: "ats_auto_router",
          maxTargets,
          providers: [
            "ashby",
            "greenhouse",
            "lever",
            "smartrecruiters",
            "recruitee",
            "workable",
          ],
          status: "accepted",
          message: `Dispatched background 6-provider ATS harvest across up to ${maxTargets} boards.`,
        },
        { status: 202 }
      );
    }

    // 15c. Admin API: Harvest Cross-Industry US SMBs
    if (path === "/api/admin/harvest/smb" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as { targetsCount?: number };
        const count = Math.min(Math.max(body.targetsCount ?? SMB_CATALOGUE.length, 1), SMB_CATALOGUE.length);
        const selectedTargets = SMB_CATALOGUE.slice(0, count);

        const smbHarvester = new SmbHarvester();
        ctx.waitUntil(
          smbHarvester.syncWithDatabase(env.DB, selectedTargets).then(async (res) => {
            await logRepo.log({
              id: `log_admin_smb_${Date.now()}`,
              agentName: "admin_smb_gatherer",
              targetUrl: "admin://harvest-smb",
              status: "success",
              durationMs: 0,
              message: `Admin triggered SMB harvest synchronized ${res.jobsAdded} positions across ${selectedTargets.length} US companies.`,
              metadata: { targetsCount: selectedTargets.length, jobsAdded: res.jobsAdded },
              createdAt: Date.now(),
            });
          }).catch((err) => {
            console.error("[AdminHarvestSmb] Background harvest failed:", err);
          })
        );

        return Response.json({
          success: true,
          source: "smb_cross_industry",
          targetsCount: selectedTargets.length,
          status: "harvest_started",
          message: `Dispatched scheduled gather for ${selectedTargets.length} US SMBs across 9 industries in background.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 15a. Admin API: Telegram Bot Status & Config
    if (path === "/api/admin/telegram/status" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const effectiveConfig = await loadEffectiveConfig();
      const [totalUsers, totalAdmins] = await Promise.all([
        userRepo.count(),
        userRepo.count("admin"),
      ]);
      const configuredAdminIds = [...parseTelegramAdminIds(effectiveConfig.telegramAdminIds)];
      const configuredAdmins = configuredAdminIds;

      return Response.json({
        botUsername: effectiveConfig.telegramBotUsername || "OffRadarJobBot",
        hasBotToken: !!effectiveConfig.telegramBotToken,
        configuredAdmins,
        configuredAdminIds,
        adminChatId: effectiveConfig.telegramAdminChatId || null,
        totalUsers,
        totalAdmins,
      });
    }

    // 15a2. Admin API: Full Telegram & System Config (Masked Sensitive Data)
    if (path === "/api/admin/telegram/config" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const effectiveConfig = await loadEffectiveConfig();
      const token = effectiveConfig.telegramBotToken;
      const maskedToken = token
        ? (token.length > 10 ? `${token.slice(0, 6)}...${token.slice(-4)}` : "******")
        : "";
      const adminToken = effectiveConfig.adminToken;
      const maskedAdminToken = adminToken
        ? (adminToken.length > 6 ? `${adminToken.slice(0, 4)}...${adminToken.slice(-3)}` : "******")
        : "";

      return Response.json({
        hasBotToken: !!token,
        botTokenMasked: maskedToken,
        botUsername: effectiveConfig.telegramBotUsername || "OffRadarJobBot",
        adminUsernames: "",
        adminIds: effectiveConfig.telegramAdminIds || "",
        adminChatId: effectiveConfig.telegramAdminChatId || "",
        adminTokenMasked: maskedAdminToken,
      });
    }

    // 15a3. Admin API: Save Telegram & System Config to D1
    if (path === "/api/admin/telegram/config" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const body = (await request.json().catch(() => ({}))) as {
        botToken?: string;
        botUsername?: string;
        adminUsernames?: string;
        adminIds?: string;
        adminChatId?: string;
        adminToken?: string;
      };

      const toSave: Record<string, string> = {};
      if (body.botToken !== undefined) {
        const trimmed = body.botToken.trim();
        if (trimmed && !trimmed.includes("...")) {
          toSave["telegram_bot_token"] = trimmed;
        }
      }
      if (body.botUsername !== undefined) {
        toSave["telegram_bot_username"] = body.botUsername.trim().replace(/^@/, "");
      }
      // Admin usernames/IDs are not stored in D1: bot admins come only from the TELEGRAM_ADMIN_IDS secret/var.
      if (body.adminChatId !== undefined) {
        toSave["telegram_admin_chat_id"] = body.adminChatId.trim();
      }
      // body.adminToken is ignored: the admin token is only the ADMIN_TOKEN Cloudflare secret.

      if (Object.keys(toSave).length > 0) {
        await settingsRepo.setMany(toSave);
        if (env.CACHE && typeof env.CACHE.delete === "function") {
          await env.CACHE.delete("sys:settings:v1").catch(() => {});
        }
      }

      return Response.json({
        success: true,
        message: "Telegram configuration saved successfully to D1 database.",
        updatedKeys: Object.keys(toSave),
      });
    }

    // 15a4. Admin API: Telegram Webhook Live Status & Diagnostic
    if (path === "/api/telegram/webhook-info" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const effectiveConfig = await loadEffectiveConfig();
      const botToken = effectiveConfig.telegramBotToken;
      if (!botToken) {
        return Response.json({ ok: false, error: "Bot token not configured yet" }, { status: 400 });
      }
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`);
        const tgData = await tgRes.json();
        return Response.json(tgData);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ ok: false, error: msg || "Failed to contact Telegram API" }, { status: 500 });
      }
    }

    // 15b. Admin API: List Users & MCP Tokens
    if (path === "/api/admin/users" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const role = url.searchParams.get("role") || undefined;
      const limit = parseBoundedInt(url.searchParams.get("limit"), 50, 1, 100);
      const users = await userRepo.list(limit, role);
      // Never return raw api_token values: expose only a short, non-usable hint.
      return Response.json({ users: users.map(maskUserApiToken) });
    }

    // 15c. Admin API: Update User Role (Grant / Revoke Admin)
    const userRoleMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
    if (userRoleMatch && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const userId = decodeURIComponent(userRoleMatch[1]!);
      const body = (await request.json().catch(() => ({}))) as { role?: string };
      const newRole = body.role === "admin" ? "admin" : "user";
      await userRepo.setRole(userId, newRole);
      return Response.json({ success: true, userId, role: newRole });
    }

    // 15d. Admin API: Send Test Alert via Telegram Bot
    if (path === "/api/admin/telegram/test-notify" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const effectiveConfig = await loadEffectiveConfig();
      const botToken = effectiveConfig.telegramBotToken;
      if (!botToken) {
        return Response.json({ error: "TELEGRAM_BOT_TOKEN not configured yet. Please configure it in the Telegram Bot tab." }, { status: 400 });
      }
      const body = (await request.json().catch(() => ({}))) as { message?: string; chatId?: string };
      const alertMsg = body.message || "🔔 *[OffRadarJob Alert]* Test notification from Admin Control Center!";
      const targetChatId = body.chatId || effectiveConfig.telegramAdminChatId;

      if (targetChatId) {
        const ok = await sendTelegramMessage(botToken, targetChatId, alertMsg);
        return Response.json({ success: ok, targetChatId });
      } else {
        await notifyTelegramAdmin(env, alertMsg, effectiveConfig);
        return Response.json({ success: true, broadcast: true });
      }
    }

    // 15e. Admin API: LLM Feedbacks Moderation & Analysis
    if (path === "/api/admin/feedbacks" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const page = parseBoundedInt(url.searchParams.get("page"), 1, 1, 10_000);
      const limit = parseBoundedInt(url.searchParams.get("limit"), 20, 1, 100);
      const type = url.searchParams.get("type") || undefined;
      const sentiment = url.searchParams.get("sentiment") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const search = url.searchParams.get("search") || undefined;

      const [feedbacksData, stats] = await Promise.all([
        feedbackRepo.listPaged({ page, limit, type, sentiment, status, search }),
        feedbackRepo.getStats(),
      ]);

      return Response.json({
        success: true,
        ...feedbacksData,
        stats,
      });
    }

    if (path === "/api/admin/feedbacks/status" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const body = (await request.json().catch(() => ({}))) as { id?: string; status?: FeedbackStatus };
      if (!body.id || !body.status) {
        return Response.json({ error: "Missing 'id' or 'status'" }, { status: 400 });
      }
      const ok = await feedbackRepo.updateStatus(body.id, body.status);
      return Response.json({ success: ok, id: body.id, status: body.status });
    }

    if ((path === "/api/admin/feedbacks/delete" && request.method === "POST") || (path === "/api/admin/feedbacks" && request.method === "DELETE")) {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      let id = url.searchParams.get("id");
      if (!id) {
        const body = (await request.json().catch(() => ({}))) as { id?: string };
        id = body.id || null;
      }
      if (!id) {
        return Response.json({ error: "Missing 'id'" }, { status: 400 });
      }
      const ok = await feedbackRepo.delete(id);
      return Response.json({ success: ok, id });
    }

    // 15f. Admin API: Async Data Repair & Broken Links Sanitizer
    if (path === "/api/admin/links/repair" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const rawBody: unknown = await request.json().catch(() => ({}));
        const body: Record<string, unknown> =
          rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
            ? (rawBody as Record<string, unknown>)
            : {};
        const batchSize =
          typeof body.batchSize === "number" && Number.isFinite(body.batchSize)
            ? Math.min(Math.max(Math.trunc(body.batchSize), 10), 2000)
            : 500;
        const runAsync = typeof body.async === "boolean" ? body.async : false;
        const runLiveCheck = body.runLiveCheck === true;
        const now = Date.now();

        const executeRepair = async () => {
          const started = Date.now();
          const repair = await recoverBrokenLinksData(env.DB, (input, init) => fetch(input, init), { batchSize, now, maxFetches: 20 });
          const liveCheck = runLiveCheck
            ? await runLinkCheckBatch(env.DB, (input, init) => fetch(input, init), {
                batchSize: 20,
                maxSubrequests: 40,
                now,
              })
            : null;
          await logRepo.log({
            id: `log_links_repair_${now}`,
            agentName: "link_data_repair",
            targetUrl: "admin://links-repair",
            status: "success",
            durationMs: Date.now() - started,
            message: `Recovered broken links: ${repair.decodedEmails} emails decoded, ${repair.recoveredJobsFromSource} jobs recovered from source (${repair.reopenedJobs} reopened), ${repair.closedInvalidJobs} invalid jobs quarantined, ${repair.fixedCompanies} companies recovered, ${repair.recoveredCareerPages} career pages rediscovered, ${repair.deactivatedCareerPages} career pages deactivated (retained).`,
            metadata: { repair, liveCheck },
            createdAt: Date.now(),
          });
          return { repair, liveCheck };
        };

        if (runAsync) {
          ctx.waitUntil(
            executeRepair().catch((err) => {
              console.error("[AdminLinksRepair] Background recovery failed:", err);
            })
          );
          return Response.json(
            {
              success: true,
              status: "accepted",
              message: "Broken-link recovery started in the background. Results are written to the crawl log (agent: link_data_repair) when it completes.",
            },
            { status: 202 }
          );
        }

        const result = await executeRepair();
        return Response.json({
          success: true,
          status: "completed",
          ...result,
          message: `Data recovery completed: ${result.repair.decodedEmails} obfuscated emails decoded, ${result.repair.recoveredJobsFromSource} jobs recovered from source, ${result.repair.closedInvalidJobs} invalid links quarantined (retained), ${result.repair.recoveredCareerPages} career pages rediscovered.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 15g. Admin API: hide repeat copies (soft status, reversible). No delete.
    if (path === "/api/admin/quality/dedup" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const report = await applyPostingDedup(env.DB);
        return Response.json({ success: true, report });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    if (path === "/api/admin/quality/link-status" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const report = await backfillExplicitLinkStatus(env.DB);
        return Response.json({
          success: true,
          report,
          cadence: "url and form jobs are rechecked at least every 14 days by the existing link-check cron",
          perHostLimit: 4,
          hideRule: "two consecutive dead results at least 24 hours apart",
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    if (path === "/api/admin/quality/scores" && request.method === "GET") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const jobId = url.searchParams.get("jobId") ?? undefined;
        const report = await readShadowScoreSummary(env.DB, jobId);
        return Response.json({ success: true, report }, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    if (path === "/api/admin/quality/snapshots" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const report = await captureScoreSnapshots(env.DB);
        return Response.json({ success: true, report });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    if (path === "/api/admin/quality/apply-targets" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const report = await applyApplyTargetFix(env.DB);
        return Response.json({ success: true, report });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    if (path === "/api/admin/quality/non-job" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const report = await applyNonJobFilter(env.DB);
        return Response.json({ success: true, report });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    // 16. API: Trigger Ingest / Crawl Seed (Public)
    if (path === "/api/crawl/seed" && request.method === "POST") {
      if (!(await isAuthorized(request, url, env))) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body = (await request.json()) as { url?: string; source?: string };
        if (!body.url) {
          return Response.json({ error: "Missing 'url' in request body" }, { status: 400 });
        }

        const traceId = `tr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const seedMsg: DiscoveryMessage = {
          type: "DISCOVER_SEED",
          traceId,
          source: "manual",
          sourceUrl: body.url,
          timestamp: Date.now(),
          retryCount: 0,
        };

        if (env.DISCOVERY_QUEUE) {
          await env.DISCOVERY_QUEUE.send(seedMsg);
          return Response.json({
            status: "queued",
            traceId,
            message: "Dispatched to Cloudflare Queue: discovery-queue",
          });
        } else {
          const orchestrator = new PipelineOrchestrator(env.DB);
          ctx.waitUntil(
            orchestrator.processSeedAsync(body.url, "manual").catch((err) => {
              console.error("[API] Background crawl failed:", err);
            })
          );
          return Response.json({
            status: "processing_async",
            traceId,
            message: "Dispatched to async background runner",
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return Response.json({ error: msg }, { status: 500 });
      }
    }

    const matchResponse = await handleCandidateMatchRoutes({
      request,
      path,
      db: env.DB,
      ai: env.AI,
      getUser: () => getAuthenticatedUser(request, userRepo),
      authorizeAdmin: () => isAuthorized(request, url, env),
      logRepo,
      listJobs: () => jobRepo.list({ limit: 80, techOnly: true, includeRawContent: true }),
      consumeMatchScan: (userId) => consumeUserMatchScan(env, userId),
    });
    if (matchResponse) return matchResponse;

    return new Response("Not Found", { status: 404 });
  },

  /**
   * Cloudflare Queue Consumer Handler
   */
  async queue(
    batch: {
      queue: string;
      messages: Array<{
        id: string;
        body: unknown;
        ack(): void;
        retry(): void;
      }>;
    },
    env: Env
  ): Promise<void> {
    const regularOrchestrator = new PipelineOrchestrator(env.DB);
    const directoryBudget = statementBudget(env.DB, 500);
    const directoryOrchestrator = new PipelineOrchestrator(directoryBudget.db);
    let directoryMessages = 0;

    for (const msg of batch.messages) {
      try {
        const body = msg.body as Record<string, unknown>;
        const msgType = body["type"] as string;
        const isDirectory = body.source === "remote_directory" ||
          body.discoverySource === "remote_directory" || body.directoryHost !== undefined ||
          (typeof body.traceId === "string" && body.traceId.startsWith("remote_directory:"));
        if (isDirectory) {
          if (env.REMOTE_DIRECTORY_ENABLED !== "true") { msg.ack(); continue; }
          const validStage = (msgType === "DISCOVER_SEED" && body.source === "remote_directory") ||
            (msgType === "PROFILE_COMPANY" && body.discoverySource === "remote_directory" && typeof body.directoryUrlHint === "string") ||
            ((msgType === "HUNT_CAREERS" || msgType === "EXTRACT_JOBS") && typeof body.directoryHost === "string" && body.directoryHost.length > 0);
          const schema = msgType === "DISCOVER_SEED" ? DiscoveryMessageSchema
            : msgType === "PROFILE_COMPANY" ? ProfileMessageSchema
            : msgType === "HUNT_CAREERS" ? HuntMessageSchema
            : msgType === "EXTRACT_JOBS" ? ExtractMessageSchema : undefined;
          if (!validStage || !schema?.safeParse(body).success || typeof body.traceId !== "string" || !body.traceId.startsWith("remote_directory:")) {
            msg.ack(); continue;
          }
          // Separate source budget; normal messages retain the legacy pipeline.
          if (directoryMessages >= 10 || directoryBudget.remaining() === 0) { msg.retry(); continue; }
          directoryMessages++;
          if (msgType !== "DISCOVER_SEED") {
            const claim = await lookupDirectoryClaim(directoryBudget.db, body.traceId);
            if (!claim) { msg.ack(); continue; }
            if (msgType === "PROFILE_COMPANY") {
              if (body.domain !== claim.host_hint || body.directoryUrlHint !== claim.raw_url) { msg.ack(); continue; }
            } else {
              if (body.directoryHost !== claim.host_hint || (msgType === "HUNT_CAREERS" && body.domain !== claim.host_hint)) {
                msg.ack(); continue;
              }
              const company = await directoryOrchestrator.companyRepo.findByDomain(claim.host_hint);
              if (!company || company.id !== body.companyId) { msg.ack(); continue; }
              if (msgType === "EXTRACT_JOBS") {
                const page = await directoryOrchestrator.careerPageRepo.findByUrl(String(body.careerPageUrl));
                if (!page || page.id !== body.careerPageId || page.companyId !== company.id) { msg.ack(); continue; }
              }
            }
          }
        }
        const orchestrator = isDirectory ? directoryOrchestrator : regularOrchestrator;

        switch (msgType) {
          case "DISCOVER_SEED": {
            const discMsg = body as unknown as DiscoveryMessage;
            if (isDirectory && !(await hasDirectoryClaim(directoryBudget.db, discMsg))) { msg.ack(); break; }
            const res = await orchestrator.discoveryAgent.process(discMsg);
            if (discMsg.source === "remote_directory" && (!res.ok || !env.PROFILE_QUEUE)) { msg.retry(); break; }
            if (res.ok && res.value.length > 0 && env.PROFILE_QUEUE) {
              for (const profileMsg of res.value) {
                await env.PROFILE_QUEUE.send(profileMsg);
              }
            }
            msg.ack();
            break;
          }

          case "PROFILE_COMPANY": {
            const profMsg = body as unknown as ProfileMessage;
            const res = await orchestrator.profilerAgent.process(profMsg);
            if (profMsg.discoverySource === "remote_directory" && (!res.ok || !env.HUNT_QUEUE)) { msg.retry(); break; }
            if (res.ok && env.HUNT_QUEUE) {
              await env.HUNT_QUEUE.send(res.value);
            }
            msg.ack();
            break;
          }

          case "HUNT_CAREERS": {
            const huntMsg = body as unknown as HuntMessage;
            const res = await orchestrator.hunterAgent.process(huntMsg);
            if (huntMsg.directoryHost && (!res.ok || !env.EXTRACT_QUEUE)) { msg.retry(); break; }
            if (res.ok && env.EXTRACT_QUEUE) {
              for (const extMsg of res.value) {
                await env.EXTRACT_QUEUE.send(extMsg);
              }
            }
            msg.ack();
            break;
          }

          case "EXTRACT_JOBS": {
            const extMsg = body as unknown as ExtractMessage;
            const res = await orchestrator.extractorAgent.process(extMsg);
            if (res.ok) {
              if (isDirectory) {
                // Existing scheduled matcher handles published directory jobs.
                // Immediate matching fans out to all profiles; keep it out of this source's budget.
                msg.ack();
                break;
              }
              try {
                const matchService = CandidateMatchService.fromDatabase(env.DB, env.AI);
                await matchService.runPass(res.value, { maxAiCalls: 2, jobLimit: 30 });
              } catch (matchError) {
                console.error("[QueueHandler] Continuous match pass failed:", matchError);
              }
              msg.ack();
            } else {
              msg.retry();
            }
            break;
          }

          default:
            console.warn(`[QueueHandler] Unrecognized message type: ${msgType}`);
            msg.ack();
        }
      } catch (err) {
        if (directoryBudget.remaining() === 0) {
          const body = msg.body as Record<string, unknown>;
          if (body?.source === "remote_directory" || body?.discoverySource === "remote_directory" || typeof body?.directoryHost === "string") {
            msg.retry();
            continue;
          }
        }
        console.error(`[QueueHandler] Message processing failed:`, err);
        if (env.DLQ) {
          await env.DLQ.send({
            failedQueue: batch.queue,
            message: msg.body,
            error: String(err),
            timestamp: Date.now(),
          });
        }
        msg.ack();
      }
    }
  },

  /**
   * Cloudflare Cron Trigger Handler: Runs daily at 02:00 UTC (0 2 * * *)
   * Automatically sweeps active companies and new rotating candidate seeds.
   */
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    const companyRepo = new CompanyRepository(env.DB);
    const taskRepo = new CrawlTaskRepository(env.DB);
    const logRepo = new LogRepository(env.DB);
    const jobRepo = new JobRepository(env.DB);
    const subscriptionRepo = new UserSubscriptionRepository(env.DB);
    const settingsRepo = new SystemSettingsRepository(env.DB);
    const orchestrator = new PipelineOrchestrator(env.DB);

    // Link-quality cron: expire stale jobs + check a bounded batch of apply links.
    // Must short-circuit before the crawl logic (which treats any cron on Monday as weekly).
    const eventCron = typeof _event === "object" && _event !== null && "cron" in _event ? String((_event as any).cron) : "";
    if (eventCron === REMOTE_DIRECTORY_CRON) {
      if (env.REMOTE_DIRECTORY_ENABLED === "true") ctx.waitUntil(runRemoteDirectory(env, Date.now()).then(
        result => console.log("[RemoteDirectory]", JSON.stringify(result)),
        err => console.error("[RemoteDirectory] failed:", err),
      ));
      return;
    }
    if (eventCron === LINK_CHECK_CRON) {
      ctx.waitUntil(
        runLinkQualityCron(env).then(
          () => undefined,
          (err) => console.error("[LinkCheckCron] failed:", err)
        )
      );
      return;
    }

    ctx.waitUntil(
      (async () => {
        const count = await companyRepo.count();
        const cronPattern = typeof _event === "object" && _event !== null && "cron" in _event ? String((_event as any).cron) : "";
        const isWeeklyMonday = cronPattern === "0 3 * * 1" || new Date().getUTCDay() === 1;

        // 1. Weekly Full Sweep (Triggered every Monday at 03:00 UTC)
        if (isWeeklyMonday) {
          console.log(`[WeeklyCronTrigger] Starting full weekly re-crawl across all ${count} tracked companies.`);
          const allCompanies = await companyRepo.list(500, undefined, true);

          for (const comp of allCompanies) {
            const taskId = `task_weekly_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
            await taskRepo.create({
              id: taskId,
              targetUrl: comp.websiteUrl,
              sourceType: "weekly_scheduled",
              status: "pending",
              companyId: comp.id,
              jobsFound: 0,
              metadata: { companyName: comp.name, domain: comp.domain },
              createdAt: Date.now(),
            });

            if (env.DISCOVERY_QUEUE) {
              await env.DISCOVERY_QUEUE.send({
                type: "DISCOVER_SEED",
                traceId: taskId,
                source: "seed_list",
                sourceUrl: comp.websiteUrl,
                timestamp: Date.now(),
                retryCount: 0,
              });
            } else {
              await orchestrator.processSeedAsync(comp.websiteUrl, "weekly_scheduled", taskId).catch((err) => {
                console.error(`[WeeklyCron] Failed for ${comp.websiteUrl}:`, err);
              });
            }
          }

          await logRepo.log({
            id: `log_weekly_cron_${Date.now()}`,
            agentName: "weekly_cron_scheduler",
            targetUrl: "cron://weekly-sweep",
            status: "success",
            durationMs: 0,
            message: `Weekly scheduled sweep successfully re-crawled all ${allCompanies.length} tracked companies.`,
            metadata: { totalTracked: allCompanies.length },
            createdAt: Date.now(),
          });
        }

        // 2. Daily Rotating Sweep & Public Source Ingestion
        console.log(`[DailyCronTrigger] Starting daily sweep. Currently tracking ${count} micro-companies.`);

        // Pick a daily rotating batch of 6 seeds from CURATED_SEEDS based on current day of month
        const dayOfMonth = new Date().getUTCDate();
        const batchSize = 6;
        const startIndex = (dayOfMonth * batchSize) % CURATED_SEEDS.length;
        const dailySeeds = CURATED_SEEDS.slice(startIndex, startIndex + batchSize);

        for (const seed of dailySeeds) {
          const taskId = `task_daily_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          await taskRepo.create({
            id: taskId,
            targetUrl: seed.url,
            sourceType: "daily_scheduled",
            status: "pending",
            jobsFound: 0,
            metadata: { name: seed.name, region: seed.region, category: seed.category },
            createdAt: Date.now(),
          });

          if (env.DISCOVERY_QUEUE) {
            await env.DISCOVERY_QUEUE.send({
              type: "DISCOVER_SEED",
              traceId: taskId,
              source: "daily_scheduled",
              sourceUrl: seed.url,
              timestamp: Date.now(),
              retryCount: 0,
            });
          } else {
            await orchestrator.processSeedAsync(seed.url, "daily_scheduled", taskId).catch((err) => {
              console.error(`[DailyCronTrigger] Failed for ${seed.url}:`, err);
            });
          }
        }

        // Harvest new companies daily from public sources (HN + GitHub + YC)
        // Dispatch crawl targets via DISCOVERY_QUEUE when available to keep cron subrequests strictly <= 35
        try {
          const harvestManager = new PublicSourceManager(env.DB);
          if (env.DISCOVERY_QUEUE) {
            const profiles = await harvestManager.harvestProfiles("all", 6);
            const ingested = await harvestManager.ingestProfiles(profiles);
            for (const target of ingested.targetsToCrawl) {
              const taskId = `task_harvest_cron_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
              await taskRepo.create({
                id: taskId,
                targetUrl: target.url,
                sourceType: "harvest_all",
                status: "pending",
                companyId: target.companyId,
                jobsFound: 0,
                metadata: { careersUrl: target.careersUrl, directWebsite: target.url },
                createdAt: Date.now(),
              });
              await env.DISCOVERY_QUEUE.send({
                type: "DISCOVER_SEED",
                traceId: taskId,
                source: "seed_list",
                sourceUrl: target.url,
                timestamp: Date.now(),
                retryCount: 0,
              });
            }
          } else {
            await harvestManager.harvestAndGatherAsync("all", 4, orchestrator);
          }
        } catch (err) {
          console.error("[DailyCronTrigger] Public source daily harvest failed:", err);
        }

        // Cross-Industry US SMB Harvester Sweep (Healthcare, CleanTech, Robotics, FinTech, etc.)
        try {
          const smbHarvester = new SmbHarvester();
          const smbBatchSize = 6;
          const dailySmbTargets = selectRotatingSlice(SMB_CATALOGUE, smbBatchSize, dayOfMonth * smbBatchSize);
          const smbSyncResult = await smbHarvester.syncWithDatabase(env.DB, dailySmbTargets);

          await logRepo.log({
            id: `log_smb_cron_${Date.now()}`,
            agentName: "smb_cron_scheduler",
            targetUrl: "cron://smb-sweep",
            status: "success",
            durationMs: 0,
            message: `Daily SMB sweep gathered ${smbSyncResult.jobsAdded} open positions across ${dailySmbTargets.length} cross-industry businesses.`,
            metadata: { targets: dailySmbTargets.map((t) => t.name), jobsAdded: smbSyncResult.jobsAdded },
            createdAt: Date.now(),
          });
        } catch (smbErr) {
          console.error("[DailyCronTrigger] SMB cross-industry harvest failed:", smbErr);
        }

        // Ten-Channel Automated Feeds, Bounded Employer Sitemap/JSON-LD, & 6-Provider Direct ATS Auto-Router
        // Total subrequests in this block: <= 2 (Remotive/Arbeitnow) + 2 (Jobicy/Himalayas) + 10 (2 employers * 5 max) + 4 (ATS) = <= 18
        try {
          const freeChannelsSummary = await runScheduledFreeChannelsHarvest(env.DB, {
            rotationKey: dayOfMonth,
            limitPerFeed: 35,
            maxEmployerJsonLdTargets: DEFAULT_SCHEDULED_EMPLOYER_JSONLD_TARGETS,
            maxTrackedAtsTargets: DEFAULT_SCHEDULED_TRACKED_ATS_TARGETS,
          });
          await logRepo.log({
            id: `log_ten_channels_cron_${Date.now()}`,
            agentName: "ten_channels_cron_scheduler",
            targetUrl: "cron://ten-free-channels",
            status: "success",
            durationMs: 0,
            message: `Scheduled ten-channel sweep ingested ${freeChannelsSummary.remoteFeedsImported} remote-feed jobs, ${freeChannelsSummary.freeFeeds?.jobsImported ?? 0} free-feed/JSON-LD jobs, and ${freeChannelsSummary.trackedAts.jobsImported} 6-provider ATS jobs.`,
            metadata: {
              remoteFeedsImported: freeChannelsSummary.remoteFeedsImported,
              jobicyCount: freeChannelsSummary.freeFeeds?.jobicyCount ?? 0,
              himalayasCount: freeChannelsSummary.freeFeeds?.himalayasCount ?? 0,
              employerJsonLdCount: freeChannelsSummary.freeFeeds?.employerJsonLdCount ?? 0,
              employerJsonLdTargetsCount: freeChannelsSummary.employerJsonLdTargetsCount,
              trackedAtsTargetsChecked: freeChannelsSummary.trackedAts.targetsChecked,
              trackedAtsJobsImported: freeChannelsSummary.trackedAts.jobsImported,
              trackedAtsByProvider: freeChannelsSummary.trackedAts.byProvider,
            },
            createdAt: Date.now(),
          });
        } catch (tenChannelErr) {
          console.error("[DailyCronTrigger] Ten-channel scheduled harvest failed:", tenChannelErr);
        }

        // 2b. Daily 1/7th Rolling Cohort Sweep (Weekly Continuous Scan across all companies)
        // Ensures 100% of tracked companies are refreshed every 7 days without CPU spikes
        const dayOfWeek = new Date().getUTCDay(); // 0=Sunday, 1=Monday, ..., 6=Saturday
        try {
          const partitionQuery = `SELECT id, name, domain, website_url FROM companies WHERE (rowid % 7) = ? AND COALESCE(discovery_source, '') <> 'remote_directory' LIMIT 600`;
          const partitionResult = await env.DB.prepare(partitionQuery).bind(dayOfWeek).all<{ id: string; name: string; domain: string; website_url: string }>();
          const partitionCompanies = partitionResult.results || [];

          for (const comp of partitionCompanies) {
            const taskId = `task_weekly_cohort_${dayOfWeek}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
            if (env.DISCOVERY_QUEUE) {
              await env.DISCOVERY_QUEUE.send({
                type: "DISCOVER_SEED",
                traceId: taskId,
                source: "weekly_rolling_cohort",
                sourceUrl: comp.website_url,
                timestamp: Date.now(),
                retryCount: 0,
              });
            }
          }

          console.log(`[RollingWeeklyTrigger] Dispatched ${partitionCompanies.length} companies for weekly cohort day ${dayOfWeek}/7`);
        } catch (rollingErr) {
          console.error("[RollingWeeklyTrigger] Rolling weekly cohort sweep failed:", rollingErr);
        }

        // 2c. Daily Job Alert Dispatch to Active Telegram Subscribers
        try {
          const effectiveConfig = await getEffectiveConfig(env, settingsRepo);
          const botToken = effectiveConfig.telegramBotToken;
          if (botToken) {
            const activeSubscribers = await subscriptionRepo.listActive("daily");
            let sentCount = 0;
            for (const sub of activeSubscribers) {
              if (!sub.telegramId) continue;

              const region = sub.regions.length > 0 && sub.regions[0] !== "all" ? sub.regions[0] : undefined;
              const targetRole = sub.targetRoles.length > 0 ? sub.targetRoles[0] : undefined;

              const digestJobs = await jobRepo.listPaged({
                page: 1,
                limit: 5,
                region,
                search: targetRole,
                techOnly: true,
              });

              if (digestJobs.items.length === 0) continue;

              const jobItems = digestJobs.items.map((j, idx) => {
                const locText = j.isMidwest ? "📍 *Midwest*" : `🌐 ${j.location || "Remote"}`;
                const comp = j.companyName || "Off-Radar Employer";
                const salary = (j.salaryMin && j.salaryMax) ? ` | 💰 $${Math.round(j.salaryMin / 1000)}k-$${Math.round(j.salaryMax / 1000)}k` : "";
                return [
                  `*${idx + 1}. ${j.title}*`,
                  `🏢 *${comp}* | ${locText}${salary}`,
                  `🔗 [Apply Directly on ATS](${j.applyTarget})`,
                ].join("\n");
              }).join("\n\n");

              const targetDisplay = [targetRole || "All Roles", (region || "All Regions").toUpperCase()].join(" / ");
              const digestMsg = [
                `🌅 *OFFRADARJOB - DAILY US TECH JOB DIGEST*`,
                `Here are the top ${digestJobs.items.length} new openings matching your preferences (${targetDisplay}):`,
                ``,
                jobItems,
                ``,
                `🌐 *Explore all roles & optimize your US resume:*`,
                `${CANONICAL_SITE_URL}`,
                ``,
                `⚙️ Update preferences: \`/subscribe <role>\` | Pause alerts: \`/unsubscribe\``,
              ].join("\n");

              await sendTelegramMessage(botToken, sub.telegramId, digestMsg);
              await subscriptionRepo.updateLastNotified(sub.id, Date.now());
              sentCount++;
              // Sleep 100ms between telegram dispatches to respect Telegram rate limits
              await new Promise((r) => setTimeout(r, 100));
            }

            if (sentCount > 0) {
              console.log(`[DailyCronTrigger] Successfully dispatched job digest to ${sentCount} subscribers.`);
            }
          }
        } catch (notifyErr) {
          console.error("[DailyCronTrigger] Daily subscriber notification dispatch failed:", notifyErr);
        }

        try {
          const matchService = CandidateMatchService.fromDatabase(env.DB, env.AI);
          const recentJobs = await jobRepo.list({ limit: 40, techOnly: true, includeRawContent: true });
          const matchReport = await matchService.runPass(recentJobs, { maxAiCalls: 5, jobLimit: 40 });
          await logRepo.log({
            id: `log_match_cron_${Date.now()}`,
            agentName: "candidate_match",
            targetUrl: "cron://candidate-match",
            status: "success",
            durationMs: 0,
            message: `Judged ${matchReport.judged} jobs, reused ${matchReport.reused}, surfaced ${matchReport.alertsCreated} new matches.`,
            metadata: { ...matchReport },
            createdAt: Date.now(),
          });
        } catch (matchError) {
          console.error("[DailyCronTrigger] Candidate match pass failed:", matchError);
        }

        try {
          const hk = await runDatabaseHousekeeping(env.DB);
          if (hk.deletedLogs > 0 || hk.deletedSessions > 0 || hk.deletedTerminalTasks > 0) {
            await logRepo.log({
              id: `log_housekeeping_${Date.now()}`,
              agentName: "db_housekeeping",
              targetUrl: "cron://housekeeping",
              status: "success",
              durationMs: 0,
              message: `Pruned ${hk.deletedLogs} logs, ${hk.deletedSessions} expired sessions, ${hk.deletedTerminalTasks} terminal tasks.`,
              metadata: { ...hk },
              createdAt: Date.now(),
            });
          }
        } catch (hkErr) {
          console.error("[DailyCronTrigger] Database housekeeping failed:", hkErr);
        }

        rulJobAnalyticsCache.invalidate();

        await logRepo.log({
          id: `log_daily_cron_${Date.now()}`,
          agentName: "daily_cron_scheduler",
          targetUrl: "cron://daily-sweep",
          status: "success",
          durationMs: 0,
          message: `Daily scheduled sweep successfully initiated ${dailySeeds.length} candidate scans, public sources, and weekly cohort day ${dayOfWeek}/7. Tracking ${count} companies.`,
          metadata: { dayOfMonth, dayOfWeek, seeds: dailySeeds.map((s) => s.name) },
          createdAt: Date.now(),
        });
      })()
    );
  },
};
