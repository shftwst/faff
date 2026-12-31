// The use case driven through in-memory adapters: no disk, no git, no agent harness and no model.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInvocation } from "../../domain/evidence/invocation.ts";
import { failed, unscorable } from "../../domain/scoring/check.ts";
import { stopHookFault } from "../../domain/scoring/stop-hooks.ts";
import type { StopHookEvent } from "../../domain/session/session-entry.ts";
import { assistantResponse, toolCall } from "../../domain/session/testing/sessions.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeRunInstalledScenarioError } from "../ports/inbound/run-installed-scenario.ts";
import { INSTALL_PATH, KEY, REQUEST, RUN_FOLDER, RUN_ID, SESSION_ID, SHORT_SESSION, SNAPSHOT, TOKEN, observed, world } from "./testing/installed-run-world.ts";
import { describePluginSnapshotError } from "../../domain/failure/plugin-snapshot.ts";
import { IN_A_TEST_CONTAINER, TEST_PLACEMENT_DOCUMENT } from "../../domain/untrusted-code/testing/placements.ts";

const refusal = async (run: ReturnType<typeof world>, request = REQUEST): Promise<string> => (await run.useCase.execute(request)).match({ ok: () => "the run was kept", err: describeRunInstalledScenarioError });

test("a run snapshots faff, builds the fixture on it, installs and runs in an isolated home, and leaves a scored folder", async () => {
  const run = world();
  const outcome = await run.useCase.execute(REQUEST);
  assert.ok(outcome.isOk(), await refusal(world()));
  assert.deepEqual(
    { ...outcome.value, returnCode: outcome.value.returnCode.unwrapOr(-1), sessionError: outcome.value.sessionError.unwrapOr("none") },
    { runFolder: RUN_FOLDER, revision: "abc123", installed: true, terminal: true, returnCode: 0, sessionError: "none", verdict: "passed", untrustedCode: IN_A_TEST_CONTAINER, scrubbed: ["tracker.json"], leftBehind: [] },
  );
  assert.deepEqual(run.asked.fixtures.map((request) => [request.runFolder, request.mode, request.programs.faff, request.programs.forge]), [[RUN_FOLDER, "sequential", "/snap/source/plugin/skills/faff/bin/faff", "/e2e/fake-gh.ts"]]);
  assert.deepEqual([run.asked.scoredFolders, run.asked.discarded, run.asked.homesClosed], [[RUN_FOLDER], [SNAPSHOT], ["/scratch"]]);
  assert.deepEqual(run.json("invocation.json"), {
    prompts: ["/faff:faff-beep-boop"],
    installed: true,
    terminal: true,
    returncode: 0,
    model: "model-a",
    review_model: "review-m",
    judge_model: "judge-m",
    mode: "sequential",
    run_metrics: false,
    guarded_run: false,
    revision: "abc123",
    untrusted_code: TEST_PLACEMENT_DOCUMENT,
    secret_scrubbed: ["tracker.json"],
    secret_in_git: false,
  });
  assert.deepEqual([run.json("score.json").assertions, run.json("workflow.json")], [{ single_run: true }, { pass: true, verdict: "passed", checks: { single_run: true }, could_not_score: [] }]);
});

