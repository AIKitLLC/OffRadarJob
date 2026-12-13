import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = new URL("../scripts/quality_scoreboard.py", import.meta.url);
const FIXTURE = new URL("../tests/fixtures/shadow-score-2026-12-04.json.gz", import.meta.url);

function run(args: string[]): string {
  return execFileSync("python3", [SCRIPT.pathname, ...args], { encoding: "utf8" });
}

describe("quality scoreboard script", () => {
  it("prints one CSV row and a next-fix line, and the same input prints the same bytes", () => {
    const args = ["--snapshot", FIXTURE.pathname, "--now", "2026-12-04T06:36:00-06:00"];
    const first = run(args);
    const second = run(args);
    expect(second).toBe(first);
    expect(first).toBe(
      "2026-12-04,47.2,17.2,6.0,27.0,6.8\nregression: none. next_fix: #59 #60 #61 #62 clean\n"
    );
  });

  it("flags a missing day and a clean regression against a previous row", () => {
    const dir = mkdtempSync(join(tmpdir(), "scoreboard-"));
    const previous = join(dir, "previous.csv");
    writeFileSync(previous, "2026-12-03,50.0,17.2,6.0,27.0,6.8\n");
    const output = run([
      "--snapshot",
      FIXTURE.pathname,
      "--now",
      "2026-12-04T06:36:00-06:00",
      "--previous",
      previous,
      "--previous-date",
      "2026-12-02",
    ]);
    expect(output).toBe(
      "2026-12-04,47.2,17.2,6.0,27.0,6.8\nmissing day. regression: clean 50.0 to 47.2. next_fix: #59 #60 #61 #62 clean\n"
    );
  });
});
