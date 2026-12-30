// Which build of faff a run used, as far as its records say. A report shows it so a reader can see
// which build was judged. No check reads it: what a build may leave out is not looked up by version.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import type { RunEvidence } from "./run-evidence.ts";
import type { Tracker } from "./tracker.ts";

export type VersionSource = "the run ledger" | "the spec stamps on the tracker";

export interface FaffVersion {
  readonly release: string;
  readonly readFrom: VersionSource;
}

export interface FaffBuild {
  /** The release, such as 0.47.1. Nothing when no record of the run names one, or the spec stamps name several. */
  readonly version: Maybe<FaffVersion>;
  /** The commit of faff the harness installed, which invocation.json records. */
  readonly revision: Maybe<string>;
}

// Prep stamps every spec it posts with a quoted line such as
// "> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high."
const STAMPED_RELEASE = /^> Spec:.*\bfaff (\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/;

const releaseIn = (line: string): Maybe<string> => Maybe.fromNullable(STAMPED_RELEASE.exec(line)).andThen((match) => Maybe.fromNullable(match[1]));

/** Every release the spec stamps in the tracker name, each once. */
export const stampedReleases = (tracker: Tracker): readonly string[] => {
  const texts = [...tracker.comments.map((comment) => comment.body), ...tracker.attachments.map((file) => file.content)];
  return [...new Set(texts.flatMap((text) => Maybe.values(text.split("\n").map(releaseIn))))];
};

const fromStamps = (tracker: Tracker): Maybe<FaffVersion> => {
  const [release, ...others] = stampedReleases(tracker);
  return Maybe.fromNullable(release)
    .filter(() => others.length === 0)
    .map((agreed): FaffVersion => ({ release: agreed, readFrom: "the spec stamps on the tracker" }));
};

/** The ledger's own stamp is taken first: the run's owner writes it. The spec stamps stand in for runs whose ledger has none. */
export const faffBuildOf = (evidence: RunEvidence): FaffBuild => {
  const fromLedger = evidence.run
    .andThen((run) => run.ledger)
    .toMaybe()
    .andThen((ledger) => ledger.faffVersion)
    .map((release): FaffVersion => ({ release, readFrom: "the run ledger" }));
  return {
    version: fromLedger.orElse(() => evidence.tracker.toMaybe().andThen(fromStamps)),
    revision: evidence.invocation.toMaybe().andThen((invocation) => invocation.revision),
  };
};

/** The build as a report shows it. A part the records do not give is null. */
export const faffBuildDocument = (build: FaffBuild): Document => ({
  version: build.version.map((version) => version.release),
  version_read_from: build.version.map((version): string => version.readFrom),
  revision: build.revision,
});
