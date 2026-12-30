// The decision-model study run as programs: real adapters, real files in a scratch folder, and a
// stub model on 127.0.0.1. No real key is read and nothing leaves this machine.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { json, stubEndpoint } from "./adapters/outbound/decision-models/testing/stub-endpoint.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_TS = path.join(HERE, "run.ts");
const CHAT_ADAPTER_TS = path.join(HERE, "chat-adapter.ts");
const DATA = path.resolve(HERE, "..", "verification", "decision-models");

// Only what a child needs to start, and a stub key: the operator's own keys are not passed on.
const ENVIRONMENT = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", TMPDIR: tmpdir(), DECISION_CHAT_API_KEY: "stub-key-chat" };

interface Ended {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a program without blocking this process, so the stub model here can answer it. */
const node = (...args: readonly string[]): Promise<Ended> =>
  new Promise((resolve) => {
    execFile(process.execPath, [...args], { env: ENVIRONMENT, encoding: "utf8" }, (error, stdout, stderr) => resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : -1, stdout, stderr }));
  });

const decisionModels = (...args: readonly string[]): Promise<Ended> => node(RUN_TS, "decision-models", ...args);

const scratch = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-study-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const sha256 = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

// What `python3 -B suite.py prepare controls.json history-cases.json --out <folder>` wrote with the
// default seed on 2026-12-30 (CPython 3.11.2), byte for byte. Existing studies name these packets,
// so a change here is a change to every stored comparison.
const PYTHON_PACKETS_SHA256 = "d703868bd3044867153875c56d052d1be1127c875876d3f8bc8da52c958ed5a3";
const PYTHON_KEY_SHA256 = "2fbb414a90933647af5658ad8ffdd5240b261e49fbb459f5e6fbaf0986c9b821";

const CONTROLS = path.join(DATA, "controls.json");
const HISTORY_CASES = path.join(DATA, "history-cases.json");

/** Prepares a study from the 18 control cases, which is enough to collect and compare arms. */
const prepareControls = async (folder: string): Promise<string> => {
  const frozen = path.join(folder, "frozen");
  const ended = await decisionModels("prepare", CONTROLS, "--out", frozen);
  assert.deepEqual([ended.status, ended.stdout, ended.stderr], [0, '{\n  "cases": 18\n}\n', ""]);
  return frozen;
};

test("prepare writes the same bytes the Python harness wrote for the bundled cases and the default seed", async (t) => {
  const frozen = path.join(scratch(t), "frozen");
  const ended = await decisionModels("prepare", CONTROLS, HISTORY_CASES, "--out", frozen);
  assert.deepEqual([ended.status, ended.stdout, ended.stderr], [0, '{\n  "cases": 51\n}\n', ""]);
  assert.equal(sha256(path.join(frozen, "packets.json")), PYTHON_PACKETS_SHA256);
  assert.equal(sha256(path.join(frozen, "key.json")), PYTHON_KEY_SHA256);
  // The split the study's README states: 14 calibration cases and 37 held out.
  const splits = Object.values<{ split: string }>(readJson(path.join(frozen, "key.json")).keys).map((row) => row.split);
  assert.deepEqual([splits.filter((split) => split === "calibration").length, splits.filter((split) => split === "holdout").length], [14, 37]);
  const again = await decisionModels("prepare", CONTROLS, "--out", frozen);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /^decision-models: .*frozen already exists/);
});

test("two arms are collected through the chat adapter from a stub model, resumed without asking again, and compared", async (t) => {
  const folder = scratch(t);
  const frozen = await prepareControls(folder);
  const model = await stubEndpoint((request) => {
    const asked = JSON.parse(request.body);
    return json({ model: asked.model, choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ label: asked.model === "always-clears" ? "supported" : "insufficient" }) } }], usage: { prompt_tokens: 9, completion_tokens: 4 } });
  });
  t.after(() => model.close());
  const command = JSON.stringify([process.execPath, CHAT_ADAPTER_TS, "--endpoint", `${model.origin}/v1/chat/completions`]);
  const collect = (name: string) => decisionModels("run", "--packets", path.join(frozen, "packets.json"), "--out", path.join(folder, `${name}.json`), "--provider", "external", "--model", name, "--command", command);

  const first = await collect("always-clears");
  assert.deepEqual([first.status, JSON.parse(first.stdout || "{}"), first.stderr], [0, { completed: 18, attempts: 18 }, ""]);
  assert.equal(model.received().length, 18);
  assert.ok(model.received().every((request) => request.method === "POST" && request.path === "/v1/chat/completions" && request.headers.authorization === "Bearer stub-key-chat"));
  const key = readJson(path.join(frozen, "key.json"));
  const answerKeyWords = Object.values<{ id: string; basis: string }>(key.keys).flatMap((row) => [row.id, row.basis]);
  assert.ok(model.received().every((request) => answerKeyWords.every((word) => !request.body.includes(JSON.stringify(word).slice(1, -1)))));

  const before = readFileSync(path.join(folder, "always-clears.json"));
  const resumed = await collect("always-clears");
  assert.deepEqual([resumed.status, JSON.parse(resumed.stdout || "{}")], [0, { completed: 18, attempts: 18 }]);
  assert.equal(model.received().length, 18);
  assert.deepEqual(readFileSync(path.join(folder, "always-clears.json")), before);

  assert.equal((await collect("always-abstains")).status, 0);
  const compared = await decisionModels("compare", "--key", path.join(frozen, "key.json"), "--a", path.join(folder, "always-clears.json"), "--b", path.join(folder, "always-abstains.json"), "--split", "holdout");
  assert.equal(compared.status, 0, compared.stderr);
  const holdout = JSON.parse(compared.stdout).splits.holdout;
  // Six groups of three: two groups calibrate, four are held out.
  assert.equal(holdout.panels.all.a.cases, 12);
  assert.equal(holdout.panels.all.a.false_clear_rate_among_unproved, 1);
  assert.equal(holdout.panels.all.b.error_rate_among_clearances, null);
  assert.equal(holdout.panels.all.b.false_clearances, 0);
  assert.deepEqual(Object.keys(holdout.panels), ["all", "corpus:controls"]);
  assert.equal(holdout.usage_a.totals_on_success.prompt_tokens, 12 * 9);
  assert.equal(holdout.simulated_a_then_b.fallback_required, 12);
});

