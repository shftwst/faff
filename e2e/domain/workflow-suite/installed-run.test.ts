import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { type InstalledReceipts, judgeInstalledRun } from "./installed-run.ts";

const json = (value: unknown): Maybe<string> => Maybe.some(JSON.stringify(value));

const PASSING: InstalledReceipts = {
  exitCode: 0,
  invocation: json({ installed: true, terminal: true, returncode: 0 }),
  workflow: json({ pass: true, checks: { real_effects: true } }),
  score: json({ pass: false, assertions: { diagnostic_wave_shape: false } }),
  session: Maybe.nothing(),
  responses: Maybe.nothing(),
};
const judged = (more: Partial<InstalledReceipts>): string => judgeInstalledRun({ ...PASSING, ...more }).status;

test("the workflow receipt decides, over the diagnostic score", () => {
  assert.deepEqual(judgeInstalledRun(PASSING), {
    status: "pass",
    detail: "the installed run's own scorer passed every check",
    tests: Maybe.nothing(),
    installed: Maybe.some({ usage: Maybe.nothing(), turns: Maybe.nothing(), observedResponses: Maybe.nothing() }),
  });
});

test("a missing or unreadable receipt is incomplete, and the detail names it", () => {
  for (const name of ["invocation", "workflow", "score"] as const) {
    assert.equal(judged({ [name]: Maybe.nothing() }), "incomplete", name);
    assert.equal(judged({ [name]: Maybe.some("{") }), "incomplete", name);
    assert.equal(judged({ [name]: json([1]) }), "incomplete", name);
  }
  assert.equal(judgeInstalledRun({ ...PASSING, workflow: Maybe.nothing() }).detail, "the installed run's receipts cannot be read: workflow.json is missing");
});

test("a run that did not install, did not end, reported an error or exited non-zero is incomplete", () => {
  for (const invocation of [{ installed: false, terminal: true, returncode: 0 }, { installed: true, terminal: false, returncode: 0 }, { installed: true, terminal: true, returncode: 1 }, { installed: true, terminal: true, returncode: 0, error: "provider refused" }, { terminal: true, returncode: 0 }]) {
    assert.equal(judged({ invocation: json(invocation) }), "incomplete", JSON.stringify(invocation));
  }
  assert.equal(judged({ invocation: json({ installed: true, terminal: true, returncode: 0, error: "" }) }), "pass");
});

test("empty or mistyped checks, or a score with no assertions, cannot pass", () => {
  for (const checks of [{}, { required: "true" }, "all"]) assert.equal(judged({ workflow: json({ pass: true, checks }) }), "incomplete", JSON.stringify(checks));
  assert.equal(judged({ score: json({ assertions: {} }) }), "incomplete");
  assert.equal(judged({ score: json({ pass: true }) }), "incomplete");
});

test("a missed check, a workflow that did not pass, or a driver that exited non-zero is a failure", () => {
  assert.equal(judged({ workflow: json({ pass: true, checks: { a: true, b: false } }) }), "fail");
  assert.equal(judged({ workflow: json({ pass: false, checks: { a: true } }) }), "fail");
  assert.equal(judged({ workflow: json({ checks: { a: true } }) }), "fail");
  assert.equal(judged({ exitCode: 1 }), "fail");
});

test("a run the scorer could not score is incomplete, not a failure, and the detail names the gates", () => {
  const unscorable = { pass: false, verdict: "unscorable", checks: { real_effects: true, single_run: false }, could_not_score: ["single_run"] };
  const outcome = judgeInstalledRun({ ...PASSING, exitCode: 3, workflow: json(unscorable) });
  assert.equal(outcome.status, "incomplete");
  assert.equal(outcome.detail, "the installed run's scorer could not score single_run: the evidence was missing or malformed; inspect score.json");
  assert.match(judgeInstalledRun({ ...PASSING, exitCode: 3, workflow: json({ ...unscorable, could_not_score: [] }) }).detail, /could not score the run:/);
});

test("the scorer's verdict is read beside the older pass: failed is a failure, passed is a pass, and the two must agree", () => {
  assert.equal(judged({ exitCode: 1, workflow: json({ pass: false, verdict: "failed", checks: { a: false } }) }), "fail");
  assert.equal(judged({ workflow: json({ pass: true, verdict: "passed", checks: { a: true } }) }), "pass");
  assert.equal(judged({ workflow: json({ pass: true, verdict: "failed", checks: { a: true } }) }), "incomplete");
  assert.equal(judged({ workflow: json({ pass: false, verdict: "passed", checks: { a: true } }) }), "incomplete");
  assert.equal(judgeInstalledRun({ ...PASSING, workflow: json({ pass: true, verdict: "fine", checks: { a: true } }) }).detail, "workflow.json: verdict is not one of passed, failed, unscorable");
});

test("a run whose driver found its folder unsafe to keep is incomplete whatever it scored", () => {
  const outcome = judgeInstalledRun({ ...PASSING, exitCode: 5, invocation: json({ installed: true, terminal: true, returncode: 0, kept_files_unsafe: "a secret is in the history of repo/.git" }) });
  assert.equal(outcome.status, "incomplete");
  assert.match(outcome.detail, /unsafe to keep/);
});

test("usage, turns and distinct response ids are kept when the run left them", () => {
  const outcome = judgeInstalledRun({
    ...PASSING,
    session: json({ usage: { input_tokens: 10, cache: { read: 2 }, note: null }, turns: 7 }),
    responses: Maybe.some('{"response":"m1"}\n\n{"response":"m1"}\n{"response":"m2"}\n{"response":null}\n{"at":"t"}\n'),
  });
  assert.deepEqual(outcome.installed, Maybe.some({ usage: Maybe.some({ input_tokens: 10, cache: { read: 2 }, note: Maybe.nothing() }), turns: Maybe.some(7), observedResponses: Maybe.some(2) }));
  assert.equal(outcome.status, "pass");
});

test("a malformed session or response receipt takes the pass away and says which", () => {
  const cases: readonly (readonly [Partial<InstalledReceipts>, RegExp])[] = [
    [{ session: Maybe.some("{") }, /session\.json is not JSON/],
    [{ session: json([]) }, /session\.json is not an object/],
    [{ session: json({ usage: 3 }) }, /session\.json: usage is not an object/],
    [{ session: json({ turns: "many" }) }, /session\.json: turns is not a whole number/],
    [{ responses: Maybe.some('{"response":"m1"}\nnot json\n') }, /responses\.jsonl line 2 is not JSON/],
    [{ responses: Maybe.some('{"response":7}\n') }, /responses\.jsonl line 1: response is not text/],
  ];
  for (const [more, reason] of cases) {
    const outcome = judgeInstalledRun({ ...PASSING, ...more });
    assert.equal(outcome.status, "incomplete", String(reason));
    assert.match(outcome.detail, reason);
  }
});

test("a failure stays a failure when a usage receipt is also malformed", () => {
  const outcome = judgeInstalledRun({ ...PASSING, exitCode: 1, session: Maybe.some("{") });
  assert.equal(outcome.status, "fail");
  assert.match(outcome.detail, /inspect workflow\.json; also, session\.json is not JSON/);
});