test("the session gets a short list of the operator's variables, the fixture's, the isolated home, and the installed faff first on the PATH", async () => {
  const run = world();
  await run.useCase.execute(REQUEST);
  const [install] = run.asked.installs;
  assert.deepEqual([install?.source, install?.workingFolder], ["/snap/source", `${RUN_FOLDER}/repo`]);
  assert.deepEqual([...(install?.environment ?? [])], [["QUAL_ARM", RUN_FOLDER], ["PATH", `${RUN_FOLDER}/bin:/usr/bin`], ["LANG", "en_CA.UTF-8"], ["HARNESS_TOKEN", TOKEN], ["LOCAL_API_KEY", KEY], ["HOME", "/scratch/home"]]);
  const [plan] = run.asked.plans;
  assert.equal(plan?.environment.get("PATH"), `${INSTALL_PATH}/skills/faff/bin:${RUN_FOLDER}/bin:/usr/bin`);
  assert.deepEqual(
    [plan?.prompt, plan?.model, plan?.workingFolder, plan?.trackerServer, plan?.trackerServerConfig, plan?.settingSources, plan?.keepTranscripts, plan?.guard.isNothing(), plan?.timeLimitMs],
    ["/faff:faff-beep-boop", "model-a", `${RUN_FOLDER}/repo`, "qualification-tracker", `${RUN_FOLDER}/mcp.json`, ["user"], false, true, 7_200_000],
  );
  const keeping = world();
  await keeping.useCase.execute({ ...REQUEST, keepTranscripts: true });
  assert.deepEqual([keeping.asked.plans[0]?.keepTranscripts, keeping.json("invocation.json").run_metrics], [true, true]);
});

test("the timeline gets a row for each response with an id, stamped when it was seen, and the session record names the unreadable line", async () => {
  const run = world();
  await run.useCase.execute(REQUEST);
  const rows = run.recorder.text("responses.jsonl").unwrapOr("").trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows, [{ at: "2026-12-30T12:00:00+00:00", response: "response-1", parent: null, model: null, tools: [{ id: "t1", name: "Shell", issues: ["KIT-17"], categories: ["heartbeat"] }], usage: { output_tokens: 5 } }]);
  const session = run.json("session.json");
  assert.deepEqual([session.tools.length, session.unreadable_lines, session.turns], [1, [{ line: 2, reason: "not JSON" }], 2]);
});

test("both secrets are swept for, and the gateway key the agent quoted is not in any record the driver wrote", async () => {
  const run = world();
  await run.useCase.execute(REQUEST);
  assert.deepEqual(run.asked.sweeps, [[TOKEN, KEY]]);
  assert.equal(run.json("session.json").result, "done, with [redacted]");
  assert.equal([...run.recorder.files().values()].some((text) => text.includes(KEY) || text.includes(TOKEN)), false);
});

test("a plugin that does not install is written into the record, no session starts, and the folder is still scored and swept", async () => {
  const run = world({ harness: { install: () => Result.err({ kind: "plugin-command-failed", step: "install", said: `no marketplace at /snap/source (token ${TOKEN})` }) }, scored: [{ name: "single_run", role: "gate", claim: "one run", outcome: unscorable("repo/.faff/runs is missing") }] });
  const outcome = await run.useCase.execute(REQUEST);
  assert.ok(outcome.isOk());
  assert.deepEqual([outcome.value.installed, outcome.value.verdict, outcome.value.sessionError.unwrapOr("")], [false, "unscorable", "Plugin administration failed at install: no marketplace at /snap/source (token [redacted])"]);
  assert.deepEqual([run.asked.plans.length, run.asked.scoredFolders.length, run.asked.sweeps.length, run.asked.homesClosed.length, run.asked.discarded.length], [0, 1, 1, 1, 1]);
  const record = run.json("invocation.json");
  assert.deepEqual([record.installed, record.prompts, record.returncode, record.error], [false, [], null, "Plugin administration failed at install: no marketplace at /snap/source (token [redacted])"]);
  assert.equal(run.recorder.text("responses.jsonl").isNothing(), true);
});

test("an installed plugin whose content is not the snapshot's stops the run before any session", async () => {
  const run = world({ snapshots: { contentDigest: (folder) => Result.ok(folder === INSTALL_PATH ? "one digest" : "another") } });
  const outcome = await run.useCase.execute(REQUEST);
  assert.equal(outcome.map((kept) => kept.sessionError.unwrapOr("")).unwrapOr(() => ""), "installed content mismatch: the installed plugin is not the snapshot's plugin");
  assert.deepEqual([run.asked.plans.length, run.json("invocation.json").installed], [0, false]);
});

