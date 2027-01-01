// The two faults, armed on a real program: a small script that writes as faff does (a temporary
// file renamed into place, then two appends), and a stand-in forge.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { ArmedFault } from "../../../application/ports/outbound/step-faults.ts";
import type { Injection } from "../../../domain/journey/journey.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { NodeStepFaults } from "./node-step-faults.ts";

const WRITER = `
const fs = require("node:fs");
const path = require("node:path");
const dir = process.argv[2];
const tmp = path.join(dir, "run-ledger.json.tmp");
fs.writeFileSync(tmp, '{"outcome":"shipped"}');
fs.renameSync(tmp, path.join(dir, "run-ledger.json"));
fs.appendFileSync(path.join(dir, "events.jsonl"), '{"type":"ledger-write"}\\n');
fs.appendFileSync(path.join(dir, "events.jsonl"), '{"type":"issue-outcome"}\\n');
const fd = fs.openSync(path.join(dir, "summary.md"), "w");
fs.writeSync(fd, "done\\n");
fs.closeSync(fd);
process.on("exit", () => fs.writeFileSync(path.join(dir, "exit-handler-ran"), "yes"));
`;

const scratch = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-faults-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const arm = async (folder: string, injection: Injection, forge = "/no/forge"): Promise<ArmedFault> =>
  (await new NodeStepFaults().arm({ folder, step: "step-1", injection, forge })).unwrapOr((error) => assert.fail(JSON.stringify(error)));

const runWriter = async (folder: string, armed: Maybe<ArmedFault>) => {
  const script = path.join(folder, "writer.cjs");
  writeFileSync(script, WRITER);
  const out = path.join(folder, "out");
  mkdirSync(out, { recursive: true });
  const env = { PATH: process.env["PATH"] ?? "", ...Object.fromEntries(armed.map((fault) => [...fault.environment]).unwrapOr([])) };
  const ended = await new NodeProcessRunner().run({ program: process.execPath, args: [script, out], cwd: Maybe.some(folder), env: Maybe.some(env), stdin: Maybe.nothing(), timeoutMs: 20_000 });
  const has = (name: string): boolean => existsSync(path.join(out, name));
  const events = has("events.jsonl") ? readFileSync(path.join(out, "events.jsonl"), "utf8").trim().split("\n").length : 0;
  return { ended, has, events };
};

const stopAt = (pathEndsWith: string, occurrence: number, when: "before" | "after"): Injection => ({ kind: "stop-at-write", pathEndsWith, occurrence, when });

test("with no fault armed the writer runs to its end", async (t) => {
  const folder = scratch(t);
  const { ended, has, events } = await runWriter(folder, Maybe.nothing());
  assert.equal(ended.isOk(), true);
  assert.deepEqual([has("run-ledger.json"), events, has("summary.md"), has("exit-handler-ran")], [true, 2, true, true]);
});

test("a stop after the ledger's rename leaves the ledger and no event, kills with SIGKILL, and runs no exit handler", async (t) => {
  const folder = scratch(t);
  const armed = await arm(folder, stopAt("run-ledger.json", 1, "after"));

  const { ended, has, events } = await runWriter(folder, Maybe.some(armed));

  assert.deepEqual(ended.isErr() && ended.error, { kind: "killed", program: process.execPath, signal: "SIGKILL" });
  assert.deepEqual([has("run-ledger.json"), events, has("summary.md"), has("exit-handler-ran")], [true, 0, false, false]);
  assert.deepEqual((await new NodeStepFaults().reached(armed)).unwrapOr(() => false), true);
  assert.equal(JSON.parse(readFileSync(armed.marker, "utf8")).path, path.join(folder, "out", "run-ledger.json"));
});

test("a stop before the ledger's rename leaves the temporary file and no ledger", async (t) => {
  const folder = scratch(t);
  const { has } = await runWriter(folder, Maybe.some(await arm(folder, stopAt("run-ledger.json", 1, "before"))));
  assert.deepEqual([has("run-ledger.json.tmp"), has("run-ledger.json")], [true, false]);
});

test("an append is counted once, so a stop before the second append leaves exactly the first", async (t) => {
  const folder = scratch(t);
  const { ended, events, has } = await runWriter(folder, Maybe.some(await arm(folder, stopAt("events.jsonl", 2, "before"))));
  assert.equal(ended.isErr(), true);
  assert.deepEqual([has("run-ledger.json"), events], [true, 1]);
});

test("a file opened for writing counts when it is closed", async (t) => {
  const folder = scratch(t);
  const { ended, events, has } = await runWriter(folder, Maybe.some(await arm(folder, stopAt("summary.md", 1, "after"))));
  assert.equal(ended.isErr(), true);
  assert.deepEqual([events, has("summary.md"), has("exit-handler-ran")], [2, true, false]);
  assert.equal(readFileSync(path.join(folder, "out", "summary.md"), "utf8"), "done\n");
});

test("a fault at a write the program never makes is not reached, and the program runs to its end", async (t) => {
  const folder = scratch(t);
  const armed = await arm(folder, stopAt("merge-record.json", 1, "after"));

  const { ended, events } = await runWriter(folder, Maybe.some(armed));

  assert.equal(ended.isOk(), true);
  assert.equal(events, 2);
  assert.deepEqual((await new NodeStepFaults().reached(armed)).unwrapOr(() => true), false);
});

test("a refusing forge refuses the calls that start with the words named, in the words given, and hands the others on", async (t) => {
  const folder = scratch(t);
  const forge = path.join(folder, "real-gh");
  writeFileSync(forge, '#!/bin/sh\necho "the forge was asked: $*"\n');
  chmodSync(forge, 0o755);
  const armed = await arm(folder, { kind: "forge-refuses", commandStartsWith: ["pr", "create"], message: "HTTP 503: Service Unavailable" }, forge);
  const gh = (...args: readonly string[]) =>
    new NodeProcessRunner().run({ program: "gh", args, cwd: Maybe.some(folder), env: Maybe.some({ PATH: `${armed.pathFront.unwrapOr("")}:${process.env["PATH"] ?? ""}` }), stdin: Maybe.nothing(), timeoutMs: 20_000 });

  const listed = await gh("pr", "list", "--head", "feature");
  assert.deepEqual(listed.isOk() && listed.value, { code: 0, stdout: "the forge was asked: pr list --head feature\n", stderr: "" });
  assert.deepEqual((await new NodeStepFaults().reached(armed)).unwrapOr(() => true), false);

  const created = await gh("pr", "create", "--title", "a title");
  assert.deepEqual(created.isOk() && created.value, { code: 1, stdout: "", stderr: "HTTP 503: Service Unavailable\n" });
  assert.deepEqual((await new NodeStepFaults().reached(armed)).unwrapOr(() => false), true);
  assert.equal(readFileSync(armed.marker, "utf8"), "pr create --title a title\n");
});
