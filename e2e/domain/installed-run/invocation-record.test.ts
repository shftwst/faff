import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { invocationDocument, startedInvocation, withError } from "./invocation-record.ts";
import type { KeptFilesFault } from "./secret-scrub.ts";
import { IN_A_TEST_CONTAINER, TEST_PLACEMENT_DOCUMENT } from "../untrusted-code/testing/placements.ts";

const STARTED = startedInvocation({ model: "model-a", reviewModel: "review-m", judgeModel: "judge-m", mode: "parallel", runMetrics: false, guardedRun: true, revision: "abc123", untrustedCode: IN_A_TEST_CONTAINER });
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, each) => (each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));

test("a run that has only started is written with nothing installed, no exit code, and no field that does not apply yet", () => {
  assert.deepEqual(plain(invocationDocument(STARTED)), {
    prompts: [],
    installed: false,
    terminal: false,
    returncode: null,
    model: "model-a",
    review_model: "review-m",
    judge_model: "judge-m",
    mode: "parallel",
    run_metrics: false,
    guarded_run: true,
    revision: "abc123",
    untrusted_code: TEST_PLACEMENT_DOCUMENT,
  });
});

test("a finished guarded run is written with its reservation, its Stop hook counts and what the sweep did", () => {
  const finished = {
    ...STARTED,
    returnCode: Maybe.some(0),
    reservedRunId: Maybe.some("run-1"),
    stopHooks: Maybe.some({ started: 6, completed: 6, errors: 0, blocks: 1, terminalBlocks: 0 }),
    scrub: Maybe.some({ changed: ["tracker.json"], fault: Maybe.nothing() }),
  };
  const written = plain(invocationDocument(finished));
  assert.deepEqual(written, { ...(plain(invocationDocument(STARTED)) as object), returncode: 0, reserved_run_id: "run-1", stop_hooks: { started: 6, completed: 6, errors: 0, blocks: 1, terminal_blocks: 0 }, secret_scrubbed: ["tracker.json"], secret_in_git: false });
});

test("a secret in history is written as true, and a history that could not be searched as neither true nor false, with the reason", () => {
  const withFault = (fault: KeptFilesFault) => plain(invocationDocument({ ...STARTED, scrub: Maybe.some({ changed: [], fault: Maybe.some(fault) }) })) as Record<string, unknown>;
  assert.equal(withFault({ kind: "secret-in-history", repositories: ["repo/.git"] })["secret_in_git"], true);
  const unknown = withFault({ kind: "history-not-searched", repository: "origin.git", detail: "git exited with 128" });
  assert.deepEqual([unknown["secret_in_git"], unknown["kept_files_unsafe"]], [null, "the git history of origin.git could not be searched for secrets (git exited with 128), so it is not known to be clean"]);
});

test("the first error is the one kept, cut to 600 characters", () => {
  const once = withError(STARTED, "x".repeat(700));
  assert.equal(once.error.map((error) => error.length).unwrapOr(0), 600);
  assert.equal(withError(withError(STARTED, "the install failed"), "the home could not be removed").error.unwrapOr(""), "the install failed");
});
