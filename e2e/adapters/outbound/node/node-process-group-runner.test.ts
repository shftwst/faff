import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Command } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeProcessGroupRunner } from "./node-process-group-runner.ts";

const node = (script: string, timeoutMs = 10_000): Command => ({ program: process.execPath, args: ["-e", script], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs });
const never = new AbortController().signal;

/** A script that starts a child which ignores SIGTERM and would write `marker` after `afterMs`, then waits. */
const stubbornChild = (marker: string, afterMs: number): string => {
  const child = `process.on('SIGTERM',()=>{});setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(marker)},''),${afterMs})`;
  return `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});console.log('started');setTimeout(()=>{},10000)`;
};

test("a program that runs to its end gives its exit code and both streams", async () => {
  const ran = await new NodeProcessGroupRunner(never).run(node("console.log('out'); console.error('err'); process.exit(3)"));
  assert.deepEqual(ran.match({ ok: (exit) => exit, err: () => ({}) }), { code: 3, stdout: "out\n", stderr: "err\n" });
});

test("a program that is not installed is program-not-found", async () => {
  const ran = await new NodeProcessGroupRunner(never).run({ ...node(""), program: "faff-e2e-no-such-program" });
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "program-not-found", program: "faff-e2e-no-such-program" });
});

test("past its time limit the whole group is stopped, even a child that ignores SIGTERM, and the output so far comes back", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-group-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const marker = path.join(folder, "escaped");
  const ran = await new NodeProcessGroupRunner(never).run(node(stubbornChild(marker, 900), 300));
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "timed-out", program: process.execPath, afterMs: 300, stdout: "started\n", stderr: "" });
  await sleep(1000);
  assert.equal(existsSync(marker), false);
});

test("an interruption stops what is running, and nothing more is started after it", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-group-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const marker = path.join(folder, "escaped");
  const interruption = new AbortController();
  const runner = new NodeProcessGroupRunner(interruption.signal);
  const running = runner.run(node(stubbornChild(marker, 900)));
  await sleep(300);
  interruption.abort();
  const killed = { kind: "killed", program: process.execPath, signal: "the operator's interruption" };
  assert.deepEqual((await running).match({ ok: () => ({}), err: (error) => error }), killed);
  assert.deepEqual((await runner.run(node("console.log('never')"))).match({ ok: () => ({}), err: (error) => error }), killed);
  await sleep(1000);
  assert.equal(existsSync(marker), false);
});

test("a command Node refuses to start, such as one with a NUL in an argument, is could-not-start and not an exception", async () => {
  const ran = await new NodeProcessGroupRunner(new AbortController().signal).run({ ...node("0"), args: ["-e", "0", "an argument with a \0 in it"] });
  assert.deepEqual(ran.match({ ok: () => "started", err: (error) => error.kind }), "could-not-start");
});

test("a working folder that is not there is its own error", async () => {
  const ran = await new NodeProcessGroupRunner(never).run({ ...node("0"), cwd: Maybe.some("/faff-e2e/no-such-folder") });
  assert.deepEqual(ran.match({ ok: () => ({}), err: (error) => error }), { kind: "working-folder-missing", program: process.execPath, folder: "/faff-e2e/no-such-folder" });
});

test("standard input reaches the program, as it does through the other runner", async () => {
  const ran = await new NodeProcessGroupRunner(never).run({ ...node("process.stdin.on('data', (d) => console.log(String(d)))"), stdin: Maybe.some("typed") });
  assert.equal(ran.match({ ok: (exit) => exit.stdout, err: (error) => error.kind }), "typed\n");
});
