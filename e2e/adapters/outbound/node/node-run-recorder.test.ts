import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { describeRecordError } from "../../../application/ports/outbound/run-recorder.ts";
import { parseInvocation } from "../../../domain/evidence/invocation.ts";
import { invocationDocument, startedInvocation, withError } from "../../../domain/installed-run/invocation-record.ts";
import { stopHookFault } from "../../../domain/scoring/stop-hooks.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeRunRecorder } from "./node-run-recorder.ts";
import { IN_A_TEST_CONTAINER } from "../../../domain/untrusted-code/testing/placements.ts";

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-recorder-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const recorder = new NodeRunRecorder();
const folderNamed = (name: string) => path.join(scratch, name);
const file = (runFolder: string, relative: string) => ({ runFolder, path: relative });

test("a run folder is made for this user alone, with the folders above it, and never over one that is there", async () => {
  const runFolder = path.join(scratch, "runs", "one");
  assert.equal((await recorder.open(file(runFolder, ""))).isOk(), true);
  assert.equal(statSync(runFolder).mode & 0o777, 0o700);
  assert.equal((await recorder.open(file(runFolder, ""))).match({ ok: () => "", err: describeRecordError }), "the run folder already exists");
  assert.equal(recorder.locate(file(runFolder, "repo")), path.join(runFolder, "repo"));
});

test("saving a record replaces the earlier one whole, and leaves nothing beside it", async () => {
  const runFolder = folderNamed("saved");
  await recorder.open(file(runFolder, ""));
  await recorder.save(file(runFolder, "invocation.json"), { installed: false, returncode: Maybe.nothing<number>() });
  await recorder.save(file(runFolder, "invocation.json"), { installed: true, returncode: Maybe.some(0) });
  assert.equal(readFileSync(path.join(runFolder, "invocation.json"), "utf8"), '{\n  "installed": true,\n  "returncode": 0\n}\n');
  assert.deepEqual(readdirSync(runFolder), ["invocation.json"]);
});

test("a timeline is begun empty, never over one that is there, and grows by one line of JSON at a time", async () => {
  const runFolder = folderNamed("timeline");
  await recorder.open(file(runFolder, ""));
  const timeline = file(runFolder, "responses.jsonl");
  assert.equal((await recorder.begin(timeline)).isOk(), true);
  assert.equal(readFileSync(path.join(runFolder, "responses.jsonl"), "utf8"), "");
  assert.equal((await recorder.begin(timeline)).match({ ok: () => "", err: (error) => error.kind }), "already-exists");
  await recorder.append(timeline, { response: "a", parent: Maybe.nothing<string>() });
  await recorder.append(timeline, { response: "b", parent: Maybe.some("a") });
  assert.equal(readFileSync(path.join(runFolder, "responses.jsonl"), "utf8"), '{"response":"a","parent":null}\n{"response":"b","parent":"a"}\n');
});

test("a record that cannot be written is an error that names it", async () => {
  const saved = await recorder.save(file(folderNamed("never-opened"), "invocation.json"), {});
  assert.match(saved.match({ ok: () => "", err: describeRecordError }), /^invocation\.json could not be written \(.*ENOENT/);
});

test("the scorer reads the invocation record the driver writes: a guarded run's counts come back as written and are judged clean", async () => {
  const runFolder = folderNamed("scored");
  await recorder.open(file(runFolder, ""));
  const started = startedInvocation({ model: "model-a", reviewModel: "review-m", judgeModel: "judge-m", mode: "sequential", runMetrics: true, guardedRun: true, revision: "abc123", untrustedCode: IN_A_TEST_CONTAINER });
  const counts = { started: 6, completed: 6, errors: 0, blocks: 1, terminalBlocks: 0 };
  const finished = { ...started, prompts: ["/faff:faff-beep-boop"], installed: true, terminal: true, returnCode: Maybe.some(0), reservedRunId: Maybe.some("run-1"), stopHooks: Maybe.some(counts) };
  await recorder.save(file(runFolder, "invocation.json"), invocationDocument(finished));

  const read = parseInvocation("invocation.json", readFileSync(path.join(runFolder, "invocation.json"), "utf8"));
  assert.ok(read.isOk());
  assert.deepEqual([read.value.installed, read.value.terminal, read.value.returnCode.unwrapOr(-1), read.value.prompts], [true, true, 0, ["/faff:faff-beep-boop"]]);
  const guard = read.value.guard;
  assert.ok(guard.isSome());
  assert.equal(guard.value.reservedRunId.unwrapOr(""), "run-1");
  assert.deepEqual(guard.value.stopHooks.unwrapOr({ started: 0, completed: 0, errors: 0, blocks: 0, terminalBlocks: 0 }), counts);
  assert.equal(guard.value.stopHooks.andThen(stopHookFault).isNothing(), true);
});

test("the scorer reads every stage of the record: before the install, after a failed one, and an unguarded run has no guard", async () => {
  const runFolder = folderNamed("stages");
  await recorder.open(file(runFolder, ""));
  const started = startedInvocation({ model: "model-a", reviewModel: "review-m", judgeModel: "judge-m", mode: "parallel", runMetrics: false, guardedRun: false, revision: "abc123", untrustedCode: IN_A_TEST_CONTAINER });
  for (const record of [started, withError(started, "Plugin administration failed at install: no marketplace")]) {
    await recorder.save(file(runFolder, "invocation.json"), invocationDocument(record));
    const read = parseInvocation("invocation.json", readFileSync(path.join(runFolder, "invocation.json"), "utf8"));
    assert.ok(read.isOk());
    assert.deepEqual([read.value.installed, read.value.terminal, read.value.returnCode.isNothing(), read.value.prompts, read.value.guard.isNothing()], [false, false, true, [], true]);
  }
});
