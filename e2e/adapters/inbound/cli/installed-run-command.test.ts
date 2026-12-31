import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { InstalledRunOutcome, RunInstalledScenario, RunInstalledScenarioError, RunInstalledScenarioRequest } from "../../../application/ports/inbound/run-installed-scenario.ts";
import type { Verdict } from "../../../domain/scoring/check.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { INSTALLED_RUN_USAGE, InstalledRunCommand } from "./installed-run-command.ts";
import { IN_A_TEST_CONTAINER, TEST_PLACEMENT_DOCUMENT } from "../../../domain/untrusted-code/testing/placements.ts";

const GATEWAY = new Map([["LOCAL_BASE_URL", "https://gateway.invalid"], ["LOCAL_API_KEY", "k"], ["LOCAL_MODEL", "env/review-model"], ["LOCAL_JUDGE_MODEL", "env/judge-model"]]);
const DEFAULTS = { source: "/checkout/faff", runsFolder: "/checkout/faff/e2e/runs", model: "default-model", fakes: { node: "/usr/bin/node", tracker: "/e2e/fake-tracker.ts", forge: "/e2e/fake-gh.ts" } };

const outcomeWith = (verdict: Verdict): InstalledRunOutcome => ({ runFolder: "/runs/one", revision: "abc123", installed: true, terminal: true, returnCode: Maybe.some(0), sessionError: Maybe.nothing(), verdict, untrustedCode: IN_A_TEST_CONTAINER, scrubbed: ["tracker.json"], leftBehind: [] });

/** A command whose use case notes each request and answers with `answer`. */
const commandWith = (answer: Result<InstalledRunOutcome, RunInstalledScenarioError>, environment: ReadonlyMap<string, string> = GATEWAY) => {
  const requests: RunInstalledScenarioRequest[] = [];
  const announced: string[] = [];
  const useCase: RunInstalledScenario = {
    execute: async (request) => {
      requests.push(request);
      return answer;
    },
  };
  const command = new InstalledRunCommand(useCase, DEFAULTS, { environment, clock: { now: () => Date.UTC(2026, 11, 30, 10, 15, 0, 123) }, announce: (line) => announced.push(line) });
  return { command, requests, announced };
};

test("with only a mode, the run tests HEAD of the default repository in a folder named for the mode and the time, with the models from the environment", async () => {
  const { command, requests, announced } = commandWith(Result.ok(outcomeWith("passed")));
  const output = await command.run(["parallel"]);
  assert.equal(output.exitCode, 0);
  const [request] = requests;
  assert.deepEqual(
    [request?.mode, request?.source, request?.ref, request?.runFolder, request?.model, request?.review, request?.keepTranscripts, request?.guarded, request?.fakes, request?.hostEnvironment],
    ["parallel", "/checkout/faff", "HEAD", "/checkout/faff/e2e/runs/parallel-20261230T101500123000Z", "default-model", { host: "https://gateway.invalid/v1", model: "env/review-model", judgeModel: "env/judge-model" }, false, false, DEFAULTS.fakes, GATEWAY],
  );
  assert.deepEqual(announced, ["Run artifacts: /checkout/faff/e2e/runs/parallel-20261230T101500123000Z"]);
});

test("every choice can be made on the command line", async () => {
  const { command, requests } = commandWith(Result.ok(outcomeWith("passed")));
  await command.run(["sequential", "--snapshot", "elsewhere", "--ref", "v1.2.3", "--output", "out/run", "--model", "model-b", "--review-model", "r", "--judge-model", "j", "--run-metrics", "--guarded-run"]);
  const [request] = requests;
  assert.deepEqual(
    [request?.source, request?.ref, request?.runFolder, request?.model, request?.review.model, request?.review.judgeModel, request?.keepTranscripts, request?.guarded],
    [path.resolve("elsewhere"), "v1.2.3", path.resolve("out/run"), "model-b", "r", "j", true, true],
  );
});

