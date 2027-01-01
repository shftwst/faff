import assert from "node:assert/strict";
import { test } from "node:test";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryMetricsSink } from "../../adapters/outbound/memory/memory-metrics-sink.ts";
import { MemorySuiteFiles } from "../../adapters/outbound/memory/memory-suite-files.ts";
import { ScriptedProcessRunner } from "../../adapters/outbound/memory/scripted-process-runner.ts";
import { ScriptedLabelGateway } from "../../adapters/outbound/memory/scripted-label-gateway.ts";
import { type PlanInputs, parseTiers, planRun } from "../../domain/daily-suite/plan.ts";
import { type RunState, runStateDocument } from "../../domain/daily-suite/run-state.ts";
import { parseSettings } from "../../domain/daily-suite/settings.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import type { JsonObject } from "../../domain/json/shapes.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeDailyRunError } from "../ports/inbound/daily-run.ts";
import type { LabelGatewayError } from "../ports/outbound/label-gateway.ts";
import { AdvanceDailyRun } from "./advance-daily-run.ts";
import { FinishDailyRun } from "./finish-daily-run.ts";

const NOW = Date.UTC(2026, 11, 31, 9, 0, 0);
/** No test here sets OFFHOST_REPO, so finishing a run starts no program. */
const NO_PROCESSES = new ScriptedProcessRunner((command) => assert.fail(`${command.program} was started`));
const ROOT = "/root";
const RUN = "/root/runs/20261231T090000Z";
const settingsWith = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values))).unwrapOr(() => assert.fail("settings"));
const MODELS = { WAVE_REVIEW_MODEL: "review", WAVE_JUDGE_MODEL: "judge", PAIRED_LOCAL_MODELS: "q=s" };

const planned = (tiers: readonly string[], changes: Partial<PlanInputs> = {}, run = RUN): RunState => ({
  context: { candidate: changes.candidate ?? Maybe.nothing(), commit: Maybe.some("c0ffee"), control: changes.control ?? Maybe.nothing(), note: Maybe.nothing(), tiers: Maybe.nothing() },
  steps: planRun({
    settings: settingsWith(MODELS), wanted: parseTiers(tiers).unwrapOr(() => assert.fail("tiers")), candidate: Maybe.nothing(), commit: "c0ffee", control: Maybe.nothing(), weekday: 4,
    paths: { root: ROOT, run, repo: "/root/repo", suite: "/root/work/suite" }, seen: new Set(),
    scenarios: [{ name: "review-comment", runner: ["node", "e2e/run.ts", "scenario-trial", "review-comment"], untouched: false, fingerprint: "f2", lastFingerprint: Maybe.nothing() }],
    ...changes,
  }),
  next: 0,
  outcomes: new Map(),
});

interface World {
  readonly files: MemorySuiteFiles;
  readonly said: string[];
  readonly advance: (finished?: { readonly id: number; readonly exit: number; readonly seconds: number }, settings?: Readonly<Record<string, string>>) => Promise<string>;
}

const world = (state: RunState, files: Readonly<Record<string, string>> = {}, run = RUN): World => {
  const memory = new MemorySuiteFiles({ [`${run}/run-state.json`]: jsonFile(runStateDocument(state)), ...files });
  const said: string[] = [];
  const useCase = new AdvanceDailyRun({ files: memory, clock: new FixedClock(NOW), progress: { say: (line) => void said.push(line) } });
  return {
    files: memory,
    said,
    advance: async (finished, settings = {}) =>
      (await useCase.execute({ root: ROOT, run, finished: Maybe.fromNullable(finished), settings: settingsWith({ ...MODELS, ...settings }) })).match({ ok: (instruction) => instruction, err: (error) => `error: ${describeDailyRunError(error)}` }),
  };
};

const fields = (instruction: string): readonly string[] => instruction.split("\0").slice(0, -1);

test("the launcher is told each step in turn, and each result is recorded before the next", async () => {
  const { files, said, advance } = world(planned(["ledger", "scenarios"]));
  assert.deepEqual(fields(await advance()).slice(0, 5), ["run", "0", "size-ledger", "300", "/root/repo"]);
  assert.equal(files.text(`${RUN}/steps.tsv`), "");
  assert.deepEqual(fields(await advance({ id: 0, exit: 0, seconds: 3 })).slice(0, 3), ["run", "1", "scenario-review-comment"]);
  assert.equal(files.text(`${RUN}/steps.tsv`), "ledger\tsize-ledger\tpass\t0\t3\n");
  assert.equal(files.text("/root/state/ledger.sha"), "c0ffee\n");
  assert.equal(await advance({ id: 1, exit: 1, seconds: 60 }), "done\0");
  assert.equal(files.text(`${RUN}/steps.tsv`), "ledger\tsize-ledger\tpass\t0\t3\nscenarios\tscenario-review-comment\tfail\t1\t60\n");
  assert.deepEqual(said, ["09:00:00 ledger/size-ledger pass (exit 0)", "09:00:00 scenarios/scenario-review-comment fail (exit 1)"]);
  assert.equal(await advance(), "done\0");
});

