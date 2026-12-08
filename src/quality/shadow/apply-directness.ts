import { isListingApplyUrl } from "../apply-target-class.js";

/** Hosts that earn the ATS directness points when the URL names one job. */
const ATS_HOST_SUFFIXES = [
  "greenhouse.io",
  "ashbyhq.com",
  "lever.co",
  "workable.com",
  "smartrecruiters.com",
  "myworkdayjobs.com",
  "workday.com",
  "rippling.com",
];

export function isKnownAtsHost(applyTarget: string): boolean {
  let host = "";
  try {
    host = new URL(applyTarget).hostname.toLowerCase();
  } catch {
    return false;
  }
  return ATS_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/**
 * J4 apply directness, 0 to 12.
 * Form 5, email 0, landing or list 3, known ATS job URL 12, other job URL 10.
 */
export function applyDirectnessPoints(applyType: string, applyTarget: string): number {
  const type = applyType.trim().toLowerCase();
  if (type === "form") return 5;
  if (type === "email" || type === "discord" || type === "x_dm") return 0;
  const target = applyTarget.trim();
  if (!target.startsWith("http://") && !target.startsWith("https://")) return 0;
  if (isListingApplyUrl(target)) return 3;
  if (isKnownAtsHost(target)) return 12;
  return 10;
}

export function isListingTarget(applyType: string, applyTarget: string): boolean {
  const type = applyType.trim().toLowerCase();
  if (type !== "url" && type !== "form") return false;
  const target = applyTarget.trim();
  if (!target.startsWith("http://") && !target.startsWith("https://")) return false;
  return isListingApplyUrl(target);
}
