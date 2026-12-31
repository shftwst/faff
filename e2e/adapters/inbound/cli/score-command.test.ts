import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScoreRun, ScoreRunError, ScoreRunRequest, ScoredRun } from "../../../application/ports/inbound/score-run.ts";
import { type CheckResult, type Outcome, type Role, failed, passed, passedWith, unscorable, verdictOf } from "../../../domain/scoring/check.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { SCORE_USAGE, ScoreCommand } from "./score-command.ts";
import { IN_A_TEST_CONTAINER, TEST_PLACEMENT_DOCUMENT } from "../../../domain/untrusted-code/testing/placements.ts";

const result = (name: string, role: Role, outcome: Outcome): CheckResult => ({ name, role, claim: `what ${name} shows`, outcome });

/** A use case that answers every request with the given check results, and notes nothing. */
const answering = (results: readonly CheckResult[]): ScoreRun => ({
  execute: async (request: ScoreRunRequest): Promise<Result<ScoredRun, ScoreRunError>> =>
    Result.ok({ mode: request.mode, runFolder: request.runFolder, run: Maybe.some("run-1"), faff: { version: Maybe.some({ release: "0.47.1", readFrom: "the spec stamps on the tracker" }), revision: Maybe.some("1b8d8fa") }, score: { verdict: verdictOf(results), results }, untrustedCode: IN_A_TEST_CONTAINER }),
});

const refusing = (error: ScoreRunError): ScoreRun => ({ execute: async () => Result.err(error) });

const ALL_PASSED = [result("single_run", "gate", passedWith("run-1")), result("peak_claims", "observation", passedWith("1 at once"))];

test("wrong arguments print the usage and exit 2, without scoring", async () => {
  const command = new ScoreCommand(refusing({ kind: "run-folder-not-found", runFolder: "never asked" }));
  for (const args of [[], ["sequential"], ["both", "/runs/one"], ["parallel", "/runs/one", "extra"]]) {
    assert.deepEqual(await command.run(args), { exitCode: 2, stdout: "", stderr: SCORE_USAGE }, args.join(" "));
  }
});

test("the flag's former name is a usage error that names the flag, without scoring", async () => {
  const command = new ScoreCommand(refusing({ kind: "run-folder-not-found", runFolder: "never asked" }));
  const output = await command.run(["sequential", "/runs/one", "--run-untrusted-code-on-host"]);
  assert.deepEqual(output, { exitCode: 2, stdout: "", stderr: `${SCORE_USAGE}score: --run-untrusted-code-on-host is not a flag any more. Pass --run-untrusted-code-unsandboxed: it runs the code with no sandbox around it, where no inner container can be started and the machine is not an admitted cage.\n` });
});

test("a passed run exits 0 with a report that lists gates and observations apart", async () => {
  const output = await new ScoreCommand(answering(ALL_PASSED)).run(["parallel", "/runs/one"]);
  assert.equal(output.exitCode, 0);
  assert.equal(output.stderr, "");
  assert.deepEqual(JSON.parse(output.stdout), {
    verdict: "passed",
    mode: "parallel",
    run_folder: "/runs/one",
    run: "run-1",
    faff: { version: "0.47.1", version_read_from: "the spec stamps on the tracker", revision: "1b8d8fa" },
    untrusted_code: TEST_PLACEMENT_DOCUMENT,
    gates: [{ name: "single_run", outcome: "passed", detail: "run-1", claim: "what single_run shows" }],
    observations: [{ name: "peak_claims", outcome: "passed", detail: "1 at once", claim: "what peak_claims shows" }],
    could_not_score: [],
  });
});

test("a failed gate exits 1 and its reason is in the report", async () => {
  const results = [result("single_run", "gate", passed), result("distinct_deliveries", "gate", failed("the forge holds 2 pull requests; expected 3"))];
  const output = await new ScoreCommand(answering(results)).run(["sequential", "/runs/one"]);
  assert.equal(output.exitCode, 1);
  assert.deepEqual(JSON.parse(output.stdout).gates[1], { name: "distinct_deliveries", outcome: "failed", detail: "the forge holds 2 pull requests; expected 3", claim: "what distinct_deliveries shows" });
});

test("an unscorable gate exits 3, and every unscorable check is listed by name", async () => {
  const results = [result("single_run", "gate", passed), result("distinct_deliveries", "gate", unscorable("forge.json is missing")), result("repeated_build_start", "observation", unscorable("no log"))];
  const output = await new ScoreCommand(answering(results)).run(["sequential", "/runs/one"]);
  assert.equal(output.exitCode, 3);
  assert.deepEqual(JSON.parse(output.stdout).could_not_score, ["distinct_deliveries", "repeated_build_start"]);
});

test("a failed observation does not change the exit code", async () => {
  const results = [result("single_run", "gate", passed), result("repeated_build_start", "observation", failed("KIT-17 has 2 build-start events"))];
  assert.equal((await new ScoreCommand(answering(results)).run(["sequential", "/runs/one"])).exitCode, 0);
});

test("a run folder that cannot be used exits 4 with the reason on standard error", async () => {
  const output = await new ScoreCommand(refusing({ kind: "run-folder-not-found", runFolder: "/runs/none" })).run(["sequential", "/runs/none"]);
  assert.deepEqual(output, { exitCode: 4, stdout: "", stderr: "/runs/none is not a folder\n" });
});