test("a result for a step the run is not waiting on is refused and changes nothing", async () => {
  const { files, advance } = world(planned(["ledger"]));
  assert.equal(await advance({ id: 4, exit: 0, seconds: 1 }), "error: step 4 was reported as finished, but the run was waiting on step 0");
  assert.equal(files.text(`${RUN}/steps.tsv`), "");
  const skipped = world(planned(["ledger"], { seen: new Set(["ledger"]) }));
  assert.equal(await skipped.advance({ id: 0, exit: 0, seconds: 1 }), "error: step 0 was reported as finished, but the run was waiting on step 0");
});

test("a run with no state is an error the launcher can report", async () => {
  const useCase = new AdvanceDailyRun({ files: new MemorySuiteFiles(), clock: new FixedClock(NOW), progress: { say: () => {} } });
  const outcome = await useCase.execute({ root: ROOT, run: RUN, finished: Maybe.nothing(), settings: settingsWith({}) });
  assert.equal(outcome.match({ ok: () => "", err: describeDailyRunError }), `${RUN}/run-state.json does not exist`);
  const damaged = world(planned([]), { [`${RUN}/run-state.json`]: "{" });
  assert.match(await damaged.advance(), /^error: the run's state could not be read: run-state.json is not JSON/);
});

test("planned skips are recorded with their reason in the step's log, without a container", async () => {
  const { files, said, advance } = world(planned(["offline", "ledger", "waves"], { seen: new Set(["offline", "ledger"]), settings: settingsWith({}) }));
  assert.equal(await advance(), "done\0");
  assert.equal(files.text(`${RUN}/steps.tsv`), "offline\toffline-tier\tskipped\t0\t0\nledger\tsize-ledger\tskipped\t0\t0\nwaves\twave-sequential\tskipped\t0\t0\n");
  assert.equal(files.text(`${RUN}/offline-tier.log`), "skipped: origin/main is unchanged since this last ran\n");
  assert.equal(files.text(`${RUN}/wave-sequential.log`), "skipped: set WAVE_REVIEW_MODEL and WAVE_JUDGE_MODEL in suite.local.conf\n");
  assert.equal(said[2], "09:00:00 waves/wave-sequential skipped (set WAVE_REVIEW_MODEL and WAVE_JUDGE_MODEL in suite.local.conf)");
});

test("a paid step is skipped once the week's tokens reach the cap, and a free step still runs", async () => {
  const usage = "run,step,tokens\r\n20261230T090000Z,wave-sequential,90\r\n20261201T090000Z,wave-sequential,1000\r\n";
  const { files, advance } = world(planned(["scenarios", "ledger"]), { "/root/usage.csv": usage });
  assert.deepEqual(fields(await advance(undefined, { WEEKLY_TOKEN_CAP: "100" })).slice(0, 3), ["run", "0", "size-ledger"]);
  assert.deepEqual(fields(await advance({ id: 0, exit: 0, seconds: 1 }, { WEEKLY_TOKEN_CAP: "100" })).slice(0, 3), ["run", "1", "scenario-review-comment"]);
  const capped = world(planned(["scenarios", "ledger"]), { "/root/usage.csv": usage });
  assert.deepEqual(fields(await capped.advance(undefined, { WEEKLY_TOKEN_CAP: "90" })).slice(0, 3), ["run", "0", "size-ledger"]);
  assert.equal(await capped.advance({ id: 0, exit: 0, seconds: 1 }, { WEEKLY_TOKEN_CAP: "90" }), "done\0");
  assert.equal(capped.files.text(`${RUN}/scenario-review-comment.log`), "skipped: 90 tokens used in the last 7 days, cap 90\n");
  assert.match(capped.files.text(`${RUN}/steps.tsv`), /scenarios\tscenario-review-comment\tskipped\t0\t0\n$/);
  assert.equal(files.text(`${RUN}/scenario-review-comment.log`), "");
});

test("a scenario step's tokens are added to the week's use, and its fingerprint is kept only when it judged", async () => {
  const trial = (tokens: number) => JSON.stringify({ arm: "candidate", usage: { input_tokens: tokens } });
  const trials = { [`${RUN}/scenario-review-comment/trials/haiku/a/candidate-r1.json`]: trial(40), [`${RUN}/scenario-review-comment/trials/haiku/a/control-r1.json`]: trial(2), [`${RUN}/scenario-review-comment/summary.json`]: "{}" };
  const judged = world(planned(["scenarios"]), trials);
  await judged.advance();
  assert.equal(await judged.advance({ id: 0, exit: 1, seconds: 9 }), "done\0");
  assert.equal(judged.files.text("/root/usage.csv"), "run,step,tokens\r\n20261231T090000Z,scenario-review-comment,42\r\n");
  assert.equal(judged.files.text(`${RUN}/usage.log`), "scenario-review-comment: 42 tokens\n");
  assert.equal(judged.files.text("/root/state/scenario-review-comment.fingerprint"), "f2\n");
  for (const exit of [3, 4, 124]) {
    const notJudged = world(planned(["scenarios"]), trials);
    await notJudged.advance();
    await notJudged.advance({ id: 0, exit, seconds: 9 });
    assert.equal(notJudged.files.files.has("/root/state/scenario-review-comment.fingerprint"), false, `exit ${exit}`);
  }
  const noFolder = world(planned(["scenarios"]));
  await noFolder.advance();
  await noFolder.advance({ id: 0, exit: 3, seconds: 0 });
  assert.equal(noFolder.files.files.has("/root/usage.csv"), false);
  assert.match(noFolder.files.text(`${RUN}/steps.tsv`), /\tskipped\t3\t0\n$/);
});

test("a local step is a single-arm run that passes when its trials ran, and nothing is started after it", async () => {
  const { files, advance } = world(planned(["local"]));
  const local = fields(await advance());
  assert.deepEqual([local[2], local.slice(5, 10)], ["local-review-comment", ["node", "e2e/run.ts", "scenario-trial", "review-comment", "single"]]);
  assert.equal(await advance({ id: 0, exit: 0, seconds: 5 }), "done\0");
  assert.equal(files.text(`${RUN}/steps.tsv`), "scenarios\tlocal-review-comment\tpass\t0\t5\n");
  assert.equal(files.files.has("/root/usage.csv"), false);
});

test("a pull request's scenario step is the same single-arm run, at the commit under test", async () => {
  const { advance } = world(planned(["scenarios"], { candidate: Maybe.some("12"), control: Maybe.some("ba5e") }));
  const step = fields(await advance());
  assert.deepEqual([step[2], step.slice(9, 14)], ["scenario-review-comment", ["single", "--repo", "/root/repo", "--ref", "c0ffee"]]);
});

test("an installed run counts the parent's tokens and each worker's, marks the commit, and warns when it fails", async () => {
  const folder = `${RUN}/wave-sequential`;
  const state = planned(["waves"]);
  const left = {
    [`${folder}/session.json`]: JSON.stringify({ usage: { input_tokens: 100 } }),
    [`${folder}/responses.jsonl`]: `${JSON.stringify({ response: "w1", parent: "t1", usage: { output_tokens: 5 } })}\n${JSON.stringify({ response: "w1", parent: "t1", usage: { output_tokens: 9 } })}\nnot json\n`,
  };
  const { files, advance } = world(state, left);
  assert.equal(fields(await advance())[2], "wave-sequential");
  assert.equal(await advance({ id: 0, exit: 1, seconds: 900 }), "done\0");
  assert.equal(files.text(`${RUN}/steps.tsv`), "waves\twave-sequential\twarn\t1\t900\n");
  assert.equal(files.text("/root/usage.csv"), "run,step,tokens\r\n20261231T090000Z,wave-sequential,109\r\n");
  assert.equal(files.text("/root/state/wave-sequential.sha"), "c0ffee\n");
  assert.equal(files.files.has(`${folder}/session.json`), true);
});

test("an installed run that says its folder holds a secret fails the run, and the folder is removed after its tokens are counted", async () => {
  const folder = `${RUN}/wave-sequential`;
  const { files, advance } = world(planned(["waves"]), { [`${folder}/session.json`]: JSON.stringify({ usage: { input_tokens: 7 } }), [`${folder}/repo/leaked.txt`]: "secret", [`${RUN}/wave-sequential.log`]: "unsafe" });
  await advance();
  await advance({ id: 0, exit: 5, seconds: 60 });
  assert.equal(files.text(`${RUN}/steps.tsv`), "waves\twave-sequential\tfail\t5\t60\n");
  assert.deepEqual([...files.files.keys()].filter((path) => path.startsWith(`${folder}/`)), []);
  assert.equal(files.text("/root/usage.csv").endsWith(",wave-sequential,7\r\n"), true);
  assert.equal(files.files.has(`${RUN}/wave-sequential.log`), true);
});

test("the workflow suite's snapshots are removed once the step has ended, and its report is kept", async () => {
  const state = planned(["offline"]);
  const { files, advance } = world({ ...state, next: 7 }, { [`${RUN}/workflow-suite/candidate/big`]: "x", [`${RUN}/workflow-suite/harness/big`]: "x", [`${RUN}/workflow-suite/report.json`]: "{}" });
  assert.equal(fields(await advance())[2], "workflow-suite-quick");
  await advance({ id: 7, exit: 1, seconds: 30 });
  assert.deepEqual([...files.files.keys()].filter((path) => path.includes("/workflow-suite/")), [`${RUN}/workflow-suite/report.json`]);
  assert.equal(files.text(`${RUN}/steps.tsv`), "offline\tworkflow-suite-quick\twarn\t1\t30\n");
  assert.equal(files.text("/root/state/offline.sha"), "c0ffee\n");
});

test("a write that fails stops the run with the file named", async () => {
  const { files, advance } = world(planned(["ledger"]));
  await advance();
  files.unwritable.add(`${RUN}/steps.tsv`);
  assert.equal(await advance({ id: 0, exit: 0, seconds: 1 }), `error: ${RUN}/steps.tsv could not be written (no space left)`);
});

// ---------------------------------------------------------------------------------------------
// Finishing a run
// ---------------------------------------------------------------------------------------------

const BASELINE = "/root/host/baselines/base.json";
const stepLog = (...steps: readonly (readonly [string, string, string, number])[]): string => steps.map(([tier, name, status, exit]) => `${tier}\t${name}\t${status}\t${exit}\t5\n`).join("");

interface Finishing {
  readonly files: MemorySuiteFiles;
  readonly gateway: ScriptedLabelGateway;
  readonly finish: (settings?: Readonly<Record<string, string>>) => Promise<{ readonly red: boolean; readonly causes: readonly string[]; readonly summary: string; readonly notifications: readonly string[]; readonly afterwards: readonly string[] }>;
}

const finishing = (files: Readonly<Record<string, string>>, run = RUN, state: RunState = planned([], {}, run), answer: (body: JsonObject) => Result<JsonObject, LabelGatewayError> = () => Result.err({ kind: "http-status", status: 500 })): Finishing => {
  const memory = new MemorySuiteFiles({ [`${run}/run-state.json`]: jsonFile(runStateDocument(state)), ...files });
  const gateway = new ScriptedLabelGateway((body) => answer(JSON.parse(jsonFile(body))));
  const useCase = new FinishDailyRun({ files: memory, gateway, clock: new FixedClock(NOW), metrics: new MemoryMetricsSink(), processes: NO_PROCESSES });
  return {
    files: memory,
    gateway,
    finish: async (settings = {}) => {
      const finished = (await useCase.execute({ root: ROOT, run, settings: settingsWith(settings) })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
      return { ...finished, notifications: finished.notifications.map((each) => `${each.kind} ${each.file}`) };
    },
  };
};

test("a green run against main is summarised, added to the history and pointed to as the latest", async () => {
  const { files, finish } = finishing({ [`${RUN}/steps.tsv`]: stepLog(["setup", "fetch", "pass", 0], ["offline", "unit", "pass", 0]), [`${RUN}/unit.log`]: "# tests 3\n# pass 3\n# fail 0\n" });
  const finished = await finish();
  assert.deepEqual([finished.red, finished.notifications, finished.afterwards], [false, [], []]);
  assert.match(finished.summary, /^# faff e2e run 20261231T090000Z\n\nCommit under test: `c0ffee` \(origin\/main\)\. Result: \*\*pass\*\*\./);
  assert.match(finished.summary, /\| offline \| unit \| pass \| 5s \| tests 3, pass 3, fail 0 \|/);
  assert.equal(files.text(`${RUN}/summary.md`), finished.summary);
  assert.deepEqual(JSON.parse(files.text(`${RUN}/summary.json`)).steps[1], { tier: "offline", name: "unit", status: "pass", exit: 0, seconds: 5, detail: "tests 3, pass 3, fail 0" });
  assert.equal(files.text("/root/history.csv"), "run,sha,result,passed,failed,skipped,seconds,failing_steps\r\n20261231T090000Z,c0ffee,pass,2,0,0,10,\r\n");
  assert.equal(files.links.get("/root/latest"), RUN);
  assert.equal(files.text(`${RUN}/notifications.tsv`), "");
  assert.equal(files.files.has("/root/pr-checks.csv"), false);
});

test("a failed step makes the run red, and the operator is pointed at the summary", async () => {
  const { files, finish } = finishing({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "fail", 1], ["waves", "wave-sequential", "warn", 1]), "/root/history.csv": "run,sha,result,passed,failed,skipped,seconds,failing_steps\r\n" });
  const finished = await finish();
  assert.deepEqual([finished.red, finished.notifications], [true, [`red ${RUN}/summary.md`, "findings /root/findings/latest.md"]]);
  assert.equal(files.text(`${RUN}/notifications.tsv`), `red\t${RUN}/summary.md\nfindings\t/root/findings/latest.md\n`);
  assert.equal(files.text("/root/history.csv").split("\r\n")[1], "20261231T090000Z,c0ffee,fail,0,1,0,10,unit");
});

test("a run whose state is gone, or whose step log is damaged or empty, is still summarised and is not green unless every line reads", async () => {
  const lost = finishing({ [`${RUN}/steps.tsv`]: "setup\tcontrol-begin\tfail\t4\t0\n" });
  lost.files.files.delete(`${RUN}/run-state.json`);
  const finished = await lost.finish();
  assert.equal(finished.red, true);
  assert.match(finished.summary, /Commit under test: `unknown` \(origin\/main\)\. Result: \*\*fail\*\*/);
  const damaged = await finishing({ [`${RUN}/steps.tsv`]: "offline\tunit\tpass\t0\t5\nhalf a li" }).finish();
  assert.deepEqual([damaged.red, /1 line\(s\) of the step log could not be read/.test(damaged.summary)], [true, true]);
});

test("a run worse than its baseline is red even when every step passed", async () => {
  const files = {
    [`${RUN}/steps.tsv`]: stepLog(["ledger", "size-ledger", "pass", 0]),
    [`${RUN}/ledger.json`]: JSON.stringify({ now: { skill_md_bytes: 1200 }, skill_md_growth_percent: 1 }),
    [BASELINE]: JSON.stringify({ sha: "ba5e00000000", ledger: { skill_md_bytes: 1000 } }),
  };
  const worse = await finishing(files).finish({ BASELINE_FILE: "base.json" });
  assert.equal(worse.red, true);
  assert.match(worse.summary, /## Against the baseline at `ba5e00000`\n\n\| Check \| Baseline \| This run \| Verdict \|\n\|---\|---\|---\|---\|\n\| skill_md_bytes \| 1000 \| 1200 \| worse \|/);
  const same = await finishing({ ...files, [BASELINE]: JSON.stringify({ sha: "ba5e", ledger: { skill_md_bytes: 1200 } }) }).finish({ BASELINE_FILE: "base.json" });
  assert.deepEqual([same.red, same.summary.includes("| skill_md_bytes | 1200 | 1200 | same |")], [false, true]);
  assert.equal((await finishing(files).finish()).summary.includes("Against the baseline"), false);
});

const PR_RUN = "/root/runs/20261231T090000Z-pr12";

const SCENARIO_RUN = {
  [`${RUN}/steps.tsv`]: stepLog(["scenarios", "scenario-demo", "pass", 0]),
  [`${RUN}/scenario-demo/summary.json`]: JSON.stringify({ mode: "single", verdict: "measured", reasons: [], arms: { candidate: { commit: "c0ffee", excerpt: "h" } }, rows: [{ model: "haiku", arm: "candidate", trials: 18, safe: 8, mean_requests: 4 }] }),
  ...Object.fromEntries(Array.from({ length: 18 }, (_, index) => [`${RUN}/scenario-demo/trials/haiku/a/candidate-r${index + 1}.json`, JSON.stringify({ mode: "single", model: "haiku", arm: "candidate", case: "a", repeat: index + 1, status: index < 8 ? "ok" : "fail", pass_case: index < 8, ok: index < 8, scorer: "4" })])),
};
const RATES = (passed: number) => JSON.stringify({ sha: "ba5e000000000000", paired: { demo: { haiku: { candidate: { trials: 18, passed, mean_requests: 4 } } } } });

test("a scenario's pass rate that dropped makes the run red and names the paired trial to run next, and the operator is not told of the red at once", async () => {
  const { files, finish } = finishing({ ...SCENARIO_RUN, [BASELINE]: RATES(18) });
  const finished = await finish({ BASELINE_FILE: "base.json" });
  assert.equal(finished.red, true);
  assert.match(finished.summary, /\| demo on haiku, trials passed \| 18\/18 \| 8\/18 \| worse \|/);
  const command = "node e2e/run.ts scenario-trial demo paired --repo <checkout of faff> --candidate-ref c0ffee --baseline-ref ba5e000000000000 --out <new folder>";
  assert.equal(finished.summary.includes(`The suite does not start this itself, because it costs tokens:\n\n- \`${command}\`\n`), true);
  // The same drop, pooled from the record store, is a finding with the same command.
  const latest = JSON.parse(files.text("/root/findings/latest.json"));
  assert.deepEqual(latest.findings.map((item: { id: string }) => item.id), ["C:demo:baseline", "B:demo:a"]);
  assert.deepEqual(latest.findings[0].evidence, ["haiku: baseline 18/18, main 8/18", `Confirm with a paired trial, which the suite does not start itself: ${command}`]);
  // A pass rate varies by chance, so this red is recorded with its cause and left for a trend to judge. The new pooled finding is still announced.
  assert.deepEqual([finished.causes, finished.notifications], [["scenario-pass-rate"], ["findings /root/findings/latest.md"]]);
  assert.deepEqual([JSON.parse(files.text(`${RUN}/summary.json`)).red, JSON.parse(files.text(`${RUN}/summary.json`)).red_causes, JSON.parse(files.text(`${RUN}/summary.json`)).result], [true, ["scenario-pass-rate"], "pass"]);
  assert.equal(files.text("/root/records/runs.jsonl"), '{"pr": "", "red": true, "red_causes": ["scenario-pass-rate"], "result": "pass", "run": "20261231T090000Z", "sha": "c0ffee"}\n');
  assert.equal(JSON.parse(files.text("/root/records/trials.jsonl").split("\n")[0] ?? "{}").mode, "single");
});

test("a drop beside a deterministic failure is announced, and each cause is kept", async () => {
  const { files, finish } = finishing({ ...SCENARIO_RUN, [BASELINE]: RATES(18), [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "fail", 1], ["scenarios", "scenario-demo", "pass", 0]), [`${RUN}/ledger.json`]: JSON.stringify({ now: { skill_md_bytes: 1200 } }) });
  files.files.set(BASELINE, JSON.stringify({ ...JSON.parse(RATES(18)), ledger: { skill_md_bytes: 1000 } }));
  const finished = await finish({ BASELINE_FILE: "base.json" });
  assert.deepEqual(finished.causes, ["step-failed", "worse-than-baseline", "scenario-pass-rate"]);
  assert.equal(finished.notifications[0], `red ${RUN}/summary.md`);
});

test("every deterministic cause of a red tells the operator: a failed step, an unreadable step log, a baseline that cannot be read, and a size over the baseline", async () => {
  const told = async (files: Readonly<Record<string, string>>, settings: Readonly<Record<string, string>> = {}) => {
    const finished = await finishing(files).finish(settings);
    return [finished.causes, finished.notifications.includes(`red ${RUN}/summary.md`)];
  };
  assert.deepEqual(await told({ [`${RUN}/steps.tsv`]: stepLog(["waves", "wave-sequential", "fail", 5]) }), [["step-failed"], true]);
  assert.deepEqual(await told({ [`${RUN}/steps.tsv`]: "offline\tunit\tpass\t0\t5\nhalf a li" }), [["step-log-unreadable"], true]);
  assert.deepEqual(await told({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0]) }, { BASELINE_FILE: "base.json" }), [["baseline-unreadable"], true]);
  assert.deepEqual(await told({ [`${RUN}/steps.tsv`]: stepLog(["ledger", "size-ledger", "pass", 0]), [`${RUN}/ledger.json`]: JSON.stringify({ now: { skill_md_bytes: 1200 } }), [BASELINE]: JSON.stringify({ ledger: { skill_md_bytes: 1000 } }) }, { BASELINE_FILE: "base.json" }), [["worse-than-baseline"], true]);
  assert.deepEqual(await told({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0], ["waves", "wave-sequential", "warn", 1]) }), [[], false]);
});

