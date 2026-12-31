// The token counters TypeSafe and Claude Code report, in a fixed order. The two for input and
// output must be there; the two cache counters are kept when given.

import { Result } from "../../../kernel/result.ts";
import { anObject } from "../../json/shapes.ts";
import type { UsageCounter } from "../decision.ts";
import { wholeCount } from "./typed-decision.ts";
import type { ReplyFault } from "./reply-fault.ts";

const REQUIRED = ["input_tokens", "output_tokens"] as const;
const TOKEN_COUNTERS = [...REQUIRED, "cache_read_input_tokens", "cache_creation_input_tokens"] as const;

export const tokenCounts = (usage: unknown): Result<readonly UsageCounter[], ReplyFault> =>
  anObject
    .narrow(usage)
    .filter((counters) => REQUIRED.every((name) => Object.hasOwn(counters, name)))
    .toResult((): ReplyFault => ({ kind: "token-counters-missing" }))
    .andThen((counters) =>
      Result.all(
        TOKEN_COUNTERS.filter((name) => Object.hasOwn(counters, name)).map((name) =>
          wholeCount(counters[name])
            .map((value) => ({ name, value }))
            .toResult((): ReplyFault => ({ kind: "counter-not-a-count", counter: name })),
        ),
      ),
    );