test("a failing adapter program stops the arm, and its last words are in the run file and on standard error", async (t) => {
  const folder = scratch(t);
  const frozen = await prepareControls(folder);
  const adapter = path.join(folder, "failing.mjs");
  writeFileSync(adapter, 'console.error("provider said: quota exceeded"); process.exit(3);\n');
  const out = path.join(folder, "arm.json");
  const collect = (...more: readonly string[]) => decisionModels("run", "--packets", path.join(frozen, "packets.json"), "--out", out, "--provider", "external", "--model", "m", "--command", JSON.stringify([process.execPath, adapter]), ...more);
  const ended = await collect();
  assert.equal(ended.status, 1);
  assert.match(ended.stderr, /^decision-models: adapter failed on [0-9a-f]{12} \(.* ended with exit code 3; standard error ended: provider said: quota exceeded\); inspect adapter configuration before retrying\n$/);
  const record = readJson(out);
  assert.deepEqual(record.results, {});
  assert.equal(record.attempts.length, 1);
  assert.equal(record.attempts[0].status, "failed");
  assert.match(record.attempts[0].error, /ended with exit code 3; standard error ended: provider said: quota exceeded$/);

  const again = await collect();
  assert.equal(again.status, 1);
  assert.match(again.stderr, /use --retry-failed to authorize a retry/);
  assert.equal(readJson(out).attempts.length, 1);
  assert.equal((await collect("--retry-failed")).status, 1);
  assert.equal(readJson(out).attempts.length, 2);
});

test("a change to a file the adapter program imports makes a new arm, so the old run file is not resumed", async (t) => {
  const folder = scratch(t);
  const frozen = await prepareControls(folder);
  const adapter = path.join(folder, "adapter.mjs");
  const imported = path.join(folder, "label.mjs");
  writeFileSync(adapter, 'import { readFileSync } from "node:fs";\nimport { label } from "./label.mjs";\nconst request = JSON.parse(readFileSync(0, "utf8"));\nconsole.log(JSON.stringify({ model: request.model, label }));\n');
  writeFileSync(imported, 'export const label = "insufficient";\n');
  const collect = () => decisionModels("run", "--packets", path.join(frozen, "packets.json"), "--out", path.join(folder, "arm.json"), "--provider", "external", "--model", "m", "--command", JSON.stringify([process.execPath, adapter]));
  assert.equal((await collect()).status, 0);
  assert.equal((await collect()).status, 0);
  writeFileSync(imported, 'export const label = "supported";\n');
  const changed = await collect();
  assert.equal(changed.status, 1);
  assert.match(changed.stderr, /what the arm runs has changed since it began/);
});

test("a run file started by the Python harness is refused with the reason, and can still be compared", async (t) => {
  const folder = scratch(t);
  const frozen = await prepareControls(folder);
  const adapter = path.join(folder, "adapter.mjs");
  writeFileSync(adapter, 'import { readFileSync } from "node:fs";\nconst request = JSON.parse(readFileSync(0, "utf8"));\nconsole.log(JSON.stringify({ model: request.model, label: "insufficient" }));\n');
  const out = path.join(folder, "arm.json");
  const collect = () => decisionModels("run", "--packets", path.join(frozen, "packets.json"), "--out", out, "--provider", "external", "--model", "m", "--command", JSON.stringify([process.execPath, adapter]));
  assert.equal((await collect()).status, 0);
  // The same run as the Python harness would have left it: arm schema 1, and its own digest of what it ran.
  const record = readJson(out);
  const python = { ...record, arm: { ...record.arm, schema: 1, adapter: "e555dae50ec4c703c7ebeb6e11d5cd9002740538296adca05c27392696c37c8e" } };
  writeFileSync(out, `${JSON.stringify(python, null, 2)}\n`);
  const resumed = await collect();
  assert.equal(resumed.status, 1);
  assert.match(resumed.stderr, /the run file was started by another version of the harness \(arm schema 1; this harness writes 2\)\. An arm's identity includes the source of the harness that ran it/);
  assert.deepEqual(readJson(out), python);
  const compared = await decisionModels("compare", "--key", path.join(frozen, "key.json"), "--a", out, "--b", out);
  assert.equal(compared.status, 0, compared.stderr);
  assert.equal(JSON.parse(compared.stdout).a.schema, 1);
});

test("the chat adapter refuses a wrong command line without waiting for input", async () => {
  const ended = await node(CHAT_ADAPTER_TS);
  assert.deepEqual([ended.status, ended.stdout, ended.stderr], [2, "", "chat-adapter: error: the following arguments are required: --endpoint\n"]);
});

test("an unknown subcommand prints the usage and exits 2", async () => {
  const ended = await decisionModels("grade");
  assert.equal(ended.status, 2);
  assert.match(ended.stderr, /^usage: decision-models \{prepare,run,compare,verify-history\}/);
});
