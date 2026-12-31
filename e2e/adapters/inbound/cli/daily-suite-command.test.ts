import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdvanceRunRequest, BeginRunRequest, DailyRunError, FinishRunRequest, FinishedRun } from "../../../application/ports/inbound/daily-run.ts";
import type { CaptureBaselineRequest, MeasureLedgerRequest, ToolError, TriageRequest } from "../../../application/ports/inbound/daily-tools.ts";
import type { LedgerEntry } from "../../../domain/daily-suite/ledger.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { DailySuiteCommand, type DailySuiteUseCases } from "./daily-suite-command.ts";

interface Seen {
  begin: BeginRunRequest[];
  advance: AdvanceRunRequest[];
  finish: FinishRunRequest[];
  ledger: MeasureLedgerRequest[];
  baseline: CaptureBaselineRequest[];
  triage: TriageRequest[];
  rollup: string[];
}

const COUNTERS = { skill_md_bytes: 1030, skill_md_lines: 1, skills_markdown_bytes: 1, cli_lib_ts_files: 1, cli_lib_js_files: 1, cli_lib_bytes: 1, test_files: 1, legacy_js_modules: 1, ts_untyped_local_requires: 1, ts_files_naming_claude: 1 };
const entry = (limit: number): LedgerEntry => ({ commit: "c1", measure: { counters: COUNTERS, perSkillBytes: [] }, previous: Maybe.some({ commit: "c0", counters: { ...COUNTERS, skill_md_bytes: 1000 } }), growthLimitPercent: limit });
const FINISHED: FinishedRun = { red: false, causes: [], summary: "# faff e2e run r1\n", notifications: [], afterwards: [] };

const command = (environment: Readonly<Record<string, string>> = {}, overrides: Partial<DailySuiteUseCases> = {}) => {
  const seen: Seen = { begin: [], advance: [], finish: [], ledger: [], baseline: [], triage: [], rollup: [] };
  const useCases: DailySuiteUseCases = {
    begin: { execute: async (request) => (seen.begin.push(request), Result.ok({ commit: Maybe.some("c0ffee"), plannedSteps: 9 })) },
    advance: { execute: async (request) => (seen.advance.push(request), Result.ok("run\0" + "0\0unit\0")) },
    finish: { execute: async (request) => (seen.finish.push(request), Result.ok(FINISHED)) },
    ledger: { execute: async (request) => (seen.ledger.push(request), Result.ok(entry(request.growthLimitPercent))) },
    baseline: { execute: async (request) => (seen.baseline.push(request), Result.ok({ commit: Maybe.some("c0ffee0000000"), steps: new Map(), unit: new Map(), ledger: new Map(), paired: new Map(), installed: new Map(), runs: [] })) },
    rollup: { execute: async (request) => (seen.rollup.push(request.root), Result.ok({ folder: `${request.root}/rollups`, weeks: ["2026-W52", "2026-W53"] })) },
    triage: { execute: async (request) => (seen.triage.push(request), Result.ok({ rows: [], markdown: "# Open pull requests by risk\n" })) },
    ...overrides,
  };
  return { seen, run: (args: readonly string[]) => new DailySuiteCommand(useCases, { suite: "/suite", environment: new Map(Object.entries(environment)) }).run(args) };
};
const PLACE = ["--root", "/root", "--run", "/root/runs/r1"];

test("begin hands on the tiers, the pull request and the settings read from the environment", async () => {
  const { seen, run } = command({ PAIRED_REPEATS: "5" });
  const begun = await run(["begin", ...PLACE, "--repo", "/root/repo", "--candidate", "12", "offline", "ledger"]);
  assert.deepEqual(begun, { exitCode: 0, stdout: "", stderr: "commit under test: c0ffee; 9 step(s) planned\n" });
  const [request] = seen.begin;
  assert.deepEqual([request?.root, request?.run, request?.repo, request?.suite, request?.tiers, request?.candidate.unwrapOr(""), request?.fetched, request?.settings.pairedRepeats], ["/root", "/root/runs/r1", "/root/repo", "/suite", ["offline", "ledger"], "12", true, 5]);
  await run(["begin", ...PLACE, "--repo", "/root/repo", "--fetch-failed"]);
  assert.deepEqual([seen.begin[1]?.fetched, seen.begin[1]?.candidate.isNothing(), seen.begin[1]?.tiers], [false, true, []]);
});

