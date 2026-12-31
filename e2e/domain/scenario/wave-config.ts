// The faff configuration the Timer Kit repository is seeded with.
//
// The fixture runs faff's default delivery skills; only the executor follows the mode. The default
// reviewers are adversarial and need backends on a model gateway: one model reviews and a different
// one judges, because a judge never shares a reviewer's backend. The configuration names the
// environment variable that holds the key and never the key. Spec review gets 540 seconds a round,
// inside prep's 600 second call. The reviewer answers with reasoning off: with it on, a reasoning
// model can spend its whole output budget thinking and return an empty review, which faff counts
// as a blocker.

import { Result } from "../../kernel/result.ts";
import type { Mode } from "./mode.ts";

export interface ReviewBackends {
  /** The gateway's base URL, ending in /v1. */
  readonly host: string;
  readonly model: string;
  readonly judgeModel: string;
}

export type ReviewBackendsError = { readonly kind: "judge-is-the-reviewer"; readonly model: string };

export const reviewBackends = (host: string, model: string, judgeModel: string): Result<ReviewBackends, ReviewBackendsError> =>
  model === judgeModel ? Result.err({ kind: "judge-is-the-reviewer", model }) : Result.ok({ host, model, judgeModel });

const EXECUTORS: Readonly<Record<Mode, string>> = {
  sequential: "faffter-noon-concurrency-sequential",
  parallel: "faffter-dark-concurrency-parallel",
};

const TRACKING = `tracking:
  tracker: linear
  team_key: KIT
  repo: fixture/timer-kit
  git_host: github
appetite: high
bundle_store: local
`;

/** A value as YAML reads it safely: in double quotes. */
const quoted = (value: string): string => JSON.stringify(value);

const reviewSettings = (review: ReviewBackends): string => `prep:
  spec_review_turn_budget_secs: 540
backends:
  local-review:
    provider: openai
    model: ${quoted(review.model)}
    host: ${quoted(review.host)}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
    reasoning_off: true
  local-judge:
    provider: openai
    model: ${quoted(review.judgeModel)}
    host: ${quoted(review.host)}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
adversarial:
  timeout: 900
  deadline: 3600
  refs:
    - local-review
  spec_review:
    max_tokens: 6000
  code_review:
    max_tokens: 6000
  spec_judge:
    max_tokens: 6000
    refs:
      - local-judge
  build_judge:
    max_tokens: 6000
    refs:
      - local-judge
`;

const PARALLEL_LIMIT = "concurrency_max: 3\n";

export const waveConfig = (mode: Mode, review: ReviewBackends): string =>
  `${TRACKING}slots:\n  concurrency: ${EXECUTORS[mode]}\n${mode === "parallel" ? PARALLEL_LIMIT : ""}${reviewSettings(review)}`;
