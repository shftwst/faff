import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import type { Command } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";

const runner = new NodeProcessRunner();
const node = (script: string, more: Partial<Command> = {}): Command => ({
  program: process.execPath,
  args: ["-e", script],
  cwd: Maybe.nothing(),
  env: Maybe.nothing(),
  stdin: Maybe.nothing(),
  timeoutMs: 10_000,
  ...more,
});

test("a program that runs to its end gives its exit code and both streams, whatever the code", async () => {
  const ran = await runner.run(node("console.log('out'); console.error('err'); process.exit(3)"));
  assert.deepEqual(ran.match({ ok: (exit) => exit, err: () => ({}) }), { code: 3, stdout: "out\n", stderr: "err\n" });
});

test("the working folder, the environment and standard input are the ones asked for", async () => {
  const script = "process.stdin.on('data', (d) => console.log(process.cwd(), process.env.ONLY, Object.keys(process.env).includes('HOME'), String(d)))";
  const ran = await runner.run(node(script, { cwd: Maybe.some(tmpdir()), env: Maybe.some({ ONLY: "this" }), stdin: Maybe.some("typed") }));
  const [cwd, only, hasHome, typed] = ran.match({ ok: (exit) => exit.stdout.trim().split(" "), err: () => [] });
  assert.deepEqual([only, hasHome, typed], ["this", "false", "typed"]);
  assert.ok(cwd !== undefined && tmpdir().endsWith(cwd.split("/").at(-1) ?? "?"));
});

test("a program that is not installed is program-not-found", async () => {
  const ran = await runner.run({ ...node(""), program: "faff-e2e-no-such-program" });
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "program-not-found", program: "faff-e2e-no-such-program" });
});

test("a program that runs past its time is stopped, and what it had printed comes back", async () => {
  const ran = await runner.run(node("console.log('started'); setInterval(() => {}, 1000)", { timeoutMs: 400 }));
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "timed-out", program: process.execPath, afterMs: 400, stdout: "started\n", stderr: "" });
});

test("a program ended by a signal is killed, with the signal's name", async () => {
  const ran = await runner.run(node("process.kill(process.pid, 'SIGTERM'); setInterval(() => {}, 1000)"));
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "killed", program: process.execPath, signal: "SIGTERM" });
});

test("a command Node refuses to start, such as one with a NUL in an argument, is could-not-start and not an exception", async () => {
  const ran = await runner.run(node("", { args: ["-e", "0", "an argument with a \0 in it"] }));
  assert.deepEqual(ran.match({ ok: () => "started", err: (error) => error.kind }), "could-not-start");
});

test("a working folder that is not there is its own error, and is not mistaken for a missing program", async () => {
  const ran = await runner.run(node("0", { cwd: Maybe.some("/faff-e2e/no-such-folder") }));
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "working-folder-missing", program: process.execPath, folder: "/faff-e2e/no-such-folder" });
  const both = await runner.run({ ...node("0", { cwd: Maybe.some("/faff-e2e/no-such-folder") }), program: "faff-e2e-no-such-program" });
  assert.equal(both.match({ ok: () => "", err: (error) => error.kind }), "working-folder-missing");
});
