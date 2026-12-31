// The shared supervision against real child processes: the output limit, the group that ends with
// its leader, and the group that ends when this program is told to stop.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Command } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { runCollected } from "./collected-run.ts";
import { isRunning } from "./running-process.ts";
import type { Supervision } from "./supervise-child.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-supervise-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const node = (script: string, timeoutMs = 10_000): Command => ({ program: process.execPath, args: ["-e", script], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs });
const OWN_GROUP: Supervision = { group: "own", graceMs: 0, interrupted: Maybe.nothing(), reapGroup: true };

/** A script that starts a child which writes its process id to `pidFile` and waits, then does `then`. */
const withGrandchild = (pidFile: string, then: string): string => {
  const grandchild = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
  return `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); ${then}`;
};
const waitFor = async (file: string): Promise<number> => {
  for (let tries = 0; tries < 100 && !existsSync(file); tries += 1) await sleep(50);
  return Number(readFileSync(file, "utf8"));
};
const gone = async (processId: number): Promise<boolean> => {
  for (let tries = 0; tries < 40 && isRunning(processId); tries += 1) await sleep(50);
  return !isRunning(processId);
};

test("a program that writes more than the limit is stopped, and the error carries the limit and what was kept", async () => {
  const ran = await runCollected(node("setInterval(() => process.stdout.write('x'.repeat(65536)), 1)"), OWN_GROUP, Maybe.some(100_000));
  const error = ran.match({ ok: () => assert.fail("it ran to its end"), err: (failed) => failed });
  assert.equal(error.kind, "output-too-large");
  assert.deepEqual(error.kind === "output-too-large" ? [error.stream, error.limitBytes, error.stdout.length, error.stderr] : [], ["stdout", 100_000, 100_000, ""]);
});

test("the limit holds for standard error as well, and output under the limit is untouched", async () => {
  const flooded = await runCollected(node("setInterval(() => process.stderr.write('e'.repeat(65536)), 1)"), OWN_GROUP, Maybe.some(1000));
  assert.equal(flooded.match({ ok: () => "", err: (error) => (error.kind === "output-too-large" ? error.stream : error.kind) }), "stderr");
  const small = await runCollected(node("console.log('fits')"), OWN_GROUP, Maybe.some(1000));
  assert.deepEqual(small.match({ ok: (exit) => exit, err: () => ({}) }), { code: 0, stdout: "fits\n", stderr: "" });
});

test("at the time limit a grandchild is gone too", async () => {
  const pidFile = path.join(scratch, "timed-out.pid");
  const running = runCollected(node(withGrandchild(pidFile, "setInterval(() => {}, 1000)"), 1500), OWN_GROUP);
  const grandchild = await waitFor(pidFile);
  assert.equal(isRunning(grandchild), true);
  assert.equal((await running).match({ ok: () => "", err: (error) => error.kind }), "timed-out");
  assert.equal(await gone(grandchild), true);
});

test("a grandchild left running when the leader ends is killed, so nothing outlives the run", async () => {
  const pidFile = path.join(scratch, "left.pid");
  const ran = await runCollected(node(withGrandchild(pidFile, `const wait = () => require('fs').existsSync(${JSON.stringify(pidFile)}) ? process.exit(0) : setTimeout(wait, 20); wait()`)), OWN_GROUP);
  assert.equal(ran.match({ ok: (exit) => exit.code, err: () => -1 }), 0);
  assert.equal(await gone(await waitFor(pidFile)), true);
});

test("a program in this program's group is stopped alone: the difference between the two runners", async () => {
  const pidFile = path.join(scratch, "shared.pid");
  const running = runCollected(node(withGrandchild(pidFile, "setInterval(() => {}, 1000)"), 1500), { group: "shared", graceMs: 0, interrupted: Maybe.nothing(), reapGroup: false });
  const grandchild = await waitFor(pidFile);
  assert.equal((await running).match({ ok: () => "", err: (error) => error.kind }), "timed-out");
  await sleep(200);
  assert.equal(isRunning(grandchild), true);
  process.kill(grandchild, "SIGKILL");
});

test("when the harness itself is told to stop, the group it started is ended and the harness ends by the same signal", async () => {
  const pidFile = path.join(scratch, "interrupted.pid");
  const harness = path.join(scratch, "harness.ts");
  writeFileSync(
    harness,
    `import { runCollected } from ${JSON.stringify(path.join(HERE, "collected-run.ts"))};
import { Maybe } from ${JSON.stringify(path.join(HERE, "../../../kernel/maybe.ts"))};
const script = ${JSON.stringify(withGrandchild(pidFile, "setInterval(() => {}, 1000)"))};
await runCollected({ program: process.execPath, args: ["-e", script], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: 60000 }, { group: "own", graceMs: 0, interrupted: Maybe.nothing(), reapGroup: true });
`,
  );
  const started = spawn(process.execPath, [harness], { stdio: "ignore" });
  const ended = new Promise<string>((resolve) => started.on("exit", (code, signal) => resolve(signal ?? `exit ${code}`)));
  const grandchild = await waitFor(pidFile);
  started.kill("SIGTERM");
  assert.equal(await ended, "SIGTERM");
  assert.equal(await gone(grandchild), true);
});