test("advance prints the launcher's instruction as it is, and hands on the step that ended", async () => {
  const { seen, run } = command();
  assert.deepEqual(await run(["advance", ...PLACE, "--finished", "3", "--exit", "124", "--seconds", "2400"]), { exitCode: 0, stdout: "run\0" + "0\0unit\0", stderr: "" });
  assert.deepEqual(seen.advance[0]?.finished.unwrapOr({ id: -1, exit: -1, seconds: -1 }), { id: 3, exit: 124, seconds: 2400 });
  await run(["advance", ...PLACE]);
  assert.equal(seen.advance[1]?.finished.isNothing(), true);
});

test("finish prints the summary, exits 1 for a red run, and reports what went wrong afterwards without changing the exit code", async () => {
  assert.deepEqual(await command().run(["finish", ...PLACE]), { exitCode: 0, stdout: "# faff e2e run r1\n", stderr: "" });
  const red = command({}, { finish: { execute: async () => Result.ok({ ...FINISHED, red: true, causes: ["step-failed"], afterwards: ["the findings were not written: disk full"] }) } });
  assert.deepEqual(await red.run(["finish", ...PLACE]), { exitCode: 1, stdout: "# faff e2e run r1\n", stderr: "daily-suite: the findings were not written: disk full\n" });
});

test("a use case that fails exits 4 with the reason, and a tier that does not exist is a usage error", async () => {
  const failing = (error: DailyRunError) => command({}, { begin: { execute: async () => Result.err(error) }, advance: { execute: async () => Result.err(error) }, finish: { execute: async () => Result.err(error) } });
  const lost: DailyRunError = { kind: "files", cause: { kind: "not-found", path: "/root/runs/r1/run-state.json" } };
  for (const args of [["begin", ...PLACE, "--repo", "/r"], ["advance", ...PLACE], ["finish", ...PLACE]]) assert.deepEqual(await failing(lost).run(args), { exitCode: 4, stdout: "", stderr: "daily-suite: /root/runs/r1/run-state.json does not exist\n" });
  const tiers = await failing({ kind: "tiers-invalid", cause: { kind: "unknown-tier", name: "wave" } }).run(["begin", ...PLACE, "--repo", "/r", "wave"]);
  assert.deepEqual([tiers.exitCode, tiers.stderr.split("\n")[0]], [2, '"wave" is not a tier; choose from all, offline, ledger, scenarios, waves, local']);
});

test("wrong arguments and wrong settings are refused with the usage before any use case runs", async () => {
  const refused = async (args: readonly string[], environment: Readonly<Record<string, string>> = {}): Promise<string> => {
    const { seen, run } = command(environment);
    const output = await run(args);
    assert.equal(output.exitCode, 2, args.join(" "));
    assert.match(output.stderr, /usage: daily-suite begin/);
    assert.deepEqual(Object.values(seen).flat(), []);
    return output.stderr.split("\n")[0] ?? "";
  };
  assert.equal(await refused([]), "a subcommand is required");
  assert.equal(await refused(["start"]), '"start" is not a subcommand');
  assert.equal(await refused(["begin", "--root", "/root"]), "the following arguments are required: --run, --repo");
  assert.equal(await refused(["begin", ...PLACE, "--repo", "/r", "--candidate", "abc"]), '--candidate takes a pull request number, not "abc"');
  assert.equal(await refused(["begin", ...PLACE, "--repo", "/r"], { PAIRED_REPEATS: "many" }), 'PAIRED_REPEATS takes a whole number of 1 or more, not "many"');
  assert.equal(await refused(["advance", ...PLACE, "--finished", "1", "--exit", "x", "--seconds", "1"]), '--exit takes a whole number, not "x"');
  assert.equal(await refused(["advance", ...PLACE, "--finished", "1"]), '--exit takes a whole number, not ""');
  assert.equal(await refused(["finish", "--root", "/root"]), "the following arguments are required: --run");
  assert.equal(await refused(["finish", ...PLACE, "--extra"]), "Unknown option '--extra'");
  assert.equal(await refused(["ledger", "--repo", "/r"]), "the following arguments are required: --ref, --history, --out");
  assert.equal(await refused(["ledger", "--repo", "/r", "--ref", "c", "--history", "h", "--out", "o", "--growth-limit", "big"]), '--growth-limit takes a percentage, not "big"');
  assert.equal(await refused(["baseline", "--root", "/root", "--out", "/o.json"]), "the following arguments are required: --run");
  assert.equal((await command().run(["--help"])).exitCode, 0);
});

