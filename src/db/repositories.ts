import { isAcceptableApplyTarget } from "../services/link-checker.js";
import { classifyApplyTarget, publicApplyTarget } from "../quality/apply-target-class.js";
import { stampApplyTargetQuality } from "../quality/apply-apply-target-fix.js";
import { loadDedupListings, refreshCanonicalPosting, applyPostingDedupPlan } from "../quality/apply-posting-dedup.js";
import { decideIngestDedup } from "../quality/posting-dedup-plan.js";
import { preferredCompanyName } from "../quality/company-display-name.js";
import { loadQualityAllowlist } from "../quality/apply-non-job-filter.js";
import { isQualityAllowlisted, nonJobReason } from "../quality/non-job-rules.js";
import { ID1Database } from "./types.js";
import {
  Company,
  CompanySchema,
  CareerPage,
  CareerPageSchema,
  Job,
  JobSchema,
  CrawlLog,
  CrawlLogSchema,
  CrawlTask,
  CrawlTaskSchema,
  CrawlTaskStatus,
  User,
  CvVersion,
  AuthSession,
  SystemSetting,
  LlmFeedback,
  LlmFeedbackSchema,
  FeedbackType,
  FeedbackSentiment,
  FeedbackStatus,
  UserSubscription,
  SubscriptionFrequency,
} from "../types/domain.js";
import { buildStateSqlCondition, getUsState } from "../utils/us-states.js";
import { ignoredSourceSql } from "../utils/source-policy.js";
import {
  buildRemoteScopeSqlCondition,
  classifyRemoteWork,
  type CanonicalEmploymentType,
  type RemoteScopeFilter,
} from "../utils/remote-classifier.js";

export const MIDWEST_COMPANY_SQL_CONDITION = `(
  COALESCE(location_hint, '') LIKE '%midwest%' 
  OR COALESCE(location_hint, '') LIKE '%illinois%' 
  OR COALESCE(location_hint, '') LIKE '%indiana%' 
  OR COALESCE(location_hint, '') LIKE '%wisconsin%' 
  OR COALESCE(location_hint, '') LIKE '%minnesota%' 
  OR COALESCE(location_hint, '') LIKE '%ohio%' 
  OR COALESCE(location_hint, '') LIKE '%michigan%' 
  OR COALESCE(location_hint, '') LIKE '%missouri%' 
  OR COALESCE(location_hint, '') LIKE '%iowa%' 
  OR COALESCE(location_hint, '') LIKE '%kansas%' 
  OR COALESCE(location_hint, '') LIKE '%nebraska%' 
  OR COALESCE(location_hint, '') LIKE '%north dakota%' 
  OR COALESCE(location_hint, '') LIKE '%south dakota%' 
  OR COALESCE(location_hint, '') LIKE '%chicago%' 
  OR COALESCE(location_hint, '') LIKE '%indianapolis%' 
  OR COALESCE(location_hint, '') LIKE '%minneapolis%' 
  OR COALESCE(location_hint, '') LIKE '%madison%' 
  OR COALESCE(location_hint, '') LIKE '%cincinnati%' 
  OR COALESCE(location_hint, '') LIKE '%columbus%' 
  OR COALESCE(location_hint, '') LIKE '%cleveland%' 
  OR COALESCE(location_hint, '') LIKE '%detroit%' 
  OR COALESCE(location_hint, '') LIKE '%ann arbor%' 
  OR COALESCE(location_hint, '') LIKE '%milwaukee%' 
  OR COALESCE(location_hint, '') LIKE '%st. louis%' 
  OR COALESCE(location_hint, '') LIKE '%des moines%' 
  OR COALESCE(location_hint, '') LIKE '%omaha%' 
  OR COALESCE(location_hint, '') LIKE '%fargo%' 
  OR COALESCE(location_hint, '') LIKE '%sioux falls%' 
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, il %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, in %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wi %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mn %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, oh %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mi %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mo %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ia %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ks %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ne %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nd %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, sd %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, il,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, in,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wi,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mn,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, oh,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mi,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mo,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ia,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ks,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ne,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nd,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, sd,%'
)`;

export const WEST_COMPANY_SQL_CONDITION = `(
  COALESCE(location_hint, '') LIKE '%west coast%'
  OR COALESCE(location_hint, '') LIKE '%california%'
  OR COALESCE(location_hint, '') LIKE '%san francisco%'
  OR COALESCE(location_hint, '') LIKE '%silicon valley%'
  OR COALESCE(location_hint, '') LIKE '%san jose%'
  OR COALESCE(location_hint, '') LIKE '%los angeles%'
  OR COALESCE(location_hint, '') LIKE '%san diego%'
  OR COALESCE(location_hint, '') LIKE '%oakland%'
  OR COALESCE(location_hint, '') LIKE '%seattle%'
  OR COALESCE(location_hint, '') LIKE '%bellevue%'
  OR COALESCE(location_hint, '') LIKE '%portland%'
  OR COALESCE(location_hint, '') LIKE '%oregon%'
  OR (
    COALESCE(location_hint, '') LIKE '%washington%'
    AND LOWER(COALESCE(location_hint, '')) NOT LIKE '%washington, dc%'
    AND LOWER(COALESCE(location_hint, '')) NOT LIKE '%washington, d.c.%'
    AND LOWER(COALESCE(location_hint, '')) NOT LIKE '%district of columbia%'
  )
  OR COALESCE(location_hint, '') LIKE '%nevada%'
  OR COALESCE(location_hint, '') LIKE '%las vegas%'
  OR COALESCE(location_hint, '') LIKE '%hawaii%'
  OR COALESCE(location_hint, '') LIKE '%honolulu%'
  OR COALESCE(location_hint, '') LIKE '%alaska%'
  OR COALESCE(location_hint, '') LIKE '%anchorage%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ca %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ca,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wa %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wa,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, or %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, or,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nv %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nv,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, hi %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, hi,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ak %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ak,%'
)`;

export const NORTHEAST_COMPANY_SQL_CONDITION = `(
  COALESCE(location_hint, '') LIKE '%new york%'
  OR COALESCE(location_hint, '') LIKE '%nyc%'
  OR COALESCE(location_hint, '') LIKE '%brooklyn%'
  OR COALESCE(location_hint, '') LIKE '%manhattan%'
  OR COALESCE(location_hint, '') LIKE '%massachusetts%'
  OR COALESCE(location_hint, '') LIKE '%boston%'
  OR COALESCE(location_hint, '') LIKE '%cambridge%'
  OR COALESCE(location_hint, '') LIKE '%somerville%'
  OR COALESCE(location_hint, '') LIKE '%pennsylvania%'
  OR COALESCE(location_hint, '') LIKE '%philadelphia%'
  OR COALESCE(location_hint, '') LIKE '%pittsburgh%'
  OR COALESCE(location_hint, '') LIKE '%new jersey%'
  OR COALESCE(location_hint, '') LIKE '%connecticut%'
  OR COALESCE(location_hint, '') LIKE '%rhode island%'
  OR COALESCE(location_hint, '') LIKE '%providence%'
  OR COALESCE(location_hint, '') LIKE '%vermont%'
  OR COALESCE(location_hint, '') LIKE '%burlington%'
  OR COALESCE(location_hint, '') LIKE '%new hampshire%'
  OR COALESCE(location_hint, '') LIKE '%maine%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ny %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ny,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ma %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ma,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, pa %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, pa,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nj %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nj,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ct %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ct,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ri %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, vt %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nh %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, me %'
)`;

export const SOUTH_COMPANY_SQL_CONDITION = `(
  COALESCE(location_hint, '') LIKE '%texas%'
  OR COALESCE(location_hint, '') LIKE '%austin%'
  OR COALESCE(location_hint, '') LIKE '%dallas%'
  OR COALESCE(location_hint, '') LIKE '%houston%'
  OR COALESCE(location_hint, '') LIKE '%florida%'
  OR COALESCE(location_hint, '') LIKE '%miami%'
  OR COALESCE(location_hint, '') LIKE '%tampa%'
  OR COALESCE(location_hint, '') LIKE '%orlando%'
  OR COALESCE(location_hint, '') LIKE '%georgia%'
  OR COALESCE(location_hint, '') LIKE '%atlanta%'
  OR COALESCE(location_hint, '') LIKE '%north carolina%'
  OR COALESCE(location_hint, '') LIKE '%raleigh%'
  OR COALESCE(location_hint, '') LIKE '%durham%'
  OR COALESCE(location_hint, '') LIKE '%charlotte%'
  OR COALESCE(location_hint, '') LIKE '%virginia%'
  OR COALESCE(location_hint, '') LIKE '%arlington%'
  OR COALESCE(location_hint, '') LIKE '%tysons%'
  OR COALESCE(location_hint, '') LIKE '%reston%'
  OR COALESCE(location_hint, '') LIKE '%tennessee%'
  OR COALESCE(location_hint, '') LIKE '%nashville%'
  OR COALESCE(location_hint, '') LIKE '%maryland%'
  OR COALESCE(location_hint, '') LIKE '%baltimore%'
  OR COALESCE(location_hint, '') LIKE '%bethesda%'
  OR COALESCE(location_hint, '') LIKE '%rockville%'
  OR COALESCE(location_hint, '') LIKE '%silver spring%'
  OR COALESCE(location_hint, '') LIKE '%district of columbia%'
  OR COALESCE(location_hint, '') LIKE '%washington, dc%'
  OR COALESCE(location_hint, '') LIKE '%washington, d.c.%'
  OR COALESCE(location_hint, '') LIKE '%delaware%'
  OR COALESCE(location_hint, '') LIKE '%wilmington%'
  OR COALESCE(location_hint, '') LIKE '%west virginia%'
  OR COALESCE(location_hint, '') LIKE '%morgantown%'
  OR COALESCE(location_hint, '') LIKE '%huntsville%'
  OR COALESCE(location_hint, '') LIKE '%bentonville%'
  OR COALESCE(location_hint, '') LIKE '%south carolina%'
  OR COALESCE(location_hint, '') LIKE '%alabama%'
  OR COALESCE(location_hint, '') LIKE '%louisiana%'
  OR COALESCE(location_hint, '') LIKE '%kentucky%'
  OR COALESCE(location_hint, '') LIKE '%oklahoma%'
  OR COALESCE(location_hint, '') LIKE '%arkansas%'
  OR COALESCE(location_hint, '') LIKE '%mississippi%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, tx %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, tx,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, fl %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, fl,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ga %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ga,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nc %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nc,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, va %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, va,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, tn %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, md %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, md,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, dc %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, dc,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, de %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, de,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wv %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, sc %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, al %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, la %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ok %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ky %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ms %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ar %'
)`;

export const MOUNTAIN_COMPANY_SQL_CONDITION = `(
  COALESCE(location_hint, '') LIKE '%colorado%'
  OR COALESCE(location_hint, '') LIKE '%denver%'
  OR COALESCE(location_hint, '') LIKE '%boulder%'
  OR COALESCE(location_hint, '') LIKE '%utah%'
  OR COALESCE(location_hint, '') LIKE '%salt lake%'
  OR COALESCE(location_hint, '') LIKE '%provo%'
  OR COALESCE(location_hint, '') LIKE '%lehi%'
  OR COALESCE(location_hint, '') LIKE '%arizona%'
  OR COALESCE(location_hint, '') LIKE '%phoenix%'
  OR COALESCE(location_hint, '') LIKE '%scottsdale%'
  OR COALESCE(location_hint, '') LIKE '%tempe%'
  OR COALESCE(location_hint, '') LIKE '%idaho%'
  OR COALESCE(location_hint, '') LIKE '%boise%'
  OR COALESCE(location_hint, '') LIKE '%new mexico%'
  OR COALESCE(location_hint, '') LIKE '%albuquerque%'
  OR COALESCE(location_hint, '') LIKE '%santa fe%'
  OR COALESCE(location_hint, '') LIKE '%montana%'
  OR COALESCE(location_hint, '') LIKE '%bozeman%'
  OR COALESCE(location_hint, '') LIKE '%wyoming%'
  OR COALESCE(location_hint, '') LIKE '%cheyenne%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, co %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, co,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ut %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, ut,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, az %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, az,%'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, id %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, nm %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, mt %'
  OR (' ' || COALESCE(location_hint, '') || ' ') LIKE '%, wy %'
)`;

