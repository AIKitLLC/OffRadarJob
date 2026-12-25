/**
 * Fail-closed official LinkedIn REST API publisher (`/rest/posts`).
 *
 * Security & policy invariants:
 * - Zero secrets logged or returned in API/MCP responses.
 * - Mandatory third-party employer disclaimer (`THIRD_PARTY_DISCLAIMER`).
 * - Blocks emails, secret prefixes, headcount-growth claims, and unsafe URLs.
 * - Defaults to `dryRun: true`; live publish requires BOTH `confirmPublish: true`
 *   AND `LINKEDIN_PUBLISH_ENABLED="true"` + valid token + valid author URN.
 * - SHA-256 KV deduplication prevents duplicate LinkedIn posts.
 */

import type { Job } from "../types/domain.js";
import { validateApplyUrl } from "../services/apply-url-guard.js";
import {
  THIRD_PARTY_DISCLAIMER,
  generateDistributionBatch,
  isStrictMidwestTechRole,
  isStrictNewGradTechRole,
  isStrictWorldwideRemoteRole,
  selectCleanOpenRoles,
  verifyApplyUrlsLive,
} from "./distribution-engine.js";

export const DEFAULT_LINKEDIN_API_VERSION = "202505";
export const MAX_LINKEDIN_POST_CHARS = 3000;
export const LINKEDIN_AUTHOR_URN_RE =
  /^urn:li:(?:person|organization):[A-Za-z0-9_-]+$/;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const SECRET_PREFIX_RE = /\b(?:ghp_|gho_|ghs_|orp_|sk-[A-Za-z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{12,})/;
const HEADCOUNT_CLAIM_RE =
  /\b(?:growing|doubled|tripled|expanding)\s+(?:headcount|team size|engineering team)\b/i;
const URL_RE = /https:\/\/[^\s<>)"']+/g;

export interface LinkedInKvLike {
  get(key: string, type?: "text" | "json"): Promise<any>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface LinkedInPublisherConfig {
  accessToken?: string | undefined;
  authorUrn?: string | undefined;
  publishEnabled?: boolean | undefined;
  apiVersion?: string | undefined;
}

export interface LinkedInPublisherStatus {
  configured: boolean;
  publishEnabled: boolean;
  hasAccessToken: boolean;
  hasAuthorUrn: boolean;
  apiVersion: string;
  missingConfig: string[];
}

export interface LinkedInPostValidation {
  ok: boolean;
  errors: string[];
  urls: string[];
  charCount: number;
}

export type LinkedInCohort =
  | "worldwide-remote"
  | "midwest-gems"
  | "new-grad-off-radar";

export interface PublishLinkedInPostInput {
  text: string;
  config: LinkedInPublisherConfig;
  dryRun?: boolean | undefined;
  confirmPublish?: boolean | undefined;
  verifyUrlsLive?: boolean | undefined;
  kv?: LinkedInKvLike | undefined;
  fetchImpl?: typeof fetch | undefined;
  nowMs?: number | undefined;
}

export interface PublishLinkedInPostResult {
  status:
    | "DRY_RUN_READY"
    | "PUBLISHED"
    | "VALIDATION_FAILED"
    | "LIVE_URL_FAILED"
    | "DUPLICATE_SKIPPED"
    | "CONFIRMATION_REQUIRED"
    | "NOT_CONFIGURED"
    | "API_ERROR";
  dedupeKey: string | null;
  postUrn: string | null;
  httpStatus: number | null;
  validation: LinkedInPostValidation;
  publisherStatus: LinkedInPublisherStatus;
  previewPayload?: Record<string, unknown> | undefined;
  failedUrls?: Array<{ url: string; reason: string }> | undefined;
  priorReceipt?: Record<string, unknown> | undefined;
  error?: string | undefined;
}

function normalizeApiVersion(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  return /^\d{6}$/.test(trimmed) ? trimmed : DEFAULT_LINKEDIN_API_VERSION;
}

export function getLinkedInPublisherStatus(
  config: LinkedInPublisherConfig
): LinkedInPublisherStatus {
  const token = (config.accessToken ?? "").trim();
  const urn = (config.authorUrn ?? "").trim();
  const hasAccessToken = token.length >= 16;
  const hasAuthorUrn = LINKEDIN_AUTHOR_URN_RE.test(urn);
  const publishEnabled = config.publishEnabled === true;
  const missingConfig: string[] = [];
  if (!publishEnabled) missingConfig.push("LINKEDIN_PUBLISH_ENABLED=true");
  if (!hasAccessToken) missingConfig.push("LINKEDIN_ACCESS_TOKEN");
  if (!hasAuthorUrn) missingConfig.push("LINKEDIN_AUTHOR_URN");

  return {
    configured: publishEnabled && hasAccessToken && hasAuthorUrn,
    publishEnabled,
    hasAccessToken,
    hasAuthorUrn,
    apiVersion: normalizeApiVersion(config.apiVersion),
    missingConfig,
  };
}

export function validateLinkedInPostText(text: string): LinkedInPostValidation {
  const trimmed = (text ?? "").trim();
  const errors: string[] = [];
  const rawUrls = trimmed.match(URL_RE) ?? [];
  const urls = Array.from(
    new Set(rawUrls.map((u) => u.replace(/[.,;!?]+$/, "")))
  );

  if (!trimmed) {
    errors.push("Post text must not be empty.");
  }
  if (trimmed.length > MAX_LINKEDIN_POST_CHARS) {
    errors.push(`Post exceeds ${MAX_LINKEDIN_POST_CHARS} character LinkedIn limit.`);
  }
  if (!trimmed.includes(THIRD_PARTY_DISCLAIMER)) {
    errors.push(`Missing required disclaimer: "${THIRD_PARTY_DISCLAIMER}"`);
  }
  if (EMAIL_RE.test(trimmed)) {
    errors.push("Post must not include email addresses.");
  }
  if (SECRET_PREFIX_RE.test(trimmed)) {
    errors.push("Post contains a token/secret-like string.");
  }
  if (HEADCOUNT_CLAIM_RE.test(trimmed)) {
    errors.push("Post must not make unverified headcount-growth claims.");
  }
  for (const url of urls) {
    const check = validateApplyUrl(url);
    if (!check.ok) {
      errors.push(`Unsafe URL rejected (${check.reason}): ${url}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    urls,
    charCount: trimmed.length,
  };
}

export async function computeLinkedInDedupeKey(
  authorUrn: string,
  text: string
): Promise<string> {
  const normalized = `${authorUrn.trim().toLowerCase()}\n${text.trim().replace(/\s+/g, " ")}`;
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `linkedin:post:${hex.slice(0, 24)}`;
}

export function buildLinkedInCohortPreview(input: {
  jobs: readonly Job[];
  cohort: LinkedInCohort;
  verifiedDateYmd?: string | undefined;
  baseUrl?: string | undefined;
  nowMs?: number | undefined;
}): { cohort: LinkedInCohort; title: string; text: string; featuredJobIds: string[]; ctaUrl: string } {
  const nowMs = input.nowMs ?? Date.now();
  const d = input.verifiedDateYmd ?? new Date(nowMs).toISOString().slice(0, 10);

  const ww = selectCleanOpenRoles(input.jobs, nowMs, {
    limit: 5,
    maxPerCompany: 1,
    predicate: isStrictWorldwideRemoteRole,
  });
  const mw = selectCleanOpenRoles(input.jobs, nowMs, {
    limit: 5,
    maxPerCompany: 1,
    predicate: isStrictMidwestTechRole,
  });
  const ng = selectCleanOpenRoles(input.jobs, nowMs, {
    limit: 5,
    maxPerCompany: 1,
    predicate: isStrictNewGradTechRole,
  });

  const batch = generateDistributionBatch({
    worldwideRoles: ww,
    midwestRoles: mw,
    newGradRoles: ng,
    verifiedDateYmd: d,
    baseUrl: input.baseUrl,
  });

  const picked =
    batch.find((draft) => draft.channel === "linkedin" && draft.cohort === input.cohort) ??
    batch[0]!;

  return {
    cohort: input.cohort,
    title: picked.title,
    text: picked.body,
    featuredJobIds: picked.featuredJobIds,
    ctaUrl: picked.ctaUrl,
  };
}

export async function publishLinkedInPost(
  input: PublishLinkedInPostInput
): Promise<PublishLinkedInPostResult> {
  const dryRun = input.dryRun !== false;
  const publisherStatus = getLinkedInPublisherStatus(input.config);
  const validation = validateLinkedInPostText(input.text);
  const authorForKey = publisherStatus.hasAuthorUrn
    ? (input.config.authorUrn ?? "").trim()
    : "urn:li:organization:dry-run";
  const dedupeKey = await computeLinkedInDedupeKey(authorForKey, input.text);

  if (!validation.ok) {
    return {
      status: "VALIDATION_FAILED",
      dedupeKey,
      postUrn: null,
      httpStatus: null,
      validation,
      publisherStatus,
    };
  }

  if (input.verifyUrlsLive === true && validation.urls.length > 0) {
    const checkTargets = validation.urls
      .filter((u) => !u.startsWith("https://jobs.ai-kit.net/lists/"))
      .slice(0, 10)
      .map((u, idx) => ({ id: `url-${idx}`, applyTarget: u }));
    if (checkTargets.length > 0) {
      const results = await verifyApplyUrlsLive(checkTargets, {
        fetchImpl: input.fetchImpl,
        nowMs: input.nowMs,
        timeoutMs: 6_000,
      });
      const failedUrls = results
        .filter((r) => !r.ok)
        .map((r) => ({ url: r.applyTarget, reason: r.reason }));
      if (failedUrls.length > 0) {
        return {
          status: "LIVE_URL_FAILED",
          dedupeKey,
          postUrn: null,
          httpStatus: null,
          validation,
          publisherStatus,
          failedUrls,
        };
      }
    }
  }

  if (input.kv) {
    const prior = await input.kv.get(dedupeKey, "json");
    if (prior && typeof prior === "object") {
      return {
        status: "DUPLICATE_SKIPPED",
        dedupeKey,
        postUrn: typeof prior.postUrn === "string" ? prior.postUrn : null,
        httpStatus: null,
        validation,
        publisherStatus,
        priorReceipt: prior as Record<string, unknown>,
      };
    }
  }

  const previewPayload: Record<string, unknown> = {
    author: authorForKey,
    commentary: input.text.trim(),
    visibility: "PUBLIC",
    distribution: {
      feedDistribution: "MAIN_FEED",
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };

  if (dryRun) {
    return {
      status: "DRY_RUN_READY",
      dedupeKey,
      postUrn: null,
      httpStatus: null,
      validation,
      publisherStatus,
      previewPayload,
    };
  }

  if (input.confirmPublish !== true) {
    return {
      status: "CONFIRMATION_REQUIRED",
      dedupeKey,
      postUrn: null,
      httpStatus: null,
      validation,
      publisherStatus,
      previewPayload,
      error: "Live LinkedIn publish requires explicit confirmPublish: true.",
    };
  }

  if (!publisherStatus.configured) {
    return {
      status: "NOT_CONFIGURED",
      dedupeKey,
      postUrn: null,
      httpStatus: null,
      validation,
      publisherStatus,
      previewPayload,
      error: `LinkedIn publisher is not configured: missing ${publisherStatus.missingConfig.join(", ")}`,
    };
  }

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchFn("https://api.linkedin.com/rest/posts", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${(input.config.accessToken ?? "").trim()}`,
        "Content-Type": "application/json",
        "Linkedin-Version": publisherStatus.apiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify(previewPayload),
    });

    if (res.status === 201 || res.status === 200) {
      const postUrn = res.headers.get("x-restli-id") ?? null;
      const receipt = {
        postUrn,
        dedupeKey,
        publishedAt: new Date(input.nowMs ?? Date.now()).toISOString(),
        charCount: validation.charCount,
      };
      if (input.kv) {
        await input.kv.put(dedupeKey, JSON.stringify(receipt), {
          expirationTtl: 30 * 86_400,
        });
      }
      return {
        status: "PUBLISHED",
        dedupeKey,
        postUrn,
        httpStatus: res.status,
        validation,
        publisherStatus,
      };
    }

    return {
      status: "API_ERROR",
      dedupeKey,
      postUrn: null,
      httpStatus: res.status,
      validation,
      publisherStatus,
      error: `LinkedIn API returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      status: "API_ERROR",
      dedupeKey,
      postUrn: null,
      httpStatus: null,
      validation,
      publisherStatus,
      error: err instanceof Error ? err.name || err.message : "linkedin_fetch_error",
    };
  } finally {
    clearTimeout(timer);
  }
}
