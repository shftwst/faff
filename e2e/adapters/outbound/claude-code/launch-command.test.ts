import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_SETTINGS_ONLY, type LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import { stopChecks } from "../../../domain/installed-run/run-guard.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { claudeCodeArguments, claudeCodeLaunch } from "./launch-command.ts";

const PLAN: LaunchPlan = {
  prompt: "/faff:faff-beep-boop",
  model: "model-a",
  workingFolder: "/run/repo",
  environment: new Map([["PATH", "/run/bin"], ["HOME", "/scratch/home"]]),
  trackerServer: "qualification-tracker",
  trackerServerConfig: "/run/mcp.json",
  settingSources: HOME_SETTINGS_ONLY,
  keepTranscripts: false,
  guard: Maybe.nothing(),
  timeLimitMs: 7_200_000,
};

/** Splits a POSIX shell command line into words, as a shell would before running it. */
const shellWords = (line: string): readonly string[] => {
  const words: string[] = [];
  let word: string | undefined;
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index] ?? "";
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
      else word = (word ?? "") + character;
    } else if (character === "'" || character === '"') {
      quote = character;
      word ??= "";
    } else if (/\s/.test(character)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      word = (word ?? "") + character;
    }
  }
  return word === undefined ? words : [...words, word];
};

test("an unguarded session is launched with the flags of the reference driver, the prompt on standard input, and the plan's folder and environment", () => {
  const command = claudeCodeLaunch(PLAN);
  assert.equal(command.program, "claude");
  assert.deepEqual(command.args, [
    "-p", "--model", "model-a", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
    "--allowedTools", "Read,Write,Edit,Glob,Grep,Bash,Agent,Skill,TaskCreate,TaskUpdate,TaskList,TaskGet,mcp__qualification-tracker__*",
    "--strict-mcp-config", "--mcp-config", "/run/mcp.json", "--setting-sources", "user", "--no-session-persistence",
  ]);
  assert.deepEqual([command.cwd.unwrapOr(""), command.stdin.unwrapOr(""), command.timeoutMs, command.env.unwrapOr({})], ["/run/repo", "/faff:faff-beep-boop", 7_200_000, { PATH: "/run/bin", HOME: "/scratch/home" }]);
});

test("transcripts are kept only when the plan says so, and the setting sources are the plan's", () => {
  const kept = claudeCodeArguments({ ...PLAN, keepTranscripts: true, settingSources: ["user", "project"] });
  assert.equal(kept.includes("--no-session-persistence"), false);
  assert.equal(kept[kept.indexOf("--setting-sources") + 1], "user,project");
});

test("a guarded session gets the Stop checks as hooks, each one shell command that splits back into its words, with hook events and a session id", () => {
  const checks = stopChecks("/a run/repo/.faff/runs/run-1", "/home/fa' ff/skills/faff/bin/faff").map((check) => check.command);
  const args = claudeCodeArguments({ ...PLAN, guard: Maybe.some({ sessionId: "session-1", stopChecks: checks }) });
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}");
  assert.deepEqual(Object.keys(settings.hooks), ["Stop"]);
  assert.deepEqual(settings.hooks.Stop[0].hooks.map((hook: { readonly type: string; readonly command: string }) => [hook.type, shellWords(hook.command)]), checks.map((check) => ["command", check]));
  assert.deepEqual(args.slice(-3), ["--include-hook-events", "--session-id", "session-1"]);
});
