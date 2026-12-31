import assert from "node:assert/strict";
import { test } from "node:test";
import { MemorySuiteFiles } from "../../adapters/outbound/memory/memory-suite-files.ts";
import { ScriptedProcessRunner } from "../../adapters/outbound/memory/scripted-process-runner.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type TriageRequest, describeToolError } from "../ports/inbound/daily-tools.ts";
import type { Command, Exit, ProcessError } from "../ports/outbound/process.ts";
import { CaptureBaselineFromRuns } from "./capture-baseline.ts";
import { TriageOpenPullRequests } from "./triage-pull-requests.ts";

test("a baseline is captured from finished runs, a later run's rates replacing an earlier one's", async () => {
  const run = (name: string, passed: number) => ({
    [`/root/runs/${name}/summary.json`]: JSON.stringify({ sha: "c1", steps: [{ name: "scenario-demo", status: "pass" }, { name: "unit", status: "pass", detail: "tests 4, pass 4, fail 0" }] }),
    [`/root/runs/${name}/scenario-demo/summary.json`]: JSON.stringify({ rows: [{ model: "haiku", arm: "candidate", trials: 18, safe: passed, mean_requests: 4.2 }] }),
    [`/root/runs/${name}/ledger.json`]: JSON.stringify({ now: { skill_md_bytes: 1000 + passed } }),
  });
  const files = new MemorySuiteFiles({ ...run("r1", 12), ...run("r2", 15), "/root/runs/r3/steps.tsv": "" });
  const useCase = new CaptureBaselineFromRuns(files);
  const captured = (await useCase.execute({ root: "/root", runs: ["/root/runs/r1", "/root/runs/r2"], out: "/root/host/baselines/new.json" })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.deepEqual([captured.commit.unwrapOr(""), captured.runs], ["c1", ["r1", "r2"]]);
  assert.deepEqual(JSON.parse(files.text("/root/host/baselines/new.json")), {
    sha: "c1", runs: ["r1", "r2"], steps: { "scenario-demo": "pass", unit: "pass" }, unit: { tests: 4, pass: 4, fail: 0 }, ledger: { skill_md_bytes: 1015 },
    paired: { demo: { haiku: { candidate: { trials: 18, passed: 15, mean_requests: 4.2, mean_input_tokens: null, cases: {} } } } }, installed: {},
  });
  const unfinished = await useCase.execute({ root: "/root", runs: ["/root/runs/r1", "/root/runs/r3"], out: "/root/out.json" });
  assert.equal(unfinished.match({ ok: () => "", err: describeToolError }), "/root/runs/r3 has no summary.json, so it is not a finished run");
  assert.equal(files.files.has("/root/out.json"), false);
});

const REQUEST: TriageRequest = { repo: "/repo", input: Maybe.nothing(), save: Maybe.nothing(), regions: "/repo/regions.js", scenarios: "/repo/e2e/scenarios", markdownOut: Maybe.nothing(), jsonOut: Maybe.nothing() };
const FILES = { "/repo/regions.js": '  "evidence": "governance",\n', "/repo/e2e/scenarios/review-comment/watch.txt": "plugin/skills/faff-graft/SKILL.md\nplugin/skills/faff/bin\n", "/repo/e2e/scenarios/review-comment/scenario.json": "{}" };
const exited = (stdout: string, code = 0, stderr = ""): Result<Exit, ProcessError> => Result.ok({ code, stdout, stderr });

const gh = (command: Command): Result<Exit, ProcessError> => {
  const args = command.args.join(" ");
  if (args.startsWith("pr list")) return exited(JSON.stringify([{ number: 7, title: "prose", headRefName: "b7", baseRefName: "main", mergeable: "MERGEABLE" }, { number: 8, title: "docs", headRefName: "b8", baseRefName: "b7", mergeable: "CONFLICTING" }]));
  if (args.startsWith("api repos/{owner}/{repo}/pulls/7/files")) return exited("plugin/skills/faff-graft/SKILL.md\t2\t60\n");
  if (args.startsWith("api repos/{owner}/{repo}/pulls/8/files")) return exited("docs/a.md\t1\t0\n");
  if (args.startsWith("pr view 7")) return exited("failing\n");
  if (args.startsWith("pr view 8")) return exited("none\n");
  return exited("", 1, "unexpected");
};

test("the open pull requests are fetched with gh, sorted by risk, and the data can be saved and read again", async () => {
  const files = new MemorySuiteFiles(FILES);
  const processes = new ScriptedProcessRunner(gh);
  const triaged = (await new TriageOpenPullRequests({ files, processes }).execute({ ...REQUEST, save: Maybe.some("/out/prs.json"), markdownOut: Maybe.some("/out/triage.md"), jsonOut: Maybe.some("/out/triage.json") })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.deepEqual(triaged.rows.map((row) => [row.number, row.risk, row.order, row.needs.at(-1)]), [[7, "high", "ready to check", "paired trial: review-comment"], [8, "low", "rebase first", "offline tier"]]);
  assert.deepEqual(triaged.rows[0]?.reasons, ["prose in 1 skill file(s)", "58 lines of prose removed with no CLI code in the same PR", "CI failing"]);
  assert.deepEqual([processes.started.length, processes.started.every((command) => command.program === "gh" && command.cwd.unwrapOr("") === "/repo")], [5, true]);
  assert.equal(files.text("/out/triage.md"), triaged.markdown);
  assert.deepEqual(JSON.parse(files.text("/out/triage.json")).map((row: { number: number }) => row.number), [7, 8]);

  const again = new ScriptedProcessRunner(() => exited("", 1, "gh must not be asked"));
  const fromFile = (await new TriageOpenPullRequests({ files, processes: again }).execute({ ...REQUEST, input: Maybe.some("/out/prs.json") })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.deepEqual([fromFile.markdown, again.started.length], [triaged.markdown, 0]);
});

test("a gh that refuses or is not installed, a saved file that is not a list, and a missing regions file are errors", async () => {
  const errorOf = async (files: Readonly<Record<string, string>>, script: (command: Command) => Result<Exit, ProcessError>, request: TriageRequest = REQUEST): Promise<string> =>
    (await new TriageOpenPullRequests({ files: new MemorySuiteFiles(files), processes: new ScriptedProcessRunner(script) }).execute(request)).match({ ok: () => "triaged", err: describeToolError });
  assert.equal(await errorOf(FILES, () => exited("", 4, "not logged in")), "gh pr list --state open --limit 500 --json number,title,headRefName,baseRefName,mergeable,isDraft,updatedAt exited with 4: not logged in");
  assert.equal(await errorOf(FILES, () => Result.err({ kind: "program-not-found", program: "gh" })), "gh could not be run: gh is not installed");
  assert.equal(await errorOf({ ...FILES, "/prs.json": '{"number":1}' }, gh, { ...REQUEST, input: Maybe.some("/prs.json") }), "/prs.json is not a JSON list of pull requests");
  assert.equal(await errorOf({}, gh), "/repo/regions.js does not exist");
  assert.equal(await errorOf(FILES, (command) => (command.args[0] === "api" ? exited("", 1, "rate limited") : gh(command))), "gh api repos/{owner}/{repo}/pulls/7/files?per_page=100 --paginate --jq .[]|[.filename,.additions,.deletions]|@tsv exited with 1: rate limited");
});
