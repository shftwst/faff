// The driver here is a small local script. No agent harness and no model is started.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import type { InstalledRunRequest } from "../../../application/ports/outbound/installed-run-starter.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { CommandInstalledRunStarter, INSTALLED_RUN_DRIVER, type InstalledRunCommand, PYTHON_WAVE_DRIVER, driverNamed } from "./command-installed-run-starter.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";

// Writes what it was given, then the receipts named in RECEIPTS, into the artefacts folder.
const DRIVER = `
const fs = require("fs"), path = require("path");
const [mode, snapshot, model, artefacts] = process.argv.slice(1);
fs.mkdirSync(artefacts, { recursive: true });
console.log(["driver", mode, path.basename(snapshot), model, path.basename(process.cwd()), process.env.TMPDIR, ...process.argv.slice(5)].join(" "));
for (const name of (process.env.RECEIPTS ?? "").split(",").filter(Boolean)) fs.writeFileSync(path.join(artefacts, name), JSON.stringify({ name }));
process.exit(Number(process.env.DRIVER_EXIT ?? 0));
`;

const stubCommand = (needs: readonly string[]): InstalledRunCommand => ({
  program: process.execPath,
  args: ["-e", DRIVER, "{mode}", "{snapshot}", "{model}", "{artefacts}"],
  workingFolder: "{harness}",
  needs,
  overrideFlag: Maybe.some("--on-this-machine"),
});

const scratch = (t: TestContext, environment: Readonly<Record<string, string>> = {}): InstalledRunRequest => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-installed-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ["harness", "candidate", "bin"]) mkdirSync(path.join(folder, name));
  writeFileSync(path.join(folder, "bin", "pretend-agent"), "#!/bin/sh\n");
  chmodSync(path.join(folder, "bin", "pretend-agent"), 0o755);
  return {
    mode: "parallel",
    model: "model-a",
    snapshotFolder: path.join(folder, "candidate"),
    harnessFolder: path.join(folder, "harness"),
    artefactsFolder: path.join(folder, "cases/wave/artifacts"),
    environment: { PATH: path.join(folder, "bin"), TMPDIR: "/scratch/one", ...environment },
    timeoutMs: 10_000,
    runUntrustedCodeUnsandboxed: false,
  };
};

const starter = (needs: readonly string[] = []): CommandInstalledRunStarter => new CommandInstalledRunStarter(new NodeProcessRunner(), stubCommand(needs));

test("the command is started with the request's values in the harness folder, and its receipts come back as text", async (t) => {
  const request = scratch(t, { RECEIPTS: "invocation.json,workflow.json,responses.jsonl", DRIVER_EXIT: "4" });
  const finished = (await starter(["pretend-agent"]).start(request)).unwrapOr((error) => assert.fail(JSON.stringify(error)));
  assert.equal(finished.log, "driver parallel candidate model-a harness /scratch/one\n");
  assert.deepEqual(finished.receipts, {
    exitCode: 4,
    invocation: Maybe.some('{"name":"invocation.json"}'),
    workflow: Maybe.some('{"name":"workflow.json"}'),
    score: Maybe.nothing(),
    session: Maybe.nothing(),
    responses: Maybe.some('{"name":"responses.jsonl"}'),
  });
});

test("when a program the run needs is not on the PATH, nothing is started", async (t) => {
  const request = scratch(t);
  const ended = await starter(["pretend-agent", "faff-e2e-no-such-agent"]).start(request);
  assert.deepEqual(ended.match({ ok: () => ({}), err: (error) => error }), { kind: "program-unavailable", program: "faff-e2e-no-such-agent" });
  assert.equal((await starter().start(request)).isOk(), true);
});

test("a driver that runs past its time limit is driver-not-finished, with what it printed", async (t) => {
  const slow: InstalledRunCommand = { program: process.execPath, args: ["-e", "console.log('began'); setInterval(() => {}, 1000)"], workingFolder: "{harness}", needs: [], overrideFlag: Maybe.nothing() };
  const ended = await new CommandInstalledRunStarter(new NodeProcessRunner(), slow).start({ ...scratch(t), timeoutMs: 400 });
  assert.deepEqual(ended.match({ ok: () => ({}), err: (error) => (error.kind === "driver-not-finished" ? [error.cause.kind, error.log] : []) }), ["timed-out", "began\n"]);
});

test("a receipt that is there and cannot be read is an error, not a missing receipt", async (t) => {
  const request = scratch(t);
  mkdirSync(path.join(request.artefactsFolder, "score.json"), { recursive: true });
  const ended = await starter().start(request);
  assert.equal(ended.match({ ok: () => "", err: (error) => `${error.kind} ${error.kind === "receipts-unreadable" ? error.path : ""}` }), "receipts-unreadable score.json");
});

test("the default command is the driver in the harness snapshot, with the flags its command reads, and it needs the agent harness and jq", () => {
  assert.deepEqual(INSTALLED_RUN_DRIVER, {
    program: "node",
    args: ["{harness}/e2e/run.ts", "installed-run", "{mode}", "--snapshot", "{snapshot}", "--ref", "HEAD", "--model", "{model}", "--output", "{artefacts}"],
    workingFolder: "{harness}",
    needs: ["claude", "jq"],
    overrideFlag: Maybe.some("--run-untrusted-code-unsandboxed"),
  });
});

test("the driver is given its host flag only when the request carries the operator's word, and never from a variable", async (t) => {
  const log = async (request: InstalledRunRequest, command: CommandInstalledRunStarter = starter()): Promise<string> => (await command.start(request)).unwrapOr((error) => assert.fail(JSON.stringify(error))).log;
  assert.equal(await log({ ...scratch(t), runUntrustedCodeUnsandboxed: true }), "driver parallel candidate model-a harness /scratch/one --on-this-machine\n");
  assert.equal(await log(scratch(t, { FAFF_E2E_UNTRUSTED_CODE: "host" })), "driver parallel candidate model-a harness /scratch/one\n");
  const withoutFlag = new CommandInstalledRunStarter(new NodeProcessRunner(), { ...stubCommand([]), overrideFlag: Maybe.nothing() });
  assert.equal(await log({ ...scratch(t), runUntrustedCodeUnsandboxed: true }, withoutFlag), "driver parallel candidate model-a harness /scratch/one\n");
});

test("the Python driver in the harness snapshot can still be chosen", () => {
  assert.deepEqual(PYTHON_WAVE_DRIVER, {
    program: "python3",
    args: ["{harness}/test/beep-boop-e2e/waves.py", "{mode}", "--snapshot", "{snapshot}", "--ref", "HEAD", "--model", "{model}", "--output", "{artefacts}"],
    workingFolder: "{harness}",
    needs: ["claude"],
    overrideFlag: Maybe.nothing(),
  });
});

test("a driver is chosen by name, the default when none is named, and an unknown name is refused", () => {
  const chosen = (name: Maybe<string>): unknown => driverNamed(name).match<unknown>({ ok: (driver) => driver, err: (reason) => reason });
  assert.equal(chosen(Maybe.nothing()), INSTALLED_RUN_DRIVER);
  assert.equal(chosen(Maybe.some("typescript")), INSTALLED_RUN_DRIVER);
  assert.equal(chosen(Maybe.some("python")), PYTHON_WAVE_DRIVER);
  assert.equal(chosen(Maybe.some("ruby")), 'no installed-run driver is called "ruby"; choose one of typescript, python');
});