function detectFromText(text: string, rawText: string): "midwest" | "west" | "northeast" | "south" | "mountain" | null {
  const combined = text.toLowerCase();

  // 1. Midwest
  if (
    combined.includes("midwest") ||
    /\b(illinois|indiana|wisconsin|minnesota|ohio|michigan|missouri|iowa|kansas|nebraska|north dakota|south dakota|chicago|indianapolis|minneapolis|madison|cincinnati|columbus|cleveland|detroit|ann arbor|milwaukee|st\. louis|des moines|omaha|fargo|sioux falls)\b/i.test(combined) ||
    /(?:,\s*|\s+)(IL|IN|WI|MN|OH|MI|MO|IA|KS|NE|ND|SD)(?:\s+|,|$)/.test(rawText)
  ) {
    return "midwest";
  }

  // 2. Washington, DC / DMV before bare "washington" (West)
  if (
    /\b(district of columbia|washington,\s*d\.?c\.?)\b/i.test(combined) ||
    /(?:,\s*|\s+)(DC)(?:\s+|,|$)/.test(rawText)
  ) {
    return "south";
  }

  // 3. West
  if (
    combined.includes("west coast") ||
    combined.includes("pacific") ||
    /\b(california|washington|oregon|nevada|hawaii|alaska|san francisco|silicon valley|san jose|los angeles|san diego|oakland|seattle|bellevue|portland|sacramento|las vegas|reno|irvine|sunnyvale|mountain view|palo alto|honolulu|anchorage)\b/i.test(combined) ||
    /(?:,\s*|\s+)(CA|WA|OR|NV|HI|AK)(?:\s+|,|$)/.test(rawText)
  ) {
    return "west";
  }

  // 4. Northeast
  if (
    combined.includes("northeast") ||
    combined.includes("new england") ||
    /\b(new york|nyc|brooklyn|manhattan|massachusetts|boston|cambridge|pennsylvania|philadelphia|pittsburgh|new jersey|connecticut|rhode island|vermont|new hampshire|maine|somerville|providence|burlington)\b/i.test(combined) ||
    /(?:,\s*|\s+)(NY|MA|PA|NJ|CT|RI|NH|VT|ME)(?:\s+|,|$)/.test(rawText)
  ) {
    return "northeast";
  }

  // 5. South
  if (
    combined.includes("southeast") ||
    combined.includes("southwest") ||
    /\b(texas|austin|dallas|houston|florida|miami|tampa|orlando|georgia|atlanta|north carolina|raleigh|durham|charlotte|virginia|arlington|tysons|reston|tennessee|nashville|maryland|baltimore|bethesda|rockville|silver spring|delaware|wilmington|west virginia|morgantown|south carolina|alabama|huntsville|louisiana|new orleans|kentucky|oklahoma|arkansas|bentonville|mississippi)\b/i.test(combined) ||
    /(?:,\s*|\s+)(TX|FL|GA|NC|VA|TN|SC|AL|LA|OK|KY|MS|AR|MD|DE|WV|DC)(?:\s+|,|$)/.test(rawText)
  ) {
    return "south";
  }

  // 6. Mountain
  if (
    combined.includes("mountain") ||
    /\b(colorado|denver|boulder|utah|salt lake|provo|lehi|arizona|phoenix|scottsdale|tempe|idaho|boise|montana|bozeman|wyoming|cheyenne|new mexico|albuquerque|santa fe)\b/i.test(combined) ||
    /(?:,\s*|\s+)(CO|UT|AZ|ID|MT|WY|NM)(?:\s+|,|$)/.test(rawText)
  ) {
    return "mountain";
  }

  return null;
}

const EXPLICIT_NON_US_LOCATION_RE =
  /\b(london|united kingdom|uk|amsterdam|netherlands|berlin|munich|germany|paris|france|dublin|ireland|zurich|switzerland|stockholm|sweden|warsaw|poland|madrid|barcelona|spain|milan|rome|italy|lisbon|portugal|sao paulo|brazil|buenos aires|argentina|mexico city|mexico|toronto|vancouver|montreal|canada|tokyo|japan|singapore|sydney|melbourne|australia|bengaluru|bangalore|mumbai|india|tel aviv|israel|shanghai|beijing|china|seoul|korea|vietnam|hanoi|ho chi minh|emea|europe|eu|apac|latam)\b/i;

export function isExplicitNonUsLocation(location: string | null | undefined): boolean {
  if (!location || !location.trim()) return false;
  return EXPLICIT_NON_US_LOCATION_RE.test(location);
}

export function detectUsRegion(
  location?: string | null,
  locationHint?: string | null,
  remoteScope?: string | null,
  isRemote?: boolean
): "midwest" | "west" | "northeast" | "south" | "mountain" | "remote" | "other" {
  // 1. Explicit job location takes top precedence
  if (location && location.trim()) {
    const fromLoc = detectFromText(location, location);
    if (fromLoc) return fromLoc;
    // Do not fall back to a company's Midwest/US locationHint when the job itself names a non-US location.
    if (isExplicitNonUsLocation(location)) {
      return isRemote || /\bremote\b/i.test(location) ? "remote" : "other";
    }
  }

  // 2. Explicit remoteScope
  if (remoteScope && remoteScope.trim()) {
    const fromScope = detectFromText(remoteScope, remoteScope);
    if (fromScope) return fromScope;
  }

  // 3. Company location hint fallback
  if (locationHint && locationHint.trim()) {
    const fromHint = detectFromText(locationHint, locationHint);
    if (fromHint) return fromHint;
  }

  // 4. Generic Remote
  const combined = `${location ?? ""} ${locationHint ?? ""} ${remoteScope ?? ""}`.toLowerCase();
  if (isRemote || combined.includes("remote") || combined.includes("worldwide") || combined.includes("anywhere")) {
    return "remote";
  }

  return "other";
}

export class CompanyRepository {
  constructor(private readonly db: ID1Database) {}

  public async upsert(company: Company, insertOnly = false): Promise<void> {
    const displayName = preferredCompanyName(company.name, company.domain).name;
    const query = `
      INSERT INTO companies (
        id, domain, name, tagline, description, website_url,
        logo_url, industry, tech_stack, social_links,
        contact_email, headcount_estimate, location_hint, discovery_source,
        funding_stage, total_funding, valuation_estimate, company_tier,
        primary_department, hiring_departments_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(domain) ${insertOnly ? "DO NOTHING" : `DO UPDATE SET
        name = excluded.name,
        tagline = COALESCE(excluded.tagline, companies.tagline),
        description = COALESCE(excluded.description, companies.description),
        website_url = excluded.website_url,
        logo_url = COALESCE(excluded.logo_url, companies.logo_url),
        industry = COALESCE(excluded.industry, companies.industry),
        tech_stack = excluded.tech_stack,
        social_links = excluded.social_links,
        contact_email = COALESCE(excluded.contact_email, companies.contact_email),
        headcount_estimate = COALESCE(excluded.headcount_estimate, companies.headcount_estimate),
        location_hint = COALESCE(excluded.location_hint, companies.location_hint),
        funding_stage = COALESCE(excluded.funding_stage, companies.funding_stage),
        total_funding = COALESCE(excluded.total_funding, companies.total_funding),
        valuation_estimate = COALESCE(excluded.valuation_estimate, companies.valuation_estimate),
        company_tier = COALESCE(excluded.company_tier, companies.company_tier),
        primary_department = COALESCE(excluded.primary_department, companies.primary_department),
        hiring_departments_json = CASE WHEN excluded.hiring_departments_json != '{}' THEN excluded.hiring_departments_json ELSE companies.hiring_departments_json END,
        updated_at = excluded.updated_at`}
    `;

    await this.db
      .prepare(query)
      .bind(
        company.id,
        company.domain,
        displayName,
        company.tagline ?? null,
        company.description ?? null,
        company.websiteUrl,
        company.logoUrl ?? null,
        company.industry ?? null,
        JSON.stringify(company.techStack),
        JSON.stringify(company.socialLinks),
        company.contactEmail ?? null,
        company.headcountEstimate ?? null,
        company.locationHint ?? null,
        company.discoverySource,
        company.fundingStage ?? null,
        company.totalFunding ?? null,
        company.valuationEstimate ?? null,
        company.companyTier ?? null,
        company.primaryDepartment ?? null,
        company.hiringDepartments ? JSON.stringify(company.hiringDepartments) : "{}",
        company.createdAt,
        company.updatedAt
      )
      .run();
  }

  public async findByDomain(domain: string): Promise<Company | null> {
    const row = await this.db
      .prepare("SELECT * FROM companies WHERE domain = ? LIMIT 1")
      .bind(domain)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToCompany(row);
  }

  public async findById(id: string): Promise<Company | null> {
    const row = await this.db
      .prepare("SELECT * FROM companies WHERE id = ? LIMIT 1")
      .bind(id)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToCompany(row);
  }

