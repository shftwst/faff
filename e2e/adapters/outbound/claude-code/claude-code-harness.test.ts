// The adapter against a small program that stands in for `claude`. Claude Code itself is never started.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { describeHarnessError } from "../../../application/ports/outbound/agent-harness.ts";
import { HOME_SETTINGS_ONLY, type LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import type { ObservedEntry } from "../../../domain/session/session-entry.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeProcessRunner } from "../node/node-process-runner.ts";
import { isRunning } from "../node/running-process.ts";
import { ClaudeCodeHarness } from "./claude-code-harness.ts";

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-harness-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

/** Puts a shell program named `claude` in a folder of its own and gives the PATH that finds it first. */
const standIn = (name: string, body: string): string => {
  const bin = mkdtempSync(path.join(scratch, `${name}-bin-`));
  writeFileSync(path.join(bin, "claude"), `#!/bin/sh\n${body}\n`);
  chmodSync(path.join(bin, "claude"), 0o755);
  return `${bin}:${process.env["PATH"] ?? ""}`;
};

let ticks = 0;
const harness = new ClaudeCodeHarness(new NodeProcessRunner(), { now: () => 1000 + (ticks += 1) });

const plan = (searchPath: string, more: Partial<LaunchPlan> = {}): LaunchPlan => ({
  prompt: "/faff:faff-beep-boop",
  model: "model-a",
  workingFolder: scratch,
  environment: new Map([["PATH", searchPath], ["MARK", "from the plan"]]),
  trackerServer: "qualification-tracker",
  trackerServerConfig: "/run/mcp.json",
  settingSources: HOME_SETTINGS_ONLY,
  keepTranscripts: false,
  guard: Maybe.nothing(),
  timeLimitMs: 20_000,
  ...more,
});

const keepAll = async (observed: ObservedEntry) => Result.ok<ObservedEntry, string>(observed);

test("a session's stream is read line by line: an unreadable line is kept, and so is a last line with no line end", async () => {
  const searchPath = standIn(
    "stream",
    [
      'read -r prompt; printf \'{"type":"assistant","message":{"id":"%s"}}\\n\' "$MARK $prompt $1 $(pwd)"',
      "echo 'Warning: not JSON'",
      "echo",
      'printf \'{"type":"result","subtype":"success"}\'',
    ].join("\n"),
  );
  const seen: number[] = [];
  const ended = await harness.launch(plan(searchPath), async (observed) => {
    seen.push(observed.line);
    return Result.ok<ObservedEntry, string>(observed);
  });
  assert.ok(ended.isOk());
  const { ending, entries, observerError } = ended.value;
  assert.deepEqual([ending, observerError.isNothing()], [{ kind: "exited", code: 0 }, true]);
  assert.deepEqual(entries.map((observed) => [observed.line, observed.entry.kind]), [[1, "response"], [2, "unreadable"], [4, "result"]]);
  const [first] = entries;
  assert.equal(first?.entry.kind === "response" ? first.entry.responseId.unwrapOr("") : "", `from the plan /faff:faff-beep-boop -p ${scratch}`);
  assert.deepEqual(seen, [1, 2, 4]);
  assert.equal(entries.every((observed, index) => index === 0 || observed.at > (entries[index - 1]?.at ?? 0)), true);
});

test("the observer is not called again after its first error, and the entries are all kept", async () => {
  const searchPath = standIn("observer", 'for id in a b c; do printf \'{"type":"assistant","message":{"id":"%s"}}\\n\' "$id"; done; exit 3');
  const seen: number[] = [];
  const ended = await harness.launch(plan(searchPath), async (observed) => {
    seen.push(observed.line);
    return observed.line === 2 ? Result.err("the timeline could not be written") : Result.ok(observed);
  });
  assert.ok(ended.isOk());
  assert.deepEqual([ended.value.ending, ended.value.entries.length, ended.value.observerError.unwrapOr(""), seen], [{ kind: "exited", code: 3 }, 3, "the timeline could not be written", [1, 2]]);
});

test("a session that outlasts its time limit is stopped, and what it had reported is kept", async () => {
  const searchPath = standIn("slow", 'printf \'{"type":"assistant","message":{"id":"early"}}\\n\'; exec sleep 30');
  const ended = await harness.launch(plan(searchPath, { timeLimitMs: 400 }), keepAll);
  assert.ok(ended.isOk());
  assert.deepEqual([ended.value.ending, ended.value.entries.map((observed) => observed.entry.kind)], [{ kind: "timed-out", afterMs: 400 }, ["response"]]);
});

test("a session whose program is not there is an error that says so", async () => {
  const ended = await harness.launch(plan(path.join(scratch, "no-such-folder")), keepAll);
  assert.equal(ended.match({ ok: () => "", err: describeHarnessError }), "the session could not be started (claude is not installed)");
});

test("a session whose working folder is not there says that, and not that the program is missing", async () => {
  const searchPath = standIn("nowhere", "exit 0");
  const ended = await harness.launch(plan(searchPath, { workingFolder: path.join(scratch, "no-such-folder") }), keepAll);
  assert.equal(ended.match({ ok: () => "", err: describeHarnessError }), `the session could not be started (claude could not start: its working folder ${path.join(scratch, "no-such-folder")} is not there)`);
});

test("at the time limit everything the session started is stopped with it, even a program that ignores SIGTERM", async () => {
  const pidFile = path.join(scratch, "tool.pid");
  // The session starts a tool in the background that ignores SIGTERM, as a server an agent started might.
  const searchPath = standIn("tree", `(trap '' TERM; echo $$ > "${pidFile}.part"; mv "${pidFile}.part" "${pidFile}"; while :; do sleep 1; done) &\nprintf '{"type":"assistant","message":{"id":"early"}}\\n'; wait`);
  const running = harness.launch(plan(searchPath, { timeLimitMs: 1500 }), keepAll);
  for (let tries = 0; tries < 100 && !existsSync(pidFile); tries += 1) await sleep(50);
  const tool = Number(readFileSync(pidFile, "utf8"));
  assert.equal(isRunning(tool), true);
  const ended = await running;
  assert.ok(ended.isOk());
  assert.deepEqual([ended.value.ending, ended.value.entries.length], [{ kind: "timed-out", afterMs: 1500 }, 1]);
  for (let tries = 0; tries < 40 && isRunning(tool); tries += 1) await sleep(50);
  assert.equal(isRunning(tool), false);
});

test("a tool the session left running is stopped once the session has ended, and the session's own ending is kept", async () => {
  const pidFile = path.join(scratch, "left.pid");
  const searchPath = standIn("left", `(echo $$ > "${pidFile}.part"; mv "${pidFile}.part" "${pidFile}"; exec sleep 60) > /dev/null 2>&1 &\nwhile [ ! -f "${pidFile}" ]; do sleep 0.05; done; exit 4`);
  const ended = await harness.launch(plan(searchPath), keepAll);
  assert.ok(ended.isOk());
  assert.deepEqual(ended.value.ending, { kind: "exited", code: 4 });
  const tool = Number(readFileSync(pidFile, "utf8"));
  for (let tries = 0; tries < 40 && isRunning(tool); tries += 1) await sleep(50);
  assert.equal(isRunning(tool), false);
});

test("the isolated home is a fresh folder the harness is pointed at, and closing it removes everything in it", async () => {
  const home = await harness.openHome();
  assert.ok(home.isOk());
  const { folder, environment } = home.value;
  assert.deepEqual([...environment], [["HOME", path.join(folder, "home")], ["CLAUDE_CONFIG_DIR", path.join(folder, "claude")]]);
  assert.equal(existsSync(path.join(folder, "home")), true);
  writeFileSync(path.join(folder, "home", "transcript.jsonl"), "private transcript");
  assert.equal((await harness.closeHome(home.value)).isOk(), true);
  assert.equal(existsSync(folder), false);
});

test("installing the plugin runs install and then list, and gives the enabled plugin's folder", async () => {
  const searchPath = standIn("install", 'if [ "$2" = install ]; then echo "{}"; else echo \'[{"id":"faff@faff","enabled":true,"installPath":"/scratch/plugin"}]\'; fi');
  const installed = await harness.installPlugin({ source: "/snapshot", workingFolder: scratch, environment: new Map([["PATH", searchPath]]) });
  assert.deepEqual(installed.unwrapOr(() => ({ installPath: "" })), { installPath: "/scratch/plugin" });
});

test("a plugin command that fails gives the end of what it printed, and the list is not asked for", async () => {
  const searchPath = standIn("refuse", `echo "$2" >> "${scratch}/refuse-calls"; echo "marketplace not found" >&2; exit 1`);
  const installed = await harness.installPlugin({ source: "/snapshot", workingFolder: scratch, environment: new Map([["PATH", searchPath]]) });
  assert.equal(installed.match({ ok: () => "", err: describeHarnessError }), "Plugin administration failed at install: marketplace not found\n");
  assert.equal(readFileSync(path.join(scratch, "refuse-calls"), "utf8"), "install\n");
});

test("Claude Code's own credential is the variable kept from other programs", () => {
  assert.deepEqual(harness.credentialVariables, ["CLAUDE_CODE_OAUTH_TOKEN"]);
  assert.deepEqual(harness.tools("qualification-tracker").trackerReads, ["mcp__qualification-tracker__get_issue", "mcp__qualification-tracker__list_comments", "mcp__qualification-tracker__list_issues"]);
});
