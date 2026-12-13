/**
 * Inputs for Job Score v0.1.
 * Industry, headcount, region, remote flags, and tech labels are not fields
 * here. The scorer cannot read them because they are not on this type.
 */

export interface ShadowListing {
  id: string;
  companyId: string;
  title: string;
  department?: string | null | undefined;
  location?: string | null | undefined;
  applyType: string;
  applyTarget: string;
  firstSeenAt: number;
  lastSeenAt: number;
  linkStatus?: string | null | undefined;
  lastVerifiedAt?: number | null | undefined;
  salaryMin?: number | null | undefined;
  salaryMax?: number | null | undefined;
  descriptionLength: number;
}

export interface ScoreComponentPoints {
  link: number;
  freshness: number;
  pay: number;
  apply: number;
  posting: number;
  uniqueness: number;
}

export interface ScoreCap {
  id: string;
  ceiling: number;
}

export type ScoreGrade = "A" | "B" | "C" | "D" | "E" | "N/A";

export interface JobScore {
  score: number | null;
  grade: ScoreGrade;
  components: ScoreComponentPoints;
  raw: number;
  caps: ScoreCap[];
  appliedCap: ScoreCap | null;
  flags: string[];
  evaluable: boolean;
}

export interface CompanyComponentPoints {
  depth: number;
  linkIntegrity: number;
  freshness: number;
  velocity: number;
  pay: number;
  apply: number;
  integrity: number;
}

export interface CompanyScore {
  score: number | null;
  grade: ScoreGrade;
  components: CompanyComponentPoints | null;
  caps: ScoreCap[];
  flags: string[];
  scoreableJobs: number;
}
