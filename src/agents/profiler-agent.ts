import * as cheerio from "cheerio";
import { BaseAgent } from "./base.js";
import { Result, Ok, Err, Company } from "../types/domain.js";
import { ProfileMessage, HuntMessage } from "../types/queues.js";
import { CompanyRepository, LogRepository } from "../db/repositories.js";
import { decodeCloudflareEmailProtection, isCloudflareEmailProtectionUrl } from "../services/link-checker.js";
import { isDirectoryEmployerUrl } from "../services/remote-directory-policy.js";

export class CompanyProfilerAgent extends BaseAgent {
  public readonly name = "profiler_agent";

  constructor(
    private readonly companyRepo: CompanyRepository,
    logRepo?: LogRepository
  ) {
    super(logRepo);
  }

  public async process(
    msg: ProfileMessage
  ): Promise<Result<HuntMessage, Error>> {
    const startTime = Date.now();
    const targetUrl = msg.originUrl;
    const directoryHost = msg.discoverySource === "remote_directory" ? msg.domain : undefined;

    try {
      if (directoryHost && (!msg.directoryUrlHint || !isDirectoryEmployerUrl(msg.directoryUrlHint, directoryHost))) {
        return Err(new Error("Invalid remote directory URL hint"));
      }
      const fetchResult = await this.safeFetch(targetUrl, { timeoutMs: 10000, directoryHost });
      if (!fetchResult.ok) {
        await this.recordLog(
          targetUrl,
          "error",
          Date.now() - startTime,
          `Failed to fetch homepage: ${fetchResult.error.message}`
        );
        return Err(fetchResult.error);
      }

      const html = fetchResult.value;
      const $ = cheerio.load(html);

      // Extract Company Metadata
      const name = this.extractCompanyName($, msg.domain);
      const tagline = this.extractTagline($);
      const description = this.extractDescription($);
      const logoUrl = this.extractLogo($, targetUrl);
      const socialLinks = this.extractSocials($);
      const contactEmail = this.extractEmail($, html);
      const techStack = this.detectTechStack($, html);
      const headcountEstimate = this.estimateHeadcount($, html);

      // Reuse existing company ID if already present in DB to avoid FOREIGN KEY constraint failures
      const existingCompany = await this.companyRepo.findByDomain(msg.domain);
      const companyId = existingCompany?.id ?? `comp_${msg.domain.replace(/[^a-z0-9]/g, "_")}`;
      const now = Date.now();

      const valuationInfo = this.extractFundingAndValuation(html);

      const company: Company = {
        id: companyId,
        domain: msg.domain,
        name,
        tagline: tagline ?? undefined,
        description: description ?? undefined,
        websiteUrl: targetUrl,
        logoUrl: logoUrl ?? undefined,
        industry: this.inferIndustry($, html),
        techStack,
        socialLinks,
        contactEmail: contactEmail ?? undefined,
        headcountEstimate,
        locationHint: this.detectLocationHint(html),
        discoverySource: msg.discoverySource,
        fundingStage: valuationInfo.fundingStage ?? existingCompany?.fundingStage,
        totalFunding: valuationInfo.totalFunding ?? existingCompany?.totalFunding,
        valuationEstimate: valuationInfo.valuationEstimate ?? existingCompany?.valuationEstimate,
        companyTier: valuationInfo.companyTier ?? existingCompany?.companyTier,
        primaryDepartment: existingCompany?.primaryDepartment,
        hiringDepartments: existingCompany?.hiringDepartments,
        createdAt: now,
        updatedAt: now,
      };

      if (!directoryHost || !existingCompany) await this.companyRepo.upsert(company, Boolean(directoryHost));
      const persistedCompany = directoryHost ? await this.companyRepo.findByDomain(msg.domain) : company;
      if (!persistedCompany) return Err(new Error("Unable to resolve persisted company identity"));

      // Extract candidate links for career hunting
      let candidateLinks = this.extractCandidateCareerLinks($, targetUrl);
      if (directoryHost && msg.directoryUrlHint) {
        const hint = new URL(msg.directoryUrlHint);
        const directHint = hint.pathname !== "/" || Boolean(hint.search || hint.hash);
        candidateLinks = [...new Set([...(directHint ? [msg.directoryUrlHint] : []), ...candidateLinks])]
          .filter(url => isDirectoryEmployerUrl(url, directoryHost)).slice(0, 2);
      }

      await this.recordLog(
        targetUrl,
        "success",
        Date.now() - startTime,
        `Enriched company profile for ${company.name} (${msg.domain}) with ${candidateLinks.length} career links`,
        { techStackCount: techStack.length, candidateLinksCount: candidateLinks.length }
      );

      const huntMsg: HuntMessage = {
        type: "HUNT_CAREERS",
        traceId: msg.traceId,
        companyId: persistedCompany.id,
        domain: msg.domain,
        baseUrl: targetUrl,
        candidateLinks,
        ...(directoryHost ? { directoryHost } : {}),
        timestamp: Date.now(),
        retryCount: 0,
      };

      return Ok(huntMsg);
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error(String(err));
      await this.recordLog(
        targetUrl,
        "error",
        Date.now() - startTime,
        `Profiler agent failed: ${error.message}`
      );
      return Err(error);
    }
  }

