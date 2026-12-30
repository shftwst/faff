// Checks a revision out into a temporary folder and runs a behaviour's script against it with node.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BehaviourProbe, ProbeError } from "../../../application/ports/outbound/behaviour-probe.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { pathOf } from "./run-file-path.ts";

const TIMEOUT_MS = 20_000;

/** The script's exit codes. Any other code means the script itself went wrong. */
const EXIT = { present: 0, absent: 10, moduleBroken: 11 } as const;

/**
 * Absent: the module file is not there, an export the assertions call is missing, or an assertion fails.
 * Module broken: the module file is there and throws while loading.
 */
const scriptFor = (behaviour: Behaviour): string => `
import assert from "node:assert/strict";
let mod;
try {
  mod = await import(${JSON.stringify(behaviour.module)});
} catch (error) {
  process.exit(error?.code === "ERR_MODULE_NOT_FOUND" ? ${EXIT.absent} : ${EXIT.moduleBroken});
}
try {
  ${behaviour.assertions}
} catch (error) {
  if (error?.code === "ERR_ASSERTION" || error instanceof TypeError) process.exit(${EXIT.absent});
  throw error;
}
`;

const observationFor = (revision: string, exit: Exit): Result<BehaviourObservation, ProbeError> => {
  if (exit.code === EXIT.present) return Result.ok("present");
  if (exit.code === EXIT.absent) return Result.ok("absent");
  if (exit.code === EXIT.moduleBroken) return Result.ok("module-broken");
  return Result.err({ kind: "script-crashed", revision, exitCode: exit.code, stderr: exit.stderr });
};

export class NodeBehaviourProbe implements BehaviourProbe {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  async observe(repository: RunFile, revision: string, behaviour: Behaviour): Promise<Result<BehaviourObservation, ProbeError>> {
    const workspace = await Result.attemptAsync(() => mkdtemp(path.join(tmpdir(), "faff-e2e-probe-")));
    return workspace
      .mapErr((thrown): ProbeError => ({ kind: "workspace-failed", detail: messageOf(thrown) }))
      .andThenAsync(async (folder) => {
        const observed = await this.#observeIn(folder, pathOf(repository), revision, behaviour);
        await Result.attemptAsync(() => rm(folder, { recursive: true, force: true }));
        return observed;
      });
  }

  async #observeIn(folder: string, repository: string, revision: string, behaviour: Behaviour): Promise<Result<BehaviourObservation, ProbeError>> {
    const cloned = await this.#git(revision, "clone", ["clone", "--quiet", "--no-checkout", "--", repository, folder], Maybe.nothing());
    const checkedOut = await cloned.andThenAsync(() => this.#git(revision, "checkout", ["checkout", "--quiet", "--detach", revision], Maybe.some(folder)));
    return checkedOut.andThenAsync(async () => {
      const ran = await this.#run("node", ["--input-type=module", "-e", scriptFor(behaviour)], Maybe.some(folder));
      return ran.andThen((exit) => observationFor(revision, exit));
    });
  }

  async #git(revision: string, step: "clone" | "checkout", args: readonly string[], cwd: Maybe<string>): Promise<Result<Exit, ProbeError>> {
    const ran = await this.#run("git", args, cwd);
    return ran.andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err({ kind: "checkout-failed", revision, step, stderr: exit.stderr })));
  }

  async #run(program: string, args: readonly string[], cwd: Maybe<string>): Promise<Result<Exit, ProbeError>> {
    const ran = await this.#processes.run({ program, args, cwd, env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: TIMEOUT_MS });
    return ran.mapErr((cause): ProbeError => ({ kind: "process-failed", cause }));
  }
}
