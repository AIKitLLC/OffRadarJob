import * as cheerio from "cheerio";
import { BaseAgent } from "./base.js";
import {
  Result,
  Ok,
  Err,
  Job,
  EmploymentType,
  ApplyType,
  SeniorityLevel,
  TechCategory,
} from "../types/domain.js";
import { ExtractMessage } from "../types/queues.js";
import { JobRepository, LogRepository, CompanyRepository } from "../db/repositories.js";
import { AtsHarvester, type AtsJobPosting, type AtsProvider } from "../harvesters/ats-harvester.js";
import {
  extractJsonLdJobPostings,
  harvestEmployerSitemapAndJsonLd,
  type FreeFeedJob,
} from "../harvesters/free-feeds-harvester.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { decodeCloudflareEmailProtection, isCloudflareEmailProtectionUrl } from "../services/link-checker.js";
import { getUsState } from "../utils/us-states.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";

const TECH_SKILLS = [
  "TypeScript", "JavaScript", "Python", "Rust", "Go", "Golang", "C++",
  "React", "Next.js", "Vue", "Svelte", "Node.js", "Ruby", "Rails",
  "Tailwind", "PostgreSQL", "SQLite", "Cloudflare", "AWS", "Docker",
  "Kubernetes", "GraphQL", "Figma", "UI/UX", "Solidity", "iOS", "Android",
  "Swift", "Kotlin", "Flutter", "Machine Learning", "LLM", "AI"
];

export class JobExtractorAgent extends BaseAgent {
  public readonly name = "job_extractor_agent";
  private readonly atsHarvester = new AtsHarvester();

  constructor(
    private readonly jobRepo: JobRepository,
    logRepo?: LogRepository,
    private readonly companyRepo?: CompanyRepository
  ) {
    super(logRepo);
  }

