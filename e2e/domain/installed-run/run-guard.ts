// The guarded run: the harness reserves the run's folder name before the agent starts, and installs
// the run owner's three Stop checks, so a session that tries to stop early is seen and counted.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeProgramFault, type ProgramFault } from "../failure/process.ts";

/** The checks faff's run owner makes when the agent tries to stop, by the name of the faff command. */
export const STOP_CHECKS = ["runcheck", "inflightcheck", "turncheck"] as const;

/** A run that already has a folder was handed over by another session. The harness reserves only a new one. */
export const HANDED_OVER_RUN = "FAFF_RUN_DIR";

export type GuardError =
  | { readonly kind: "run-already-handed-over"; readonly variable: string }
  | { readonly kind: "run-id-not-drawn"; readonly entropy: string }
  | { readonly kind: "run-folder-taken"; readonly path: string }
  | { readonly kind: "stop-check-unsupported"; readonly check: string; readonly fault: ProgramFault };

export const describeGuardError = (error: GuardError): string => {
  switch (error.kind) {
    case "run-already-handed-over":
      return `cannot reserve a new run over an inherited handoff (${error.variable} is set)`;
    case "run-id-not-drawn":
      return "no run id could be drawn: the fresh id held fewer than twelve hex digits";
    case "run-folder-taken":
      return `run folder already exists: ${error.path}`;
    case "stop-check-unsupported":
      return `the installed faff does not support the Stop check ${error.check}: ${describeProgramFault(error.fault)}`;
    default:
      return unreachable(error, "describeGuardError");
  }
};

const SUFFIX_LENGTH = 12;

/**
 * A run id in the form faff's unattended run uses: run-YYYYMMDD-HHMMSS-beepboop-full-<twelve hex digits>.
 * The digits are taken from `entropy`, a fresh random id.
 */
export const reservedRunId = (epochMs: number, entropy: string): Result<string, GuardError> => {
  const iso = new Date(epochMs).toISOString();
  const stamp = `${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 19).replaceAll(":", "")}`;
  const suffix = entropy.toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, SUFFIX_LENGTH);
  return suffix.length === SUFFIX_LENGTH ? Result.ok(`run-${stamp}-beepboop-full-${suffix}`) : Result.err({ kind: "run-id-not-drawn", entropy });
};

export const refuseHandedOverRun = (environment: ReadonlyMap<string, string>): Result<ReadonlyMap<string, string>, GuardError> =>
  Maybe.fromNullable(environment.get(HANDED_OVER_RUN))
    .filter((value) => value !== "")
    .match({ some: () => Result.err({ kind: "run-already-handed-over", variable: HANDED_OVER_RUN }), nothing: () => Result.ok(environment) });

export interface StopCheck {
  readonly name: string;
  /** The command as its words: the program, then its arguments. */
  readonly command: readonly [string, ...string[]];
}

/**
 * Each check as a command. Only the Stop checks are told the run's folder: given to the whole
 * session, it would make faff read a ledger that `faff run open` has not written yet.
 */
export const stopChecks = (runFolderPath: string, faffProgram: string): readonly StopCheck[] =>
  STOP_CHECKS.map((name) => ({ name, command: ["env", `${HANDED_OVER_RUN}=${runFolderPath}`, faffProgram, name, "--hook"] }));

/** What tells faff's `run open` to take the reserved id for the run it opens. */
export const reservationVariables = (runId: string): readonly (readonly [string, string])[] => [
  ["FAFF_SELF_DRAIN_ID", runId],
  ["FAFF_SESSION_ID", runId],
];
