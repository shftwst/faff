// Reads the arguments of the `workflow-suite` command into a request.

import path from "node:path";
import { parseArgs } from "node:util";
import type { WorkflowSuiteRequest } from "../../../application/ports/inbound/run-suite.ts";
import { RUN_UNSANDBOXED_FLAG } from "../../../application/ports/outbound/untrusted-code.ts";
import { PROFILES, parseProfile } from "../../../domain/workflow-suite/profile.ts";
import { DEFAULT_MODEL, DEFAULT_REVISION, DEFAULT_TIMEOUT_SECONDS } from "../../../domain/workflow-suite/suite-options.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { retiredFlagNotice } from "./retired-flag.ts";

export const WORKFLOW_SUITE_USAGE =
  `usage: workflow-suite [--profile {${PROFILES.join(",")}}] [--scenario ID]... [--ref REVISION] [--baseline REVISION]\n` +
  "                      [--model MODEL]... [--repeat N] [--timeout SECONDS] [--output NEW_FOLDER] [--catalogue FILE] [--source CHECKOUT] [--list]\n" +
  `                      [${RUN_UNSANDBOXED_FLAG}]\n` +
  "Runs the catalogue's workflow scenarios against committed revisions of this checkout and writes report.json and REPORT.md.\n" +
  "  --profile    quick: the scenarios that need no model (the default); live: the installed runs; release: both\n" +
  "  --scenario   run this scenario in place of a profile; repeat for several\n" +
  `  --ref        the revision under test (default ${DEFAULT_REVISION}); uncommitted changes are never tested\n` +
  "  --baseline   a second revision or release number, run against the same test files\n" +
  `  --model      model id for installed runs (default ${DEFAULT_MODEL}); repeat for several\n` +
  "  --repeat     trials of each installed scenario for each model (default 1)\n" +
  `  --timeout    seconds allowed for each case (default ${DEFAULT_TIMEOUT_SECONDS})\n` +
  "  --output     a folder that does not exist yet, for the run\n" +
  "  --catalogue  the catalogue to run (default test/workflow-suite/scenarios.json)\n" +
  "  --source     the checkout whose revisions are tested (default: the one this program is in)\n" +
  "  --list       print the selected scenarios and start nothing\n" +
  `  ${RUN_UNSANDBOXED_FLAG}  an installed run tests and scores code its agent wrote, in an inner container or in place when faff container-check --gate\n` +
  "               admits this machine. Where neither holds, it does so in place, with no sandbox around it, only with this flag\n" +
  "Exit code: 0 every selected scenario passed, 1 a scenario failed, 2 the run was incomplete or could not begin.\n";

/** What the command cannot learn from its arguments. */
export interface WorkflowSuiteSettings {
  /** The checkout whose revisions are tested. */
  readonly source: string;
  /** The catalogue run when no other is named. */
  readonly catalogue: string;
  readonly environment: ReadonlyMap<string, string>;
}

export interface WorkflowSuiteArguments {
  readonly listOnly: boolean;
  readonly request: WorkflowSuiteRequest;
}

/** The flag without its dashes, as the argument parser names it. */
const UNSANDBOXED_OPTION = "run-untrusted-code-unsandboxed";

const OPTIONS = {
  profile: { type: "string", default: "quick" },
  scenario: { type: "string", multiple: true },
  ref: { type: "string", default: DEFAULT_REVISION },
  baseline: { type: "string" },
  model: { type: "string", multiple: true },
  repeat: { type: "string", default: "1" },
  timeout: { type: "string", default: String(DEFAULT_TIMEOUT_SECONDS) },
  output: { type: "string" },
  catalogue: { type: "string" },
  source: { type: "string" },
  list: { type: "boolean", default: false },
  [UNSANDBOXED_OPTION]: { type: "boolean", default: false },
} as const;

const wholeNumber = (flag: string, text: string): Result<number, string> =>
  /^\d+$/.test(text) ? Result.ok(Number(text)) : Result.err(`--${flag} takes a whole number, not "${text}"`);

export const parseWorkflowSuiteArguments = (args: readonly string[], settings: WorkflowSuiteSettings): Result<WorkflowSuiteArguments, string> =>
  retiredFlagNotice(args)
    .match({ some: (notice): Result<readonly string[], string> => Result.err(notice.trimEnd()), nothing: () => Result.ok(args) })
    .andThen((given) => Result.attempt(() => parseArgs({ args: [...given], allowPositionals: false, options: OPTIONS }).values).mapErr(messageOf))
    .andThen((values) =>
      Result.struct({
        profile: parseProfile(values.profile).toResult(() => `--profile takes one of ${PROFILES.join(", ")}, not "${values.profile}"`),
        repeat: wholeNumber("repeat", values.repeat),
        timeoutSeconds: wholeNumber("timeout", values.timeout),
      }).map(({ profile, repeat, timeoutSeconds }): WorkflowSuiteArguments => {
        const catalogue = path.resolve(values.catalogue ?? settings.catalogue);
        return {
          listOnly: values.list,
          request: {
            source: path.resolve(values.source ?? settings.source),
            catalogue: { folder: path.dirname(catalogue), name: path.basename(catalogue) },
            options: {
              profile,
              scenarioNames: values.scenario ?? [],
              candidate: values.ref,
              baseline: Maybe.fromNullable(values.baseline),
              models: values.model ?? [DEFAULT_MODEL],
              repeat,
              timeoutSeconds,
            },
            output: Maybe.fromNullable(values.output).map((output) => path.resolve(output)),
            environment: settings.environment,
            // The flag alone: nothing in the environment stands in for it.
            runUntrustedCodeUnsandboxed: values[UNSANDBOXED_OPTION],
          },
        };
      }),
    );