  public async process(msg: ExtractMessage): Promise<Result<Job[], Error>> {
    const startTime = Date.now();
    const targetUrl = msg.careerPageUrl;

    try {
      if (isIgnoredSourceDomain(targetUrl)) {
        await this.recordLog(
          targetUrl,
          "warning",
          Date.now() - startTime,
          `Skipped blocked source domain: ${targetUrl}`
        );
        return Ok([]);
      }

      const existingCompany =
        !msg.directoryHost && this.companyRepo
          ? await this.companyRepo.findById(msg.companyId)
          : null;

      // Fast-path 1: 6-provider Direct ATS Auto-Router (Ashby, Greenhouse, Lever, SmartRecruiters, Recruitee, Workable)
      const detectedAts = !msg.directoryHost
        ? this.atsHarvester.detectAtsProvider(targetUrl)
        : null;
      if (detectedAts !== null) {
        const safeTokenSlug = detectedAts.boardToken
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .slice(0, 60);
        const atsCompanyDomain =
          normalizeDomain(existingCompany?.domain ?? "") ||
          `${safeTokenSlug || "board"}.${detectedAts.provider}.ats`;
        const atsCompanyName = existingCompany?.name || detectedAts.boardToken;
        const atsPostings = await this.atsHarvester.harvestFromCareersUrl(
          atsCompanyDomain,
          atsCompanyName,
          targetUrl
        );
        if (atsPostings.length > 0) {
          const atsJobs = await this.persistAtsPostings(
            msg,
            atsPostings,
            detectedAts.provider,
            startTime,
            targetUrl
          );
          return Ok(atsJobs);
        }
      }

      const fetchResult = await this.safeFetch(targetUrl, { timeoutMs: 8000, directoryHost: msg.directoryHost });
      if (!fetchResult.ok) {
        await this.recordLog(
          targetUrl,
          "error",
          Date.now() - startTime,
          `Failed to fetch career page: ${fetchResult.error.message}`
        );
        return Err(fetchResult.error);
      }

      const html = fetchResult.value;
      const resolvedDomain = !msg.directoryHost
        ? this.resolveEmployerDomain(existingCompany?.domain, targetUrl)
        : "";
      const resolvedName = existingCompany?.name || resolvedDomain || msg.companyId;

      // Fast-path 2a: Zero-LLM inline Schema.org JobPosting JSON-LD on already-fetched HTML (0 extra subrequests)
      if (!msg.directoryHost && resolvedDomain) {
        const inlineJsonLd = extractJsonLdJobPostings(
          html,
          targetUrl,
          resolvedDomain,
          resolvedName,
          targetUrl
        );
        if (inlineJsonLd.length > 0) {
          const jsonLdJobs = await this.persistStructuredFeedPostings(
            msg,
            inlineJsonLd,
            "inline_jsonld",
            startTime,
            targetUrl
          );
          return Ok(jsonLdJobs);
        }
      }

      const $ = cheerio.load(html);

      const maxDirectoryJobs = 20;
      const rawJobs = this.extractJobItems($, targetUrl, msg.directoryHost ? maxDirectoryJobs + 1 : Infinity);
      if (msg.directoryHost && rawJobs.length > maxDirectoryJobs) {
        return Err(new Error("Remote directory page exceeds 20-job extraction budget"));
      }

      // Fast-path 2b: Bounded sitemap.xml + Schema.org JobPosting JSON-LD fallback when static HTML has 0 listings
      if (
        !msg.directoryHost &&
        rawJobs.length === 0 &&
        detectedAts === null &&
        resolvedDomain &&
        targetUrl.startsWith("https://")
      ) {
        const sitemapJsonLd = await harvestEmployerSitemapAndJsonLd(
          resolvedDomain,
          resolvedName,
          targetUrl,
          { maxSubrequests: 4, maxCandidateUrls: 3 }
        );
        if (sitemapJsonLd.length > 0) {
          const sitemapJobs = await this.persistStructuredFeedPostings(
            msg,
            sitemapJsonLd,
            "sitemap_jsonld",
            startTime,
            targetUrl
          );
          return Ok(sitemapJobs);
        }
      }

      const jobs: Job[] = [];
      const now = Date.now();

      for (const raw of rawJobs) {
        const contentHash = await this.generateContentHash(
          msg.companyId,
          raw.title,
          raw.applyTarget
        );

        const job: Job = {
          id: `job_${msg.companyId}_${contentHash.substring(0, 12)}`,
          companyId: msg.companyId,
          careerPageId: msg.careerPageId,
          title: raw.title,
          department: raw.department,
          seniorityLevel: raw.seniorityLevel,
          techCategory: raw.techCategory,
          isTechRole: raw.isTechRole,
          employmentType: raw.employmentType,
          location: raw.location,
          isRemote: raw.isRemote,
          remoteScope: raw.remoteScope,
          salaryMin: raw.salaryMin,
          salaryMax: raw.salaryMax,
          salaryCurrency: raw.salaryCurrency,
          skills: raw.skills,
          descriptionSummary: raw.descriptionSummary,
          rawContent: raw.rawContent,
          applyType: raw.applyType,
          applyTarget: raw.applyTarget,
          status: "open",
          contentHash,
          firstSeenAt: now,
          lastSeenAt: now,
        };

        // Ingest validation: LinkedIn, ?error=true and generic careers pages are rejected.
        if (await this.jobRepo.upsert(job)) {
          jobs.push(job);
        }
      }

      if (this.companyRepo && jobs.length > 0) {
        try {
          await this.companyRepo.recalculateDepartmentWeights(msg.companyId);
        } catch (recalcErr) {
          console.warn(`[JobExtractorAgent] Failed to recalculate department weights for ${msg.companyId}:`, recalcErr);
        }
      }

      await this.recordLog(
        targetUrl,
        "success",
        Date.now() - startTime,
        `Extracted ${jobs.length} jobs for company ${msg.companyId}`,
        { jobTitles: jobs.map((j) => j.title) }
      );

      return Ok(jobs);
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error(String(err));
      await this.recordLog(
        targetUrl,
        "error",
        Date.now() - startTime,
        `Job extraction failed: ${error.message}`
      );
      return Err(error);
    }
  }

