// One line of pr-checks.csv for each pull request the suite checked: what was checked, whether it
// passed, and which steps did not.

import type { Maybe } from "../../kernel/maybe.ts";
import { csvRow } from "./csv.ts";
import type { RunSummary } from "./summary.ts";

export const PR_CHECKS_HEADER = csvRow(["pr", "run", "checked", "result", "not_passing"]);

const WORSE_THAN_BASELINE = "worse-than-baseline";

export const prCheckRow = (pullRequest: string, summary: RunSummary, checked: Maybe<string>, worseThanBaseline: boolean): string => {
  const notPassing = summary.steps.filter((step) => step.status !== "pass" && step.status !== "skipped").map((step) => `${step.name}=${step.status}`);
  const result = summary.result === "fail" || worseThanBaseline ? "fail" : "pass";
  return csvRow([pullRequest, summary.run, checked.unwrapOr("").replaceAll(",", ";"), result, [...notPassing, ...(worseThanBaseline ? [WORSE_THAN_BASELINE] : [])].join(" ")]);
};
