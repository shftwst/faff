// Runs faff under Claude Code: an isolated home in a scratch folder, the plugin installed through
// `claude plugin`, and one unattended session whose stream is read line by line as it is written.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { AgentHarness, EntryObserver, HarnessError, HarnessHome, InstalledPlugin, PluginInstallRequest, SessionEnd, SessionEnding } from "../../../application/ports/outbound/agent-harness.ts";
import type { Clock } from "../../../application/ports/outbound/clock.ts";
import { type Command, type ProcessRunner, describeProcessError } from "../../../application/ports/outbound/process.ts";
import type { LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import type { ObservedEntry } from "../../../domain/session/session-entry.ts";
import type { ToolVocabulary } from "../../../domain/session/tool-vocabulary.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { GRACE_MS } from "../node/node-process-group-runner.ts";
import { type ChildEnding, type Supervision, superviseChild } from "../node/supervise-child.ts";
import { claudeCodeLaunch } from "./launch-command.ts";
import { enabledFaff, installCommand, listCommand } from "./plugin-commands.ts";
import { parseStreamLine } from "./stream-json.ts";
import { claudeCodeTools } from "./tool-names.ts";
import { messageOf } from "../../../kernel/thrown.ts";

/** How much of what a failed plugin command printed is kept for the error. */
const SAID_LIMIT = 500;

const SESSION_SUPERVISION: Supervision = { group: "own", graceMs: GRACE_MS, interrupted: Maybe.nothing(), reapGroup: true };

const sessionEnding = (ending: ChildEnding, timeLimitMs: number): SessionEnding => {
  switch (ending.kind) {
    case "exited":
      return { kind: "exited", code: ending.code };
    case "timed-out":
      return { kind: "timed-out", afterMs: timeLimitMs };
    case "signalled":
      return { kind: "killed", signal: ending.signal };
    // Neither is asked for here: the session is given no interruption to listen for and no output limit.
    case "interrupted":
    case "output-over-limit":
      return { kind: "killed", signal: ending.kind };
    default:
      return unreachable(ending, "sessionEnding");
  }
};

export class ClaudeCodeHarness implements AgentHarness {
  readonly credentialVariables = ["CLAUDE_CODE_OAUTH_TOKEN"];
  readonly #processes: ProcessRunner;
  readonly #clock: Clock;

  constructor(processes: ProcessRunner, clock: Clock) {
    this.#processes = processes;
    this.#clock = clock;
    Object.freeze(this);
  }

  tools(trackerServer: string): ToolVocabulary {
    return claudeCodeTools(trackerServer);
  }

  /** Claude Code keeps its settings, plugins and transcripts under CLAUDE_CONFIG_DIR, which it makes itself. */
  async openHome(): Promise<Result<HarnessHome, HarnessError>> {
    const made = await Result.attemptAsync(async () => {
      const folder = await mkdtemp(path.join(tmpdir(), "faff-wave-"));
      await mkdir(path.join(folder, "home"));
      return folder;
    });
    return made
      .map((folder) => ({ folder, environment: new Map([["HOME", path.join(folder, "home")], ["CLAUDE_CONFIG_DIR", path.join(folder, "claude")]]) }))
      .mapErr((thrown) => ({ kind: "home-not-made", detail: messageOf(thrown) }));
  }

  async closeHome(home: HarnessHome): Promise<Result<HarnessHome, HarnessError>> {
    const removed = await Result.attemptAsync(() => rm(home.folder, { recursive: true, force: true }));
    return removed.map(() => home).mapErr((thrown) => ({ kind: "home-not-removed", folder: home.folder, detail: messageOf(thrown) }));
  }

  async installPlugin(request: PluginInstallRequest): Promise<Result<InstalledPlugin, HarnessError>> {
    const installed = await this.#administer("install", installCommand(request));
    const listed = await installed.andThenAsync(() => this.#administer("list", listCommand(request)));
    return listed.andThen(enabledFaff);
  }

  /** Gives what the command printed, when it ended with 0. */
  async #administer(step: "install" | "list", command: Command): Promise<Result<string, HarnessError>> {
    const failed = (said: string): HarnessError => ({ kind: "plugin-command-failed", step, said: said.slice(-SAID_LIMIT) });
    return (await this.#processes.run(command))
      .mapErr((error) => failed(describeProcessError(error)))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err(failed(exit.stderr === "" ? exit.stdout : exit.stderr))));
  }

  /**
   * The session leads a process group of its own. At the time limit the whole group is stopped, so
   * the tools and servers the session started end with it, and whatever is left of the group is
   * killed once the session itself has ended.
   */
  async launch<ObserverError>(plan: LaunchPlan, observe: EntryObserver<ObserverError>): Promise<Result<SessionEnd<ObserverError>, HarnessError>> {
    const command = claudeCodeLaunch(plan);
    const entries: ObservedEntry[] = [];
    const decoder = new StringDecoder("utf8");
    let linesRead = 0;
    let observerError: Maybe<ObserverError> = Maybe.nothing();
    let observing: Promise<void> = Promise.resolve();
    let unfinished = "";

    const read = (line: string): void => {
      linesRead += 1;
      if (line.trim() === "") return;
      const observed: ObservedEntry = { line: linesRead, at: this.#clock.now(), entry: parseStreamLine(line) };
      entries.push(observed);
      observing = observing.then(async () => {
        if (observerError.isSome()) return;
        observerError = (await observe(observed)).match({ ok: () => observerError, err: (error) => Maybe.some(error) });
      });
    };
    const readChunk = (chunk: Buffer): "more" => {
      const lines = (unfinished + decoder.write(chunk)).split("\n");
      unfinished = lines.pop() ?? "";
      lines.forEach(read);
      return "more";
    };

    // Standard error is not read: nothing in the run's records comes from it.
    const ended = await superviseChild(command, SESSION_SUPERVISION, { stdout: readChunk, stderr: Maybe.nothing() });
    if (ended.isErr()) return Result.err({ kind: "session-not-started", detail: describeProcessError(ended.error) });
    // A last line with no line end is still a line.
    read(unfinished + decoder.end());
    await observing;
    return Result.ok({ ending: sessionEnding(ended.value, command.timeoutMs), entries, observerError });
  }
}