  /**
   * Structural parser targeting micro-company career listings
   */
  private extractJobItems(
    $: cheerio.CheerioAPI,
    baseUrl: string,
    maxItems = Infinity
  ): Array<{
    title: string;
    department?: string;
    seniorityLevel: SeniorityLevel;
    techCategory: TechCategory;
    isTechRole: boolean;
    employmentType: EmploymentType;
    location?: string;
    isRemote: boolean;
    remoteScope: string;
    salaryMin?: number;
    salaryMax?: number;
    salaryCurrency?: string;
    skills: string[];
    descriptionSummary?: string;
    rawContent?: string;
    applyType: ApplyType;
    applyTarget: string;
  }> {
    const jobs: Array<{
      title: string;
      department?: string;
      seniorityLevel: SeniorityLevel;
      techCategory: TechCategory;
      isTechRole: boolean;
      employmentType: EmploymentType;
      location?: string;
      isRemote: boolean;
      remoteScope: string;
      salaryMin?: number;
      salaryMax?: number;
      salaryCurrency?: string;
      skills: string[];
      descriptionSummary?: string;
      rawContent?: string;
      applyType: ApplyType;
      applyTarget: string;
    }> = [];

    // Approach 1: Look for common job listing elements / headings
    const candidateHeadings: ReturnType<typeof $>[] = [];

    $("h2, h3, h4, .job-title, [data-job-title]").each((_, el) => {
      const $el = $(el);
      const text = $el.text().trim();
      if (this.isLikelyJobTitle(text)) {
        candidateHeadings.push($el);
        if (candidateHeadings.length >= maxItems) return false;
      }
    });

    // Default fallback apply target: mailto / cf-email on page or the page URL itself
    let pageApplyEmail: string | null = null;
    $('a[href^="mailto:"]').each((_, el) => {
      if (!pageApplyEmail) {
        pageApplyEmail = $(el).attr("href")?.replace(/^mailto:/i, "").split("?")[0]?.trim() ?? null;
      }
    });
    if (!pageApplyEmail) {
      $("[data-cfemail], a[href*='/cdn-cgi/l/email-protection']").each((_, el) => {
        if (pageApplyEmail) return;
        const raw = $(el).attr("data-cfemail") || $(el).attr("href") || "";
        const decoded = decodeCloudflareEmailProtection(raw);
        if (decoded) pageApplyEmail = decoded;
      });
    }

    for (const $heading of candidateHeadings) {
      const title = $heading.text().trim();

      // Find surrounding container (section, card, or fallback to parent block)
      const matchedContainer = $heading.closest("article, section, li, .job-card, .job-item, .job-listing, .opening, .position");
      const container = matchedContainer.length > 0 ? matchedContainer : $heading.parent();
      const contextText = container.text();

      // Parse properties from contextText
      const rawIsRemote = this.detectIsRemote(contextText);
      const rawRemoteScope = rawIsRemote ? this.detectRemoteScope(contextText) : undefined;
      const remoteClass = classifyRemoteWork({
        title,
        description: contextText,
        remoteScope: rawRemoteScope,
        isRemote: rawIsRemote,
      });
      const isRemote = remoteClass.isRemote;
      const remoteScope = remoteClass.remoteScope;
      const employmentType = this.detectEmploymentType(contextText);
      const salaryInfo = this.extractSalary(contextText);
      const skills = this.extractSkills(contextText);
      const seniorityLevel = this.detectSeniorityLevel(title, contextText);
      const techCategory = this.detectTechCategory(title, contextText, skills);
      const isTechRole = this.isTechnicalJob(title, contextText, skills);

      // Find apply method for this specific role or fallback to page default
      let applyType: ApplyType = "url";
      let applyTarget = baseUrl;

      const directMail = container.find('a[href^="mailto:"]').attr("href");
      let cfDecodedMail: string | null = null;
      container.find("[data-cfemail], a[href*='/cdn-cgi/l/email-protection']").each((_, el) => {
        if (cfDecodedMail) return;
        const raw = $(el).attr("data-cfemail") || $(el).attr("href") || "";
        cfDecodedMail = decodeCloudflareEmailProtection(raw);
      });

      if (directMail) {
        applyType = "email";
        applyTarget = directMail.replace(/^mailto:/i, "").split("?")[0]?.trim() || baseUrl;
      } else if (cfDecodedMail) {
        applyType = "email";
        applyTarget = cfDecodedMail;
      } else if (pageApplyEmail) {
        applyType = "email";
        applyTarget = pageApplyEmail;
      } else {
        const directLink = container
          .find("a[href]")
          .filter((_, el) => !isCloudflareEmailProtectionUrl($(el).attr("href")))
          .first()
          .attr("href");
        if (directLink) {
          try {
            applyTarget = new URL(directLink, baseUrl).toString();
            applyType = applyTarget.includes("form") ? "form" : "url";
          } catch {
            // keep baseUrl
          }
        }
      }

      jobs.push({
        title,
        department: this.inferDepartment(title),
        seniorityLevel,
        techCategory,
        isTechRole,
        employmentType,
        location: this.extractUsLocation(contextText, isRemote, remoteScope),
        isRemote,
        remoteScope,
        ...salaryInfo,
        skills,
        descriptionSummary: contextText.slice(0, 300).trim(),
        rawContent: contextText.slice(0, 1000).trim(),
        applyType,
        applyTarget,
      });
    }

    return jobs;
  }

