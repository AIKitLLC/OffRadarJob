import { nonJobReason } from "../non-job-rules.js";

const LOCATION_PLACEHOLDERS = new Set(["on-site / hybrid", "remote"]);

/** A department title, a question title, or a blog/news/culture URL. */
export function isNonPosting(input: {
  title: string;
  department?: string | null | undefined;
  applyTarget?: string | null | undefined;
}): boolean {
  const reason = nonJobReason({
    title: input.title,
    department: input.department,
    applyTarget: input.applyTarget,
    companyName: "company",
    companyDomain: "example.com",
  });
  return (
    reason === "title_equals_department" ||
    reason === "question_title" ||
    reason === "non_job_path" ||
    reason === "non_job_title"
  );
}

/** Two points when the location is not empty and not a placeholder. */
export function specificLocationPoints(location: string | null | undefined): number {
  const value = (location ?? "").trim().toLowerCase();
  if (!value || LOCATION_PLACEHOLDERS.has(value)) return 0;
  return 2;
}

export function postingQualityPoints(input: {
  title: string;
  department?: string | null | undefined;
  applyTarget?: string | null | undefined;
  location?: string | null | undefined;
  descriptionLength: number;
}): { points: number; realPosting: boolean } {
  const realPosting = !isNonPosting(input);
  const description = input.descriptionLength >= 500 ? 4 : 0;
  const points = (realPosting ? 4 : 0) + description + specificLocationPoints(input.location);
  return { points, realPosting };
}
