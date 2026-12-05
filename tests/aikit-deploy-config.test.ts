import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const AIKIT_ACCOUNT_ID = "6aba7bfe73cb96bea80233da0160bee3";
const PREVIOUS_ACCOUNT_ID = "05130ca1f0bdabbab4d08a5d75544e92";

describe("aikit deploy config", () => {
  it("points wrangler at the aikit account, D1, KV, and renamed dead-letter queue", () => {
    const config = readFileSync("wrangler.jsonc", "utf8");
    expect(config).toContain(`"account_id": "${AIKIT_ACCOUNT_ID}"`);
    expect(config).toContain('"database_name": "off_radar_db"');
    expect(config).toContain('"database_id": "8c9d4b56-51d7-47ad-8ce7-050a0243820e"');
    expect(config).toContain('"migrations_dir": "migrations"');
    expect(config).toContain('"binding": "CACHE"');
    expect(config).toContain('"id": "de2a8df5aa8245ec87b8c1d477b34ed3"');
    expect(config).toContain('"workers_dev": true');
    expect(config).not.toContain("custom_domain");
    expect(config).not.toContain('"queue": "off-radar-dlq"');
    expect(config).not.toContain('"dead_letter_queue": "off-radar-dlq"');
    expect(config.match(/off-radar-jobs-dlq/g)).toHaveLength(5);
    expect(config).not.toContain(PREVIOUS_ACCOUNT_ID);
  });

  it("fails the deploy job when the aikit secrets are missing", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const deploy = ci.slice(ci.indexOf("  deploy:"));
    expect(deploy).toContain("environment: production");
    expect(deploy).toContain("group: production");
    expect(deploy).toContain("cancel-in-progress: false");
    expect(deploy).toContain("CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN_6ABA }}");
    expect(deploy).toContain("CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID_6ABA }}");
    expect(deploy).toContain('wrangler(["whoami", "--json"])');
    expect(deploy).toContain('wrangler(["d1", "list", "--json"])');
    expect(deploy).toContain("off_radar_db");
    expect(deploy.indexOf("Preflight Cloudflare token scope")).toBeLessThan(deploy.indexOf("Apply D1 migrations"));
    expect(deploy.indexOf("Apply D1 migrations")).toBeLessThan(deploy.indexOf("name: Deploy Worker"));
    expect(deploy).toContain("wrangler d1 migrations apply off_radar_db --remote");
    expect(deploy).toContain("npm run deploy");
    expect(deploy).not.toContain("::notice::");
    expect(deploy).not.toContain("configured=false");
    expect(deploy).not.toContain("secrets.CLOUDFLARE_API_TOKEN }}");
    expect(deploy).not.toContain("secrets.CLOUDFLARE_ACCOUNT_ID }}");
    expect(deploy).toContain("process.exit(1)");
  });

  it("does not fall back to the previous account in local scripts", () => {
    const scripts = readdirSync("src/scripts").filter((file) => file.endsWith(".ts"));
    expect(scripts.length).toBeGreaterThan(0);
    for (const file of scripts) {
      expect(readFileSync(`src/scripts/${file}`, "utf8"), file).not.toContain(PREVIOUS_ACCOUNT_ID);
    }
  });

  it("records the cutover decisions in the runbook", () => {
    const runbook = readFileSync("docs/runbooks/offradarjob-move-cutover.md", "utf8");
    expect(runbook).toContain("off-radar-jobs-dlq");
    expect(runbook).toContain("before the merge");
    expect(runbook).toContain("--match-head-commit");
    expect(runbook).toContain("0017");
    expect(runbook).toContain("0018");
    expect(runbook).toContain("https://off-radar-jobs.tony-6ab.workers.dev/api/stats");
    expect(runbook).toContain("clear_conflicting_records=false");
    expect(runbook).toContain("43 orphan");
    expect(runbook).toContain("6 `job_quality_decisions`");
    expect(runbook).toContain("pause the cron triggers");
    expect(runbook).toContain("off-radar-jobs.tuannx87.workers.dev");
    expect(runbook).toContain("`TELEGRAM_BOT_TOKEN`");
    expect(runbook).toContain("`TELEGRAM_WEBHOOK_SECRET`");
    expect(runbook).toContain("`ADMIN_TOKEN`");
    expect(runbook).toContain("`ADMIN_SESSION_SECRET`");
    expect(runbook).toContain("`TELEGRAM_ADMIN_IDS`");
    expect(runbook).toContain("`TELEGRAM_ADMIN_CHAT_ID`");
    expect(runbook).not.toMatch(/CLOUDFLARE_API_TOKEN_6ABA\s*[:=]\s*\S+/);
  });
});