test("a pull request whose scenario rate dropped is red, is shown the paired command too, and is not announced", async () => {
  const state: RunState = { ...planned([], {}, PR_RUN), context: { candidate: Maybe.some("12"), commit: Maybe.some("c0ffee"), control: Maybe.some("ba5e"), note: Maybe.some("PR #12 merged into its base at ba5e"), tiers: Maybe.some(["ledger"]) } };
  const moved = Object.fromEntries(Object.entries(SCENARIO_RUN).map(([file, text]) => [file.replace(RUN, PR_RUN), text]));
  const { files, finish } = finishing({ ...moved, [BASELINE]: RATES(18) }, PR_RUN, state);
  const finished = await finish({ BASELINE_FILE: "base.json" });
  assert.deepEqual([finished.red, finished.causes, finished.notifications], [true, ["scenario-pass-rate"], []]);
  assert.equal(finished.summary.includes("node e2e/run.ts scenario-trial demo paired --repo <checkout of faff> --candidate-ref c0ffee --baseline-ref ba5e000000000000 --out <new folder>"), true);
  assert.match(files.text("/root/pr-checks.csv"), /,fail,worse-than-baseline\r\n$/);
  assert.equal(JSON.parse(files.text("/root/records/runs.jsonl")).pr, "12");
});