const hook = (phase: StopHookEvent["phase"], id: string, sessionId = SESSION_ID): StopHookEvent => ({ kind: "stop-hook", sessionId: Maybe.some(sessionId), phase, hookId: Maybe.some(id), endedCleanly: true, decision: "silent" });
const CLEAN_STOP = ["a", "b", "c"].flatMap((id) => [hook("started", id)]).concat(["a", "b", "c"].map((id) => hook("finished", id)));
const GUARDED_SESSION = { ending: { kind: "exited", code: 0 } as const, entries: observed(...CLEAN_STOP, hook("started", "worker", "another session"), ...SHORT_SESSION.entries.map((each) => each.entry)) };

test("a guarded run reserves the run's name, shows each Stop check runs without the harness's credential, and passes the checks to the session", async () => {
  const run = world({ harness: { session: () => Result.ok(GUARDED_SESSION) } });
  const outcome = await run.useCase.execute({ ...REQUEST, guarded: true });
  assert.ok(outcome.isOk());
  const target = `${RUN_FOLDER}/repo/.faff/runs/${RUN_ID}`;
  const faff = `${INSTALL_PATH}/skills/faff/bin/faff`;
  const probes = run.asked.commands.filter((command) => command.program === "env");
  assert.deepEqual(probes.map((probe) => probe.args), ["runcheck", "inflightcheck", "turncheck"].map((check) => [`FAFF_RUN_DIR=${target}`, faff, check, "--hook"]));
  for (const probe of probes) {
    const environment = probe.env.unwrapOr({});
    assert.deepEqual([probe.cwd.unwrapOr(""), environment["HARNESS_TOKEN"], environment["LOCAL_API_KEY"], environment["FAFF_SELF_DRAIN_ID"], environment["FAFF_RUN_DIR"]], [`${RUN_FOLDER}/repo`, undefined, KEY, RUN_ID, undefined]);
  }
  const [plan] = run.asked.plans;
  assert.deepEqual(plan?.guard.map((guard) => [guard.sessionId, guard.stopChecks]).unwrapOr([]), [SESSION_ID, probes.map((probe) => ["env", ...probe.args])]);
  assert.deepEqual([plan?.environment.get("FAFF_SELF_DRAIN_ID"), plan?.environment.get("FAFF_SESSION_ID"), plan?.environment.has("FAFF_RUN_DIR"), plan?.environment.get("HARNESS_TOKEN")], [RUN_ID, RUN_ID, false, TOKEN]);

  const record = parseInvocation("invocation.json", run.recorder.text("invocation.json").unwrapOr(""));
  assert.ok(record.isOk());
  const guard = record.value.guard;
  assert.ok(guard.isSome());
  assert.equal(guard.value.reservedRunId.unwrapOr(""), RUN_ID);
  assert.deepEqual(guard.value.stopHooks.unwrapOr({ started: 0, completed: 0, errors: 0, blocks: 0, terminalBlocks: 0 }), { started: 3, completed: 3, errors: 0, blocks: 0, terminalBlocks: 0 });
  assert.equal(guard.value.stopHooks.andThen(stopHookFault).isNothing(), true);
});

test("a Stop check the installed faff cannot run stops a guarded run before any model is started", async () => {
  const run = world({ processes: (command) => Result.ok({ code: command.args.includes("inflightcheck") ? 2 : 0, stdout: "", stderr: "" }) });
  const outcome = await run.useCase.execute({ ...REQUEST, guarded: true });
  assert.equal(outcome.map((kept) => kept.sessionError.unwrapOr("")).unwrapOr(() => ""), "the installed faff does not support the Stop check inflightcheck: it exited with 2");
  assert.deepEqual([run.asked.plans.length, run.asked.commands.filter((command) => command.program === "env").length], [0, 2]);
  const record = run.json("invocation.json");
  assert.deepEqual([record.installed, record.prompts, "reserved_run_id" in record, "stop_hooks" in record], [true, ["/faff:faff-beep-boop"], false, false]);
});