  private detectSeniorityLevel(title: string, text: string): SeniorityLevel {
    const titleLower = title.toLowerCase();
    const textLower = text.toLowerCase();

    // 1. Internships check (word-boundary so "International"/"Internal" never match)
    if (/\b(?:intern|interns|internship|co-op|trainee)\b/.test(titleLower)) {
      return "intern";
    }

    // 2. New Grad / Early Career check (in title first to avoid body text 'senior' false-positives)
    const isNewGradTitle =
      titleLower.includes("new grad") ||
      titleLower.includes("new-grad") ||
      titleLower.includes("new graduate") ||
      titleLower.includes("recent grad") ||
      titleLower.includes("recent graduate") ||
      titleLower.includes("fresh grad") ||
      titleLower.includes("fresh graduate") ||
      titleLower.includes("entry-level") ||
      titleLower.includes("entry level") ||
      titleLower.includes("early career") ||
      titleLower.includes("early-career") ||
      titleLower.includes("college grad") ||
      titleLower.includes("university grad") ||
      titleLower.includes("campus") ||
      titleLower.includes("rotational") ||
      titleLower.includes("apprentice") ||
      titleLower.includes("engineering resident") ||
      titleLower.includes("class of 202") ||
      /\b(swe|engineer|developer)\s*(1|i)\b/i.test(titleLower) ||
      titleLower.includes("associate software engineer") ||
      titleLower.includes("associate developer") ||
      titleLower.includes("associate engineer") ||
      titleLower.includes("graduate software engineer") ||
      titleLower.includes("graduate developer") ||
      titleLower.includes("graduate engineer");

    if (isNewGradTitle) {
      return "new_grad";
    }

    // 3. Founding / Executive in title
    if (
      titleLower.includes("founding") ||
      titleLower.includes("co-founder") ||
      titleLower.includes("head of") ||
      titleLower.includes("director of") ||
      titleLower.includes("cto")
    ) {
      return "founding";
    }

    // 4. Lead / Principal / Staff / Manager leadership in title
    if (
      /\b(?:lead|principal|staff|architect|group product manager|engineering manager)\b/.test(titleLower)
    ) {
      return "lead";
    }

    // 5. Senior in title
    if (
      titleLower.includes("senior") ||
      titleLower.includes("sr.") ||
      titleLower.includes("sr ") ||
      titleLower.includes("experienced")
    ) {
      return "senior";
    }

    // 6. Junior in title
    if (
      titleLower.includes("junior") ||
      titleLower.includes("jr.") ||
      titleLower.includes("jr ") ||
      titleLower.includes("associate")
    ) {
      return "junior";
    }

    // 7. Check body text for New Grad / Early Career
    if (
      textLower.includes("new grad") ||
      textLower.includes("new graduate") ||
      textLower.includes("recent graduate") ||
      textLower.includes("entry-level") ||
      textLower.includes("entry level") ||
      textLower.includes("early career") ||
      textLower.includes("university graduate") ||
      textLower.includes("class of 202")
    ) {
      return "new_grad";
    }

    if (/\b(?:internship|co-op)\b/.test(textLower)) {
      return "intern";
    }

    if (
      textLower.includes("founding") ||
      textLower.includes("co-founder") ||
      textLower.includes("director of")
    ) {
      return "founding";
    }

    if (
      textLower.includes("principal engineer") ||
      textLower.includes("staff engineer")
    ) {
      return "lead";
    }

    if (
      textLower.includes("senior engineer") ||
      textLower.includes("senior developer") ||
      textLower.includes("sr. engineer")
    ) {
      return "senior";
    }

    return "mid";
  }

