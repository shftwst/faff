// A paired scenario is a folder under e2e/scenarios with three files: scenario.json, which names
// its runner and the code the runner is made of; watch.txt, the paths in the repository under test
// that the scenario reads; and a README. The fingerprint changes when any of what a scenario
// depends on changes, and a scenario whose fingerprint has not changed is not run again on main.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type ParseError } from "../json/parse-error.ts";
import { parseDocument } from "../json/parse.ts";
import { aTextList } from "../json/shapes.ts";
import type { Settings } from "./settings.ts";

export const SCENARIOS_FOLDER = "e2e/scenarios";
export const SCENARIO_FILE = "scenario.json";
export const WATCH_FILE = "watch.txt";
export const README_FILE = "README.md";
/** A scenario's README names where its cases came from under this heading. */
export const SOURCE_HEADING = "## Source";

export interface Scenario {
  /** The command that runs the scenario, started in the suite's checkout. It takes the flags and gives the exit codes described in e2e/scenarios/README.md. */
  readonly runner: readonly string[];
  /** Paths in the suite's checkout that hold the scenario's code. */
  readonly code: readonly string[];
}

export type ScenarioError = { readonly kind: "unreadable"; readonly cause: ParseError } | { readonly kind: "no-runner"; readonly source: string };

export const parseScenario = (source: string, text: string): Result<Scenario, ScenarioError> =>
  parseDocument(source, text)
    .andThen((fields) => Result.struct({ runner: fields.required("runner", aTextList), code: fields.required("code", aTextList) }))
    .mapErr((cause): ScenarioError => ({ kind: "unreadable", cause }))
    .andThen((scenario) => (scenario.runner.length === 0 ? Result.err<ScenarioError>({ kind: "no-runner", source }) : Result.ok(scenario)));

/** The paths a watch list names, one on each line. */
export const parseWatchList = (text: string): readonly string[] => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");

export interface FingerprintParts {
  /** The git object each watched path holds at the commit under test, or Nothing where the path is absent there. */
  readonly watched: readonly (readonly [string, Maybe<string>])[];
  readonly control: string;
  /** The git object of each path of the scenario's code in the suite's checkout. */
  readonly code: readonly (readonly [string, Maybe<string>])[];
  /** The text of scenario.json and watch.txt. */
  readonly definition: string;
  readonly settings: Settings;
}

const ABSENT = "absent";

/** The text a scenario's fingerprint is the SHA-256 of. */
export const fingerprintText = (parts: FingerprintParts): string => {
  const { settings } = parts;
  const objects = (label: string, entries: readonly (readonly [string, Maybe<string>])[]): readonly string[] => entries.map(([path, object]) => `${label} ${path} ${object.unwrapOr(ABSENT)}`);
  const local = settings.pairedLocalModels.map((model) => `${model.name}=${model.served}`).join(",");
  return [
    ...objects("watched", parts.watched),
    `control ${parts.control}`,
    ...objects("code", parts.code),
    `definition ${parts.definition}`,
    `settings ${settings.pairedModels.join(",")}|${local}|${settings.pairedRepeats}|${settings.pairedLocalRepeats}|${settings.gatewaySet ? "gateway" : ""}`,
    "",
  ].join("\n");
};
