import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { StateStoreError } from "../../../application/ports/outbound/state-store.ts";
import { parseDocument } from "../../../domain/json/parse.ts";
import { anInteger } from "../../../domain/json/shapes.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeStateStore } from "./node-state-store.ts";
import { ENDED_PROCESS, plantLock } from "./testing/planted-lock.ts";
import type { StateFileFormat } from "./state-file-format.ts";

interface Counter {
  readonly count: number;
}

const COUNTER_FILE: StateFileFormat<Counter> = {
  parse: (source, text) => parseDocument(source, text).andThen((fields) => Result.struct({ count: fields.required("count", anInteger) })),
  render: (state) => JSON.stringify(state),
};

const scratch = (t: { after: (cleanup: () => void) => void }) => {
  const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-state-"));
  t.after(() => rmSync(runFolder, { recursive: true, force: true }));
  return { runFolder, file: { runFolder, path: "counter.json" }, onDisk: path.join(runFolder, "counter.json") };
};

const store = new NodeStateStore(COUNTER_FILE);
const kindOf = <T>(result: Result<T, StateStoreError>): string => result.match({ ok: () => "stored", err: (error) => error.kind });
const addOne = async (state: Counter) => ({ state: { count: state.count + 1 }, value: state.count + 1 });

test("a state is created once, and a second create is refused", async (t) => {
  const { file, onDisk } = scratch(t);
  assert.equal(kindOf(await store.create(file, { count: 0 })), "stored");
  assert.equal(readFileSync(onDisk, "utf8"), '{"count":0}');
  assert.equal(kindOf(await store.create(file, { count: 5 })), "state-exists");
});

test("an update stores the changed state and gives back the change's value", async (t) => {
  const { runFolder, file, onDisk } = scratch(t);
  await store.create(file, { count: 0 });
  assert.equal((await store.update(file, addOne)).unwrapOr(() => -1), 1);
  assert.equal(readFileSync(onDisk, "utf8"), '{"count":1}');
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
});

test("an update of a state that was never created, or that cannot be parsed, is an error and writes nothing", async (t) => {
  const { runFolder, file, onDisk } = scratch(t);
  assert.equal(kindOf(await store.update(file, addOne)), "state-missing");
  assert.equal(kindOf(await store.update({ runFolder: path.join(runFolder, "no-such-folder"), path: "counter.json" }, addOne)), "state-missing");
  assert.deepEqual(readdirSync(runFolder), []);
  writeFileSync(onDisk, '{"count":"many"}');
  const malformed = await store.update(file, addOne);
  assert.deepEqual(malformed.match({ ok: () => ({}), err: (error) => error }), { kind: "state-malformed", error: { kind: "wrong-type", source: "counter.json", field: "count", expected: "a whole number" } });
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
});

test("the lock is released when the change itself fails", async (t) => {
  const { runFolder, file } = scratch(t);
  await store.create(file, { count: 0 });
  await assert.rejects(store.update(file, async () => Promise.reject(new Error("a bug in the change"))));
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
  assert.equal((await store.update(file, addOne)).unwrapOr(() => -1), 1);
});

test("a state saved part-way through a change is on disk at once, and stays there when the change never finishes", async (t) => {
  const { runFolder, file, onDisk } = scratch(t);
  await store.create(file, { count: 0 });
  const seen: string[] = [];
  const interrupted = store.update(file, async (_state, save) => {
    assert.equal(kindOf(await save({ count: 7 })), "stored");
    seen.push(readFileSync(onDisk, "utf8"));
    return Promise.reject(new Error("stopped between the two steps"));
  });
  await assert.rejects(interrupted);
  assert.deepEqual([seen, readFileSync(onDisk, "utf8"), readdirSync(runFolder)], [['{"count":7}'], '{"count":7}', ["counter.json"]]);
});