  private detectTechCategory(title: string, text: string, skills: string[]): TechCategory {
    const lower = `${title} ${text}`.toLowerCase();
    const skillsStr = skills.join(" ").toLowerCase();

    if (
      lower.includes("ai") ||
      lower.includes("llm") ||
      lower.includes("machine learning") ||
      lower.includes("scraping") ||
      lower.includes("data science") ||
      skillsStr.includes("ai") ||
      skillsStr.includes("llm")
    ) {
      return "ai_ml";
    }
    if (
      lower.includes("cloud") ||
      lower.includes("devops") ||
      lower.includes("sre") ||
      lower.includes("infrastructure") ||
      skillsStr.includes("aws") ||
      skillsStr.includes("docker") ||
      skillsStr.includes("kubernetes") ||
      skillsStr.includes("cloudflare")
    ) {
      return "devops_cloud";
    }
    if (
      lower.includes("backend") ||
      lower.includes("systems") ||
      skillsStr.includes("rust") ||
      skillsStr.includes("go") ||
      skillsStr.includes("elixir") ||
      skillsStr.includes("python") ||
      skillsStr.includes("ruby")
    ) {
      return "backend_systems";
    }
    if (
      lower.includes("frontend") ||
      lower.includes("ui") ||
      lower.includes("ux") ||
      skillsStr.includes("react") ||
      skillsStr.includes("next.js") ||
      skillsStr.includes("tailwind") ||
      skillsStr.includes("vue")
    ) {
      return "frontend_ui";
    }
    if (
      lower.includes("designer") ||
      lower.includes("design") ||
      skillsStr.includes("figma") ||
      skillsStr.includes("ui/ux")
    ) {
      return "product_design";
    }
    return "fullstack";
  }

  private isTechnicalJob(title: string, text: string, skills: string[]): boolean {
    const lower = title.toLowerCase();
    if (
      lower.includes("account executive") ||
      lower.includes("sales development") ||
      lower.includes("office manager") ||
      lower.includes("receptionist") ||
      lower.includes("administrative") ||
      lower.includes("recruiter") ||
      lower.includes("hr generalist") ||
      lower.includes("accountant")
    ) {
      return false;
    }

    if (skills.length > 0) return true;

    const techKeywords = [
      "engineer", "developer", "architect", "programmer", "coder",
      "designer", "devops", "sre", "data", "ai", "cloud", "systems",
      "qa", "test", "devrel"
    ];
    return techKeywords.some((kw) => lower.includes(kw));
  }

  private isLikelyJobTitle(text: string): boolean {
    if (!text || text.length < 4 || text.length > 80) return false;
    const lower = text.toLowerCase();

    // False positives
    if (
      lower.includes("about us") ||
      lower.includes("values") ||
      lower.includes("benefits") ||
      lower.includes("how we work") ||
      lower.includes("our culture") ||
      lower.includes("interview process") ||
      lower.includes("perks") ||
      lower.includes("faq")
    ) {
      return false;
    }

    const jobKeywords = [
      "engineer", "developer", "designer", "manager", "lead", "architect",
      "specialist", "intern", "founder", "writer", "marketing", "devrel",
      "frontend", "backend", "fullstack", "full-stack", "mobile", "ios", "android"
    ];

    return jobKeywords.some((kw) => lower.includes(kw));
  }

  private detectIsRemote(text: string): boolean {
    const lower = text.toLowerCase();
    return (
      lower.includes("remote") ||
      lower.includes("anywhere") ||
      lower.includes("work from home") ||
      lower.includes("telecommute") ||
      lower.includes("distributed")
    );
  }

  private detectRemoteScope(text: string): string {
    const lower = text.toLowerCase();
    if (
      lower.includes("midwest") ||
      lower.includes("chicago") ||
      lower.includes("illinois") ||
      lower.includes("minnesota") ||
      lower.includes("michigan") ||
      lower.includes("indiana") ||
      lower.includes("ohio") ||
      lower.includes("wisconsin") ||
      lower.includes("missouri")
    ) {
      return "us_midwest";
    }
    if (lower.includes("vietnam")) return "vietnam_only";
    if (
      lower.includes("us only") ||
      lower.includes("us-only") ||
      lower.includes("u.s. only") ||
      lower.includes("united states only") ||
      lower.includes("us remote") ||
      lower.includes("remote - us") ||
      lower.includes("remote (us)") ||
      lower.includes("remote in the us") ||
      lower.includes("based in the us") ||
      lower.includes("within the united states") ||
      lower.includes("work from home in the us") ||
      lower.includes("united states") ||
      lower.includes("north america")
    ) {
      return "us_only";
    }
    if (lower.includes("apac") || lower.includes("asia")) return "apac";
    if (lower.includes("eu only") || lower.includes("europe")) return "eu_only";
    return "worldwide";
  }

