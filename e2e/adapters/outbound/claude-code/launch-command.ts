// A launch plan as the Claude Code command that carries it out. A pure function: the adapter only
// runs what this gives.

import type { Command } from "../../../application/ports/outbound/process.ts";
import type { LaunchPlan, StopGuard } from "../../../domain/installed-run/launch-plan.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { allowedTools } from "./tool-names.ts";

export const CLAUDE = "claude";

const SAFE_UNQUOTED = /^[\w@%+=:,./-]+$/;

/** A word as the shell reads it literally: a hook is given to Claude Code as one shell command line. */
const shellQuoted = (word: string): string => (SAFE_UNQUOTED.test(word) ? word : `'${word.replaceAll("'", "'\"'\"'")}'`);

/** Settings that add the guard's checks as Stop hooks. Passed on the command line, they apply whatever the setting sources are. */
export const stopHookSettings = (guard: StopGuard): string =>
  JSON.stringify({ hooks: { Stop: [{ hooks: guard.stopChecks.map((check) => ({ type: "command", command: check.map(shellQuoted).join(" ") })) }] } });

/** A guarded session reports its hook events in the stream and runs under an id the harness chose, so the events can be told from a worker's. */
const guardFlags = (guard: StopGuard): readonly string[] => ["--settings", stopHookSettings(guard), "--include-hook-events", "--session-id", guard.sessionId];

export const claudeCodeArguments = (plan: LaunchPlan): readonly string[] => [
  "-p",
  "--model",
  plan.model,
  "--output-format",
  "stream-json",
  "--verbose",
  "--permission-mode",
  "acceptEdits",
  "--allowedTools",
  allowedTools(plan.trackerServer),
  "--strict-mcp-config",
  "--mcp-config",
  plan.trackerServerConfig,
  "--setting-sources",
  plan.settingSources.join(","),
  ...(plan.keepTranscripts ? [] : ["--no-session-persistence"]),
  ...plan.guard.match({ some: guardFlags, nothing: () => [] }),
];

/** The prompt goes in on standard input. */
export const claudeCodeLaunch = (plan: LaunchPlan): Command => ({
  program: CLAUDE,
  args: claudeCodeArguments(plan),
  cwd: Maybe.some(plan.workingFolder),
  env: Maybe.some(Object.fromEntries(plan.environment)),
  stdin: Maybe.some(plan.prompt),
  timeoutMs: plan.timeLimitMs,
});
