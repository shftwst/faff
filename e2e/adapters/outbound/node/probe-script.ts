// The script a behaviour probe runs, and how its report is read. Both are pure.
//
// The module under test was written by an agent and runs in the same process as the script, so the
// script's exit code proves nothing: a module that calls process.exit(0) while loading ends the
// script "successfully" before one assertion has run. The script therefore reports its outcome
// itself, on a line that starts with a token made for this one run, and only that line is believed.
//
//  - The token reaches the script inside its own source, which node reads from standard input. It
//    is in no argument and no environment variable, so the module cannot look it up there.
//  - The script takes its own copies of assert, of the write to standard output and of process.exit
//    before it loads the module, so a module that replaces any of them changes nothing the script
//    uses. The copies are constants of the script: a named import would not do, because a module can
//    change what a built-in module's named exports point at.
//  - The outcome is written once, after the last assertion, and the process is ended at once.
//
// What this does not withstand: a module written to attack this script in particular. It shares the
// process, so with enough effort (reading the process's own memory, or a fault in Node) it could
// find the token. The sandbox the script runs in is what limits that; the token is evidence that the
// assertions ran, not a security boundary.

import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { Result } from "../../../kernel/result.ts";

const OUTCOMES: readonly BehaviourObservation[] = ["present", "absent", "module-broken"];

/**
 * Absent: the module file is not there, an export the assertions call is missing, or an assertion fails.
 * Module broken: the module file is there and throws while loading.
 * Present: every assertion ran and held.
 */
export const probeScript = (behaviour: Behaviour, token: string): string => `
import strict from "node:assert/strict";
import fs from "node:fs";
const write = fs.writeSync;
const assert = Object.freeze(Object.assign((...args) => strict(...args), { ...strict }));
const end = process.exit.bind(process);
const report = (outcome) => {
  write(1, "\\n" + ${JSON.stringify(token)} + " " + outcome + "\\n");
  end(0);
};
let mod;
let loaded = "loaded";
try {
  mod = await import(${JSON.stringify(behaviour.module)});
} catch (error) {
  loaded = error?.code === "ERR_MODULE_NOT_FOUND" ? "absent" : "module-broken";
}
if (loaded !== "loaded") report(loaded);
let outcome = "present";
try {
  ${behaviour.assertions}
} catch (error) {
  if (error?.code === "ERR_ASSERTION" || error instanceof TypeError) outcome = "absent";
  else throw error;
}
report(outcome);
`;

export type ReportProblem = "no report" | "conflicting reports";

/** The one outcome the script reported under its token. Anything else printed is ignored. */
export const readReport = (stdout: string, token: string): Result<BehaviourObservation, ReportProblem> => {
  const reported = stdout
    .split("\n")
    .filter((line) => line.startsWith(`${token} `))
    .map((line) => line.slice(token.length + 1));
  const [first, ...more] = reported;
  if (first === undefined) return Result.err("no report");
  const outcome = OUTCOMES.find((known) => known === first);
  return outcome === undefined || more.length > 0 ? Result.err("conflicting reports") : Result.ok(outcome);
};
