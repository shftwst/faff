// The token counters TypeSafe and Claude Code report, in a fixed order. The two for input and
// output must be there; the two cache counters are kept when given.

import { Result } from "../../../kernel/result.ts";
import { anObject } from "../../evidence/shapes.ts";
import type { UsageCounter } from "../decision.ts";
import { wholeCount } from "./typed-decision.ts";

const REQUIRED = ["input_tokens", "output_tokens"] as const;
const TOKEN_COUNTERS = [...REQUIRED, "cache_read_input_tokens", "cache_creation_input_tokens"] as const;

export const tokenCounts = (usage: unknown): Result<readonly UsageCounter[], string> =>
  anObject
    .narrow(usage)
    .filter((counters) => REQUIRED.every((name) => Object.hasOwn(counters, name)))
    .toResult(() => "sent no input and output token counters")
    .andThen((counters) =>
      Result.all(
        TOKEN_COUNTERS.filter((name) => Object.hasOwn(counters, name)).map((name) =>
          wholeCount(counters[name])
            .map((value) => ({ name, value }))
            .toResult(() => `sent a ${name} counter that is not a whole number of zero or more`),
        ),
      ),
    );