test("the report is a short account of the run as JSON, and the exit code is the verdict's", async () => {
  const output = await commandWith(Result.ok({ ...outcomeWith("failed"), sessionError: Maybe.some("the session was killed by SIGKILL"), returnCode: Maybe.nothing() })).command.run(["sequential"]);
  assert.equal(output.exitCode, 1);
  assert.deepEqual(JSON.parse(output.stdout), { run_folder: "/runs/one", revision: "abc123", verdict: "failed", installed: true, terminal: true, returncode: null, session_error: "the session was killed by SIGKILL", untrusted_code: TEST_PLACEMENT_DOCUMENT, secret_scrubbed: ["tracker.json"], left_behind: [] });
  assert.equal((await commandWith(Result.ok(outcomeWith("unscorable"))).command.run(["sequential"])).exitCode, 3);
});

test("a run folder that is not safe to keep exits 5 and tells the operator to delete it, and a run that could not be made exits 4", async () => {
  const unsafe = await commandWith(Result.err({ kind: "kept-files-unsafe", runFolder: "/runs/one", fault: { kind: "secret-in-history", repositories: ["repo/.git"] } })).command.run(["sequential"]);
  assert.deepEqual(unsafe, { exitCode: 5, stdout: "", stderr: "The run folder /runs/one is not safe to keep: a secret is in the git history of repo/.git. Delete the run folder.\n" });
  const notRun = await commandWith(Result.err({ kind: "fixture-not-built", runFolder: "/runs/one", cause: { kind: "not-built", part: "repository", fault: { kind: "seed", cause: { kind: "git-not-run", cause: { kind: "program-not-found", program: "git" } } } } })).command.run(["sequential"]);
  assert.deepEqual([notRun.exitCode, notRun.stderr], [4, "the fixture's repository could not be built: git is not installed\n"]);
});

test("wrong arguments exit 2 without starting a run: no mode, an unknown mode, an unknown flag, a flag without its value", async () => {
  for (const args of [[], ["both"], ["sequential", "--fast"], ["sequential", "extra"], ["sequential", "--model"], ["--guarded-run", "sequential"]]) {
    const { command, requests } = commandWith(Result.ok(outcomeWith("passed")));
    const output = await command.run(args);
    assert.deepEqual([output.exitCode, output.stdout, output.stderr.startsWith(INSTALLED_RUN_USAGE), requests.length], [2, "", true, 0], args.join(" "));
  }
  assert.match((await commandWith(Result.ok(outcomeWith("passed"))).command.run(["sequential", "--fast"])).stderr, /unrecognised argument: --fast\n$/);
  const formerName = commandWith(Result.ok(outcomeWith("passed")));
  const refused = await formerName.command.run(["sequential", "--run-untrusted-code-on-host"]);
  assert.deepEqual([refused.exitCode, refused.stdout, refused.stderr, formerName.requests.length], [2, "", `${INSTALLED_RUN_USAGE}installed-run: --run-untrusted-code-on-host is not a flag any more. Pass --run-untrusted-code-unsandboxed: it runs the code with no sandbox around it, where no inner container can be started and the machine is not an admitted cage.\n`, 0]);
});

test("without the review gateway the run does not start, and each missing setting is named", async () => {
  const { command, requests, announced } = commandWith(Result.ok(outcomeWith("passed")), new Map());
  const output = await command.run(["sequential", "--output", "/runs/never"]);
  assert.deepEqual([output.exitCode, requests.length, announced.length], [2, 0, 0]);
  assert.equal(output.stderr, "The default reviewers need backends on the local model gateway. Set LOCAL_BASE_URL, LOCAL_API_KEY, --review-model (or LOCAL_MODEL), --judge-model (or LOCAL_JUDGE_MODEL).\n");
  const same = await commandWith(Result.ok(outcomeWith("passed"))).command.run(["sequential", "--review-model", "m", "--judge-model", "m"]);
  assert.deepEqual([same.exitCode, same.stderr], [2, "The judge needs a different model from the reviewer (both are m).\n"]);
});
