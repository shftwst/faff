// Runs untrusted code on this machine, as this user, with what can be taken away without extra
// software taken away. This is hardening and not isolation: the code can still read every file the
// user can read and can still reach the network. The container adapter is the one that isolates.
//
// What this adapter does:
//  - an empty environment plus the short list in untrusted-environment.ts, with HOME and TMPDIR
//    pointing at a fresh empty folder that is removed afterwards;
//  - the checkout as the working folder;
//  - a process group of its own, killed whole at the time limit, at the output limit, when its
//    leader ends, and when this program is interrupted;
//  - a bound on what is kept of each output stream;
//  - for code that needs one process and no writing, Node's permission model: no file read outside
//    the checkout, no file write, no child process, no worker thread, no native addon, no WASI, no
//    inspector. On Node 22 the permission model does not cover the network. Node's documentation
//    says the permission model does not protect against malicious code, so it is a seat belt here
//    and nothing more.

import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { UntrustedCode, UntrustedNodeRun, UntrustedRunError } from "../../../application/ports/outbound/untrusted-code.ts";
import type { Exit } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { runCollected } from "./collected-run.ts";
import { removeQuietly } from "./remove-quietly.ts";
import type { Supervision } from "./supervise-child.ts";
import { untrustedEnvironment } from "./untrusted-environment.ts";

/** What is kept of each stream. A test run's report is far below this. */
export const UNTRUSTED_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;

export const UNTRUSTED_SUPERVISION: Supervision = { group: "own", graceMs: 0, interrupted: Maybe.nothing(), reapGroup: true };

/** The flag that switches the permission model on in this Node, if it has one. Node 20 and early 22 call it experimental. */
export const permissionFlag = (allowed: ReadonlySet<string>): Maybe<string> =>
  Maybe.fromNullable(["--permission", "--experimental-permission"].find((flag) => allowed.has(flag)));

/** Node's arguments for a run confined by the permission model to reading `checkout`. */
export const permissionArguments = (flag: string, checkout: string): readonly string[] => [flag, `--allow-fs-read=${checkout}`];

export interface HostSettings {
  /** The node program that runs the code. */
  readonly node: string;
  readonly hostEnvironment: ReadonlyMap<string, string>;
  /** Nothing: this Node has no permission model, and code that could be confined by it is not. */
  readonly permissionFlag: Maybe<string>;
  readonly outputLimitBytes: number;
}

export const hostSettings = (hostEnvironment: ReadonlyMap<string, string>): HostSettings => ({
  node: process.execPath,
  hostEnvironment,
  permissionFlag: permissionFlag(process.allowedNodeEnvironmentFlags),
  outputLimitBytes: UNTRUSTED_OUTPUT_LIMIT_BYTES,
});

export class HostUntrustedCode implements UntrustedCode {
  readonly #settings: HostSettings;

  constructor(settings: HostSettings) {
    this.#settings = settings;
    Object.freeze(this);
  }

  async runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>> {
    // The checkout is looked at first, so a run that cannot start makes no folder. The permission
    // model compares real paths, and a temporary folder is often reached through a link.
    const prepared = await Result.attemptAsync(async () => {
      const checkout = await realpath(run.checkout);
      return { checkout, home: await mkdtemp(path.join(tmpdir(), "faff-e2e-untrusted-home-")) };
    });
    if (prepared.isErr()) return Result.err({ kind: "sandbox-failed", sandbox: "host", detail: messageOf(prepared.error) });
    const { home, checkout } = prepared.value;
    const confined = run.confinement === "one-process-reading-the-checkout" ? this.#settings.permissionFlag.map((flag) => permissionArguments(flag, checkout)).unwrapOr([]) : [];
    const ran = await runCollected(
      {
        program: this.#settings.node,
        args: [...confined, ...run.args],
        cwd: Maybe.some(checkout),
        env: Maybe.some(untrustedEnvironment(this.#settings.hostEnvironment, home, this.#settings.node)),
        stdin: run.stdin,
        timeoutMs: run.timeoutMs,
      },
      UNTRUSTED_SUPERVISION,
      Maybe.some(this.#settings.outputLimitBytes),
    );
    await removeQuietly(home);
    return ran.mapErr((cause): UntrustedRunError => ({ kind: "process-failed", cause }));
  }
}
