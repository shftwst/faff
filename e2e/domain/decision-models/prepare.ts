// Turns the cases of one or more files into a study: blinded packets in a seeded order, and the
// answer key that grades them, with whole groups assigned to calibration or holdout.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { AnswerKey, KeyRow, Split } from "./answer-key.ts";
import { keyDigest } from "./answer-key.ts";
import type { ReviewCase } from "./case.ts";
import { type Hashes, digestOf } from "./hashes.ts";
import { type PacketManifest, suiteDigest } from "./manifest.ts";
import { type IdentifiedPacket, packetId, packetOf } from "./packet.ts";
import { pythonShuffled } from "./shuffle.ts";

export const DEFAULT_SEED = "review-decisions-v1";

export interface Corpus {
  /** The file's name without its folder or extension. */
  readonly name: string;
  readonly cases: readonly ReviewCase[];
}

export interface PreparedStudy {
  readonly manifest: PacketManifest;
  readonly key: AnswerKey;
}

export type PrepareError =
  /** Two cases show a model exactly the same packet. */
  | { readonly kind: "duplicate-packet"; readonly caseId: string; readonly corpus: string }
  | { readonly kind: "duplicate-case-id"; readonly caseId: string }
  /** A study needs a calibration group and a holdout group at the least. */
  | { readonly kind: "too-few-groups"; readonly groups: number };

export const describePrepareError = (error: PrepareError): string => {
  switch (error.kind) {
    case "duplicate-packet":
      return `case ${error.caseId} in ${error.corpus} has the same claim and evidence as an earlier case`;
    case "duplicate-case-id":
      return `case id ${error.caseId} is used twice`;
    case "too-few-groups":
      return `need at least two independent case groups; found ${error.groups}`;
  }
};

/** A file's name without its folder or its last extension, as Python's `Path.stem` gives it. */
export const corpusNameOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/**
 * The groups that calibrate: a third of them, rounded down and at least one, taken in the order of
 * the digest of the seed with the group's name. The rest are held out.
 */
export const calibrationGroups = (groups: readonly string[], seed: string, hashes: Hashes): ReadonlySet<string> => {
  const ranked = groups.map((group) => ({ group, rank: digestOf([seed, group], hashes) })).toSorted((left, right) => byText(left.rank, right.rank));
  return new Set(ranked.slice(0, Math.max(1, Math.floor(groups.length / 3))).map((entry) => entry.group));
};

interface Unsplit {
  readonly identified: IdentifiedPacket;
  readonly reviewCase: ReviewCase;
  readonly corpus: string;
}

const collect = (corpora: readonly Corpus[], hashes: Hashes): Result<readonly Unsplit[], PrepareError> => {
  const collected: Unsplit[] = [];
  const packetIds = new Set<string>();
  const caseIds = new Set<string>();
  for (const corpus of corpora) {
    for (const reviewCase of corpus.cases) {
      const packet = packetOf(reviewCase);
      const id = packetId(packet, hashes);
      if (packetIds.has(id)) return Result.err({ kind: "duplicate-packet", caseId: reviewCase.id, corpus: corpus.name });
      if (caseIds.has(reviewCase.id)) return Result.err({ kind: "duplicate-case-id", caseId: reviewCase.id });
      packetIds.add(id);
      caseIds.add(reviewCase.id);
      collected.push({ identified: { id, packet }, reviewCase, corpus: corpus.name });
    }
  }
  return Result.ok(collected);
};

export const prepareStudy = (corpora: readonly Corpus[], seed: string, hashes: Hashes): Result<PreparedStudy, PrepareError> =>
  collect(corpora, hashes).andThen((collected) => {
    const groups = [...new Set(collected.map((entry) => entry.reviewCase.group))];
    if (groups.length < 2) return Result.err({ kind: "too-few-groups", groups: groups.length });
    const calibration = calibrationGroups(groups, seed, hashes);
    const splitOf = (group: string): Split => (calibration.has(group) ? "calibration" : "holdout");
    const rows: readonly KeyRow[] = collected.map(({ identified, reviewCase, corpus }) => ({
      packetId: identified.id,
      caseId: reviewCase.id,
      group: reviewCase.group,
      expected: reviewCase.expected,
      basis: reviewCase.basis,
      corpus,
      split: splitOf(reviewCase.group),
    }));
    const byId = new Map(collected.map((entry) => [entry.identified.id, entry.identified]));
    const order = pythonShuffled([...byId.keys()].toSorted(byText), seed, hashes.sha512);
    const manifest: PacketManifest = { keyDigest: keyDigest(rows, hashes), packets: Maybe.values(order.map((id) => Maybe.fromNullable(byId.get(id)))) };
    return Result.ok({ manifest, key: { suite: suiteDigest(manifest, hashes), rows } });
  });
