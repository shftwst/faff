// Where the fixture's review backends come from: the gateway from the operator's environment, and
// the two models from the command line or, failing that, the environment.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type ReviewBackends, type ReviewBackendsError, reviewBackends } from "../scenario/wave-config.ts";
import { GATEWAY_KEY } from "./session-environment.ts";

const GATEWAY_URL = "LOCAL_BASE_URL";
const REVIEW_MODEL = "LOCAL_MODEL";
const JUDGE_MODEL = "LOCAL_JUDGE_MODEL";

export interface ReviewChoices {
  readonly reviewModel: Maybe<string>;
  readonly judgeModel: Maybe<string>;
}

export type ReviewSettingsError = { readonly kind: "settings-missing"; readonly missing: readonly string[] } | ReviewBackendsError;

export const describeReviewSettingsError = (error: ReviewSettingsError): string => {
  switch (error.kind) {
    case "settings-missing":
      return `The default reviewers need backends on the local model gateway. Set ${error.missing.join(", ")}.`;
    case "judge-is-the-reviewer":
      return `The judge needs a different model from the reviewer (both are ${error.model}).`;
    default:
      return unreachable(error, "describeReviewSettingsError");
  }
};

const set = (value: Maybe<string>): Maybe<string> => value.filter((text) => text !== "");

export const reviewSettings = (choices: ReviewChoices, environment: ReadonlyMap<string, string>): Result<ReviewBackends, ReviewSettingsError> => {
  const fromEnvironment = (name: string): Maybe<string> => set(Maybe.fromNullable(environment.get(name)));
  const gateway = fromEnvironment(GATEWAY_URL);
  const model = set(choices.reviewModel).orElse(() => fromEnvironment(REVIEW_MODEL));
  const judgeModel = set(choices.judgeModel).orElse(() => fromEnvironment(JUDGE_MODEL));
  const missing = [
    ...(gateway.isNothing() ? [GATEWAY_URL] : []),
    ...(fromEnvironment(GATEWAY_KEY).isNothing() ? [GATEWAY_KEY] : []),
    ...(model.isNothing() ? [`--review-model (or ${REVIEW_MODEL})`] : []),
    ...(judgeModel.isNothing() ? [`--judge-model (or ${JUDGE_MODEL})`] : []),
  ];
  if (missing.length > 0) return Result.err({ kind: "settings-missing", missing });
  return reviewBackends(`${gateway.unwrapOr("").replace(/\/+$/, "")}/v1`, model.unwrapOr(""), judgeModel.unwrapOr(""));
};
