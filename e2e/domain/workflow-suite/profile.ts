// Which scenarios a run takes from the catalogue: those of a profile, or the ones named.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Catalogue, Scenario } from "./catalogue.ts";

/** quick: the scenarios that need no model. live: the installed runs. release: both. */
export const PROFILES = ["quick", "live", "release"] as const;

export type Profile = (typeof PROFILES)[number];

export const parseProfile = (text: string): Maybe<Profile> => Maybe.fromNullable(PROFILES.find((profile) => profile === text));

export type SelectionError =
  | { readonly kind: "unknown-scenario"; readonly name: string }
  | { readonly kind: "repeated-scenario"; readonly name: string }
  | { readonly kind: "empty-suite"; readonly profile: Profile };

export const describeSelectionError = (error: SelectionError): string => {
  switch (error.kind) {
    case "unknown-scenario":
      return `the catalogue has no scenario named ${error.name}`;
    case "repeated-scenario":
      return `scenario ${error.name} is named more than once`;
    case "empty-suite":
      return `the catalogue has no scenario for the ${error.profile} profile`;
    default:
      return unreachable(error, "describeSelectionError");
  }
};

const inProfile = (scenario: Scenario, profile: Profile): boolean => profile === "release" || (scenario.kind === "installed") === (profile === "live");

const named = (catalogue: Catalogue, names: readonly string[]): Result<readonly Scenario[], SelectionError> =>
  Result.all(
    names.map((name, index): Result<Scenario, SelectionError> => {
      if (names.indexOf(name) !== index) return Result.err({ kind: "repeated-scenario", name });
      return Maybe.fromNullable(catalogue.scenarios.find((scenario) => scenario.id === name)).toResult(() => ({ kind: "unknown-scenario", name }));
    }),
  );

/** Named scenarios run in the order they were named and replace the profile. A name the catalogue does not hold is an error, never dropped. */
export const selectScenarios = (catalogue: Catalogue, profile: Profile, names: readonly string[]): Result<readonly Scenario[], SelectionError> => {
  if (names.length > 0) return named(catalogue, names);
  const selected = catalogue.scenarios.filter((scenario) => inProfile(scenario, profile));
  return selected.length === 0 ? Result.err({ kind: "empty-suite", profile }) : Result.ok(selected);
};
