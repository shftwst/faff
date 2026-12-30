// The failures the process port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type ProcessError =
  | { readonly kind: "program-not-found"; readonly program: string }
  /** The folder the program was to run in is not there, or is not a folder. Node reports this with the same code as a missing program. */
  | { readonly kind: "working-folder-missing"; readonly program: string; readonly folder: string }
  /** The program wrote more than the caller was willing to keep, and was stopped. What was kept is up to the limit. */
  | { readonly kind: "output-too-large"; readonly program: string; readonly stream: "stdout" | "stderr"; readonly limitBytes: number; readonly stdout: string; readonly stderr: string }
  | { readonly kind: "timed-out"; readonly program: string; readonly afterMs: number; readonly stdout: string; readonly stderr: string }
  | { readonly kind: "killed"; readonly program: string; readonly signal: string }
  | { readonly kind: "could-not-start"; readonly program: string; readonly detail: string };

export const describeProcessError = (error: ProcessError): string => {
  switch (error.kind) {
    case "program-not-found":
      return `${error.program} is not installed`;
    case "working-folder-missing":
      return `${error.program} could not start: its working folder ${error.folder} is not there`;
    case "output-too-large":
      return `${error.program} wrote more than ${error.limitBytes} bytes to ${error.stream} and was stopped`;
    case "timed-out":
      return `${error.program} did not finish within ${error.afterMs} ms`;
    case "killed":
      return `${error.program} was killed by ${error.signal}`;
    case "could-not-start":
      return `${error.program} could not start (${error.detail})`;
    default:
      return unreachable(error, "describeProcessError");
  }
};

/** A program that was run to show it works and did not show it: it could not be run, or it ran and exited with a failure. */
export type ProgramFault = { readonly kind: "not-run"; readonly cause: ProcessError } | { readonly kind: "exited"; readonly code: number };

export const describeProgramFault = (fault: ProgramFault): string => (fault.kind === "not-run" ? describeProcessError(fault.cause) : `it exited with ${fault.code}`);