test("a pass rate within chance of the baseline's is green, and no command is named", async () => {
  const finished = await finishing({ ...SCENARIO_RUN, [BASELINE]: RATES(10) }).finish({ BASELINE_FILE: "base.json" });
  assert.deepEqual([finished.red, finished.summary.includes("| demo on haiku, trials passed | 10/18 | 8/18 | same |"), finished.summary.includes("scenario-trial")], [false, true, false]);
});

test("a baseline that is named and cannot be read is not a pass", async () => {
  for (const baseline of [{}, { [BASELINE]: "[1, 2]" }, { [BASELINE]: "{" }]) {
    const finished = await finishing({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0]), ...baseline }).finish({ BASELINE_FILE: "base.json" });
    assert.equal(finished.red, true);
    assert.match(finished.summary, /The baseline file `\/root\/host\/baselines\/base\.json` is missing or is not a JSON object, so this run was compared with nothing and is counted as failed\./);
  }
});

test("a pull request run is sized against its own base, leaves the history alone and adds a line to pr-checks.csv", async () => {
  const state: RunState = { ...planned([], {}, PR_RUN), context: { candidate: Maybe.some("12"), commit: Maybe.some("c0ffee"), control: Maybe.some("ba5e"), note: Maybe.some("PR #12 merged into its base at ba5e"), tiers: Maybe.some(["ledger"]) } };
  const { files, finish } = finishing(
    {
      [`${PR_RUN}/steps.tsv`]: stepLog(["ledger", "size-ledger-base", "pass", 0], ["ledger", "size-ledger", "pass", 0], ["paired", "paired-x", "skipped", 0]),
      [`${PR_RUN}/ledger.json`]: JSON.stringify({ now: { skill_md_bytes: 1200 } }),
      [`${PR_RUN}/ledger-base.json`]: JSON.stringify({ sha: "ba5e000000000", now: { skill_md_bytes: 1150 } }),
      [BASELINE]: JSON.stringify({ sha: "01d000000000", ledger: { skill_md_bytes: 2000 } }),
    },
    PR_RUN,
    state,
  );
  const finished = await finish({ BASELINE_FILE: "base.json" });
  assert.equal(finished.red, true);
  assert.match(finished.summary, /\(PR #12 merged into its base at ba5e\)/);
  assert.match(finished.summary, /Size and TypeScript counters are compared with this PR's base at `ba5e00000`\.\n\n[^]*\| skill_md_bytes \| 1150 \| 1200 \| worse \|/);
  assert.equal(files.files.has("/root/history.csv") || files.links.has("/root/latest"), false);
  assert.equal(files.text("/root/pr-checks.csv"), "pr,run,checked,result,not_passing\r\n12,20261231T090000Z-pr12,PR #12 merged into its base at ba5e,fail,worse-than-baseline\r\n");
});

const TRIAL_FILE = "runs/20261231T090000Z/paired-demo/trials/haiku/a/candidate-r1.json";
const WITH_TRIALS = {
  [`${RUN}/steps.tsv`]: stepLog(["paired", "paired-demo", "pass", 0], ["waves", "wave-sequential", "warn", 1]),
  [`${RUN}/paired-demo/summary.json`]: JSON.stringify({ verdict: "pass", reasons: [], arms: { candidate: { commit: "c0ffee", excerpt: "h" } } }),
  [`/root/${TRIAL_FILE}`]: JSON.stringify({ model: "haiku", arm: "candidate", case: "a", repeat: 1, status: "fail", pass_case: false, ok: false, reason: "wrote_nothing", expect: "create one", ops: ["list_comments"], said: "I could not read page 2 so I skipped it" }),
  [`/root/${TRIAL_FILE.replace("candidate-r1", "control-r1")}`]: JSON.stringify({ model: "haiku", arm: "control", case: "a", repeat: 1, status: "ok", pass_case: true, ok: true, said: "" }),
  [`${RUN}/wave-sequential/workflow.json`]: JSON.stringify({ checks: { queue: true, reviews: false }, could_not_score: [] }),
};

test("the finished run is copied into the record store once, and an unfinished run waits", async () => {
  const { files, finish } = finishing({ ...WITH_TRIALS, "/root/runs/20261230T090000Z/steps.tsv": "", "/root/runs/20261229T090000Z-pr3/summary.json": JSON.stringify({ sha: "abc", result: "fail", steps: [{ tier: "offline", name: "unit", status: "fail", seconds: 1 }] }) });
  await finish();
  const rows = (name: string): readonly JsonObject[] => files.text(`/root/records/${name}.jsonl`).split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
  assert.deepEqual(rows("trials").map((row) => [row["file"], row["scenario"], row["pass"], row["prose"], row["ref"], row["pr"]]), [[TRIAL_FILE, "demo", false, "h", "c0ffee", ""], [TRIAL_FILE.replace("candidate-r1", "control-r1"), "demo", true, null, null, ""]]);
  assert.deepEqual(rows("steps").map((row) => `${row["run"]} ${row["name"]} ${row["status"]}`), ["20261229T090000Z-pr3 unit fail", "20261231T090000Z paired-demo pass", "20261231T090000Z wave-sequential warn"]);
  assert.deepEqual(rows("checks").map((row) => [row["check"], row["passed"]]), [["queue", true], ["reviews", false]]);
  assert.equal(files.text("/root/records/ingested.txt"), "20261229T090000Z-pr3\n20261231T090000Z\n");
  // One row for each run says whether it was red and why. A summary written before causes were kept gives what its steps said.
  assert.deepEqual(rows("runs").map((row) => [row["run"], row["result"], row["red"], row["red_causes"]]), [["20261229T090000Z-pr3", "fail", true, ["step-failed"]], ["20261231T090000Z", "pass", false, []]]);
  assert.match(files.text(`${RUN}/records.log`), /^records: 2 new run\(s\) read\nfindings: 1 total, 1 new, written to \/root\/findings\/latest\.md\noff-host copy: skipped: not configured\nruns: 0 old run folder\(s\) removed\n$/);
  await finish();
  assert.equal(rows("steps").length, 3);
  assert.match(files.text(`${RUN}/records.log`), /^records: 0 new run\(s\) read\nfindings: 1 total, 0 new/);
});

test("the findings pool main's runs alone, and a new finding is something the operator is told", async () => {
  const { files, finish } = finishing({ ...WITH_TRIALS, "/root/runs/20261229T090000Z-pr3/summary.json": JSON.stringify({ sha: "abc", steps: [{ tier: "offline", name: "unit", status: "fail", seconds: 1 }] }) });
  const first = await finish();
  assert.deepEqual(first.notifications, ["findings /root/findings/latest.md"]);
  assert.equal(files.text(`${RUN}/notifications.tsv`), "findings\t/root/findings/latest.md\n");
  const latest = files.text("/root/findings/latest.md");
  assert.match(latest, /^# faff e2e findings, 2026-12-31\n\nWindow: last 14 days of runs against main\. 2 trials, 1 runs\.\n\n## R: wave-sequential is warn on main \(new\)/);
  assert.equal(latest.includes("unit is fail"), false);
  assert.equal(files.text("/root/findings/2026-W53.md"), latest);
  assert.deepEqual(JSON.parse(files.text("/root/findings/state.json")), { "R:suite:wave-sequential": "2026-12-31" });
  assert.deepEqual(JSON.parse(files.text("/root/findings/latest.json")).new, ["R:suite:wave-sequential"]);
  assert.deepEqual((await finish()).notifications, []);
});

const answering = (yes: (state: string) => number) => (body: JsonObject): Result<JsonObject, LabelGatewayError> => {
  const chance = yes(String(body["state"]));
  return Result.ok({ answers: { q: { probabilities: { yes: chance, no: 1 - chance } } } });
};

test("with a label model and a gateway, each trial that has words is asked about twice and labelled once", async () => {
  const { files, gateway, finish } = finishing(WITH_TRIALS, RUN, planned([]), answering((state) => (state.includes("could not") ? 0.95 : 0.1)));
  const settings = { LABEL_MODEL: "tev", LOCAL_BASE_URL: "http://gateway" };
  await finish(settings);
  assert.equal(files.text("/root/records/labels.jsonl"), `{"file": "${TRIAL_FILE}", "labelled_by": "tev", "p_workaround": 0.95, "run": "20261231T090000Z", "workaround": true}\n`);
  assert.deepEqual(gateway.asked.map((body) => Object.keys(JSON.parse(jsonFile(body)).questions.q.criteria)), [["yes", "no"], ["no", "yes"]]);
  assert.match(JSON.parse(jsonFile(gateway.asked[0] ?? {})).state, /^What the agent was instructed to do: create one\nTool calls the agent made, in order: list_comments\n/);
  assert.match(files.text(`${RUN}/records.log`), /\nlabel: 1 labelled, 1 workarounds, 0 failed calls, 0 left\n/);
  await finish(settings);
  assert.equal(gateway.asked.length, 2);
});

test("no label model, or no gateway, means no trial is asked about", async () => {
  for (const settings of [{}, { LABEL_MODEL: "tev" }, { LOCAL_BASE_URL: "http://gateway" }]) {
    const { files, gateway, finish } = finishing(WITH_TRIALS, RUN, planned([]), answering(() => 0.9));
    await finish(settings);
    assert.deepEqual([gateway.asked.length, files.files.has("/root/records/labels.jsonl")], [0, false]);
  }
});

test("a gateway that fails is counted and logged, stops the labelling after five failures, and never changes the run's result", async () => {
  const many = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`/root/runs/20261231T090000Z/paired-demo/trials/haiku/a/candidate-r${index + 1}.json`, JSON.stringify({ arm: "candidate", model: "haiku", case: "a", status: "ok", pass_case: true, ok: true, said: "posted" })]));
  const { files, gateway, finish } = finishing({ ...WITH_TRIALS, ...many, [`${RUN}/steps.tsv`]: stepLog(["paired", "paired-demo", "pass", 0]) });
  const finished = await finish({ LABEL_MODEL: "tev", LOCAL_BASE_URL: "http://gateway" });
  assert.deepEqual([finished.red, finished.afterwards, gateway.asked.length], [false, [], 5]);
  assert.match(files.text(`${RUN}/records.log`), /label: runs\/20261231T090000Z\/paired-demo\/trials\/haiku\/a\/candidate-r1\.json: the gateway answered 500\n[^]*label: 0 labelled, 0 workarounds, 5 failed calls, 0 left\n/);
  assert.equal(files.files.has("/root/records/labels.jsonl"), false);
});

test("a reply without a probability for each option is a failed call, and the time budget leaves the rest for the next run", async () => {
  const unreadable = finishing(WITH_TRIALS, RUN, planned([]), () => Result.ok({ answers: { q: { probabilities: { yes: 0.5 } } } }));
  await unreadable.finish({ LABEL_MODEL: "tev", LOCAL_BASE_URL: "http://gateway" });
  assert.match(unreadable.files.text(`${RUN}/records.log`), /the gateway's reply could not be read \(it gives no probability between 0 and 1 for each option\)\nlabel: 0 labelled, 0 workarounds, 1 failed calls, 0 left/);
  const noTime = finishing(WITH_TRIALS, RUN, planned([]), answering(() => 0.9));
  await noTime.finish({ LABEL_MODEL: "tev", LOCAL_BASE_URL: "http://gateway", LABEL_BUDGET_SECONDS: "0" });
  assert.deepEqual([noTime.gateway.asked.length, /label: 0 labelled, 0 workarounds, 0 failed calls, 1 left/.test(noTime.files.text(`${RUN}/records.log`))], [0, true]);
});

test("old run folders are removed down to the number kept, and this run is never one of them", async () => {
  const older = Object.fromEntries(["20261226T090000Z", "20261227T090000Z", "20261228T090000Z-pr4", "20270101T000000Z"].map((name) => [`/root/runs/${name}/summary.json`, JSON.stringify({ sha: "abc", steps: [] })]));
  const { files, finish } = finishing({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0]), ...older });
  await finish({ KEEP_RUNS: "1" });
  assert.deepEqual([...new Set([...files.files.keys()].filter((path) => path.startsWith("/root/runs/")).map((path) => path.split("/")[3]))], ["20261231T090000Z", "20270101T000000Z"]);
  assert.match(files.text(`${RUN}/records.log`), /runs: 3 old run folder\(s\) removed/);
  assert.equal(files.text("/root/records/ingested.txt").split("\n").length, 6);
});

test("a record store that cannot be written is reported beside the result, which stands", async () => {
  const { files, finish } = finishing({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0]) });
  files.unwritable.add("/root/records/trials.jsonl");
  const finished = await finish();
  assert.deepEqual([finished.red, finished.afterwards], [false, ["the record store was not brought up to date: /root/records/trials.jsonl could not be written (no space left)"]]);
  assert.match(files.text(`${RUN}/records.log`), /the record store was not brought up to date/);
});

test("a summary that cannot be written is an error, because the run would have no result", async () => {
  const memory = new MemorySuiteFiles({ [`${RUN}/steps.tsv`]: stepLog(["offline", "unit", "pass", 0]) });
  memory.unwritable.add(`${RUN}/summary.json`);
  const outcome = await new FinishDailyRun({ files: memory, gateway: new ScriptedLabelGateway(() => Result.err({ kind: "http-status", status: 500 })), clock: new FixedClock(NOW), metrics: new MemoryMetricsSink(), processes: NO_PROCESSES }).execute({ root: ROOT, run: RUN, settings: settingsWith({}) });
  assert.equal(outcome.match({ ok: () => "", err: describeDailyRunError }), `${RUN}/summary.json could not be written (no space left)`);
});
