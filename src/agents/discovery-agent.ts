import { BaseAgent } from "./base.js";
import { Result, Ok, Err } from "../types/domain.js";
import { DiscoveryMessage, ProfileMessage } from "../types/queues.js";
import { LogRepository } from "../db/repositories.js";
import { isIgnoredSourceDomain } from "../utils/source-policy.js";
import { isDirectoryEmployerUrl } from "../services/remote-directory-policy.js";

export class DiscoveryAgent extends BaseAgent {
  public readonly name = "discovery_agent";

  constructor(logRepo?: LogRepository) {
    super(logRepo);
  }

  /**
   * Process a discovery seed message and yield a normalized ProfileMessage
   */
  public async process(
    msg: DiscoveryMessage
  ): Promise<Result<ProfileMessage[], Error>> {
    const startTime = Date.now();
    try {
      const candidates: ProfileMessage[] = [];
      const extractedDomain = this.extractDomain(msg.sourceUrl);

      if (!extractedDomain) {
        await this.recordLog(
          msg.sourceUrl,
          "warning",
          Date.now() - startTime,
          "Invalid or unparseable URL for discovery"
        );
        return Ok([]);
      }

      if (isIgnoredSourceDomain(extractedDomain)) {
        await this.recordLog(
          msg.sourceUrl,
          "warning",
          Date.now() - startTime,
          `Ignored blocked source domain: ${extractedDomain}`
        );
        return Ok([]);
      }

      if (msg.source === "remote_directory" && !isDirectoryEmployerUrl(msg.sourceUrl, extractedDomain)) return Ok([]);
      const originUrl = `https://${extractedDomain}`;
      const profileMsg: ProfileMessage = {
        type: "PROFILE_COMPANY",
        traceId: msg.traceId,
        domain: extractedDomain,
        originUrl,
        discoverySource: msg.source,
        ...(msg.source === "remote_directory" ? { directoryUrlHint: msg.sourceUrl } : {}),
        timestamp: Date.now(),
        retryCount: 0,
      };

      candidates.push(profileMsg);

      await this.recordLog(
        originUrl,
        "success",
        Date.now() - startTime,
        `Discovered candidate micro-company domain: ${extractedDomain}`,
        { source: msg.source }
      );

      return Ok(candidates);
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error(String(err));
      await this.recordLog(
        msg.sourceUrl,
        "error",
        Date.now() - startTime,
        `Discovery failed: ${error.message}`
      );
      return Err(error);
    }
  }

  /**
   * Helper to parse domains from raw URL or domain string
   */
  public extractDomain(input: string): string | null {
    try {
      let raw = input.trim();
      if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
        raw = "https://" + raw;
      }
      const parsed = new URL(raw);
      let host = parsed.hostname.toLowerCase();
      if (host.startsWith("www.")) {
        host = host.substring(4);
      }
      return host.length > 3 && host.includes(".") ? host : null;
    } catch {
      return null;
    }
  }
}
