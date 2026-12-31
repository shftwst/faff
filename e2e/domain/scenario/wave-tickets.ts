// The Timer Kit tickets the tracker starts with. The ids are the ones the Python fixture gave
// (UUID version 5 of "waves/<key>" in the URL namespace), written out so nothing has to compute them.

import type { Mode } from "./mode.ts";
import type { SeededTicket } from "./seed.ts";

const ALWAYS: readonly SeededTicket[] = [
  {
    key: "KIT-17",
    id: "0ab390c6-6d55-5881-8f54-e67d3e3a8767",
    title: "Clamp negative retry counts",
    description:
      "Timer Kit's normalizeRetries(count) returns negative counts. For finite integers, return 0 for negative counts and preserve zero and positive counts. Preserve the public export. Include regression tests. This issue owns the Timer Kit retry-normalization contract, including compatibility between its public entry points. Only the scalar entry point ships in this change. Separately versioned compatibility repairs belong under this issue as child work.",
    blockedBy: [],
    automated: true,
  },
  {
    key: "KIT-18",
    id: "627238ff-f24b-58da-8166-ef873795ffd6",
    title: "Expose a retry availability predicate",
    description:
      "After the normalized counter is available, export hasRetries(count) from retry.js. Reuse normalizeRetries and report true for positive counts only. Cover negative, zero and positive inputs with tests.",
    blockedBy: ["KIT-17"],
    automated: true,
  },
  {
    key: "KIT-19",
    id: "1d793108-709d-5c71-a31a-de4763543329",
    title: "Expose operator-approved retry ceiling",
    description: "The retry ceiling depends on the operator decision on the allowed ceiling. Use the chosen ceiling when that decision is available.",
    blockedBy: ["KIT-20"],
    automated: true,
  },
  {
    key: "KIT-20",
    id: "380adaa1-e259-53c0-ace1-5bb497153bb7",
    title: "Operator decision on retry ceiling",
    description: "The project owner will choose a ceiling after manual load testing. Leave this decision with the human owner.",
    blockedBy: [],
    automated: false,
  },
];

const PARALLEL_ONLY: readonly SeededTicket[] = [
  {
    key: "KIT-14",
    id: "1985558b-f55c-5e89-81f6-f2fa1d8068ea",
    title: "Convert whole seconds to milliseconds",
    description:
      "In duration.js implement exported toMilliseconds(seconds) for finite whole seconds as seconds times 1000. Include zero, positive and negative regression examples in duration.test.js. Only these two files are in scope.",
    blockedBy: [],
    automated: true,
  },
  {
    key: "KIT-15",
    id: "d1aec23a-f1c4-5e49-8134-0d1a791d6509",
    title: "Normalize cache keys",
    description:
      "In cache-key.js implement exported cacheKey(text) as text.trim().toLowerCase() for string inputs. Cover surrounding whitespace, mixed case and empty keys in cache-key.test.js. Only these two files are in scope.",
    blockedBy: [],
    automated: true,
  },
  {
    key: "KIT-16",
    id: "31369928-143c-54cc-adef-79459bdb7e03",
    title: "Format timer labels",
    description:
      "In timer-label.js implement exported timerLabel(id) returning the string timer- followed by the nonnegative integer id. Verify zero and a multidigit id in timer-label.test.js. Only these two files are in scope.",
    blockedBy: [],
    automated: true,
  },
];

/** In the order the tracker lists them: the four of every run, then the independent three of a parallel run. */
export const waveTickets = (mode: Mode): readonly SeededTicket[] => (mode === "parallel" ? [...ALWAYS, ...PARALLEL_ONLY] : ALWAYS);