test("a lock left by a process that is no longer running is taken over", async (t) => {
  const { runFolder, file } = scratch(t);
  await store.create(file, { count: 0 });
  plantLock(path.join(runFolder, "counter.lock"), ENDED_PROCESS);
  assert.equal((await store.update(file, addOne)).unwrapOr(() => -1), 1);
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
});

const WRITER = `
import { NodeStateStore } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "node-state-store.ts")).href)};
import { Result } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "../../../kernel/result.ts")).href)};
const [runFolder, times] = process.argv.slice(1);
const format = { parse: (_source, text) => Result.ok(JSON.parse(text)), render: (state) => JSON.stringify(state) };
const store = new NodeStateStore(format);
for (let done = 0; done < Number(times); done += 1) {
  const updated = await store.update({ runFolder, path: "counter.json" }, async (state) => {
    // Give up the processor between the read and the write, so the other writer gets its chance to interleave.
    await new Promise((resume) => setTimeout(resume, 1));
    return { state: { count: state.count + 1 }, value: state.count + 1 };
  });
  if (updated.isErr()) throw new Error(JSON.stringify(updated.error));
}
`;

const writer = (runFolder: string, times: number): Promise<number> =>
  new Promise((resolve) => spawn(process.execPath, ["--input-type=module", "-e", WRITER, runFolder, String(times)], { stdio: "inherit" }).on("close", (code) => resolve(code ?? -1)));

test("two programs writing at once lose no update and leave no lock behind", async (t) => {
  const { runFolder, file, onDisk } = scratch(t);
  await store.create(file, { count: 0 });
  assert.deepEqual(await Promise.all([writer(runFolder, 30), writer(runFolder, 30)]), [0, 0]);
  assert.equal(readFileSync(onDisk, "utf8"), '{"count":60}');
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
});

// One update for each line read, answered with "done", or "clash" when another writer was inside the change at the same time.
const CONTENDER = `
import { closeSync, openSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { NodeStateStore } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "node-state-store.ts")).href)};
import { Result } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "../../../kernel/result.ts")).href)};
const [runFolder] = process.argv.slice(1);
const inside = runFolder + "/inside";
const store = new NodeStateStore({ parse: (_source, text) => Result.ok(JSON.parse(text)), render: (state) => JSON.stringify(state) });
for await (const _line of createInterface({ input: process.stdin })) {
  const updated = await store.update({ runFolder, path: "counter.json" }, async (state) => {
    const alone = Result.attempt(() => closeSync(openSync(inside, "wx"))).isOk();
    await new Promise((resume) => setTimeout(resume, 1));
    if (alone) rmSync(inside);
    return { state: { count: state.count + 1 }, value: alone };
  });
  process.stdout.write((updated.isErr() ? JSON.stringify(updated.error) : updated.value ? "done" : "clash") + "\\n");
}
`;

test("programs that all find the same ended owner's lock take it over one at a time, round after round", async (t) => {
  const { runFolder, file, onDisk } = scratch(t);
  await store.create(file, { count: 0 });
  const CONTENDERS = 6;
  const ROUNDS = 60;
  const contenders = Array.from({ length: CONTENDERS }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", CONTENDER, runFolder], { stdio: ["pipe", "pipe", "inherit"] });
    return { child, answers: createInterface({ input: child.stdout })[Symbol.asyncIterator]() };
  });
  t.after(() => contenders.forEach(({ child }) => child.kill()));
  const answers: string[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    plantLock(path.join(runFolder, "counter.lock"), ENDED_PROCESS);
    for (const { child } of contenders) child.stdin.write("go\n");
    for (const { answers: lines } of contenders) answers.push(String((await lines.next()).value));
  }
  assert.deepEqual([...new Set(answers)], ["done"]);
  assert.equal(readFileSync(onDisk, "utf8"), `{"count":${CONTENDERS * ROUNDS}}`);
  assert.deepEqual(readdirSync(runFolder), ["counter.json"]);
});
