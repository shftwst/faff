import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { StateStoreError } from "../../../application/ports/outbound/state-store.ts";
import { parseDocument } from "../../../domain/evidence/json.ts";
import { anInteger } from "../../../domain/evidence/shapes.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeStateStore } from "./node-state-store.ts";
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

test("a lock left by a process that is no longer running is taken over", async (t) => {
  const { runFolder, file } = scratch(t);
  await store.create(file, { count: 0 });
  // No process has this id: it is above the largest a Linux or macOS kernel gives out.
  writeFileSync(path.join(runFolder, "counter.lock"), "2147483646");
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