  private extractCompanyName($: cheerio.CheerioAPI, domain: string): string {
    const ogSiteName = $('meta[property="og:site_name"]').attr("content")?.trim();
    if (ogSiteName && ogSiteName.length < 50) return ogSiteName;

    const title = $("title").text().trim();
    if (title) {
      // Clean "Title | Subtitle" or "Title - Tagline"
      const clean = title.split(/[|\-–•:]/)[0]?.trim();
      if (clean && clean.length > 1 && clean.length < 50) return clean;
    }

    const h1 = $("h1").first().text().trim();
    if (h1 && h1.length > 2 && h1.length < 40) return h1;

    // Fallback: capitalize domain name
    const domainPrefix = domain.split(".")[0] ?? domain;
    return domainPrefix.charAt(0).toUpperCase() + domainPrefix.slice(1);
  }

  private extractTagline($: cheerio.CheerioAPI): string | null {
    const ogTitle = $('meta[property="og:title"]').attr("content")?.trim();
    if (ogTitle && ogTitle.length > 5 && ogTitle.length < 120) return ogTitle;
    return null;
  }

  private extractDescription($: cheerio.CheerioAPI): string | null {
    const desc =
      $('meta[name="description"]').attr("content")?.trim() ||
      $('meta[property="og:description"]').attr("content")?.trim();
    return desc && desc.length > 5 ? desc.substring(0, 500) : null;
  }

  private extractLogo($: cheerio.CheerioAPI, baseUrl: string): string | null {
    const ogImg = $('meta[property="og:image"]').attr("content");
    if (ogImg) return this.resolveUrl(ogImg, baseUrl);

    const icon =
      $('link[rel="apple-touch-icon"]').attr("href") ||
      $('link[rel="icon"]').attr("href") ||
      $('link[rel="shortcut icon"]').attr("href");
    if (icon) return this.resolveUrl(icon, baseUrl);

    return null;
  }

