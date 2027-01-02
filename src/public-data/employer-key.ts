/**
 * Employer identity keys for public records.
 *
 * Employers hosted on a shared ATS host (e.g. jobs.lever.co/acme) are told apart by
 * board slug; every other employer is identified by its own domain.
 */

import { normalizeDomain } from "../utils/source-policy.js";
import type { PublicCompanyRecord, PublicJobRecord } from "./schemas.js";

const SHARED_ATS_HOSTS: ReadonlySet<string> = new Set([
  "apply.workable.com",
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.ashbyhq.com",
  "jobs.lever.co",
  "jobs.smartrecruiters.com",
  "careers.smartrecruiters.com",
  "ats.rippling.com",
  "app.careerpuck.com",
]);

const GENERIC_ATS_SEGMENTS: ReadonlySet<string> = new Set([
  "j",
  "job",
  "jobs",
  "apply",
  "embed",
  "v1",
  "job-board",
]);

export function isSharedAtsHost(domain: string): boolean {
  return SHARED_ATS_HOSTS.has(normalizeDomain(domain));
}

export function buildPostingEmployerKey(
  job: Pick<PublicJobRecord, "companyDomain" | "companyName" | "applyTarget">
): string {
  const domain = normalizeDomain(job.companyDomain);
  if (!SHARED_ATS_HOSTS.has(domain)) {
    return domain;
  }

  let slug = "";
  try {
    const parsed = new URL(job.applyTarget);
    const segments = parsed.pathname
      .split("/")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (domain === "app.careerpuck.com" && segments[0] === "job-board" && segments[1]) {
      slug = segments[1];
    } else if (segments[0] && !GENERIC_ATS_SEGMENTS.has(segments[0])) {
      slug = segments[0];
    }
  } catch {
    // Fall back to normalized companyName when applyTarget is not a full URL
  }

  if (!slug) {
    slug = job.companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  return slug ? `${domain}:${slug}` : domain;
}

export function buildCompanyEmployerKey(
  company: Pick<PublicCompanyRecord, "domain" | "name" | "careersUrl" | "websiteUrl">
): string {
  return buildPostingEmployerKey({
    companyDomain: company.domain,
    companyName: company.name,
    applyTarget: company.careersUrl ?? company.websiteUrl,
  });
}