test("a guarded run does not take a run folder that is already there", async () => {
  const run = world({ stored: new Map([[`repo/.faff/runs/${RUN_ID}/run-ledger.json`, "{}"]]) });
  const outcome = await run.useCase.execute({ ...REQUEST, guarded: true });
  assert.equal(outcome.map((kept) => kept.sessionError.unwrapOr("")).unwrapOr(() => ""), `run folder already exists: repo/.faff/runs/${RUN_ID}`);
  assert.equal(run.asked.plans.length, 0);
});

test("a session stopped at its time limit keeps what it reported, and has no exit code", async () => {
  const cut = { ending: { kind: "timed-out", afterMs: 7_200_000 } as const, entries: observed(assistantResponse("r", { calls: [toolCall("t", "Shell", { command: "npm test" })] })) };
  const run = world({ harness: { session: () => Result.ok(cut) } });
  const outcome = await run.useCase.execute(REQUEST);
  assert.ok(outcome.isOk());
  assert.deepEqual([outcome.value.terminal, outcome.value.returnCode.isNothing(), outcome.value.sessionError.unwrapOr("")], [false, true, "the session did not finish within 7200000 ms and was stopped"]);
  assert.deepEqual([run.json("session.json").tools.length, run.json("invocation.json").returncode], [1, null]);
});

