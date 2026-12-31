// The prose an arm reads: one section of the graft skill and one of the review reference, each cut
// between a start marker and an end marker. A marker that is gone at a commit makes the scenario
// stale there, which is reported and never scored as a failure of the prose.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";

export const GRAFT_PATH = "plugin/skills/faff-graft/SKILL.md";
export const REVIEW_PATH = "plugin/skills/faff/references/review.md";
const GRAFT_START = "**Where findings go";
const GRAFT_ENDS: readonly string[] = ["**Review-stage terminal states"];
const REVIEW_START = "### Review-findings";
const REVIEW_ENDS: readonly string[] = ["### Producer slots", "### Fixture data"];

/** The files of the product under test that a trial runs, which must exist at the candidate commit. */
export const CLI_PATH = "plugin/skills/faff/bin/faff";
export const EVENTS_MODULE = "plugin/skills/faff/bin/lib/events.js";
export const EVIDENCE_MODULE = "plugin/skills/faff/bin/lib/evidence.js";
export const REQUIRED_SOURCE_FILES: readonly string[] = [CLI_PATH, EVENTS_MODULE, EVIDENCE_MODULE];
export const EXPORTED_FOLDER = "plugin/skills/faff";

export type Stale =
  | { readonly kind: "file-missing"; readonly path: string; readonly ref: string }
  | { readonly kind: "start-marker-missing"; readonly marker: string; readonly path: string; readonly ref: string }
  | { readonly kind: "end-marker-missing"; readonly markers: readonly string[]; readonly path: string; readonly ref: string };

export const describeStale = (stale: Stale): string => {
  if (stale.kind === "file-missing") return `${stale.path} does not exist at ${stale.ref}`;
  if (stale.kind === "start-marker-missing") return `marker '${stale.marker}' not found in ${stale.path} at ${stale.ref}`;
  return `none of the end markers ${stale.markers.map((marker) => `'${marker}'`).join(", ")} found in ${stale.path} at ${stale.ref}`;
};

/** The text from the start marker up to the first of `ends` that follows it. */
const cut = (text: string, start: string, ends: readonly string[], path: string, ref: string): Result<string, Stale> => {
  const begin = text.indexOf(start);
  if (begin < 0) return Result.err({ kind: "start-marker-missing", marker: start, path, ref });
  return Maybe.fromNullable(ends.map((end) => text.indexOf(end, begin + start.length)).find((at) => at >= 0))
    .map((end) => text.slice(begin, end))
    .toResult((): Stale => ({ kind: "end-marker-missing", markers: ends, path, ref }));
};

export const excerptOf = (graft: string, review: string, ref: string): Result<string, Stale> =>
  cut(graft, GRAFT_START, GRAFT_ENDS, GRAFT_PATH, ref).andThen((fromGraft) => cut(review, REVIEW_START, REVIEW_ENDS, REVIEW_PATH, ref).map((fromReview) => fromGraft + fromReview));
