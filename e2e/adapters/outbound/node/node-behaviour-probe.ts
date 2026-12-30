// Checks a revision out into a temporary folder and runs a behaviour's script against it with node.
// git is run as a program the harness trusts; the script loads a module an agent wrote, so it is
// run through the untrusted-code port. probe-script.ts says how the script's outcome is believed.

import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BehaviourProbe, ProbeError } from "../../../application/ports/outbound/behaviour-probe.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { UntrustedCode } from "../../../application/ports/outbound/untrusted-code.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { probeScript, readReport } from "./probe-script.ts";
import { pathOf } from "./run-file-path.ts";

const TIMEOUT_MS = 20_000;

/** A report under the token is the only evidence. Without one, a non-zero exit code is a crash and a zero one is no answer at all. */
const observationFor = (revision: string, exit: Exit, token: string): Result<BehaviourObservation, ProbeError> =>
  readReport(exit.stdout, token).mapErr(
    (reason): ProbeError => (reason === "no report" && exit.code !== 0 ? { kind: "script-crashed", revision, exitCode: exit.code, stderr: exit.stderr } : { kind: "no-verdict", revision, exitCode: exit.code, reason }),
  );

export class NodeBehaviourProbe implements BehaviourProbe {
  readonly #processes: ProcessRunner;
  readonly #untrusted: UntrustedCode;

  constructor(processes: ProcessRunner, untrusted: UntrustedCode) {
    this.#processes = processes;
    this.#untrusted = untrusted;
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
      const token = randomBytes(24).toString("hex");
      const ran = await this.#untrusted.runNode({ args: ["--input-type=module"], checkout: folder, stdin: Maybe.some(probeScript(behaviour, token)), timeoutMs: TIMEOUT_MS, confinement: "one-process-reading-the-checkout" });
      return ran.mapErr((cause): ProbeError => ({ kind: "untrusted-run-failed", cause })).andThen((exit) => observationFor(revision, exit, token));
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