  private extractSocials($: cheerio.CheerioAPI): Record<string, string> {
    const socials: Record<string, string> = {};
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href")?.trim();
      if (!href) return;

      if ((href.includes("twitter.com/") || href.includes("x.com/")) && !socials["twitter"]) {
        socials["twitter"] = href;
      } else if (href.includes("github.com/") && !href.includes("/issues") && !socials["github"]) {
        socials["github"] = href;
      } else if (href.includes("linkedin.com/company/") && !socials["linkedin"]) {
        socials["linkedin"] = href;
      } else if (href.includes("discord.gg/") && !socials["discord"]) {
        socials["discord"] = href;
      } else if (href.includes("t.me/") && !socials["telegram"]) {
        socials["telegram"] = href;
      }
    });
    return socials;
  }

  private extractEmail($: cheerio.CheerioAPI, html: string): string | null {
    // 1. Mailto links
    const mailto = $('a[href^="mailto:"]').first().attr("href");
    if (mailto) {
      const email = mailto.replace(/^mailto:/i, "").split("?")[0]?.trim();
      if (email && email.includes("@")) return email.toLowerCase();
    }

    // 1b. Cloudflare email protection links / attributes (first decodable one wins)
    let cfDecoded: string | null = null;
    $("[data-cfemail], a[href*='/cdn-cgi/l/email-protection']").each((_, el) => {
      if (cfDecoded) return;
      const rawCf = $(el).attr("data-cfemail") || $(el).attr("href") || "";
      cfDecoded = decodeCloudflareEmailProtection(rawCf);
    });
    if (cfDecoded) return cfDecoded;

    // 2. Regex search in footer or contact sections
    const match = html.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
    if (match && match[1]) {
      const found = match[1].toLowerCase();
      // Filter out common dummy or asset emails
      if (!found.includes("example.com") && !found.includes("sentry.io") && !found.includes("w3.org")) {
        return found;
      }
    }
    return null;
  }

  private detectTechStack($: cheerio.CheerioAPI, html: string): string[] {
    const stack = new Set<string>();
    const lower = html.toLowerCase();

    // Frontend
    if (lower.includes("__next_data__") || lower.includes("/_next/")) stack.add("Next.js");
    if (lower.includes("react") || $('script[src*="react"]').length > 0) stack.add("React");
    if (lower.includes("astro") || $('meta[name="generator"][content*="Astro"]').length > 0) stack.add("Astro");
    if (lower.includes("vue") || lower.includes("nuxt")) stack.add("Vue.js");
    if (lower.includes("svelte") || lower.includes("sveltekit")) stack.add("Svelte");
    if (lower.includes("tailwind") || $('link[href*="tailwind"]').length > 0) stack.add("Tailwind CSS");

    // Backend / Cloud
    if (lower.includes("cloudflare") || lower.includes("cf-ray")) stack.add("Cloudflare");
    if (lower.includes("supabase")) stack.add("Supabase");
    if (lower.includes("firebase")) stack.add("Firebase");
    if (lower.includes("stripe.com/v3")) stack.add("Stripe");
    if (lower.includes("rubyonrails") || lower.includes("csrf-param")) stack.add("Ruby on Rails");
    if (lower.includes("django")) stack.add("Django");
    if (lower.includes("laravel")) stack.add("Laravel");
    if (lower.includes("golang") || lower.includes("go ")) stack.add("Go");
    if (lower.includes("rust")) stack.add("Rust");
    if (lower.includes("typescript")) stack.add("TypeScript");
    if (lower.includes("python")) stack.add("Python");

    return Array.from(stack);
  }

  private estimateHeadcount($: cheerio.CheerioAPI, html: string): string {
    const lower = html.toLowerCase();
    if (lower.includes("solo founder") || lower.includes("built by one person") || lower.includes("indie hacker")) {
      return "1";
    }
    if (lower.includes("small team of") || lower.includes("boutique team") || lower.includes("under 10 people")) {
      return "1-10";
    }
    return "1-20"; // Default micro-company range
  }

  private inferIndustry($: cheerio.CheerioAPI, html: string): string {
    const lower = html.toLowerCase();
    if (lower.includes("developer tool") || lower.includes("api for") || lower.includes("sdk")) return "DevTools";
    if (lower.includes("ai") || lower.includes("artificial intelligence") || lower.includes("llm")) return "AI / Machine Learning";
    if (lower.includes("saas") || lower.includes("b2b")) return "B2B SaaS";
    if (lower.includes("design agency") || lower.includes("creative studio") || lower.includes("development studio")) return "Digital Agency / Studio";
    if (lower.includes("crypto") || lower.includes("web3") || lower.includes("blockchain")) return "Web3 / Crypto";
    if (lower.includes("ecommerce") || lower.includes("shopify")) return "E-Commerce";
    return "Software & Tech";
  }

  private detectLocationHint(html: string): string {
    // Parse visible text only so CSS/JS/HTML attributes and prose cannot trigger false state matches.
    const $ = cheerio.load(html);
    $("script, style, noscript, svg, template").remove();
    const visibleText = $.root().text().replace(/\s+/g, " ").trim();
    const lower = visibleText.toLowerCase();
    const hasStateCode = (code: string): boolean =>
      new RegExp(`(?:,\\s*|\\()${code}(?:\\s+|,|\\)|/|$)`).test(visibleText);

    // US Midwest region prioritization (word boundaries + case-sensitive state abbreviations)
    if (/\b(?:chicago|illinois)\b/.test(lower) || hasStateCode("IL")) {
      return "US-Midwest (Chicago, IL)";
    }
    if (/\b(?:minneapolis|st\.?\s*paul|minnesota)\b/.test(lower) || hasStateCode("MN")) {
      return "US-Midwest (Minneapolis, MN)";
    }
    if (/\b(?:detroit|ann arbor|grand rapids|michigan)\b/.test(lower) || hasStateCode("MI")) {
      return "US-Midwest (Ann Arbor / Detroit, MI)";
    }
    if (/\b(?:indianapolis|carmel|indiana)\b/.test(lower) || hasStateCode("IN")) {
      return "US-Midwest (Indianapolis, IN)";
    }
    if (/\b(?:columbus|cincinnati|cleveland|ohio)\b/.test(lower) || hasStateCode("OH")) {
      return "US-Midwest (Ohio)";
    }
    if (/\b(?:madison|milwaukee|wisconsin)\b/.test(lower) || hasStateCode("WI")) {
      return "US-Midwest (Madison / Milwaukee, WI)";
    }
    if (/\b(?:kansas city|st\.?\s*louis|missouri)\b/.test(lower) || hasStateCode("MO")) {
      return "US-Midwest (Missouri)";
    }
    if (/\b(?:midwest|mid-west)\b/.test(lower)) {
      return "US-Midwest";
    }
    if (/\b(?:united states|usa)\b/.test(lower) || /\bU\.S\./.test(visibleText)) {
      return "United States (Remote/Hybrid)";
    }
    if (lower.includes("vietnam") || lower.includes("việt nam") || lower.includes("saigon") || lower.includes("hanoi")) {
      return "Vietnam / APAC";
    }
    if (/\b(?:remote-first|100% remote|fully remote)\b/.test(lower)) {
      return "Remote-First";
    }
    return "Global / Remote";
  }

  private extractCandidateCareerLinks($: cheerio.CheerioAPI, baseUrl: string): string[] {
    const candidates = new Set<string>();
    const careerKeywords = ["career", "job", "join", "work-with-us", "hiring", "team", "positions", "openings"];

    $("a[href]").each((_, el) => {
      const href = $(el).attr("href")?.trim();
      const text = $(el).text().toLowerCase().trim();
      if (!href || isCloudflareEmailProtectionUrl(href)) return;

      const fullUrl = this.resolveUrl(href, baseUrl);
      if (!fullUrl || isCloudflareEmailProtectionUrl(fullUrl)) return;

      const hrefLower = href.toLowerCase();

      // Check URL patterns
      const isCareerKeyword = careerKeywords.some(
        (kw) => hrefLower.includes(`/${kw}`) || hrefLower.includes(`-${kw}`) || text.includes(kw)
      );

      // Check external embeds (Notion, Airtable, Typeform, Ashby, Lever, Greenhouse)
      const isExternalAts =
        hrefLower.includes("notion.site") ||
        hrefLower.includes("notion.so") ||
        hrefLower.includes("airtable.com") ||
        hrefLower.includes("typeform.com") ||
        hrefLower.includes("jobs.ashbyhq.com") ||
        hrefLower.includes("lever.co") ||
        hrefLower.includes("greenhouse.io") ||
        hrefLower.includes("workable.com");

      if (isCareerKeyword || isExternalAts) {
        candidates.add(fullUrl);
      }
    });

    return Array.from(candidates);
  }

  private extractFundingAndValuation(html: string): {
    fundingStage?: string | undefined;
    totalFunding?: string | undefined;
    valuationEstimate?: string | undefined;
    companyTier?: string | undefined;
  } {
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const lower = text.toLowerCase();

    let fundingStage: string | undefined;
    let totalFunding: string | undefined;
    let valuationEstimate: string | undefined;
    let companyTier: string | undefined;

    // 1. Detect Bootstrapped / Profitable
    if (
      lower.includes("bootstrapped") ||
      lower.includes("self-funded") ||
      lower.includes("profitable") ||
      lower.includes("cash-flow positive")
    ) {
      fundingStage = "Bootstrapped";
      companyTier = "Bootstrapped SMB";
    }

    // 2. Detect Funding Stage
    if (lower.match(/\bseries\s+c\b/i)) {
      fundingStage = "Series C+";
      companyTier = "Late Stage Tech";
    } else if (lower.match(/\bseries\s+b\b/i)) {
      fundingStage = "Series B";
      companyTier = "Growth Stage Tech";
    } else if (lower.match(/\bseries\s+a\b/i)) {
      fundingStage = "Series A";
      companyTier = "Early Growth";
    } else if (
      lower.match(/\b(?:seed\s+round|seed\s+funded|pre-seed|pre\s+seed)\b/i) ||
      lower.includes("backed by y combinator")
    ) {
      fundingStage = "Seed";
      companyTier = "Seed Startup";
    }

    // 3. Detect Amount Raised (e.g. raised $10M, raised $4.5 million)
    const raisedMatch = text.match(/raised\s+(\$(?:[0-9]{1,3}(?:\.[0-9]+)?)\s*(?:million|billion|M|B|K)?)/i);
    if (raisedMatch && raisedMatch[1]) {
      totalFunding = raisedMatch[1].trim();
    }

    // 4. Detect Valuation (e.g. valued at $1B, $500M valuation, unicorn)
    const valMatch =
      text.match(/valued\s+at\s+(\$(?:[0-9]{1,3}(?:\.[0-9]+)?)\s*(?:million|billion|M|B|K)?)/i) ||
      text.match(/(\$(?:[0-9]{1,3}(?:\.[0-9]+)?)\s*(?:million|billion|M|B|K)?)\s+valuation/i);
    if (valMatch && valMatch[1]) {
      valuationEstimate = valMatch[1].trim();
    } else if (lower.includes("unicorn")) {
      valuationEstimate = "Unicorn ($1B+)";
    }

    return { fundingStage, totalFunding, valuationEstimate, companyTier };
  }

  private resolveUrl(href: string, baseUrl: string): string | null {
    try {
      return new URL(href, baseUrl).toString();
    } catch {
      return null;
    }
  }
}
