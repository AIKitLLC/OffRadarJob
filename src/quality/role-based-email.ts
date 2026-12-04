/**
 * A role mailbox is a shared hiring address (jobs@, careers@), not a person.
 * Personal addresses are never stored on a public job.
 */

/** Public apply target used when the real address must not be shown. */
export const EMAIL_ONLY_TARGET = "email-only";

const ROLE_LOCAL_PARTS = new Set([
  "jobs",
  "job",
  "careers",
  "career",
  "hiring",
  "talent",
  "recruiting",
  "recruitment",
  "recruit",
  "hr",
  "people",
  "apply",
  "work",
  "join",
  "hello",
  "contact",
  "info",
  "team",
  "opportunities",
  "openings",
  "employment",
  "staff",
  "resume",
  "resumes",
  "cv",
  "applications",
  "application",
]);

export function emailLocalPart(email: string): string {
  return (email.split("@")[0] ?? "").trim().toLowerCase();
}

/** True when the mailbox is a shared role, including jobs+board@ and careers.team@. */
export function isRoleBasedEmail(email: string): boolean {
  const base = emailLocalPart(email).split("+")[0] ?? "";
  if (!base || !email.includes("@")) return false;
  if (ROLE_LOCAL_PARTS.has(base)) return true;
  const head = base.split(/[._-]/)[0] ?? "";
  return head !== base && ROLE_LOCAL_PARTS.has(head);
}