  private extractUsLocation(text: string, isRemote: boolean, remoteScope: string): string {
    const cityStateMatches = text.matchAll(/\b([A-Z][a-zA-Z.'-]+(?:[ \t]+[A-Z][a-zA-Z.'-]+){0,2}),[ \t]*([A-Z]{2})\b/g);
    for (const match of cityStateMatches) {
      const city = match[1]?.trim();
      const stateCode = match[2]?.trim();
      if (!city || !stateCode) continue;
      if (getUsState(stateCode)) {
        return isRemote ? `Remote (${city}, ${stateCode})` : `${city}, ${stateCode}`;
      }
    }
    if (isRemote) {
      if (remoteScope === "us_only") return "Remote (US)";
      if (remoteScope === "us_midwest") return "Remote (US Midwest)";
      return "Remote";
    }
    return "On-site / Hybrid";
  }

  private detectEmploymentType(text: string): EmploymentType {
    const lower = text.toLowerCase();
    if (lower.includes("part-time") || lower.includes("part time")) return "part-time";
    if (lower.includes("contract") || lower.includes("freelance")) return "contract";
    if (/\b(?:intern|interns|internship|co-op)\b/.test(lower)) return "internship";
    return "full-time";
  }

  private parseAnnualUsdAmount(raw: string, suffixK: boolean): number | null {
    const parsed = parseInt(raw.replace(/,/g, ""), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    if (suffixK) return parsed * 1000;
    return parsed < 1000 ? parsed * 1000 : parsed;
  }

  private extractSalary(text: string): {
    salaryMin?: number;
    salaryMax?: number;
    salaryCurrency?: string;
  } {
    // 1. Hourly USD range (e.g. "$80 - $100/hr", "$75-$95 per hour")
    const hourlyRangeMatch = text.match(
      /\$([0-9]{2,3}(?:\.[0-9]{1,2})?)\s*(?:\/\s*h(?:ou)?r|per\s+hour)?\s*[-–—to]+\s*\$([0-9]{2,3}(?:\.[0-9]{1,2})?)\s*(?:\/\s*h(?:ou)?r|per\s+hour)/i
    );
    if (hourlyRangeMatch?.[1] && hourlyRangeMatch[2]) {
      const minRate = parseFloat(hourlyRangeMatch[1]);
      const maxRate = parseFloat(hourlyRangeMatch[2]);
      if (minRate >= 15 && maxRate >= minRate && maxRate <= 500) {
        return {
          salaryMin: Math.round(minRate * 2080),
          salaryMax: Math.round(maxRate * 2080),
          salaryCurrency: "USD",
        };
      }
    }

    // 2. Single hourly USD rate (e.g. "$90/hr")
    const hourlySingleMatch = text.match(
      /\$([0-9]{2,3}(?:\.[0-9]{1,2})?)\s*(?:\/\s*h(?:ou)?r|per\s+hour)\b/i
    );
    if (hourlySingleMatch?.[1]) {
      const rate = parseFloat(hourlySingleMatch[1]);
      if (rate >= 15 && rate <= 500) {
        const annual = Math.round(rate * 2080);
        return { salaryMin: annual, salaryMax: annual, salaryCurrency: "USD" };
      }
    }

    // 3. Annual USD range (e.g. "$145,500 - $185,000", "$120k - $160k")
    const dollarMatch = text.match(
      /\$([0-9]{2,3}(?:,[0-9]{3})+|[0-9]{2,3})\s*([kK])?\s*[-–—to]+\s*\$([0-9]{2,3}(?:,[0-9]{3})+|[0-9]{2,3})\s*([kK])?/
    );
    if (dollarMatch?.[1] && dollarMatch[3]) {
      const min = this.parseAnnualUsdAmount(dollarMatch[1], Boolean(dollarMatch[2]));
      const max = this.parseAnnualUsdAmount(dollarMatch[3], Boolean(dollarMatch[4]));
      if (min !== null && max !== null && min >= 20_000 && max >= min && max <= 2_000_000) {
        return { salaryMin: min, salaryMax: max, salaryCurrency: "USD" };
      }
    }

    // 4. Single annual USD floor (e.g. "$150k+", "$140,000+")
    const singleAnnualMatch = text.match(/\$([0-9]{2,3}(?:,[0-9]{3})+|[0-9]{2,3})\s*([kK])?\+?/);
    if (singleAnnualMatch?.[1] && (singleAnnualMatch[2] || singleAnnualMatch[1].includes(","))) {
      const min = this.parseAnnualUsdAmount(singleAnnualMatch[1], Boolean(singleAnnualMatch[2]));
      if (min !== null && min >= 25_000 && min <= 2_000_000) {
        return { salaryMin: min, salaryCurrency: "USD" };
      }
    }

    return {};
  }

  private extractSkills(text: string): string[] {
    const matched = new Set<string>();
    for (const skill of TECH_SKILLS) {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const boundaryStart = /^\w/.test(skill) ? "\\b" : "";
      const boundaryEnd = /\w$/.test(skill) ? "\\b" : "(?:\\s|[.,;!?]|$)";
      const regex = new RegExp(`${boundaryStart}${escaped}${boundaryEnd}`, "i");
      if (regex.test(text)) {
        matched.add(skill);
      }
    }
    return Array.from(matched);
  }

  private inferDepartment(title: string): string {
    const lower = title.toLowerCase();
    if (
      lower.includes("engineer") ||
      lower.includes("developer") ||
      lower.includes("architect") ||
      lower.includes("backend") ||
      lower.includes("frontend") ||
      lower.includes("fullstack") ||
      lower.includes("full stack") ||
      lower.includes("devops") ||
      lower.includes("sre") ||
      lower.includes("infrastructure") ||
      lower.includes("data engineer") ||
      lower.includes("machine learning") ||
      lower.includes("ml engineer") ||
      lower.includes("ai ") ||
      lower.includes("security") ||
      lower.includes("firmware") ||
      lower.includes("qa") ||
      lower.includes("quality assurance") ||
      lower.includes("test")
    ) {
      return "Engineering";
    }
    if (
      lower.includes("designer") ||
      lower.includes("design") ||
      lower.includes("ui") ||
      lower.includes("ux") ||
      lower.includes("product manager") ||
      lower.includes("product lead") ||
      lower.includes("product owner")
    ) {
      return "Product & Design";
    }
    if (
      lower.includes("marketing") ||
      lower.includes("growth") ||
      lower.includes("seo") ||
      lower.includes("content") ||
      lower.includes("brand") ||
      lower.includes("social media")
    ) {
      return "Growth & Marketing";
    }
    if (
      lower.includes("sales") ||
      lower.includes("account executive") ||
      lower.includes("bdr") ||
      lower.includes("sdr") ||
      lower.includes("business development") ||
      lower.includes("partnership")
    ) {
      return "Sales";
    }
    if (
      lower.includes("operation") ||
      lower.includes("support") ||
      lower.includes("customer success") ||
      lower.includes("customer service") ||
      lower.includes("logistics") ||
      lower.includes("supply chain")
    ) {
      return "Operations & Support";
    }
    if (
      lower.includes("finance") ||
      lower.includes("accounting") ||
      lower.includes("legal") ||
      lower.includes("compliance") ||
      lower.includes("controller")
    ) {
      return "Finance & Legal";
    }
    if (
      lower.includes("recruiter") ||
      lower.includes("talent") ||
      lower.includes("people ops") ||
      lower.includes("human resources") ||
      lower.includes("hr ")
    ) {
      return "People & HR";
    }
    return "General";
  }

  private resolveEmployerDomain(companyDomain: string | undefined, targetUrl: string): string {
    const fromCompany = normalizeDomain(companyDomain ?? "");
    if (fromCompany) return fromCompany;
    try {
      return normalizeDomain(new URL(targetUrl).hostname);
    } catch {
      return "";
    }
  }

  private async persistAtsPostings(
    msg: ExtractMessage,
    postings: readonly AtsJobPosting[],
    provider: AtsProvider,
    startTime: number,
    targetUrl: string
  ): Promise<Job[]> {
    const jobs: Job[] = [];
    const now = Date.now();

    for (const posting of postings) {
      const contentHash = await this.generateContentHash(
        msg.companyId,
        posting.title,
        posting.applyUrl
      );
      const job: Job = {
        id: `job_${msg.companyId}_${contentHash.substring(0, 12)}`,
        companyId: msg.companyId,
        careerPageId: msg.careerPageId,
        title: posting.title,
        department: posting.department,
        seniorityLevel: posting.seniorityLevel,
        techCategory: posting.techCategory,
        isTechRole: this.isTechnicalJob(
          posting.title,
          posting.descriptionSummary,
          posting.skills
        ),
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

      if (await this.jobRepo.upsert(job)) {
        jobs.push(job);
      }
    }

    if (this.companyRepo && jobs.length > 0) {
      try {
        await this.companyRepo.recalculateDepartmentWeights(msg.companyId);
      } catch (recalcErr) {
        console.warn(
          `[JobExtractorAgent] Failed to recalculate department weights for ${msg.companyId}:`,
          recalcErr
        );
      }
    }

    await this.recordLog(
      targetUrl,
      "success",
      Date.now() - startTime,
      `Extracted ${jobs.length} jobs via direct ATS (${provider}) for company ${msg.companyId}`,
      { provider, jobTitles: jobs.map((j) => j.title) }
    );

    return jobs;
  }

  private async persistStructuredFeedPostings(
    msg: ExtractMessage,
    postings: readonly FreeFeedJob[],
    channelMode: "inline_jsonld" | "sitemap_jsonld",
    startTime: number,
    targetUrl: string
  ): Promise<Job[]> {
    const jobs: Job[] = [];
    const now = Date.now();

    for (const item of postings) {
      const contentHash = await this.generateContentHash(
        msg.companyId,
        item.title,
        item.applyUrl
      );
      const job: Job = {
        id: `job_${msg.companyId}_${contentHash.substring(0, 12)}`,
        companyId: msg.companyId,
        careerPageId: msg.careerPageId,
        title: item.title,
        department: item.department,
        seniorityLevel: item.seniorityLevel,
        techCategory: item.techCategory,
        isTechRole: item.isTechRole,
        employmentType: item.employmentType,
        location: item.location,
        isRemote: item.isRemote,
        remoteScope: item.remoteScope,
        isAsyncFriendly: item.isAsyncFriendly,
        skills: item.skills,
        descriptionSummary: item.descriptionSummary,
        applyType: "url",
        applyTarget: item.applyUrl,
        status: "open",
        contentHash,
        firstSeenAt: now,
        lastSeenAt: now,
        ...(item.salaryMin !== undefined ? { salaryMin: item.salaryMin } : {}),
        ...(item.salaryMax !== undefined ? { salaryMax: item.salaryMax } : {}),
        ...(item.salaryCurrency !== undefined ? { salaryCurrency: item.salaryCurrency } : {}),
        ...(item.postedAt !== undefined ? { postedAt: item.postedAt } : {}),
      };

      if (await this.jobRepo.upsert(job)) {
        jobs.push(job);
      }
    }

    if (this.companyRepo && jobs.length > 0) {
      try {
        await this.companyRepo.recalculateDepartmentWeights(msg.companyId);
      } catch (recalcErr) {
        console.warn(
          `[JobExtractorAgent] Failed to recalculate department weights for ${msg.companyId}:`,
          recalcErr
        );
      }
    }

    await this.recordLog(
      targetUrl,
      "success",
      Date.now() - startTime,
      `Extracted ${jobs.length} jobs via Schema.org JobPosting (${channelMode}) for company ${msg.companyId}`,
      { channelMode, jobTitles: jobs.map((j) => j.title) }
    );

    return jobs;
  }

  /**
   * Deterministic SHA-256 fingerprint for deduplication
   */
  private async generateContentHash(
    companyId: string,
    title: string,
    applyTarget: string
  ): Promise<string> {
    const raw = `${companyId}:${title.trim().toLowerCase()}:${applyTarget.trim().toLowerCase()}`;
    const encoder = new TextEncoder();
    const data = encoder.encode(raw);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
}