  /** Batch-load companies by ID in bounded chunks to avoid N+1 D1 lookups. */
  public async findByIds(ids: readonly string[]): Promise<Map<string, Company>> {
    const unique = Array.from(new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)));
    const result = new Map<string, Company>();
    if (unique.length === 0) return result;

    const CHUNK_SIZE = 80;
    for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
      const chunk = unique.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      const res = await this.db
        .prepare(`SELECT * FROM companies WHERE id IN (${placeholders}) AND ${ignoredSourceSql("companies")}`)
        .bind(...chunk)
        .all<Record<string, unknown>>();
      for (const row of res.results ?? []) {
        const mapped = this.mapRowToCompany(row);
        result.set(mapped.id, mapped);
      }
    }
    return result;
  }

  public async list(limit = 50, region?: string, excludeDirectory = false): Promise<Company[]> {
    let whereClause = `WHERE ${ignoredSourceSql("companies")}`;
    if (excludeDirectory) whereClause += " AND COALESCE(discovery_source, '') <> 'remote_directory'";
    if (region === "midwest") {
      whereClause += ` AND ${MIDWEST_COMPANY_SQL_CONDITION}`;
    } else if (region === "west") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${WEST_COMPANY_SQL_CONDITION}`;
    } else if (region === "northeast") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${NORTHEAST_COMPANY_SQL_CONDITION}`;
    } else if (region === "south") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${SOUTH_COMPANY_SQL_CONDITION}`;
    } else if (region === "mountain") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${MOUNTAIN_COMPANY_SQL_CONDITION}`;
    }

    const orderByClause = (!region || region === "all")
      ? `ORDER BY (CASE WHEN ${MIDWEST_COMPANY_SQL_CONDITION} THEN 1 ELSE 0 END) DESC, updated_at DESC`
      : `ORDER BY updated_at DESC`;

    const res = await this.db
      .prepare(`SELECT *, (CASE WHEN ${MIDWEST_COMPANY_SQL_CONDITION} THEN 1 ELSE 0 END) AS is_midwest_priority FROM companies ${whereClause} ${orderByClause} LIMIT ?`)
      .bind(limit)
      .all<Record<string, unknown>>();

    return (res.results ?? []).map((r) => this.mapRowToCompany(r));
  }

  public async listPaged(options: {
    page?: number | undefined;
    limit?: number | undefined;
    search?: string | undefined;
    region?: string | undefined;
    state?: string | undefined;
    fundingStage?: string | undefined;
    primaryDepartment?: string | undefined;
  } = {}): Promise<{
    items: Company[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(Math.max(1, options.limit ?? 30), 100);
    const offset = (page - 1) * limit;
    const search = options.search?.trim() ? `%${options.search.trim().toLowerCase()}%` : null;
    const region = options.region && options.region !== "all" ? options.region : null;

    let whereClause = `WHERE ${ignoredSourceSql("companies")}`;
    const bindings: unknown[] = [];

    if (search) {
      whereClause += " AND (LOWER(name) LIKE ? OR LOWER(domain) LIKE ? OR LOWER(COALESCE(industry, '')) LIKE ? OR LOWER(tech_stack) LIKE ? OR LOWER(COALESCE(location_hint, '')) LIKE ?)";
      bindings.push(search, search, search, search, search);
    }
    if (region === "midwest") {
      whereClause += ` AND ${MIDWEST_COMPANY_SQL_CONDITION}`;
    } else if (region === "west") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${WEST_COMPANY_SQL_CONDITION}`;
    } else if (region === "northeast") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${NORTHEAST_COMPANY_SQL_CONDITION}`;
    } else if (region === "south") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${SOUTH_COMPANY_SQL_CONDITION}`;
    } else if (region === "mountain") {
      whereClause += ` AND NOT ${MIDWEST_COMPANY_SQL_CONDITION} AND ${MOUNTAIN_COMPANY_SQL_CONDITION}`;
    }

    if (options.state && options.state !== "all") {
      const stateCond = buildStateSqlCondition(options.state, "location_hint");
      whereClause += ` AND ${stateCond.sql}`;
      bindings.push(...stateCond.bindings);
    }

    if (options.fundingStage && options.fundingStage !== "all") {
      const normStage = options.fundingStage.toLowerCase().trim();
      const spaceStage = normStage.replace(/_/g, " ");
      const underscoreStage = normStage.replace(/\s+/g, "_");
      whereClause += " AND (LOWER(funding_stage) = ? OR LOWER(funding_stage) = ? OR REPLACE(LOWER(funding_stage), ' ', '_') = ?)";
      bindings.push(normStage, spaceStage, underscoreStage);
    }

    if (options.primaryDepartment && options.primaryDepartment !== "all") {
      whereClause += " AND LOWER(primary_department) = ?";
      bindings.push(options.primaryDepartment.toLowerCase().trim());
    }

    const countSql = `SELECT COUNT(*) as total FROM companies ${whereClause}`;
    const orderByClause = (!region || region === "all")
      ? `ORDER BY (CASE WHEN ${MIDWEST_COMPANY_SQL_CONDITION} THEN 1 ELSE 0 END) DESC, updated_at DESC`
      : `ORDER BY updated_at DESC`;
    const itemsSql = `
      SELECT *, 
        (CASE WHEN ${MIDWEST_COMPANY_SQL_CONDITION} THEN 1 ELSE 0 END) AS is_midwest_priority 
      FROM companies 
      ${whereClause} 
      ${orderByClause} 
      LIMIT ? OFFSET ?
    `;

    const [countRes, itemsRes] = await Promise.all([
      this.db.prepare(countSql).bind(...bindings).first<{ total: number }>(),
      this.db.prepare(itemsSql).bind(...bindings, limit, offset).all<Record<string, unknown>>(),
    ]);

    const total = Number(countRes?.total ?? 0);
    const totalPages = Math.ceil(total / limit) || 1;
    const items = (itemsRes.results ?? []).map((r) => this.mapRowToCompany(r));

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    };
  }

  public async count(): Promise<number> {
    const res = await this.db
      .prepare(`SELECT COUNT(*) as count FROM companies WHERE ${ignoredSourceSql("companies")}`)
      .first<{ count: number }>();
    return res?.count ?? 0;
  }

  /**
   * Recalculates department hiring distribution and primary department for a company.
   */
  public async recalculateDepartmentWeights(companyId: string): Promise<{
    totalOpenJobs: number;
    primaryDepartment: string;
    breakdown: Record<string, { count: number; percentage: number }>;
  } | null> {
    const query = `
      SELECT 
        COALESCE(NULLIF(TRIM(department), ''), 'General') as dept,
        COUNT(*) as cnt
      FROM jobs
      WHERE company_id = ? AND status = 'open'
      GROUP BY dept
      ORDER BY cnt DESC
    `;
    const res = await this.db.prepare(query).bind(companyId).all<{ dept: string; cnt: number }>();
    const rows = res.results || [];
    if (rows.length === 0) {
      return null;
    }

    const totalOpenJobs = rows.reduce((sum, r) => sum + Number(r.cnt), 0);
    const breakdown: Record<string, { count: number; percentage: number }> = {};
    const primaryDepartment = rows[0]?.dept || "General";

    for (const r of rows) {
      const count = Number(r.cnt);
      const percentage = totalOpenJobs > 0 ? Math.round((count / totalOpenJobs) * 1000) / 10 : 0;
      breakdown[r.dept] = { count, percentage };
    }

    const updateQuery = `
      UPDATE companies 
      SET primary_department = ?,
          hiring_departments_json = ?,
          updated_at = ?
      WHERE id = ?
    `;
    await this.db.prepare(updateQuery).bind(
      primaryDepartment,
      JSON.stringify(breakdown),
      Date.now(),
      companyId
    ).run();

    return {
      totalOpenJobs,
      primaryDepartment,
      breakdown,
    };
  }

  /**
   * Backfills department weights across all companies with active jobs.
   */
  public async backfillAllDepartmentWeights(): Promise<{ updatedCount: number }> {
    const compRes = await this.db.prepare(
      "SELECT DISTINCT company_id FROM jobs WHERE status = 'open'"
    ).all<{ company_id: string }>();
    const companyIds = (compRes.results || []).map((r) => r.company_id);

    let updatedCount = 0;
    for (const cid of companyIds) {
      const metrics = await this.recalculateDepartmentWeights(cid);
      if (metrics) updatedCount++;
    }
    return { updatedCount };
  }

  private mapRowToCompany(row: Record<string, unknown>): Company {
    let techStack: string[] = [];
    try {
      techStack = typeof row["tech_stack"] === "string" ? JSON.parse(row["tech_stack"] as string) : [];
    } catch {}
    let socialLinks: Record<string, string> = {};
    try {
      socialLinks = typeof row["social_links"] === "string" ? JSON.parse(row["social_links"] as string) : {};
    } catch {}

    const locHint = row["location_hint"] != null ? String(row["location_hint"]) : null;
    const detectedRegion = detectUsRegion(null, locHint, null, false);
    const isMidwestMatch = Number(row["is_midwest_priority"] ?? 0) === 1 || detectedRegion === "midwest";

    let hiringDepartments: Record<string, { count: number; percentage: number }> | undefined = undefined;
    if (typeof row["hiring_departments_json"] === "string" && row["hiring_departments_json"] !== "{}") {
      try {
        hiringDepartments = JSON.parse(row["hiring_departments_json"] as string);
      } catch {}
    }

    return {
      id: String(row["id"]),
      domain: String(row["domain"]),
      name: String(row["name"]),
      tagline: row["tagline"] != null ? String(row["tagline"]) : undefined,
      description: row["description"] != null ? String(row["description"]) : undefined,
      websiteUrl: String(row["website_url"]),
      logoUrl: row["logo_url"] != null ? String(row["logo_url"]) : undefined,
      industry: row["industry"] != null ? String(row["industry"]) : undefined,
      techStack,
      socialLinks,
      contactEmail: row["contact_email"] != null ? String(row["contact_email"]) : undefined,
      headcountEstimate: row["headcount_estimate"] != null ? String(row["headcount_estimate"]) : undefined,
      locationHint: locHint ?? undefined,
      discoverySource: String(row["discovery_source"] ?? "seed"),
      isMidwest: isMidwestMatch,
      usRegion: detectedRegion,
      fundingStage: row["funding_stage"] != null ? String(row["funding_stage"]) : undefined,
      totalFunding: row["total_funding"] != null ? String(row["total_funding"]) : undefined,
      valuationEstimate: row["valuation_estimate"] != null ? String(row["valuation_estimate"]) : undefined,
      companyTier: row["company_tier"] != null ? String(row["company_tier"]) : undefined,
      primaryDepartment: row["primary_department"] != null ? String(row["primary_department"]) : undefined,
      hiringDepartments,
      createdAt: Number(row["created_at"]),
      updatedAt: Number(row["updated_at"]),
    };
  }
}

export class CareerPageRepository {
  constructor(private readonly db: ID1Database) {}

  public async upsert(page: CareerPage, preserveOwner = false): Promise<void> {
    const query = `
      INSERT INTO career_pages (
        id, company_id, url, page_type, status, content_hash,
        last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(url) DO UPDATE SET
        status = excluded.status,
        content_hash = COALESCE(excluded.content_hash, career_pages.content_hash),
        last_checked_at = excluded.last_checked_at
      ${preserveOwner ? "WHERE career_pages.company_id = excluded.company_id" : ""}
    `;

    await this.db
      .prepare(query)
      .bind(
        page.id,
        page.companyId,
        page.url,
        page.pageType,
        page.status,
        page.contentHash ?? null,
        page.lastCheckedAt,
        page.createdAt
      )
      .run();
  }

  public async findByUrl(url: string): Promise<CareerPage | null> {
    const row = await this.db
      .prepare("SELECT * FROM career_pages WHERE url = ? LIMIT 1")
      .bind(url)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToCareerPage(row);
  }

  public async findByCompanyId(companyId: string): Promise<CareerPage[]> {
    const res = await this.db
      .prepare("SELECT * FROM career_pages WHERE company_id = ?")
      .bind(companyId)
      .all<Record<string, unknown>>();

    return (res.results ?? []).map((r) => this.mapRowToCareerPage(r));
  }

  private mapRowToCareerPage(row: Record<string, unknown>): CareerPage {
    return {
      id: String(row["id"]),
      companyId: String(row["company_id"]),
      url: String(row["url"]),
      pageType: (row["page_type"] as any) ?? "internal_page",
      status: (row["status"] as any) ?? "active",
      contentHash: row["content_hash"] != null ? String(row["content_hash"]) : undefined,
      lastCheckedAt: Number(row["last_checked_at"]),
      createdAt: Number(row["created_at"]),
    };
  }
}

const MIDWEST_TERMS = [
  "midwest",
  "illinois",
  "indiana",
  "wisconsin",
  "minnesota",
  "ohio",
  "michigan",
  "missouri",
  "iowa",
  "kansas",
  "nebraska",
  "north dakota",
  "south dakota",
  "chicago",
  "indianapolis",
  "minneapolis",
  "madison",
  "cincinnati",
  "columbus",
  "cleveland",
  "detroit",
  "ann arbor",
  "milwaukee",
  "st. louis",
  "des moines",
  "omaha",
  "fargo",
  "sioux falls",
] as const;

const MIDWEST_STATE_CODES = ["il", "in", "wi", "mn", "oh", "mi", "mo", "ia", "ks", "ne", "nd", "sd"] as const;

/**
 * Joins SQL OR clauses as a balanced binary tree so expression AST depth stays
 * O(log2 N) (<= ~12) instead of O(N), staying well under Cloudflare D1's
 * SQLITE_MAX_EXPR_DEPTH = 100 compile-time limit.
 */
export function joinBalancedSqlOr(clauses: readonly string[]): string {
  if (clauses.length === 0) return "0";
  if (clauses.length === 1) return clauses[0]!;
  const mid = Math.floor(clauses.length / 2);
  return `(${joinBalancedSqlOr(clauses.slice(0, mid))} OR ${joinBalancedSqlOr(clauses.slice(mid))})`;
}

function buildMidwestMatchSql(textExpr: string, codeExpr: string): string {
  const termChecks = MIDWEST_TERMS.map((t) => `${textExpr} LIKE '%${t}%'`);
  const codeChecks = MIDWEST_STATE_CODES.flatMap((c) => [
    `${codeExpr} LIKE '%, ${c} %'`,
    `${codeExpr} LIKE '%, ${c},%'`,
    `${codeExpr} LIKE '%, ${c}'`,
  ]);
  return joinBalancedSqlOr([...termChecks, ...codeChecks]);
}

const JOB_MIDWEST_SQL_CONDITION = buildMidwestMatchSql(
  "(COALESCE(j.location,'')||' '||COALESCE(j.remote_scope,''))",
  "(' '||COALESCE(j.location,''))"
);

const COMPANY_MIDWEST_HINT_SQL_CONDITION = buildMidwestMatchSql(
  "COALESCE(c.location_hint,'')",
  "(' '||COALESCE(c.location_hint,''))"
);

const JOB_NON_MIDWEST_REGION_TOKENS = [
  "west coast",
  "california",
  "san francisco",
  "silicon valley",
  "san jose",
  "los angeles",
  "san diego",
  "oakland",
  "seattle",
  "bellevue",
  "portland",
  "oregon",
  "nevada",
  "las vegas",
  "hawaii",
  "honolulu",
  "alaska",
  "anchorage",
  "new york",
  "nyc",
  "brooklyn",
  "manhattan",
  "massachusetts",
  "boston",
  "cambridge",
  "somerville",
  "pennsylvania",
  "philadelphia",
  "pittsburgh",
  "new jersey",
  "connecticut",
  "rhode island",
  "providence",
  "vermont",
  "burlington",
  "new hampshire",
  "maine",
  "texas",
  "austin",
  "dallas",
  "houston",
  "florida",
  "miami",
  "tampa",
  "orlando",
  "georgia",
  "atlanta",
  "north carolina",
  "raleigh",
  "durham",
  "charlotte",
  "virginia",
  "arlington",
  "tysons",
  "reston",
  "tennessee",
  "nashville",
  "maryland",
  "baltimore",
  "district of columbia",
  "washington, dc",
  "washington, d.c.",
  "colorado",
  "denver",
  "boulder",
  "utah",
  "salt lake",
  "arizona",
  "phoenix",
  "scottsdale",
  "tempe",
  "idaho",
  "boise",
  "montana",
  "bozeman",
  "wyoming",
  "new mexico",
  "albuquerque",
  // Explicit non-US locales (careful not to substring-match 'milwaukee' with 'uk' or 'indiana' with 'india')
  "london",
  "united kingdom",
  "- uk",
  ", uk",
  " uk ",
  "(uk)",
  "amsterdam",
  "netherlands",
  "berlin",
  "munich",
  "germany",
  "paris",
  "france",
  "dublin",
  "ireland",
  "zurich",
  "switzerland",
  "stockholm",
  "sweden",
  "warsaw",
  "poland",
  "madrid",
  "barcelona",
  "spain",
  "milan",
  "rome",
  "italy",
  "lisbon",
  "portugal",
  "sao paulo",
  "brazil",
  "buenos aires",
  "argentina",
  "mexico city",
  "mexico",
  "toronto",
  "vancouver",
  "montreal",
  "canada",
  "tokyo",
  "japan",
  "singapore",
  "sydney",
  "melbourne",
  "australia",
  "bengaluru",
  "bangalore",
  "mumbai",
  ", india",
  " india ",
  "- india",
  "tel aviv",
  "israel",
  "shanghai",
  "beijing",
  "china",
  "seoul",
  "korea",
  "vietnam",
  "hanoi",
  "ho chi minh",
  "emea",
  "europe",
  "apac",
  "latam",
] as const;

const NON_MIDWEST_STATE_CODES = [
  "ca", "wa", "or", "nv", "hi", "ak",
  "ny", "ma", "pa", "nj", "ct", "ri", "vt", "nh", "me",
  "tx", "fl", "ga", "nc", "va", "tn", "md", "dc", "sc", "al", "la", "ok", "ky", "ms", "ar", "de", "wv",
  "co", "ut", "az", "id", "mt", "wy", "nm",
] as const;

const JOB_EXPLICIT_NON_MIDWEST_SQL_CONDITION = joinBalancedSqlOr([
  ...JOB_NON_MIDWEST_REGION_TOKENS.map((t) => `j.location LIKE '%${t}%'`),
  ...NON_MIDWEST_STATE_CODES.flatMap((c) => [
    `j.location LIKE '%, ${c} %'`,
    `j.location LIKE '%, ${c},%'`,
    `j.location LIKE '%, ${c}'`,
  ]),
  "j.location LIKE '% uk'",
]);

export const MIDWEST_SQL_CONDITION = `(
  ${JOB_MIDWEST_SQL_CONDITION}
  OR (
    ${COMPANY_MIDWEST_HINT_SQL_CONDITION}
    AND NOT ${JOB_EXPLICIT_NON_MIDWEST_SQL_CONDITION}
  )
)`;

export const WEST_SQL_CONDITION = `(
  (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%west coast%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%california%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%san francisco%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%silicon valley%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%san jose%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%los angeles%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%san diego%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%oakland%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%seattle%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%bellevue%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%portland%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%oregon%'
  OR (
    (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%washington%'
    AND LOWER(COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '')) NOT LIKE '%washington, dc%'
    AND LOWER(COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '')) NOT LIKE '%washington, d.c.%'
    AND LOWER(COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '')) NOT LIKE '%district of columbia%'
  )
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%nevada%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%las vegas%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%hawaii%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%honolulu%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%alaska%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%anchorage%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ca %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ca,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, wa %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, wa,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, or %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, or,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nv %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nv,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, hi %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, hi,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ak %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ak,%'
)`;

export const NORTHEAST_SQL_CONDITION = `(
  (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%new york%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%nyc%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%brooklyn%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%manhattan%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%massachusetts%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%boston%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%cambridge%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%somerville%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%pennsylvania%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%philadelphia%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%pittsburgh%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%new jersey%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%connecticut%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%rhode island%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%providence%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%vermont%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%burlington%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%new hampshire%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%maine%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ny %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ny,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ma %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ma,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, pa %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, pa,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nj %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nj,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ct %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ct,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ri %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, vt %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nh %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, me %'
)`;

export const SOUTH_SQL_CONDITION = `(
  (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%texas%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%austin%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%dallas%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%houston%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%florida%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%miami%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%tampa%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%orlando%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%georgia%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%atlanta%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%north carolina%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%raleigh%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%durham%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%charlotte%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%virginia%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%arlington%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%tysons%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%reston%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%tennessee%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%nashville%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%maryland%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%baltimore%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%bethesda%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%rockville%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%silver spring%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%district of columbia%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%washington, dc%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%washington, d.c.%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%delaware%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%wilmington%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%west virginia%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%morgantown%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%huntsville%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%bentonville%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%south carolina%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%alabama%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%louisiana%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%kentucky%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%oklahoma%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%arkansas%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%mississippi%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, tx %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, tx,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, fl %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, fl,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ga %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ga,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nc %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nc,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, va %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, va,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, tn %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, md %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, md,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, dc %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, dc,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, de %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, de,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, wv %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, sc %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, al %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, la %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ok %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ky %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ms %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ar %'
)`;

export const MOUNTAIN_SQL_CONDITION = `(
  (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%colorado%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%denver%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%boulder%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%utah%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%salt lake%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%provo%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%lehi%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%arizona%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%phoenix%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%scottsdale%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%tempe%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%idaho%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%boise%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%new mexico%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%albuquerque%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%santa fe%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%montana%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%bozeman%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%wyoming%'
  OR (COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ' || COALESCE(j.remote_scope, '') || ' ') LIKE '%cheyenne%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, co %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, co,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ut %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, ut,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, az %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, az,%'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, id %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, nm %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, mt %'
  OR (' ' || COALESCE(j.location, '') || ' ' || COALESCE(c.location_hint, '') || ' ') LIKE '%, wy %'
)`;

/** Public listings only show open jobs, never a Cloudflare obfuscation URL, and never a labeled landing page. */
export const OPEN_JOB_SQL =
  "j.status = 'open' AND LOWER(COALESCE(j.apply_target, '')) NOT LIKE '%/cdn-cgi/%' AND COALESCE(j.apply_target_quality, '') != 'listing'";

/** Exclude j.raw_content from list/paged projections to keep D1 payloads and Worker JSON lean. */
export const JOB_LIST_COLUMNS = [
  "j.id",
  "j.company_id",
  "j.career_page_id",
  "j.title",
  "j.department",
  "j.seniority_level",
  "j.tech_category",
  "j.is_tech_role",
  "j.employment_type",
  "j.location",
  "j.is_remote",
  "j.remote_scope",
  "j.salary_min",
  "j.salary_max",
  "j.salary_currency",
  "j.skills",
  "j.description_summary",
  "j.apply_type",
  "j.apply_target",
  "j.status",
  "j.content_hash",
  "j.first_seen_at",
  "j.last_seen_at",
  "j.posted_at",
  "j.last_verified_at",
  "j.link_status",
  "j.link_checked_at",
  "j.link_fail_count",
  "j.closed_reason",
].join(", ");

const US_ELIGIBLE_REMOTE_SQL =
  "j.is_remote = 1 AND LOWER(COALESCE(j.remote_scope, 'worldwide')) NOT IN ('vietnam_only', 'eu_only', 'apac')";

export class JobRepository {
  constructor(private readonly db: ID1Database) {}

  /**
   * Insert or refresh a job. Returns false (and writes nothing) when the apply
   * target fails ingest validation: LinkedIn, `?error=true`, or a generic careers page.
   * A job closed by the link checker stays closed on re-crawl unless its apply URL changed.
   */
  public async upsert(job: Job): Promise<boolean> {
    const classified = classifyApplyTarget(job.applyType, job.applyTarget);
    const applyType = classified.applyType as Job["applyType"];
    const applyTarget = classified.applyTarget;
    if (!isAcceptableApplyTarget(applyType, applyTarget)) {
      return false;
    }
    const companyRow = await this.db
      .prepare("SELECT name, domain FROM companies WHERE id = ?")
      .bind(job.companyId)
      .first<{ name?: string; domain?: string }>();
    const allowlist = await loadQualityAllowlist(this.db);
    const rejection = isQualityAllowlisted(
      { id: job.id, title: job.title, companyName: companyRow?.name },
      allowlist
    )
      ? null
      : nonJobReason({
          title: job.title,
          department: job.department,
          applyTarget,
          companyName: companyRow?.name,
          companyDomain: companyRow?.domain,
        });
    const storedStatus = rejection ? "rejected" : job.status;
    const deduping = storedStatus === "open";
    let decision: ReturnType<typeof decideIngestDedup> | null = null;
    if (deduping) {
      const incoming = {
        id: job.id,
        companyId: job.companyId,
        title: job.title,
        location: job.location ?? null,
        applyType,
        applyTarget,
        firstSeenAt: job.firstSeenAt,
        status: "open" as const,
      };
      const peers = await loadDedupListings(this.db, job.companyId);
      decision = decideIngestDedup(peers, incoming);
      if (decision.action === "refresh") {
        const canonicalId = decision.canonicalId;
        const canonical = decision.plan.canonicals.find((row) => row.id === canonicalId);
        await refreshCanonicalPosting(
          this.db,
          canonicalId,
          job.lastSeenAt,
          canonical?.locations ?? [],
          canonical?.postingKey ?? "",
          canonical?.applyUrlConflict ?? false
        );
        return true;
      }
    }
    const query = `
      INSERT INTO jobs (
        id, company_id, career_page_id, title, department,
        seniority_level, tech_category, is_tech_role,
        employment_type, location, is_remote, remote_scope,
        salary_min, salary_max, salary_currency, skills,
        description_summary, raw_content, apply_type, apply_target,
        status, content_hash, first_seen_at, last_seen_at, posted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(content_hash) DO UPDATE SET
        title = excluded.title,
        seniority_level = excluded.seniority_level,
        tech_category = excluded.tech_category,
        is_tech_role = excluded.is_tech_role,
        status = CASE
          WHEN jobs.closed_reason = 'link_check' AND jobs.apply_target = excluded.apply_target THEN jobs.status
          ELSE excluded.status
        END,
        closed_reason = CASE
          WHEN jobs.closed_reason = 'link_check' AND jobs.apply_target = excluded.apply_target THEN jobs.closed_reason
          ELSE NULL
        END,
        link_fail_count = CASE WHEN jobs.apply_target = excluded.apply_target THEN jobs.link_fail_count ELSE 0 END,
        last_seen_at = excluded.last_seen_at,
        description_summary = COALESCE(excluded.description_summary, jobs.description_summary),
        apply_type = excluded.apply_type,
        apply_target = excluded.apply_target,
        posted_at = COALESCE(excluded.posted_at, jobs.posted_at)
    `;

    await this.db
      .prepare(query)
      .bind(
        job.id,
        job.companyId,
        job.careerPageId,
        job.title,
        job.department ?? null,
        job.seniorityLevel,
        job.techCategory,
        job.isTechRole ? 1 : 0,
        job.employmentType,
        job.location ?? null,
        job.isRemote ? 1 : 0,
        job.remoteScope,
        job.salaryMin ?? null,
        job.salaryMax ?? null,
        job.salaryCurrency ?? null,
        JSON.stringify(job.skills),
        job.descriptionSummary ?? null,
        job.rawContent ?? null,
        applyType,
        applyTarget,
        storedStatus,
        job.contentHash,
        job.firstSeenAt,
        job.lastSeenAt,
        job.postedAt ?? null
      )
      .run();
    const conflict = decision?.plan.conflicts.find((row) => row.ids.includes(job.id));
    await stampApplyTargetQuality(this.db, job.id, conflict ? "suspect" : classified.quality);
    if (conflict) {
      for (const peerId of conflict.ids) {
        if (peerId !== job.id) await stampApplyTargetQuality(this.db, peerId, "suspect");
      }
    }
    if (decision?.action === "insert") {
      const stamp = decision.plan.canonicals.find((row) => row.id === job.id);
      const demotions = decision.plan.duplicates.filter((mark) => mark.id !== job.id);
      if (stamp) {
        await this.db
          .prepare(
            `UPDATE jobs
             SET posting_key = ?, locations_json = ?, canonical_job_id = NULL, apply_url_conflict = ?
             WHERE id = ?
             /* posting_dedup_stamp */`
          )
          .bind(stamp.postingKey, JSON.stringify(stamp.locations), stamp.applyUrlConflict ? 1 : 0, job.id)
          .run();
      }
      if (demotions.length > 0) {
        await applyPostingDedupPlan(this.db, {
          duplicates: demotions,
          canonicals: [],
          conflicts: [],
          specRepeatCopyIds: [],
        });
      }
    }
    if (rejection) {
      await this.db
        .prepare(`UPDATE jobs SET rejected_reason = ? WHERE id = ? /* non_job_reason */`)
        .bind(rejection, job.id)
        .run();
    }
    return true;
  }

  public async findByContentHash(hash: string): Promise<Job | null> {
    const row = await this.db
      .prepare(`SELECT j.*, c.name AS company_name, c.website_url AS company_website, c.location_hint FROM jobs j LEFT JOIN companies c ON j.company_id = c.id WHERE j.content_hash = ? AND ${ignoredSourceSql("c")} LIMIT 1`)
      .bind(hash)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToJob(row);
  }

  public async getById(id: string): Promise<Job | null> {
    const row = await this.db
      .prepare(`SELECT j.*, c.name AS company_name, c.website_url AS company_website, c.location_hint FROM jobs j LEFT JOIN companies c ON j.company_id = c.id WHERE j.id = ? AND ${ignoredSourceSql("c")} LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToJob(row);
  }

  public async updateStatus(id: string, status: "open" | "closed"): Promise<void> {
    await this.db
      .prepare("UPDATE jobs SET status = ?, last_seen_at = ? WHERE id = ?")
      .bind(status, Date.now(), id)
      .run();
  }

  public async replaceSkills(id: string, skills: string[]): Promise<void> {
    await this.db.prepare("UPDATE jobs SET skills = ? WHERE id = ?").bind(JSON.stringify(skills), id).run();
  }

  public async delete(id: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM jobs WHERE id = ?")
      .bind(id)
      .run();
  }

  public async list(options: {
    limit?: number | undefined;
    offset?: number | undefined;
    grade?: string | undefined;
    techCategory?: string | undefined;
    region?: string | undefined;
    remoteScope?: RemoteScopeFilter | undefined;
    employmentType?: CanonicalEmploymentType | undefined;
    techOnly?: boolean | undefined;
    search?: string | undefined;
    includeRawContent?: boolean | undefined;
  } = {}): Promise<Job[]> {
    const limit = options.limit ?? 50;
    const offset = options.offset ?? 0;
    const grade = options.grade && options.grade !== "all" ? options.grade : null;
    const techCategory = options.techCategory && options.techCategory !== "all" ? options.techCategory : null;
    const region = options.region && options.region !== "all" ? options.region : null;
    const remoteScope = options.remoteScope ?? null;
    const employmentType = options.employmentType ?? null;
    const techOnly = options.techOnly !== false ? 1 : 0;
    const search = options.search?.trim() ? `%${options.search.trim().toLowerCase()}%` : null;
    const columns = options.includeRawContent ? "j.*" : JOB_LIST_COLUMNS;

    let query = `SELECT ${columns}, c.name AS company_name, c.website_url AS company_website, c.location_hint FROM jobs j LEFT JOIN companies c ON j.company_id = c.id WHERE ${ignoredSourceSql("c")} AND ${OPEN_JOB_SQL}`;
    const bindings: unknown[] = [];

    if (techOnly === 1) {
      query += " AND j.is_tech_role = 1";
    }
    if (grade) {
      query += " AND j.seniority_level = ?";
      bindings.push(grade);
    }
    if (techCategory) {
      query += " AND j.tech_category = ?";
      bindings.push(techCategory);
    }
    if (employmentType) {
      query += " AND LOWER(COALESCE(j.employment_type, 'full-time')) = ?";
      bindings.push(employmentType);
    }
    if (region === "midwest") {
      query += ` /* region_filter:midwest */ AND ${MIDWEST_SQL_CONDITION}`;
    } else if (region === "west") {
      query += ` /* region_filter:west */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${WEST_SQL_CONDITION}`;
    } else if (region === "northeast") {
      query += ` /* region_filter:northeast */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${NORTHEAST_SQL_CONDITION}`;
    } else if (region === "south") {
      query += ` /* region_filter:south */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${SOUTH_SQL_CONDITION}`;
    } else if (region === "mountain") {
      query += ` /* region_filter:mountain */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${MOUNTAIN_SQL_CONDITION}`;
    } else if (region === "remote") {
      query += ` /* region_filter:remote */ AND ${US_ELIGIBLE_REMOTE_SQL}`;
    }
    if (remoteScope) {
      query += ` /* remote_scope_filter:${remoteScope} */ AND ${buildRemoteScopeSqlCondition(remoteScope)}`;
    }
    if (search) {
      query += " AND (LOWER(j.title) LIKE ? OR LOWER(COALESCE(c.name, '')) LIKE ? OR LOWER(j.skills) LIKE ? OR LOWER(COALESCE(j.location, '')) LIKE ? OR LOWER(COALESCE(j.department, '')) LIKE ?)";
      bindings.push(search, search, search, search, search);
    }

    const listOrderByClause = (!region || region === "all")
      ? `ORDER BY (CASE WHEN ${MIDWEST_SQL_CONDITION} THEN 1 ELSE 0 END) DESC, j.first_seen_at DESC`
      : `ORDER BY j.first_seen_at DESC`;
    query += ` ${listOrderByClause} LIMIT ? OFFSET ?`;
    bindings.push(limit, offset);

    const stmt = this.db.prepare(query);
    const res = await stmt.bind(...bindings).all<Record<string, unknown>>();

    return (res.results ?? []).map((r) => this.mapRowToJob(r));
  }

  public async listPaged(options: {
    page?: number | undefined;
    limit?: number | undefined;
    grade?: string | undefined;
    techCategory?: string | undefined;
    region?: string | undefined;
    remoteScope?: RemoteScopeFilter | undefined;
    employmentType?: CanonicalEmploymentType | undefined;
    state?: string | undefined;
    techOnly?: boolean | undefined;
    search?: string | undefined;
  } = {}): Promise<{
    items: Job[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(Math.max(1, options.limit ?? 30), 100);
    const offset = (page - 1) * limit;

    const grade = options.grade && options.grade !== "all" ? options.grade : null;
    const techCategory = options.techCategory && options.techCategory !== "all" ? options.techCategory : null;
    const region = options.region && options.region !== "all" ? options.region : null;
    const remoteScope = options.remoteScope ?? null;
    const employmentType = options.employmentType ?? null;
    const techOnly = options.techOnly !== false ? 1 : 0;
    const search = options.search?.trim() ? `%${options.search.trim().toLowerCase()}%` : null;

    let whereClause = `WHERE ${ignoredSourceSql("c")} AND ${OPEN_JOB_SQL}`;
    const bindings: unknown[] = [];

    if (techOnly === 1) {
      whereClause += " AND j.is_tech_role = 1";
    }
    if (grade) {
      whereClause += " AND j.seniority_level = ?";
      bindings.push(grade);
    }
    if (techCategory) {
      whereClause += " AND j.tech_category = ?";
      bindings.push(techCategory);
    }
    if (employmentType) {
      whereClause += " AND LOWER(COALESCE(j.employment_type, 'full-time')) = ?";
      bindings.push(employmentType);
    }
    if (region === "midwest") {
      whereClause += ` /* region_filter:midwest */ AND ${MIDWEST_SQL_CONDITION}`;
    } else if (region === "west") {
      whereClause += ` /* region_filter:west */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${WEST_SQL_CONDITION}`;
    } else if (region === "northeast") {
      whereClause += ` /* region_filter:northeast */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${NORTHEAST_SQL_CONDITION}`;
    } else if (region === "south") {
      whereClause += ` /* region_filter:south */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${SOUTH_SQL_CONDITION}`;
    } else if (region === "mountain") {
      whereClause += ` /* region_filter:mountain */ AND NOT ${MIDWEST_SQL_CONDITION} AND ${MOUNTAIN_SQL_CONDITION}`;
    } else if (region === "remote") {
      whereClause += ` /* region_filter:remote */ AND ${US_ELIGIBLE_REMOTE_SQL}`;
    }
    if (remoteScope) {
      whereClause += ` /* remote_scope_filter:${remoteScope} */ AND ${buildRemoteScopeSqlCondition(remoteScope)}`;
    }
    if (options.state && options.state !== "all") {
      const stateCond = buildStateSqlCondition(options.state, "COALESCE(j.location, c.location_hint)");
      whereClause += ` AND ${stateCond.sql}`;
      bindings.push(...stateCond.bindings);
    }
    if (search) {
      whereClause += " AND (LOWER(j.title) LIKE ? OR LOWER(COALESCE(c.name, '')) LIKE ? OR LOWER(j.skills) LIKE ? OR LOWER(COALESCE(j.location, '')) LIKE ? OR LOWER(COALESCE(j.department, '')) LIKE ?)";
      bindings.push(search, search, search, search, search);
    }

    const countSql = `SELECT COUNT(*) as total FROM jobs j LEFT JOIN companies c ON j.company_id = c.id ${whereClause}`;
    const pagedOrderByClause = (!region || region === "all")
      ? `ORDER BY is_midwest_match DESC, j.first_seen_at DESC`
      : `ORDER BY j.first_seen_at DESC`;
    const itemsSql = `
      SELECT ${JOB_LIST_COLUMNS}, c.name AS company_name, c.website_url AS company_website, c.location_hint,
        (CASE WHEN ${MIDWEST_SQL_CONDITION} THEN 1 ELSE 0 END) AS is_midwest_match
      FROM jobs j 
      LEFT JOIN companies c ON j.company_id = c.id 
      ${whereClause} 
      ${pagedOrderByClause} 
      LIMIT ? OFFSET ?
    `;

    const [countRes, itemsRes] = await Promise.all([
      this.db.prepare(countSql).bind(...bindings).first<{ total: number }>(),
      this.db.prepare(itemsSql).bind(...bindings, limit, offset).all<Record<string, unknown>>(),
    ]);

    const total = Number(countRes?.total ?? 0);
    const totalPages = Math.ceil(total / limit) || 1;
    const items = (itemsRes.results ?? []).map((r) => this.mapRowToJob(r));

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    };
  }

  public async getStatsSummary(): Promise<{
    seniorCount: number;
    midwestCount: number;
    westCount: number;
    northeastCount: number;
    southCount: number;
    mountainCount: number;
    remoteCount: number;
    worldwideCount: number;
    total: number;
  }> {
    // Evaluate MIDWEST_SQL_CONDITION once in a subquery so the D1 SQL stays compact and avoids 5x re-evaluation.
    const res = await this.db
      .prepare(`
        SELECT
          COUNT(*) as total,
          SUM(is_senior) as senior_count,
          SUM(is_mw) as midwest_count,
          SUM(CASE WHEN is_mw = 0 AND is_west = 1 THEN 1 ELSE 0 END) as west_count,
          SUM(CASE WHEN is_mw = 0 AND is_ne = 1 THEN 1 ELSE 0 END) as northeast_count,
          SUM(CASE WHEN is_mw = 0 AND is_south = 1 THEN 1 ELSE 0 END) as south_count,
          SUM(CASE WHEN is_mw = 0 AND is_mtn = 1 THEN 1 ELSE 0 END) as mountain_count,
          SUM(is_rem) as remote_count,
          SUM(is_ww) as worldwide_count
        FROM (
          SELECT
            CASE WHEN j.seniority_level IN ('senior', 'founding', 'lead') THEN 1 ELSE 0 END as is_senior,
            CASE WHEN ${MIDWEST_SQL_CONDITION} THEN 1 ELSE 0 END as is_mw,
            CASE WHEN ${WEST_SQL_CONDITION} THEN 1 ELSE 0 END as is_west,
            CASE WHEN ${NORTHEAST_SQL_CONDITION} THEN 1 ELSE 0 END as is_ne,
            CASE WHEN ${SOUTH_SQL_CONDITION} THEN 1 ELSE 0 END as is_south,
            CASE WHEN ${MOUNTAIN_SQL_CONDITION} THEN 1 ELSE 0 END as is_mtn,
            CASE WHEN j.is_remote = 1 THEN 1 ELSE 0 END as is_rem,
            CASE WHEN j.is_remote = 1 AND LOWER(COALESCE(j.remote_scope, 'worldwide')) IN ('', 'worldwide', 'anywhere', 'global') THEN 1 ELSE 0 END as is_ww
          FROM jobs j
          LEFT JOIN companies c ON j.company_id = c.id
          WHERE ${ignoredSourceSql("c")} AND ${OPEN_JOB_SQL}
        )
      `)
      .first<{
        total: number;
        senior_count: number;
        midwest_count: number;
        west_count: number;
        northeast_count: number;
        south_count: number;
        mountain_count: number;
        remote_count: number;
        worldwide_count: number;
      }>();

    return {
      total: Number(res?.total ?? 0),
      seniorCount: Number(res?.senior_count ?? 0),
      midwestCount: Number(res?.midwest_count ?? 0),
      westCount: Number(res?.west_count ?? 0),
      northeastCount: Number(res?.northeast_count ?? 0),
      southCount: Number(res?.south_count ?? 0),
      mountainCount: Number(res?.mountain_count ?? 0),
      remoteCount: Number(res?.remote_count ?? 0),
      worldwideCount: Number(res?.worldwide_count ?? 0),
    };
  }

  public async getFreshnessMetrics(): Promise<{
    latestLastSeen: number | null;
    updatedLast24h: number;
    createdLast24h: number;
    updatedLast7d: number;
  }> {
    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

    const res = await this.db
      .prepare(`
        SELECT 
          MAX(last_seen_at) as latest_last_seen,
          SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) as updated_last_24h,
          SUM(CASE WHEN first_seen_at >= ? THEN 1 ELSE 0 END) as created_last_24h,
          SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) as updated_last_7d
        FROM jobs j
        LEFT JOIN companies c ON j.company_id = c.id
        WHERE ${ignoredSourceSql("c")} AND ${OPEN_JOB_SQL}
      `)
      .bind(oneDayAgo, oneDayAgo, sevenDaysAgo)
      .first<{
        latest_last_seen: number | null;
        updated_last_24h: number | null;
        created_last_24h: number | null;
        updated_last_7d: number | null;
      }>();

    return {
      latestLastSeen: res?.latest_last_seen ? Number(res.latest_last_seen) : null,
      updatedLast24h: Number(res?.updated_last_24h ?? 0),
      createdLast24h: Number(res?.created_last_24h ?? 0),
      updatedLast7d: Number(res?.updated_last_7d ?? 0),
    };
  }

  /**
   * Count publicly visible jobs (open, not from ignored sources).
   * With `techOnly: true` this matches the default `/api/jobs` pagination total.
   */
  public async count(options: { techOnly?: boolean } = {}): Promise<number> {
    const techSql = options.techOnly ? " AND j.is_tech_role = 1" : "";
    const res = await this.db
      .prepare(`SELECT COUNT(*) as count FROM jobs j LEFT JOIN companies c ON j.company_id = c.id WHERE ${ignoredSourceSql("c")} AND ${OPEN_JOB_SQL}${techSql}`)
      .first<{ count: number }>();
    return res?.count ?? 0;
  }

  private mapRowToJob(row: Record<string, unknown>): Job {
    let skills: string[] = [];
    try {
      skills = typeof row["skills"] === "string" ? JSON.parse(row["skills"] as string) : [];
    } catch {}

    const remoteScope = String(row["remote_scope"] ?? "worldwide");
    const location = row["location"] != null ? String(row["location"]) : "";
    const locHint = row["location_hint"] != null ? String(row["location_hint"]) : "";
    const isRemote = Number(row["is_remote"]) === 1;

    let detectedRegion = detectUsRegion(location, locHint, remoteScope, isRemote);
    const jobLocRegion = location.trim() ? detectFromText(location, location) : null;
    const jobLocIsNonMidwest =
      (jobLocRegion !== null && jobLocRegion !== "midwest") ||
      (jobLocRegion === null && isExplicitNonUsLocation(location));
    const sqlMidwestFlag =
      Number(row["is_midwest_match"] ?? 0) === 1 ||
      Number(row["is_midwest"] ?? 0) === 1 ||
      row["is_midwest"] === true ||
      String(row["us_region"] ?? "").toLowerCase() === "midwest";
    if (sqlMidwestFlag && !jobLocIsNonMidwest) {
      detectedRegion = "midwest";
    }
    const isMidwestMatch = !jobLocIsNonMidwest && (sqlMidwestFlag || detectedRegion === "midwest");
    const remoteClass = classifyRemoteWork({
      title: String(row["title"] ?? ""),
      location,
      remoteScope,
      description: row["description_summary"] != null ? String(row["description_summary"]) : "",
      isRemote,
    });
    const shownApply = publicApplyTarget(String(row["apply_type"] ?? "url"), String(row["apply_target"] ?? ""));

    return {
      id: String(row["id"]),
      companyId: String(row["company_id"]),
      careerPageId: String(row["career_page_id"]),
      title: String(row["title"]),
      department: row["department"] != null ? String(row["department"]) : undefined,
      seniorityLevel: (row["seniority_level"] as any) ?? "mid",
      techCategory: (row["tech_category"] as any) ?? "fullstack",
      isTechRole: Number(row["is_tech_role"] ?? 1) === 1,
      employmentType: (row["employment_type"] as any) ?? "full-time",
      location: row["location"] != null ? String(row["location"]) : undefined,
      isRemote,
      remoteScope: (row["remote_scope"] as any) ?? "worldwide",
      remoteCategory: remoteClass.remoteScope,
      isAsyncFriendly: remoteClass.isAsyncFriendly,
      salaryMin: row["salary_min"] !== null && row["salary_min"] !== undefined ? Number(row["salary_min"]) : undefined,
      salaryMax: row["salary_max"] !== null && row["salary_max"] !== undefined ? Number(row["salary_max"]) : undefined,
      salaryCurrency: row["salary_currency"] != null ? String(row["salary_currency"]) : undefined,
      skills,
      descriptionSummary: row["description_summary"] != null ? String(row["description_summary"]) : undefined,
      rawContent: row["raw_content"] != null ? String(row["raw_content"]) : undefined,
      applyType: shownApply.applyType as Job["applyType"],
      applyTarget: shownApply.applyTarget,
      status: (row["status"] as any) ?? "open",
      contentHash: String(row["content_hash"]),
      companyName: row["company_name"] != null ? String(row["company_name"]) : undefined,
      companyWebsite: row["company_website"] != null ? String(row["company_website"]) : undefined,
      firstSeenAt: Number(row["first_seen_at"]),
      lastSeenAt: Number(row["last_seen_at"]),
      postedAt: row["posted_at"] != null ? Number(row["posted_at"]) : null,
      lastVerifiedAt: row["last_verified_at"] != null ? Number(row["last_verified_at"]) : undefined,
      linkStatus: row["link_status"] != null ? String(row["link_status"]) : undefined,
      isMidwest: isMidwestMatch,
      usRegion: detectedRegion,
    };
  }
}

export class LogRepository {
  constructor(private readonly db: ID1Database) {}

  public async log(entry: CrawlLog): Promise<void> {
    const query = `
      INSERT INTO crawl_logs (
        id, agent_name, target_url, status, duration_ms, message, metadata, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;

    await this.db
      .prepare(query)
      .bind(
        entry.id,
        entry.agentName,
        entry.targetUrl,
        entry.status,
        entry.durationMs,
        entry.message,
        JSON.stringify(entry.metadata ?? {}),
        entry.createdAt
      )
      .run();
  }

  public async getRecent(limit = 100): Promise<CrawlLog[]> {
    const res = await this.db
      .prepare("SELECT * FROM crawl_logs ORDER BY created_at DESC LIMIT ?")
      .bind(limit)
      .all<Record<string, unknown>>();

    return (res.results ?? []).map((r) =>
      CrawlLogSchema.parse({
        id: r["id"],
        agentName: r["agent_name"],
        targetUrl: r["target_url"],
        status: r["status"],
        durationMs: Number(r["duration_ms"]),
        message: r["message"],
        metadata: typeof r["metadata"] === "string" ? JSON.parse(r["metadata"] as string) : {},
        createdAt: Number(r["created_at"]),
      })
    );
  }
}

export class CrawlTaskRepository {
  constructor(private readonly db: ID1Database) {}

  public async create(task: CrawlTask): Promise<void> {
    const query = `
      INSERT INTO crawl_tasks (
        id, target_url, source_type, status, company_id,
        jobs_found, error_message, metadata, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    await this.db
      .prepare(query)
      .bind(
        task.id,
        task.targetUrl,
        task.sourceType,
        task.status,
        task.companyId ?? null,
        task.jobsFound,
        task.errorMessage ?? null,
        JSON.stringify(task.metadata ?? {}),
        task.createdAt,
        task.completedAt ?? null
      )
      .run();
  }

  public async update(
    id: string,
    updates: {
      status?: CrawlTaskStatus | undefined;
      companyId?: string | null | undefined;
      jobsFound?: number | undefined;
      errorMessage?: string | null | undefined;
      completedAt?: number | null | undefined;
      metadata?: Record<string, unknown> | undefined;
    }
  ): Promise<void> {
    const setClauses: string[] = [];
    const bindings: unknown[] = [];

    if (updates.status !== undefined) {
      setClauses.push("status = ?");
      bindings.push(updates.status);
    }
    if (updates.companyId !== undefined) {
      setClauses.push("company_id = ?");
      bindings.push(updates.companyId);
    }
    if (updates.jobsFound !== undefined) {
      setClauses.push("jobs_found = ?");
      bindings.push(updates.jobsFound);
    }
    if (updates.errorMessage !== undefined) {
      setClauses.push("error_message = ?");
      bindings.push(updates.errorMessage);
    }
    if (updates.completedAt !== undefined) {
      setClauses.push("completed_at = ?");
      bindings.push(updates.completedAt);
    }
    if (updates.metadata !== undefined) {
      setClauses.push("metadata = ?");
      bindings.push(JSON.stringify(updates.metadata));
    }

    if (setClauses.length === 0) return;

    const query = `UPDATE crawl_tasks SET ${setClauses.join(", ")} WHERE id = ?`;
    bindings.push(id);

    await this.db.prepare(query).bind(...bindings).run();
  }

  public async getById(id: string): Promise<CrawlTask | null> {
    const row = await this.db
      .prepare("SELECT * FROM crawl_tasks WHERE id = ? LIMIT 1")
      .bind(id)
      .first<Record<string, unknown>>();

    if (!row) return null;
    return this.mapRowToTask(row);
  }

  public async findById(id: string): Promise<CrawlTask | null> {
    return this.getById(id);
  }

  public async list(options: {
    status?: CrawlTaskStatus | undefined;
    limit?: number | undefined;
  } = {}): Promise<CrawlTask[]> {
    const limit = options.limit ?? 50;
    let query = "SELECT * FROM crawl_tasks";
    const bindings: unknown[] = [];

    if (options.status) {
      query += " WHERE status = ?";
      bindings.push(options.status);
    }

    query += " ORDER BY created_at DESC LIMIT ?";
    bindings.push(limit);

    const res = await this.db.prepare(query).bind(...bindings).all<Record<string, unknown>>();
    return (res.results ?? []).map((r) => this.mapRowToTask(r));
  }

  public async getStats(): Promise<{
    total: number;
    pending: number;
    running: number;
    completed: number;
    failed: number;
    jobsFound: number;
  }> {
    const res = await this.db
      .prepare(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
          SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) as running,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
          COALESCE(SUM(jobs_found), 0) as jobs_found
        FROM crawl_tasks
      `)
      .first<{
        total: number;
        pending: number;
        running: number;
        completed: number;
        failed: number;
        jobs_found: number;
      }>();

    return {
      total: Number(res?.total ?? 0),
      pending: Number(res?.pending ?? 0),
      running: Number(res?.running ?? 0),
      completed: Number(res?.completed ?? 0),
      failed: Number(res?.failed ?? 0),
      jobsFound: Number(res?.jobs_found ?? 0),
    };
  }

  private mapRowToTask(row: Record<string, unknown>): CrawlTask {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = typeof row["metadata"] === "string" ? JSON.parse(row["metadata"] as string) : (row["metadata"] as any ?? {});
    } catch {}

    return {
      id: String(row["id"]),
      targetUrl: String(row["target_url"]),
      sourceType: (row["source_type"] as any) ?? "manual",
      status: (row["status"] as any) ?? "pending",
      companyId: row["company_id"] != null ? String(row["company_id"]) : undefined,
      jobsFound: Number(row["jobs_found"] ?? 0),
      errorMessage: row["error_message"] != null ? String(row["error_message"]) : undefined,
      metadata,
      createdAt: Number(row["created_at"]),
      completedAt: row["completed_at"] !== null && row["completed_at"] !== undefined ? Number(row["completed_at"]) : undefined,
    };
  }
}

export class UserRepository {
  constructor(private readonly db: ID1Database) {}

  public async upsert(user: User): Promise<void> {
    const role = user.role || "user";
    const query = `
      INSERT INTO users (
        id, telegram_id, username, first_name, photo_url, api_token, role, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(telegram_id) DO UPDATE SET
        username = excluded.username,
        first_name = excluded.first_name,
        photo_url = excluded.photo_url,
        role = CASE WHEN excluded.role = 'admin' THEN 'admin' ELSE COALESCE(users.role, excluded.role, 'user') END,
        updated_at = excluded.updated_at
    `;
    await this.db
      .prepare(query)
      .bind(
        user.id,
        user.telegramId,
        user.username ?? null,
        user.firstName,
        user.photoUrl ?? null,
        user.apiToken,
        role,
        user.createdAt,
        user.updatedAt
      )
      .run();
  }

  public async setRole(idOrTgId: string, role: "user" | "admin"): Promise<void> {
    const query = `
      UPDATE users
      SET role = ?, updated_at = ?
      WHERE id = ? OR telegram_id = ?
    `;
    await this.db.prepare(query).bind(role, Date.now(), idOrTgId, idOrTgId).run();
  }

  public async findById(id: string): Promise<User | null> {
    const row = await this.db
      .prepare("SELECT * FROM users WHERE id = ? LIMIT 1")
      .bind(id)
      .first<Record<string, unknown>>();
    return row ? this.mapRowToUser(row) : null;
  }

  public async findByTelegramId(telegramId: string): Promise<User | null> {
    const row = await this.db
      .prepare("SELECT * FROM users WHERE telegram_id = ? LIMIT 1")
      .bind(telegramId)
      .first<Record<string, unknown>>();
    return row ? this.mapRowToUser(row) : null;
  }

  public async findByApiToken(token: string): Promise<User | null> {
    const row = await this.db
      .prepare("SELECT * FROM users WHERE api_token = ? LIMIT 1")
      .bind(token)
      .first<Record<string, unknown>>();
    return row ? this.mapRowToUser(row) : null;
  }

  public async list(limit: number = 50, role?: string): Promise<User[]> {
    let query = "SELECT * FROM users";
    const values: unknown[] = [];
    if (role) {
      query += " WHERE role = ?";
      values.push(role);
    }
    query += " ORDER BY created_at DESC LIMIT ?";
    values.push(limit);

    const res = await this.db.prepare(query).bind(...values).all<Record<string, unknown>>();
    return (res.results || []).map((r) => this.mapRowToUser(r));
  }

  public async count(role?: string): Promise<number> {
    let query = "SELECT COUNT(*) as count FROM users";
    const values: unknown[] = [];
    if (role) {
      query += " WHERE role = ?";
      values.push(role);
    }
    const row = await this.db.prepare(query).bind(...values).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  private mapRowToUser(row: Record<string, unknown>): User {
    return {
      id: String(row["id"]),
      telegramId: String(row["telegram_id"]),
      username: row["username"] != null ? String(row["username"]) : undefined,
      firstName: String(row["first_name"]),
      photoUrl: row["photo_url"] != null ? String(row["photo_url"]) : undefined,
      apiToken: String(row["api_token"]),
      role: (row["role"] === "admin" ? "admin" : "user") as "user" | "admin",
      createdAt: Number(row["created_at"]),
      updatedAt: Number(row["updated_at"]),
    };
  }
}

export class AuthSessionRepository {
  constructor(private readonly db: ID1Database) {}

  public async create(token: string, createdAt: number = Date.now()): Promise<void> {
    const query = `
      INSERT INTO auth_sessions (token, status, created_at)
      VALUES (?, 'pending', ?)
      ON CONFLICT(token) DO UPDATE SET
        status = 'pending',
        created_at = excluded.created_at
    `;
    await this.db.prepare(query).bind(token, createdAt).run();
  }

  public async findByToken(token: string): Promise<AuthSession | null> {
    const row = await this.db
      .prepare("SELECT * FROM auth_sessions WHERE token = ? LIMIT 1")
      .bind(token)
      .first<Record<string, unknown>>();
    return row ? this.mapRowToSession(row) : null;
  }

  public async markAuthenticated(
    token: string,
    user: User,
    apiToken: string,
    authenticatedAt: number = Date.now()
  ): Promise<void> {
    const query = `
      UPDATE auth_sessions
      SET status = 'authenticated',
          telegram_id = ?,
          api_token = ?,
          user_json = ?,
          authenticated_at = ?
      WHERE token = ?
    `;
    await this.db
      .prepare(query)
      .bind(
        user.telegramId,
        apiToken,
        JSON.stringify(user),
        authenticatedAt,
        token
      )
      .run();
  }

  private mapRowToSession(row: Record<string, unknown>): AuthSession {
    return {
      token: String(row["token"]),
      status: String(row["status"]) as "pending" | "authenticated" | "expired",
      telegramId: row["telegram_id"] != null ? String(row["telegram_id"]) : undefined,
      apiToken: row["api_token"] != null ? String(row["api_token"]) : undefined,
      userJson: row["user_json"] != null ? String(row["user_json"]) : undefined,
      createdAt: Number(row["created_at"]),
      authenticatedAt: row["authenticated_at"] != null ? Number(row["authenticated_at"]) : undefined,
    };
  }
}

export class CvRepository {
  constructor(private readonly db: ID1Database) {}

  public async create(cv: CvVersion): Promise<void> {
    const query = `
      INSERT INTO cv_versions (
        id, user_id, job_id, title, target_role, target_group, content,
        skills, match_score, tailored_notes, decision_suggestions, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    await this.db
      .prepare(query)
      .bind(
        cv.id,
        cv.userId,
        cv.jobId ?? null,
        cv.title,
        cv.targetRole ?? null,
        cv.targetGroup ?? null,
        cv.content,
        JSON.stringify(cv.skills ?? []),
        cv.matchScore ?? null,
        cv.tailoredNotes ?? null,
        cv.decisionSuggestions ? JSON.stringify(cv.decisionSuggestions) : null,
        cv.createdAt,
        cv.updatedAt
      )
      .run();
  }

  public async update(
    id: string,
    userId: string,
    updates: {
      title?: string | undefined;
      targetRole?: string | null | undefined;
      targetGroup?: string | null | undefined;
      content?: string | undefined;
      skills?: string[] | undefined;
      matchScore?: number | null | undefined;
      tailoredNotes?: string | null | undefined;
      decisionSuggestions?: unknown | null | undefined;
      jobId?: string | null | undefined;
    }
  ): Promise<void> {
    const fields: string[] = [];
    const bindings: unknown[] = [];

    if (updates.title !== undefined) {
      fields.push("title = ?");
      bindings.push(updates.title);
    }
    if (updates.targetRole !== undefined) {
      fields.push("target_role = ?");
      bindings.push(updates.targetRole);
    }
    if (updates.targetGroup !== undefined) {
      fields.push("target_group = ?");
      bindings.push(updates.targetGroup);
    }
    if (updates.content !== undefined) {
      fields.push("content = ?");
      bindings.push(updates.content);
    }
    if (updates.skills !== undefined) {
      fields.push("skills = ?");
      bindings.push(JSON.stringify(updates.skills));
    }
    if (updates.matchScore !== undefined) {
      fields.push("match_score = ?");
      bindings.push(updates.matchScore);
    }
    if (updates.tailoredNotes !== undefined) {
      fields.push("tailored_notes = ?");
      bindings.push(updates.tailoredNotes);
    }
    if (updates.decisionSuggestions !== undefined) {
      fields.push("decision_suggestions = ?");
      bindings.push(updates.decisionSuggestions ? JSON.stringify(updates.decisionSuggestions) : null);
    }
    if (updates.jobId !== undefined) {
      fields.push("job_id = ?");
      bindings.push(updates.jobId);
    }

    fields.push("updated_at = ?");
    bindings.push(Date.now());

    bindings.push(id, userId);

    const query = `UPDATE cv_versions SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`;
    await this.db.prepare(query).bind(...bindings).run();
  }

  public async getById(id: string, userId?: string | undefined): Promise<CvVersion | null> {
    let query = `
      SELECT cv.*, j.title as job_title, c.name as company_name
      FROM cv_versions cv
      LEFT JOIN jobs j ON cv.job_id = j.id
      LEFT JOIN companies c ON j.company_id = c.id
      WHERE cv.id = ?
    `;
    const bindings: unknown[] = [id];
    if (userId) {
      query += " AND cv.user_id = ?";
      bindings.push(userId);
    }
    query += " LIMIT 1";

    const row = await this.db.prepare(query).bind(...bindings).first<Record<string, unknown>>();
    return row ? this.mapRowToCv(row) : null;
  }

  public async listByUser(userId: string): Promise<CvVersion[]> {
    const query = `
      SELECT cv.*, j.title as job_title, c.name as company_name
      FROM cv_versions cv
      LEFT JOIN jobs j ON cv.job_id = j.id
      LEFT JOIN companies c ON j.company_id = c.id
      WHERE cv.user_id = ?
      ORDER BY cv.updated_at DESC
    `;
    const res = await this.db.prepare(query).bind(userId).all<Record<string, unknown>>();
    return (res.results ?? []).map((r) => this.mapRowToCv(r));
  }

  public async delete(id: string, userId: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM cv_versions WHERE id = ? AND user_id = ?")
      .bind(id, userId)
      .run();
    const changes = (res.meta as { changes?: number } | undefined)?.changes;
    return changes != null ? changes > 0 : true;
  }

  private mapRowToCv(row: Record<string, unknown>): CvVersion {
    let skills: string[] = [];
    try {
      skills = typeof row["skills"] === "string" ? JSON.parse(row["skills"] as string) : [];
    } catch {}

    let decisionSuggestions: unknown = undefined;
    if (row["decision_suggestions"] != null) {
      try {
        decisionSuggestions = typeof row["decision_suggestions"] === "string"
          ? JSON.parse(row["decision_suggestions"] as string)
          : row["decision_suggestions"];
      } catch {}
    }

    return {
      id: String(row["id"]),
      userId: String(row["user_id"]),
      jobId: row["job_id"] != null ? String(row["job_id"]) : undefined,
      title: String(row["title"]),
      targetRole: row["target_role"] != null ? String(row["target_role"]) : undefined,
      targetGroup: row["target_group"] != null ? String(row["target_group"]) : undefined,
      content: String(row["content"]),
      skills,
      matchScore: row["match_score"] != null ? Number(row["match_score"]) : undefined,
      tailoredNotes: row["tailored_notes"] != null ? String(row["tailored_notes"]) : undefined,
      decisionSuggestions: decisionSuggestions !== undefined ? decisionSuggestions : undefined,
      createdAt: Number(row["created_at"]),
      updatedAt: Number(row["updated_at"]),
      jobTitle: row["job_title"] != null ? String(row["job_title"]) : undefined,
      companyName: row["company_name"] != null ? String(row["company_name"]) : undefined,
    };
  }
}

// -----------------------------------------------------------------------------
// System Settings Repository (Dynamic Telegram Bot & App Config)
// -----------------------------------------------------------------------------

export class SystemSettingsRepository {
  constructor(private readonly db: ID1Database) {}

  public async get(key: string): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT value FROM system_settings WHERE key = ? LIMIT 1")
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  public async set(key: string, value: string): Promise<void> {
    const now = Date.now();
    await this.db
      .prepare(
        `INSERT INTO system_settings (key, value, updated_at) 
         VALUES (?, ?, ?) 
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(key, value, now)
      .run();
  }

  public async setMany(entries: Record<string, string>): Promise<void> {
    const now = Date.now();
    for (const [key, value] of Object.entries(entries)) {
      if (value !== undefined && value !== null) {
        await this.db
          .prepare(
            `INSERT INTO system_settings (key, value, updated_at) 
             VALUES (?, ?, ?) 
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
          .bind(key, String(value), now)
          .run();
      }
    }
  }

  public async getAll(): Promise<Record<string, string>> {
    const res = await this.db
      .prepare("SELECT key, value FROM system_settings")
      .all<{ key: string; value: string }>();
    const map: Record<string, string> = {};
    for (const row of res.results ?? []) {
      if (row.key) {
        map[row.key] = row.value;
      }
    }
    return map;
  }

  public async delete(key: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM system_settings WHERE key = ?")
      .bind(key)
      .run();
    const changes = (res.meta as { changes?: number } | undefined)?.changes;
    return changes != null ? changes > 0 : true;
  }
}

// -----------------------------------------------------------------------------
// LLM Feedback Repository (MCP Proactive Feedback & Web UI Feedback)
// -----------------------------------------------------------------------------

export interface ListFeedbacksOptions {
  page?: number | undefined;
  limit?: number | undefined;
  userId?: string | undefined;
  type?: string | undefined;
  sentiment?: string | undefined;
  status?: string | undefined;
  search?: string | undefined;
}

export class LlmFeedbackRepository {
  constructor(private readonly db: ID1Database) {}

  public async create(feedback: Partial<LlmFeedback> & { userId: string; feedbackType: FeedbackType; comment: string }): Promise<LlmFeedback> {
    const id = feedback.id || `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const createdAt = feedback.createdAt || now;
    const updatedAt = feedback.updatedAt || now;
    const sentiment = feedback.sentiment || "neutral";
    const status = feedback.status || "new";
    const metaStr = typeof feedback.metadata === "string"
      ? feedback.metadata
      : JSON.stringify(feedback.metadata ?? {});

    await this.db
      .prepare(
        `INSERT INTO llm_feedbacks (
          id, user_id, feedback_type, sentiment, rating, comment,
          job_id, company_id, context_summary, suggested_action,
          metadata, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        feedback.userId,
        feedback.feedbackType,
        sentiment,
        feedback.rating ?? null,
        feedback.comment,
        feedback.jobId ?? null,
        feedback.companyId ?? null,
        feedback.contextSummary ?? null,
        feedback.suggestedAction ?? null,
        metaStr,
        status,
        createdAt,
        updatedAt
      )
      .run();

    return {
      id,
      userId: feedback.userId,
      feedbackType: feedback.feedbackType,
      sentiment,
      rating: feedback.rating,
      comment: feedback.comment,
      jobId: feedback.jobId,
      companyId: feedback.companyId,
      contextSummary: feedback.contextSummary,
      suggestedAction: feedback.suggestedAction,
      metadata: typeof feedback.metadata === "object" && feedback.metadata !== null ? feedback.metadata : {},
      status,
      createdAt,
      updatedAt,
    };
  }

  public async getById(id: string): Promise<LlmFeedback | null> {
    const query = `
      SELECT fb.*, u.username, u.first_name as user_first_name, j.title as job_title, c.name as company_name
      FROM llm_feedbacks fb
      LEFT JOIN users u ON fb.user_id = u.id
      LEFT JOIN jobs j ON fb.job_id = j.id
      LEFT JOIN companies c ON fb.company_id = c.id
      WHERE fb.id = ?
      LIMIT 1
    `;
    const row = await this.db.prepare(query).bind(id).first<Record<string, unknown>>();
    return row ? this.mapRowToFeedback(row) : null;
  }

  public async listByUser(userId: string, limit = 20): Promise<LlmFeedback[]> {
    const query = `
      SELECT fb.*, u.username, u.first_name as user_first_name, j.title as job_title, c.name as company_name
      FROM llm_feedbacks fb
      LEFT JOIN users u ON fb.user_id = u.id
      LEFT JOIN jobs j ON fb.job_id = j.id
      LEFT JOIN companies c ON fb.company_id = c.id
      WHERE fb.user_id = ?
      ORDER BY fb.created_at DESC
      LIMIT ?
    `;
    const res = await this.db.prepare(query).bind(userId, limit).all<Record<string, unknown>>();
    return (res.results ?? []).map((r) => this.mapRowToFeedback(r));
  }

  public async listPaged(options: ListFeedbacksOptions = {}): Promise<{
    items: LlmFeedback[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(Math.max(1, options.limit ?? 20), 100);
    const offset = (page - 1) * limit;

    const whereClauses: string[] = ["1=1"];
    const bindings: unknown[] = [];

    if (options.userId) {
      whereClauses.push("fb.user_id = ?");
      bindings.push(options.userId);
    }
    if (options.type && options.type !== "all") {
      whereClauses.push("fb.feedback_type = ?");
      bindings.push(options.type);
    }
    if (options.sentiment && options.sentiment !== "all") {
      whereClauses.push("fb.sentiment = ?");
      bindings.push(options.sentiment);
    }
    if (options.status && options.status !== "all") {
      whereClauses.push("fb.status = ?");
      bindings.push(options.status);
    }
    if (options.search) {
      whereClauses.push("(LOWER(fb.comment) LIKE ? OR LOWER(COALESCE(fb.suggested_action, '')) LIKE ? OR LOWER(COALESCE(fb.context_summary, '')) LIKE ?)");
      const term = `%${options.search.toLowerCase()}%`;
      bindings.push(term, term, term);
    }

    const whereStr = whereClauses.join(" AND ");

    // Count total
    const countSql = `SELECT COUNT(*) as total FROM llm_feedbacks fb WHERE ${whereStr}`;
    const countRow = await this.db.prepare(countSql).bind(...bindings).first<{ total: number }>();
    const total = countRow?.total ?? 0;
    const totalPages = Math.ceil(total / limit) || 1;

    // Fetch items
    const fetchSql = `
      SELECT fb.*, u.username, u.first_name as user_first_name, j.title as job_title, c.name as company_name
      FROM llm_feedbacks fb
      LEFT JOIN users u ON fb.user_id = u.id
      LEFT JOIN jobs j ON fb.job_id = j.id
      LEFT JOIN companies c ON fb.company_id = c.id
      WHERE ${whereStr}
      ORDER BY fb.created_at DESC
      LIMIT ? OFFSET ?
    `;
    const res = await this.db.prepare(fetchSql).bind(...bindings, limit, offset).all<Record<string, unknown>>();
    const items = (res.results ?? []).map((r) => this.mapRowToFeedback(r));

    return {
      items,
      pagination: { total, page, limit, totalPages },
    };
  }

  public async updateStatus(id: string, status: FeedbackStatus): Promise<boolean> {
    const now = Date.now();
    const res = await this.db
      .prepare("UPDATE llm_feedbacks SET status = ?, updated_at = ? WHERE id = ?")
      .bind(status, now, id)
      .run();
    const changes = (res.meta as { changes?: number } | undefined)?.changes;
    return changes != null ? changes > 0 : true;
  }

  public async delete(id: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM llm_feedbacks WHERE id = ?")
      .bind(id)
      .run();
    const changes = (res.meta as { changes?: number } | undefined)?.changes;
    return changes != null ? changes > 0 : true;
  }

  public async getStats(): Promise<{
    total: number;
    newCount: number;
    criticalCount: number;
    brokenLinkCount: number;
    userPrefCount: number;
    actionedCount: number;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) as new_count,
        SUM(CASE WHEN sentiment = 'critical' THEN 1 ELSE 0 END) as critical_count,
        SUM(CASE WHEN feedback_type = 'broken_link' THEN 1 ELSE 0 END) as broken_link_count,
        SUM(CASE WHEN feedback_type = 'user_preference' THEN 1 ELSE 0 END) as user_pref_count,
        SUM(CASE WHEN status = 'actioned' THEN 1 ELSE 0 END) as actioned_count
      FROM llm_feedbacks
    `;
    const row = await this.db.prepare(query).first<Record<string, unknown>>();
    return {
      total: Number(row?.["total"] ?? 0),
      newCount: Number(row?.["new_count"] ?? 0),
      criticalCount: Number(row?.["critical_count"] ?? 0),
      brokenLinkCount: Number(row?.["broken_link_count"] ?? 0),
      userPrefCount: Number(row?.["user_pref_count"] ?? 0),
      actionedCount: Number(row?.["actioned_count"] ?? 0),
    };
  }

  private mapRowToFeedback(row: Record<string, unknown>): LlmFeedback {
    let metadata: Record<string, unknown> = {};
    try {
      if (typeof row["metadata"] === "string") {
        metadata = JSON.parse(row["metadata"]);
      } else if (typeof row["metadata"] === "object" && row["metadata"] !== null) {
        metadata = row["metadata"] as Record<string, unknown>;
      }
    } catch {}

    return {
      id: String(row["id"]),
      userId: String(row["user_id"]),
      feedbackType: String(row["feedback_type"]) as FeedbackType,
      sentiment: (row["sentiment"] ? String(row["sentiment"]) : "neutral") as FeedbackSentiment,
      rating: row["rating"] != null ? Number(row["rating"]) : undefined,
      comment: String(row["comment"] || ""),
      jobId: row["job_id"] != null ? String(row["job_id"]) : undefined,
      companyId: row["company_id"] != null ? String(row["company_id"]) : undefined,
      contextSummary: row["context_summary"] != null ? String(row["context_summary"]) : undefined,
      suggestedAction: row["suggested_action"] != null ? String(row["suggested_action"]) : undefined,
      metadata,
      status: (row["status"] ? String(row["status"]) : "new") as FeedbackStatus,
      createdAt: Number(row["created_at"] || 0),
      updatedAt: Number(row["updated_at"] || 0),
      username: row["username"] != null ? String(row["username"]) : undefined,
      userFirstName: row["user_first_name"] != null ? String(row["user_first_name"]) : undefined,
      jobTitle: row["job_title"] != null ? String(row["job_title"]) : undefined,
      companyName: row["company_name"] != null ? String(row["company_name"]) : undefined,
    };
  }
}

export class UserSubscriptionRepository {
  constructor(private readonly db: ID1Database) {}

  public async upsert(sub: {
    id?: string | undefined;
    userId: string;
    telegramId: string;
    isActive?: boolean | undefined;
    frequency?: SubscriptionFrequency | undefined;
    targetRoles?: string[] | undefined;
    techCategories?: string[] | undefined;
    regions?: string[] | undefined;
    minSalary?: number | null | undefined;
    lastNotifiedAt?: number | null | undefined;
    createdAt?: number | undefined;
    updatedAt?: number | undefined;
  }): Promise<UserSubscription> {
    const id = sub.id || `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const createdAt = sub.createdAt || now;
    const updatedAt = sub.updatedAt || now;
    const isActive = sub.isActive !== undefined ? (sub.isActive ? 1 : 0) : 1;
    const frequency = sub.frequency || "daily";
    const targetRolesStr = JSON.stringify(sub.targetRoles ?? []);
    const techCategoriesStr = JSON.stringify(sub.techCategories ?? []);
    const regionsStr = JSON.stringify(sub.regions ?? ["midwest", "remote"]);
    const minSalary = sub.minSalary ?? null;
    const lastNotifiedAt = sub.lastNotifiedAt ?? null;

    const query = `
      INSERT INTO user_subscriptions (
        id, user_id, telegram_id, is_active, frequency,
        target_roles, tech_categories, regions, min_salary,
        last_notified_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        telegram_id = excluded.telegram_id,
        is_active = excluded.is_active,
        frequency = excluded.frequency,
        target_roles = excluded.target_roles,
        tech_categories = excluded.tech_categories,
        regions = excluded.regions,
        min_salary = excluded.min_salary,
        last_notified_at = COALESCE(excluded.last_notified_at, user_subscriptions.last_notified_at),
        updated_at = excluded.updated_at
    `;

    await this.db
      .prepare(query)
      .bind(
        id,
        sub.userId,
        sub.telegramId,
        isActive,
        frequency,
        targetRolesStr,
        techCategoriesStr,
        regionsStr,
        minSalary,
        lastNotifiedAt,
        createdAt,
        updatedAt
      )
      .run();

    return {
      id,
      userId: sub.userId,
      telegramId: sub.telegramId,
      isActive: isActive === 1,
      frequency,
      targetRoles: sub.targetRoles ?? [],
      techCategories: sub.techCategories ?? [],
      regions: sub.regions ?? ["midwest", "remote"],
      minSalary: sub.minSalary,
      lastNotifiedAt: sub.lastNotifiedAt,
      createdAt,
      updatedAt,
    };
  }

  public async getByUserId(userId: string): Promise<UserSubscription | null> {
    const query = `SELECT * FROM user_subscriptions WHERE user_id = ? LIMIT 1`;
    const row = await this.db.prepare(query).bind(userId).first<Record<string, unknown>>();
    return row ? this.mapRowToSubscription(row) : null;
  }

  public async getByTelegramId(telegramId: string): Promise<UserSubscription | null> {
    const query = `SELECT * FROM user_subscriptions WHERE telegram_id = ? LIMIT 1`;
    const row = await this.db.prepare(query).bind(telegramId).first<Record<string, unknown>>();
    return row ? this.mapRowToSubscription(row) : null;
  }

  public async listActive(frequency?: string): Promise<UserSubscription[]> {
    let query = `SELECT * FROM user_subscriptions WHERE is_active = 1`;
    const bindings: unknown[] = [];
    if (frequency) {
      query += ` AND frequency = ?`;
      bindings.push(frequency);
    }
    query += ` ORDER BY created_at ASC`;
    const res = await this.db.prepare(query).bind(...bindings).all<Record<string, unknown>>();
    return (res.results || []).map((r) => this.mapRowToSubscription(r));
  }

  public async toggleActive(userId: string, isActive: boolean): Promise<boolean> {
    const query = `UPDATE user_subscriptions SET is_active = ?, updated_at = ? WHERE user_id = ?`;
    const res = await this.db.prepare(query).bind(isActive ? 1 : 0, Date.now(), userId).run();
    const changes = (res.meta as { changes?: number } | undefined)?.changes;
    return changes != null ? changes > 0 : true;
  }

  public async updateLastNotified(id: string, timestamp: number): Promise<void> {
    const query = `UPDATE user_subscriptions SET last_notified_at = ?, updated_at = ? WHERE id = ?`;
    await this.db.prepare(query).bind(timestamp, Date.now(), id).run();
  }

  public async countSubscribers(): Promise<{ total: number; active: number }> {
    const query = `
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active
      FROM user_subscriptions
    `;
    const row = await this.db.prepare(query).first<Record<string, unknown>>();
    return {
      total: Number(row?.["total"] ?? 0),
      active: Number(row?.["active"] ?? 0),
    };
  }

  private mapRowToSubscription(row: Record<string, unknown>): UserSubscription {
    let targetRoles: string[] = [];
    let techCategories: string[] = [];
    let regions: string[] = ["midwest", "remote"];

    try {
      if (typeof row["target_roles"] === "string") {
        targetRoles = JSON.parse(row["target_roles"]);
      }
    } catch {}

    try {
      if (typeof row["tech_categories"] === "string") {
        techCategories = JSON.parse(row["tech_categories"]);
      }
    } catch {}

    try {
      if (typeof row["regions"] === "string") {
        regions = JSON.parse(row["regions"]);
      }
    } catch {}

    return {
      id: String(row["id"]),
      userId: String(row["user_id"]),
      telegramId: String(row["telegram_id"]),
      isActive: Number(row["is_active"] ?? 1) === 1,
      frequency: (row["frequency"] ? String(row["frequency"]) : "daily") as SubscriptionFrequency,
      targetRoles,
      techCategories,
      regions,
      minSalary: row["min_salary"] != null ? Number(row["min_salary"]) : undefined,
      lastNotifiedAt: row["last_notified_at"] != null ? Number(row["last_notified_at"]) : undefined,
      createdAt: Number(row["created_at"] || 0),
      updatedAt: Number(row["updated_at"] || 0),
    };
  }
}