test("a session that cannot start, a timeline that cannot be begun and a home that cannot be removed are each written into the record", async () => {
  const notStarted = world({ harness: { session: () => Result.err({ kind: "session-not-started", cause: { kind: "program-not-found", program: "claude" } }) } });
  await notStarted.useCase.execute(REQUEST);
  assert.equal(notStarted.json("invocation.json").error, "the session could not be started (claude is not installed)");
  const noTimeline = world({ unwritable: ["responses.jsonl"] });
  await noTimeline.useCase.execute(REQUEST);
  assert.deepEqual([noTimeline.json("invocation.json").error, noTimeline.asked.plans.length], ["responses.jsonl could not be written (the test made it so)", 0]);
  const homeLeft = world({ harness: { closeHome: (home) => Result.err({ kind: "home-not-removed", folder: home.folder, detail: "EBUSY" }) } });
  await homeLeft.useCase.execute(REQUEST);
  assert.match(homeLeft.json("invocation.json").error, /^the harness's isolated home \/scratch could not be removed \(EBUSY\)/);
});

test("a history that could not be searched makes the folder unsafe to keep: the run answers with an error, and the record says why", async () => {
  const run = world({ sweep: { searchHistory: (gitFolder) => (gitFolder.path === "origin.git" ? Result.err({ kind: "history-not-searched", step: "list commits", detail: "git exited with 128" }) : Result.ok("clean")) } });
  assert.equal(await refusal(run), `The run folder ${RUN_FOLDER} is not safe to keep: the git history of origin.git could not be searched for secrets (git could not list commits: git exited with 128), so it is not known to be clean. Delete the run folder.`);
  const record = run.json("invocation.json");
  assert.deepEqual([record.secret_in_git, record.secret_scrubbed, typeof record.kept_files_unsafe, run.asked.discarded.length], [null, ["tracker.json"], "string", 1]);
});

test("a secret in history, and kept files that could not be swept, also make the folder unsafe to keep", async () => {
  const held = world({ sweep: { searchHistory: (gitFolder) => Result.ok(gitFolder.path === "repo/.git" ? "holds-secret" : "no-repository") } });
  assert.match(await refusal(held), /a secret is in the git history of repo\/\.git\. Delete the run folder\.$/);
  assert.equal(held.json("invocation.json").secret_in_git, true);
  const unswept = world({ sweep: { redactFiles: () => Result.err({ kind: "files-not-swept", path: "tracker.json", detail: "EACCES" }) } });
  assert.match(await refusal(unswept), /the kept files could not be swept for secrets \(tracker\.json: EACCES\)\. Delete the run folder\.$/);
});

test("a failed verdict is the run's verdict, and the gate that failed is written false", async () => {
  const failedRun = world({ scored: [{ name: "single_run", role: "gate", claim: "one run", outcome: failed("two runs") }] });
  assert.equal((await failedRun.useCase.execute(REQUEST)).map((kept) => kept.verdict).unwrapOr(() => "passed"), "failed");
  assert.deepEqual(failedRun.json("workflow.json").checks, { single_run: false });
});

test("without jq no snapshot is taken and nothing is written", async () => {
  const run = world({ processes: () => Result.err({ kind: "program-not-found", program: "jq" }) });
  assert.equal(await refusal(run), "jq is needed for the fake forge's answers to gh --jq and could not be run (jq is not installed)");
  assert.deepEqual([run.asked.fixtures.length, run.asked.discarded.length, run.recorder.files().size], [0, 0, 0]);
});

test("a snapshot that cannot be taken, a run folder that is there already and a fixture that cannot be built each stop the run, and the snapshot is discarded", async () => {
  const noSnapshot = world({ snapshots: { take: (source, ref) => Result.err({ kind: "revision-not-found", source, ref, cause: { kind: "git-failed", doing: "resolve the revision", exitCode: 128, stderr: "fatal: Needed a single revision\n" } }) } });
  assert.equal(await refusal(noSnapshot), "HEAD names no commit in /checkout/faff (could not resolve the revision: git exited with 128: fatal: Needed a single revision)");
  const noFixture = world({ fixtureBuilt: false });
  assert.equal(await refusal(noFixture), "the fixture's repository could not be built: git is not installed");
  assert.deepEqual([noFixture.asked.discarded.length, noFixture.asked.installs.length], [1, 0]);
  const twice = world();
  await twice.useCase.execute(REQUEST);
  assert.equal(await refusal(twice), `the run folder ${RUN_FOLDER} could not be made: the run folder already exists`);
  assert.equal(twice.asked.discarded.length, 2);
});

test("a record that cannot be saved is an error, and the folder is swept all the same", async () => {
  const run = world({ unwritable: ["score.json"] });
  assert.equal(await refusal(run), `a record of the run in ${RUN_FOLDER} could not be saved: score.json could not be written (the test made it so)`);
  assert.equal(run.asked.sweeps.length, 1);
});

test("a snapshot folder that cannot be removed is named in the outcome", async () => {
  const run = world({ snapshots: { discard: (snapshot) => Result.err({ kind: "snapshot-not-removed", folder: snapshot.scratch, detail: "EBUSY" }) } });
  const leftBehind = (await run.useCase.execute(REQUEST)).map((kept) => kept.leftBehind).unwrapOr(() => []);
  assert.deepEqual(leftBehind, [{ kind: "snapshot-not-removed", folder: "/snap", detail: "EBUSY" }]);
  assert.deepEqual(leftBehind.map(describePluginSnapshotError), ["the snapshot at /snap could not be removed (EBUSY)"]);
});

test("with no secret in the operator's environment there is nothing to sweep for", async () => {
  const run = world({ harness: { credentialVariables: [] } });
  const outcome = await run.useCase.execute({ ...REQUEST, hostEnvironment: new Map([["PATH", "/usr/bin"]]) });
  assert.deepEqual([outcome.map((kept) => kept.scrubbed).unwrapOr(() => ["?"]), run.asked.sweeps.length], [[], 0]);
});

test("a harness whose sign-in is not in the operator's environment is refused before anything is built", async () => {
  const run = world();
  for (const hostEnvironment of [new Map([["PATH", "/usr/bin"], ["LOCAL_API_KEY", "k"]]), new Map([["HARNESS_TOKEN", ""]])]) {
    const outcome = await run.useCase.execute({ ...REQUEST, hostEnvironment });
    assert.deepEqual(outcome.match({ ok: () => "ran", err: (error) => describeRunInstalledScenarioError(error) }), "The session runs in a home of its own and is signed in only through the environment. Set HARNESS_TOKEN.");
  }
  assert.deepEqual([run.asked.commands.length, run.asked.fixtures.length, run.asked.plans.length], [0, 0, 0]);
});
