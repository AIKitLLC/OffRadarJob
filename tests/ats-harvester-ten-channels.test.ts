import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AtsHarvester,
  detectAtsProvider,
} from "../src/harvesters/ats-harvester.js";

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

describe("ATS Channels 1-3 + Unified Auto-Router", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe("Channel #1: SmartRecruiters Public Postings API", () => {
    it("parses SmartRecruiters postings, builds public apply URL, classifies remote scope, and extracts postedAt", async () => {
      const requestedUrls: string[] = [];
      vi.stubGlobal("fetch", async (input: string | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        return jsonResponse({
          offset: 0,
          limit: 100,
          totalFound: 2,
          content: [
            {
              id: "744000168168919",
              uuid: "00000000-0000-0000-0000-000000000001",
              name: "Senior Backend Engineer (TypeScript & PostgreSQL)",
              department: { id: "dept-1", label: "Platform Engineering" },
              location: {
                city: "Warsaw",
                region: "Mazowieckie",
                country: "Poland",
                remote: true,
                hybrid: false,
              },
              typeOfEmployment: { id: "permanent", label: "Full-time" },
              releasedDate: "2026-12-21T07:02:06.398Z",
              ref: "https://api.smartrecruiters.com/v1/companies/acme-sr/postings/744000168168919",
            },
            {
              uuid: "posting-uuid-2027",
              name: "Software Engineering Intern",
              department: { label: "Early Talent" },
              location: {
                city: "Chicago",
                region: "IL",
                country: "United States",
                remote: false,
                hybrid: true,
              },
              typeOfEmployment: { id: "internship", label: "Internship" },
              releasedDate: "2026-11-15T12:00:00.000Z",
            },
          ],
        });
      });

      const harvester = new AtsHarvester();
      const jobs = await harvester.fetchSmartRecruitersJobs(
        "acme.example",
        "Acme Labs",
        "acme-sr"
      );

      expect(requestedUrls).toEqual([
        "https://api.smartrecruiters.com/v1/companies/acme-sr/postings?limit=100",
      ]);
      expect(jobs).toHaveLength(2);

      const first = jobs[0];
      expect(first).toBeDefined();
      expect(first?.title).toBe("Senior Backend Engineer (TypeScript & PostgreSQL)");
      expect(first?.department).toBe("Platform Engineering");
      expect(first?.employmentType).toBe("full-time");
      expect(first?.isRemote).toBe(true);
      expect(first?.applyUrl).toBe(
        "https://jobs.smartrecruiters.com/acme-sr/744000168168919"
      );
      expect(first?.jobUrl).toBe(
        "https://jobs.smartrecruiters.com/acme-sr/744000168168919"
      );
      expect(first?.skills).toEqual(expect.arrayContaining(["TypeScript", "PostgreSQL"]));
      expect(first?.seniorityLevel).toBe("senior");
      expect(first?.postedAt).toBe(Date.parse("2026-12-21T07:02:06.398Z"));

      const second = jobs[1];
      expect(second).toBeDefined();
      expect(second?.employmentType).toBe("internship");
      expect(second?.seniorityLevel).toBe("intern");
      expect(second?.isRemote).toBe(true);
      expect(second?.remoteScope).toBe("hybrid");
      expect(second?.applyUrl).toBe(
        "https://jobs.smartrecruiters.com/acme-sr/posting-uuid-2027"
      );
    });
  });

  describe("Channel #2: Recruitee Public Offers API", () => {
    it("filters published offers, strips HTML safely to <= 300 chars, and normalizes fields", async () => {
      const longParagraph = `<script>alert("xss")</script><style>.x{color:red}</style><h4>About the Role</h4><p>We build distributed Rust &amp; Kubernetes infrastructure. ${"Async collaboration across Europe. ".repeat(15)}</p>`;
      const requestedUrls: string[] = [];

      vi.stubGlobal("fetch", async (input: string | URL) => {
        requestedUrls.push(String(input));
        return jsonResponse({
          offers: [
            {
              id: 101,
              status: "published",
              title: "Staff Infrastructure Engineer",
              department: "Cloud Infrastructure",
              location: "Remote job",
              city: "Gent",
              country: "Belgium",
              remote: true,
              employment_type_code: "fulltime_permanent",
              careers_url: "https://MadeWithCode.recruitee.com/o/staff-infra-engineer",
              careers_apply_url:
                "https://madewithcode.recruitee.com/o/staff-infra-engineer/c/new",
              description: longParagraph,
              tags: ["Rust", "Kubernetes"],
              published_at: "2026-10-21 08:05:42 UTC",
              created_at: "2026-10-20 08:27:35 UTC",
            },
            {
              id: 102,
              status: "draft",
              title: "Draft Unreleased Role",
              department: "Engineering",
              careers_url: "https://madewithcode.recruitee.com/o/draft-role",
            },
            {
              id: 103,
              status: "archived",
              title: "Archived Closed Role",
              department: "Engineering",
              careers_url: "https://madewithcode.recruitee.com/o/archived-role",
            },
          ],
        });
      });

      const harvester = new AtsHarvester();
      const jobs = await harvester.fetchRecruiteeJobs(
        "madewithcode.example",
        "MadeWithCode",
        "MadeWithCode"
      );

      expect(requestedUrls).toEqual([
        "https://madewithcode.recruitee.com/api/offers",
      ]);
      expect(jobs).toHaveLength(1);

      const job = jobs[0];
      expect(job).toBeDefined();
      expect(job?.title).toBe("Staff Infrastructure Engineer");
      expect(job?.department).toBe("Cloud Infrastructure");
      expect(job?.employmentType).toBe("full-time");
      expect(job?.isRemote).toBe(true);
      expect(job?.remoteScope).toBe("emea_eu");
      expect(job?.applyUrl).toBe(
        "https://madewithcode.recruitee.com/o/staff-infra-engineer/c/new"
      );
      expect(job?.jobUrl).toBe(
        "https://MadeWithCode.recruitee.com/o/staff-infra-engineer"
      );
      expect(job?.descriptionSummary.length).toBeLessThanOrEqual(300);
      expect(job?.descriptionSummary).not.toContain("<script>");
      expect(job?.descriptionSummary).not.toContain("alert(");
      expect(job?.descriptionSummary).not.toContain("<h4>");
      expect(job?.descriptionSummary).toContain("Rust & Kubernetes");
      expect(job?.skills).toEqual(expect.arrayContaining(["Rust", "Kubernetes"]));
      expect(job?.postedAt).toBe(Date.parse("2026-10-21 08:05:42 UTC"));
    });

    it("rejects SSRF / host-injection boardToken values before issuing any network request", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const harvester = new AtsHarvester();
      const maliciousTokens = [
        "evil.com/attacker#",
        "evil.com@127.0.0.1",
        "sub.domain",
        "../admin",
        "-leading-hyphen",
        "trailing-hyphen-",
        "a".repeat(64),
        "",
        "   ",
        "token?x=1",
      ];

      for (const bad of maliciousTokens) {
        const res = await harvester.fetchRecruiteeJobs("acme.example", "Acme", bad);
        expect(res).toEqual([]);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("Channel #3: Workable Public Widget API", () => {
    it("parses Workable widget jobs, handles shortcode URL fallback, telecommuting, and HTML descriptions", async () => {
      const requestedUrls: string[] = [];
      vi.stubGlobal("fetch", async (input: string | URL) => {
        requestedUrls.push(String(input));
        return jsonResponse({
          name: "Bask Studio",
          jobs: [
            {
              title: "AI Product Intern",
              shortcode: "SC0001AA",
              department: "AI & Machine Learning",
              employment_type: "Internship",
              telecommuting: true,
              country: "United States",
              city: "",
              state: "",
              url: "https://apply.workable.com/bask-studio/j/SC0001AA/",
              shortlink: "https://apply.workable.com/j/SC0001AA",
              description: "<h2>Role</h2><p>Build LLM &amp; Python workflows for telehealth teams.</p>",
              published_on: "2026-11-17",
            },
            {
              title: "Contract React Engineer",
              shortcode: "SC0002BB",
              department: ["Frontend"],
              employment_type: "Contract",
              telecommuting: false,
              city: "Boston",
              state: "MA",
              country: "United States",
              description: "<p>Ship Next.js &amp; React interfaces.</p>",
              published_on: "2026-11-18",
            },
          ],
        });
      });

      const harvester = new AtsHarvester();
      const jobs = await harvester.fetchWorkableJobs(
        "bask.example",
        "Bask Studio",
        "bask-studio"
      );

      expect(requestedUrls).toEqual([
        "https://apply.workable.com/api/v1/widget/accounts/bask-studio?details=true",
      ]);
      expect(jobs).toHaveLength(2);

      expect(jobs[0]?.title).toBe("AI Product Intern");
      expect(jobs[0]?.employmentType).toBe("internship");
      expect(jobs[0]?.isRemote).toBe(true);
      expect(jobs[0]?.remoteScope).toBe("us_only");
      expect(jobs[0]?.applyUrl).toBe("https://apply.workable.com/bask-studio/j/SC0001AA/");
      expect(jobs[0]?.jobUrl).toBe("https://apply.workable.com/j/SC0001AA");
      expect(jobs[0]?.skills).toEqual(expect.arrayContaining(["LLM", "Python"]));
      expect(jobs[0]?.postedAt).toBe(Date.parse("2026-11-17"));

      expect(jobs[1]?.title).toBe("Contract React Engineer");
      expect(jobs[1]?.department).toBe("Frontend");
      expect(jobs[1]?.employmentType).toBe("contract");
      expect(jobs[1]?.isRemote).toBe(false);
      expect(jobs[1]?.remoteScope).toBe("onsite");
      expect(jobs[1]?.applyUrl).toBe("https://apply.workable.com/bask-studio/j/SC0002BB/");
      expect(jobs[1]?.skills).toEqual(expect.arrayContaining(["React", "Next.js"]));
    });
  });

  describe("Unified Auto-Router: detectAtsProvider + harvestFromCareersUrl", () => {
    it("accurately detects all 6 ATS providers and extracts boardToken safely", () => {
      expect(detectAtsProvider("https://jobs.ashbyhq.com/linear")).toEqual({
        provider: "ashby",
        boardToken: "linear",
      });
      expect(detectAtsProvider("https://boards.greenhouse.io/stripe/jobs/12345")).toEqual({
        provider: "greenhouse",
        boardToken: "stripe",
      });
      expect(detectAtsProvider("https://job-boards.greenhouse.io/vercel")).toEqual({
        provider: "greenhouse",
        boardToken: "vercel",
      });
      expect(
        detectAtsProvider("https://boards.greenhouse.io/embed/job_board?for=figma")
      ).toEqual({
        provider: "greenhouse",
        boardToken: "figma",
      });
      expect(detectAtsProvider("https://jobs.lever.co/plaid/0000-1111")).toEqual({
        provider: "lever",
        boardToken: "plaid",
      });
      expect(
        detectAtsProvider("https://jobs.smartrecruiters.com/SmartRecruiters/744000168")
      ).toEqual({
        provider: "smartrecruiters",
        boardToken: "SmartRecruiters",
      });
      expect(detectAtsProvider("https://MadeWithLove.recruitee.com/o/engineer")).toEqual({
        provider: "recruitee",
        boardToken: "madewithlove",
      });
      expect(
        detectAtsProvider("https://apply.workable.com/bask-health-1/j/SC0001/")
      ).toEqual({
        provider: "workable",
        boardToken: "bask-health-1",
      });

      // Rejects non-ATS, reserved paths/subdomains, credentials, traversal, and blocked hosts
      expect(detectAtsProvider("https://acme.example/careers")).toBeNull();
      expect(detectAtsProvider("https://www.recruitee.com/pricing")).toBeNull();
      expect(detectAtsProvider("https://api.recruitee.com/offers")).toBeNull();
      expect(detectAtsProvider("https://a.b.recruitee.com/api/offers")).toBeNull();
      expect(detectAtsProvider("https://apply.workable.com/j/SHORTCODEONLY")).toBeNull();
      expect(detectAtsProvider("https://jobs.lever.co/..")).toBeNull();
      const urlWithUserInfo = ["https://", "usr", ":", "pwd", "@jobs.lever.co/acme"].join("");
      expect(detectAtsProvider(urlWithUserInfo)).toBeNull();
      expect(detectAtsProvider("javascript:alert(1)")).toBeNull();
      expect(detectAtsProvider("http://127.0.0.1/jobs")).toBeNull();
    });

    it("dispatches harvestFromCareersUrl to each matching ATS harvester", async () => {
      const calledEndpoints: string[] = [];
      vi.stubGlobal("fetch", async (input: string | URL) => {
        const url = String(input);
        calledEndpoints.push(url);
        if (url.includes("api.smartrecruiters.com")) {
          return jsonResponse({
            content: [
              {
                id: "111",
                name: "Go Systems Engineer",
                department: { label: "Core" },
                location: { city: "Remote", remote: true },
                releasedDate: "2026-12-01T00:00:00Z",
              },
            ],
          });
        }
        if (url.includes(".recruitee.com/api/offers")) {
          return jsonResponse({
            offers: [
              {
                status: "published",
                title: "Python ML Engineer",
                department: "AI",
                careers_url: "https:// studio-alpha.recruitee.com".trim() && "https://studio-alpha.recruitee.com/o/python-ml-engineer",
                remote: true,
              },
            ],
          });
        }
        if (url.includes("apply.workable.com/api/v1/widget/accounts/")) {
          return jsonResponse({
            jobs: [
              {
                title: "Fullstack TypeScript Engineer",
                shortcode: "WK100",
                department: "Product Engineering",
                telecommuting: true,
              },
            ],
          });
        }
        return jsonResponse({});
      });

      const harvester = new AtsHarvester();
      const srJobs = await harvester.harvestFromCareersUrl(
        "sr.example",
        "SR Co",
        "https://jobs.smartrecruiters.com/sr-co"
      );
      const rcJobs = await harvester.harvestFromCareersUrl(
        "rc.example",
        "RC Co",
        "https://studio-alpha.recruitee.com/"
      );
      const wkJobs = await harvester.harvestFromCareersUrl(
        "wk.example",
        "WK Co",
        "https://apply.workable.com/wk-co"
      );
      const unknownJobs = await harvester.harvestFromCareersUrl(
        "custom.example",
        "Custom Co",
        "https://custom.example/careers"
      );

      expect(srJobs).toHaveLength(1);
      expect(rcJobs).toHaveLength(1);
      expect(wkJobs).toHaveLength(1);
      expect(unknownJobs).toEqual([]);
      expect(calledEndpoints).toEqual([
        "https://api.smartrecruiters.com/v1/companies/sr-co/postings?limit=100",
        "https://studio-alpha.recruitee.com/api/offers",
        "https://apply.workable.com/api/v1/widget/accounts/wk-co?details=true",
      ]);
    });
  });

  describe("Hard Quality & Safety Guards across postings and network layer", () => {
    it("filters out non-job pages (nonJobReason) and invalid/SSRF/aggregator apply URLs (validateApplyUrl)", async () => {
      vi.stubGlobal("fetch", async () =>
        jsonResponse({
          jobs: [
            {
              // Rejected: title_equals_department
              title: "Engineering",
              shortcode: "NJ1",
              department: "Engineering",
              url: "https://apply.workable.com/acme/j/NJ1/",
            },
            {
              // Rejected: question_title
              title: "Why work at Acme?",
              shortcode: "NJ2",
              department: "People",
              url: "https://apply.workable.com/acme/j/NJ2/",
            },
            {
              // Rejected: non_job_path (/blog/)
              title: "Distributed Systems Engineer",
              shortcode: "NJ3",
              department: "Engineering",
              url: "https://acme.example/blog/distributed-systems-engineer",
            },
            {
              // Rejected: SSRF loopback applyUrl
              title: "Security Engineer",
              shortcode: "NJ4",
              department: "Security",
              url: "http://127.0.0.1:8080/internal-apply",
            },
            {
              // Rejected: LinkedIn / ignored aggregator applyUrl
              title: "Platform Engineer",
              shortcode: "NJ5",
              department: "Platform",
              url: "https://www.linkedin.com/jobs/view/123456",
            },
            {
              //Rejected: generic careers root URL
              title: "Frontend Engineer",
              shortcode: "NJ6",
              department: "Product",
              url: "https://acme.example/careers",
            },
            {
              // Accepted: clean posting
              title: "Staff Rust Systems Engineer",
              shortcode: "OK1",
              department: "Core Systems",
              telecommuting: true,
              url: "https://apply.workable.com/acme/j/OK1/",
            },
          ],
        })
      );

      const harvester = new AtsHarvester();
      const jobs = await harvester.fetchWorkableJobs("acme.example", "Acme", "acme");

      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.title).toBe("Staff Rust Systems Engineer");
      expect(jobs[0]?.applyUrl).toBe("https://apply.workable.com/acme/j/OK1/");
    });

    it("enforces the 2 MB response byte cap and blocks SSRF redirect hops", async () => {
      const oversizedPayload = JSON.stringify({
        offers: [
          {
            status: "published",
            title: "Backend Engineer",
            careers_url: "https://huge.recruitee.com/o/backend-engineer",
            description: "x".repeat(2 * 1024 * 1024 + 1024),
          },
        ],
      });

      vi.stubGlobal("fetch", async (input: string | URL) => {
        const url = String(input);
        if (url.includes("huge.recruitee.com")) {
          return new Response(oversizedPayload, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        // Redirect to loopback SSRF target
        return new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/api/offers" },
        });
      });

      const harvester = new AtsHarvester();
      const oversizedResult = await harvester.fetchRecruiteeJobs(
        "huge.example",
        "Huge Co",
        "huge"
      );
      const ssrfRedirectResult = await harvester.fetchRecruiteeJobs(
        "redir.example",
        "Redir Co",
        "redir"
      );

      expect(oversizedResult).toEqual([]);
      expect(ssrfRedirectResult).toEqual([]);
    });

    it("aborts stalled upstream requests after 8s timeout cleanly", async () => {
      vi.useFakeTimers();
      vi.stubGlobal("fetch", (_input: string | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      });

      const harvester = new AtsHarvester();
      const pending = harvester.fetchSmartRecruitersJobs(
        "slow.example",
        "Slow Co",
        "slow-co"
      );
      await vi.advanceTimersByTimeAsync(8_500);
      const jobs = await pending;
      expect(jobs).toEqual([]);
    });
  });
});
