import { isBlockedApplyHost } from "./apply-url-guard.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";

const SHARED_HOSTS = [
  "workable.com", "greenhouse.io", "lever.co", "ashbyhq.com",
  "myworkdayjobs.com", "jobvite.com", "breezy.hr", "notion.site",
  "notion.so", "gitbook.io", "membersuite.com", "github.com",
  "smartrecruiters.com", "recruitee.com", "jobs.personio.de", "bamboohr.com",
  "teamtailor.com", "applytojob.com", "icims.com", "successfactors.com",
];

export function isHostedDirectoryPlatform(host: string): boolean {
  return SHARED_HOSTS.some((suffix) => host === suffix || host.endsWith("." + suffix));
}

export function isDirectoryEmployerUrl(raw: string, expectedHost: string): boolean {
  try {
    const url = new URL(raw);
    const host = normalizeDomain(url.hostname);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.port && !url.hostname.endsWith(".") && host === expectedHost &&
      !isBlockedApplyHost(url.hostname) && !isIgnoredSourceDomain(host) &&
      !isHostedDirectoryPlatform(host) && !url.pathname.toLowerCase().startsWith("/cdn-cgi/");
  } catch {
    return false;
  }
}
