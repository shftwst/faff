// The study's files, run files and arm sources on a real disk, in a scratch folder.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { ArmIdentity } from "../../../domain/decision-models/arm.ts";
import { newRunRecord, withAttemptStarted, withDecision } from "../../../domain/decision-models/run-record.ts";
import { decision, errorOf, valueOf } from "../../../domain/decision-models/testing/samples.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeArmSources } from "./node-arm-sources.ts";
import { ENDED_PROCESS, plantLock } from "../node/testing/planted-lock.ts";
import { NodeRunRecordStore, lockPathFor } from "./node-run-record-store.ts";
import { NodeStudyFiles } from "./node-study-files.ts";

const scratch = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-decision-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const ARM: ArmIdentity = { schema: 2, suite: "suite", provider: "external", model: "model-1", adapter: "adapter", adapterRevision: Maybe.nothing(), keyDigest: "key" };
const RECORD = withDecision(withAttemptStarted(newRunRecord(ARM), "p1"), "p1", decision("supported", { confidence: 0.9 }), 12);

test("a study is written into a new folder, with folders above it made as needed, and read back", async (t) => {
  const files = new NodeStudyFiles();
  const folder = path.join(scratch(t), "runs", "frozen");
  assert.equal(valueOf(await files.writeNewFolder(folder, [{ name: "packets.json", text: "{}\n" }, { name: "key.json", text: "[]\n" }])), folder);
  assert.deepEqual(readdirSync(folder).sort(), ["key.json", "packets.json"]);
  assert.equal(valueOf(await files.readText(path.join(folder, "packets.json"))), "{}\n");
  assert.equal(statSync(path.join(folder, "key.json")).mode & 0o777, 0o600);
});

test("a folder that exists is not written into, and a missing file is not-found", async (t) => {
  const files = new NodeStudyFiles();
  const folder = scratch(t);
  assert.deepEqual(errorOf(await files.writeNewFolder(folder, [{ name: "packets.json", text: "{}" }])), { kind: "folder-exists", path: folder });
  assert.deepEqual(readdirSync(folder), []);
  assert.deepEqual(errorOf(await files.readText(path.join(folder, "none.json"))), { kind: "file-not-found", path: path.join(folder, "none.json") });
  assert.equal(errorOf(await files.readText(folder)).kind, "file-unreadable");
});

test("a run file that is not there yet reads as nothing; once written it reads back, and the lock is gone afterwards", async (t) => {
  const runPath = path.join(scratch(t), "runs", "arm.json");
  const store = new NodeRunRecordStore();
  const seen = await store.holding(runPath, async (file) => {
    assert.ok(existsSync(lockPathFor(runPath)));
    assert.ok(readdirSync(lockPathFor(runPath)).every((owner) => owner.startsWith(`${process.pid}.`)));
    const before = valueOf(await file.read());
    valueOf(await file.write(RECORD));
    return [before, valueOf(await file.read())];
  });
  assert.deepEqual(valueOf(seen), [Maybe.nothing(), Maybe.some(RECORD)]);
  assert.deepEqual(readdirSync(path.dirname(runPath)), ["arm.json"]);
  assert.ok(readFileSync(runPath, "utf8").startsWith('{\n  "arm": {\n    "schema": 2,'));
  assert.equal(statSync(runPath).mode & 0o777, 0o600);
});

test("a run file held by a running process is refused at once and its session never starts", async (t) => {
  const runPath = path.join(scratch(t), "arm.json");
  const store = new NodeRunRecordStore();
  let entered = 0;
  const second = await store.holding(runPath, () =>
    store.holding(runPath, async () => {
      entered += 1;
    }),
  );
  assert.deepEqual(errorOf(valueOf(second)), { kind: "held-by-another-process", path: runPath });
  assert.equal(entered, 0);
  assert.equal(existsSync(lockPathFor(runPath)), false);
});

test("a lock left by a process that has ended is taken over", async (t) => {
  const runPath = path.join(scratch(t), "arm.json");
  plantLock(lockPathFor(runPath), ENDED_PROCESS);
  assert.equal(valueOf(await new NodeRunRecordStore().holding(runPath, async () => "held")), "held");
  assert.equal(existsSync(lockPathFor(runPath)), false);
});

test("the lock is let go when the session throws, and a run file that is not a run file is malformed", async (t) => {
  const runPath = path.join(scratch(t), "arm.json");
  const store = new NodeRunRecordStore();
  await assert.rejects(store.holding(runPath, async () => Promise.reject(new Error("a bug in the session"))));
  assert.equal(existsSync(lockPathFor(runPath)), false);
  writeFileSync(runPath, "{not json");
  assert.equal(errorOf(valueOf(await store.holding(runPath, (file) => file.read()))).kind, "run-file-malformed");
  writeFileSync(runPath, '{"arm": {}}');
  assert.equal(errorOf(valueOf(await store.holding(runPath, (file) => file.read()))).kind, "run-file-malformed");
});