test("ledger exits 1 when SKILL.md grew past the limit, and 0 within it", async () => {
  const args = ["ledger", "--repo", "/root/repo", "--ref", "c1", "--history", "/root/ledger.csv", "--out", "/root/runs/r1/ledger.json"];
  const { seen, run } = command();
  assert.deepEqual(await run(args), { exitCode: 1, stdout: "SKILL.md total 1030 bytes, change +30 (+3.00%)\n", stderr: "SKILL.md grew by 3.00%, which is over the limit of 2%\n" });
  assert.deepEqual(await run([...args, "--growth-limit", "3.5"]), { exitCode: 0, stdout: "SKILL.md total 1030 bytes, change +30 (+3.00%)\n", stderr: "" });
  assert.deepEqual(seen.ledger.map((request) => [request.repo, request.ref, request.history, request.out, request.growthLimitPercent]), [["/root/repo", "c1", "/root/ledger.csv", "/root/runs/r1/ledger.json", 2], ["/root/repo", "c1", "/root/ledger.csv", "/root/runs/r1/ledger.json", 3.5]]);
  const failed: ToolError = { kind: "commit-not-found", ref: "c1" };
  assert.deepEqual(await command({}, { ledger: { execute: async () => Result.err(failed) } }).run(args), { exitCode: 4, stdout: "", stderr: "daily-suite: c1 names no commit in the checkout\n" });
});

test("baseline takes several runs, and pr-triage prints its table unless it was written to a file", async () => {
  const { seen, run } = command();
  assert.deepEqual(await run(["baseline", "--root", "/root", "--run", "/root/runs/r1", "--run", "/root/runs/r2", "--out", "/root/host/baselines/b.json"]), { exitCode: 0, stdout: "baseline for c0ffee000 written to /root/host/baselines/b.json\n", stderr: "" });
  assert.deepEqual(seen.baseline[0]?.runs, ["/root/runs/r1", "/root/runs/r2"]);
  assert.deepEqual(await run(["pr-triage"]), { exitCode: 0, stdout: "# Open pull requests by risk\n\n", stderr: "" });
  assert.deepEqual(await run(["pr-triage", "--out", "/tmp/t.md", "--input", "/tmp/prs.json"]), { exitCode: 0, stdout: "", stderr: "" });
  assert.deepEqual([seen.triage[0]?.repo, seen.triage[0]?.regions, seen.triage[0]?.scenarios, seen.triage[1]?.input.unwrapOr(""), seen.triage[1]?.markdownOut.unwrapOr("")], ["/suite", "/suite/plugin/skills/faff/bin/lib/regions.js", "/suite/e2e/scenarios", "/tmp/prs.json", "/tmp/t.md"]);
});

test("rollup takes the suite's root alone, says how many weeks it wrote, and exits 4 when the store cannot be read", async () => {
  const { seen, run } = command();
  assert.deepEqual(await run(["rollup", "--root", "/root"]), { exitCode: 0, stdout: "2 week(s) rolled up in /root/rollups; the newest is 2026-W53\n", stderr: "" });
  assert.deepEqual(seen.rollup, ["/root"]);
  const empty = command({}, { rollup: { execute: async () => Result.ok({ folder: "/root/rollups", weeks: [] }) } });
  assert.equal((await empty.run(["rollup", "--root", "/root"])).stdout, "0 week(s) rolled up in /root/rollups\n");
  const unread: DailyRunError = { kind: "files", cause: { kind: "unreadable", path: "/root/records/runs.jsonl", detail: "EACCES" } };
  assert.deepEqual(await command({}, { rollup: { execute: async () => Result.err(unread) } }).run(["rollup", "--root", "/root"]), { exitCode: 4, stdout: "", stderr: "daily-suite: /root/records/runs.jsonl could not be read (EACCES)\n" });
  const refused = await run(["rollup"]);
  assert.deepEqual([refused.exitCode, refused.stderr.split("\n")[0]], [2, "the following arguments are required: --root"]);
});
