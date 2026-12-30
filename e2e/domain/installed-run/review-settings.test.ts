import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { describeReviewSettingsError, reviewSettings } from "./review-settings.ts";

const GATEWAY = new Map([["LOCAL_BASE_URL", "https://gateway.invalid/"], ["LOCAL_API_KEY", "k"]]);
const chosen = (reviewModel?: string, judgeModel?: string) => ({ reviewModel: Maybe.fromNullable(reviewModel), judgeModel: Maybe.fromNullable(judgeModel) });
const refusal = (choices: ReturnType<typeof chosen>, environment: ReadonlyMap<string, string>): string => reviewSettings(choices, environment).match({ ok: () => "", err: describeReviewSettingsError });

test("the gateway comes from the environment, with /v1 on its base address, and the models from the command line", () => {
  assert.deepEqual(reviewSettings(chosen("example/review-model", "example/judge-model"), GATEWAY).unwrapOr(() => ({ host: "", model: "", judgeModel: "" })), {
    host: "https://gateway.invalid/v1",
    model: "example/review-model",
    judgeModel: "example/judge-model",
  });
});

test("a model the command line does not name comes from the environment", () => {
  const environment = new Map([...GATEWAY, ["LOCAL_MODEL", "env/review-model"], ["LOCAL_JUDGE_MODEL", "env/judge-model"]]);
  assert.deepEqual(reviewSettings(chosen(), environment).map((review) => [review.model, review.judgeModel]).unwrapOr(() => []), ["env/review-model", "env/judge-model"]);
  assert.deepEqual(reviewSettings(chosen("flag/review-model"), environment).map((review) => review.model).unwrapOr(() => ""), "flag/review-model");
});

test("each missing setting is named, and one model for both review and judgement is refused", () => {
  const cases: readonly (readonly [ReturnType<typeof chosen>, ReadonlyMap<string, string>, string])[] = [
    [chosen("m", "j"), new Map([["LOCAL_API_KEY", "k"]]), "LOCAL_BASE_URL"],
    [chosen("m", "j"), new Map([["LOCAL_BASE_URL", "https://gateway.invalid"]]), "LOCAL_API_KEY"],
    [chosen(undefined, "j"), GATEWAY, "--review-model (or LOCAL_MODEL)"],
    [chosen("", "j"), GATEWAY, "--review-model"],
    [chosen("m"), GATEWAY, "--judge-model (or LOCAL_JUDGE_MODEL)"],
    [chosen("m", "m"), GATEWAY, "different model"],
  ];
  for (const [choices, environment, named] of cases) assert.equal(refusal(choices, environment).includes(named), true, named);
  assert.equal(refusal(chosen(), new Map()), "The default reviewers need backends on the local model gateway. Set LOCAL_BASE_URL, LOCAL_API_KEY, --review-model (or LOCAL_MODEL), --judge-model (or LOCAL_JUDGE_MODEL).");
});