const write = (folder: string, name: string, text: string): string => {
  const file = path.join(folder, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};

/** A line that imports from a module. It is put together here so that this test file itself names no such module. */
const importing = (specifier: string): string => `import { something } from ${JSON.stringify(specifier)};\n`;

const harnessTree = (root: string): void => {
  write(root, "application/use-cases/run-arm.ts", importing("../../domain/rule.ts") + importing("node:fs"));
  write(root, "domain/rule.ts", importing("../kernel/result.ts"));
  write(root, "kernel/result.ts", "export const ok = 1;\n");
  write(root, "adapters/jev.ts", importing("./post.ts"));
  write(root, "adapters/post.ts", "export const post = 1;\n");
  write(root, "adapters/other.ts", "export const other = 1;\n");
};

const sourcesIn = (root: string, searchPath: Maybe<string> = Maybe.nothing()): NodeArmSources =>
  new NodeArmSources(
    { root, shared: [path.join(root, "application/use-cases/run-arm.ts")], byProvider: { jev: [path.join(root, "adapters/jev.ts")], opus: [], "openrouter-decisions": [], external: [path.join(root, "adapters/other.ts")] } },
    searchPath,
  );

test("the harness's sources are the entry modules and all they import, named from the harness folder in name order", async (t) => {
  const root = scratch(t);
  harnessTree(root);
  const hashed = valueOf(await sourcesIn(root).harness("jev"));
  assert.deepEqual(hashed.map((source) => source.name), ["adapters/jev.ts", "adapters/post.ts", "application/use-cases/run-arm.ts", "domain/rule.ts", "kernel/result.ts"]);
  assert.deepEqual(valueOf(await sourcesIn(root).harness("external")).map((source) => source.name), ["adapters/other.ts", "application/use-cases/run-arm.ts", "domain/rule.ts", "kernel/result.ts"]);
});

test("a change in a module the provider's adapter imports changes that module's hash and no other", async (t) => {
  const root = scratch(t);
  harnessTree(root);
  const before = valueOf(await sourcesIn(root).harness("jev"));
  write(root, "adapters/post.ts", "export const post = 2;\n");
  const after = valueOf(await sourcesIn(root).harness("jev"));
  assert.deepEqual(after.filter((source, index) => source.sha256 !== before[index]?.sha256).map((source) => source.name), ["adapters/post.ts"]);
});

test("an entry module that cannot be read is an error that names it", async (t) => {
  const root = scratch(t);
  const error = errorOf(await sourcesIn(root).harness("jev"));
  assert.deepEqual([error.kind, error.path], ["source-unreadable", path.join(root, "application/use-cases/run-arm.ts")]);
});

test("an external command's sources are the program found on PATH, the files its arguments name, and the modules those import", async (t) => {
  const root = scratch(t);
  const program = write(root, "bin/adapter-runtime", "#!/bin/sh\n");
  chmodSync(program, 0o755);
  write(root, "other-bin/adapter-runtime", "#!/bin/sh\n# found later on PATH, so never run\n");
  const adapter = write(root, "adapters/chat.mjs", importing("./lib/providers.mjs") + importing("./helper"));
  const imported = write(root, "adapters/lib/providers.mjs", "export const parse = 1;\n");
  const helper = write(root, "adapters/helper.js", "module.exports = 1;\n");
  const data = write(root, "adapters/prompt.txt", `not a module: ${importing("./lib/never.mjs")}`);
  const sources = sourcesIn(root, Maybe.some([path.join(root, "bin"), path.join(root, "other-bin")].join(path.delimiter)));
  const argv = ["adapter-runtime", adapter, "--endpoint", "http://127.0.0.1:8080/v1", "--prompt", data, "relative/file.mjs"];
  const hashed = valueOf(await sources.command(argv));
  assert.deepEqual(hashed.map((source) => source.name), [program, adapter, data, imported, helper]);

  write(root, "adapters/lib/providers.mjs", "export const parse = 2;\n");
  const afterImportChanged = valueOf(await sources.command(argv));
  assert.deepEqual(afterImportChanged.filter((source, index) => source.sha256 !== hashed[index]?.sha256).map((source) => source.name), [imported]);

  write(root, "bin/adapter-runtime", "#!/bin/sh\n# upgraded\n");
  const afterProgramChanged = valueOf(await sources.command(argv));
  assert.notEqual(afterProgramChanged[0]?.sha256, afterImportChanged[0]?.sha256);
});

test("a program that is not on PATH adds nothing, and a file that is not runnable is not taken for the program", async (t) => {
  const root = scratch(t);
  write(root, "bin/adapter-runtime", "not executable\n");
  assert.deepEqual(valueOf(await sourcesIn(root, Maybe.some(path.join(root, "bin"))).command(["adapter-runtime"])), []);
  assert.deepEqual(valueOf(await sourcesIn(root, Maybe.some("")).command(["no-such-program", "--flag"])), []);
  assert.deepEqual(valueOf(await sourcesIn(root).command(["adapter-runtime"])), []);
});
