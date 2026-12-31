// Reads scenarios.json into a Catalogue. A catalogue that cannot be run as written is refused here,
// before anything is started.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import { type ParseError, describeParseError } from "../json/parse-error.ts";
import { aText, aTextList } from "../json/shapes.ts";
import { MODES, parseMode } from "../scenario/mode.ts";
import { type Catalogue, SCENARIO_KINDS, type Scenario, type ScenarioKind } from "./catalogue.ts";

export type CatalogueError =
  | { readonly kind: "malformed"; readonly cause: ParseError }
  | { readonly kind: "unknown-kind"; readonly scenario: string; readonly found: string }
  /** `found` is Nothing when an installed scenario names no mode at all. */
  | { readonly kind: "unknown-mode"; readonly scenario: string; readonly found: Maybe<string> }
  | { readonly kind: "no-test-files"; readonly scenario: string }
  | { readonly kind: "path-outside-repository"; readonly scenario: string; readonly path: string }
  | { readonly kind: "duplicate-id"; readonly id: string };

export const describeCatalogueError = (error: CatalogueError): string => {
  switch (error.kind) {
    case "malformed":
      return describeParseError(error.cause);
    case "unknown-kind":
      return `scenario ${error.scenario} has kind "${error.found}"; expected one of ${SCENARIO_KINDS.join(", ")}`;
    case "unknown-mode":
      return `scenario ${error.scenario} has ${error.found.map((mode) => `mode "${mode}"`).unwrapOr("no mode")}; expected one of ${MODES.join(", ")}`;
    case "no-test-files":
      return `scenario ${error.scenario} names no test files`;
    case "path-outside-repository":
      return `scenario ${error.scenario} names ${error.path}, which is not a path inside the repository`;
    case "duplicate-id":
      return `two scenarios have the id ${error.id}`;
    default:
      return unreachable(error, "describeCatalogueError");
  }
};

interface ScenarioRow {
  readonly id: string;
  readonly kind: string;
  readonly description: string;
  readonly files: Maybe<readonly string[]>;
  readonly requires: Maybe<readonly string[]>;
  readonly mode: Maybe<string>;
}

const parseRow = (fields: JsonFields): Result<ScenarioRow, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    kind: fields.required("kind", aText),
    description: fields.required("description", aText),
    files: fields.optional("files", aTextList),
    requires: fields.optional("requires", aTextList),
    mode: fields.optional("mode", aText),
  });

const parseKind = (text: string): Maybe<ScenarioKind> => Maybe.fromNullable(SCENARIO_KINDS.find((known) => known === text));

const staysInside = (path: string): boolean => path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..");

const scenarioOf = (row: ScenarioRow): Result<Scenario, CatalogueError> => {
  const common = { id: row.id, description: row.description, requires: row.requires.unwrapOr([]) };
  const files = row.files.unwrapOr([]);
  const stray = Maybe.fromNullable([...common.requires, ...files].find((path) => !staysInside(path)));
  if (stray.isSome()) return Result.err({ kind: "path-outside-repository", scenario: row.id, path: stray.value });
  return parseKind(row.kind)
    .toResult((): CatalogueError => ({ kind: "unknown-kind", scenario: row.id, found: row.kind }))
    .andThen((scenarioKind): Result<Scenario, CatalogueError> => {
      switch (scenarioKind) {
        case "contracts":
          return files.length === 0 ? Result.err({ kind: "no-test-files", scenario: row.id }) : Result.ok({ ...common, kind: "contracts", files });
        case "fixture-tests":
          return Result.ok({ ...common, kind: "fixture-tests" });
        case "installed":
          return row.mode
            .andThen(parseMode)
            .map((mode): Scenario => ({ ...common, kind: "installed", mode }))
            .toResult((): CatalogueError => ({ kind: "unknown-mode", scenario: row.id, found: row.mode }));
        default:
          return unreachable(scenarioKind, "scenarioOf");
      }
    });
};

const withoutDuplicates = (scenarios: readonly Scenario[]): Result<readonly Scenario[], CatalogueError> => {
  const repeated = Maybe.fromNullable(scenarios.find((scenario, index) => scenarios.findIndex((other) => other.id === scenario.id) !== index));
  return repeated.match({ nothing: () => Result.ok(scenarios), some: (scenario) => Result.err({ kind: "duplicate-id", id: scenario.id }) });
};

export const parseCatalogue = (source: string, text: string): Result<Catalogue, CatalogueError> =>
  parseDocument(source, text)
    .andThen((fields) => Result.struct({ rows: fields.children("scenarios", parseRow), coverageGaps: fields.required("coverage_gaps", aTextList) }))
    .mapErr((cause): CatalogueError => ({ kind: "malformed", cause }))
    .andThen(({ rows, coverageGaps }) =>
      Result.all(rows.map(scenarioOf))
        .andThen(withoutDuplicates)
        .map((scenarios) => ({ scenarios, coverageGaps })),
    );
