// An arm is one model, reached one way, answering one study's packets. A run file belongs to one
// arm, and its identity is checked before a run is resumed so answers from two arms never mix.
//
// The `adapter` field is a digest of what the arm runs:
//   - the harness's own source: the modules that run an arm and the provider's adapter, with every
//     module they import, each as its path and the SHA-256 of its bytes;
//   - for an external command: the command line, the program as PATH resolves it, every argument
//     that is an absolute path to a file, and every module those files import by a relative path,
//     each as the SHA-256 of its bytes;
//   - the adapter revision the operator gave, for a change the files cannot show.
// The Python harness hashed its own two files and only the arguments given as absolute paths, so a
// program found on PATH or a module the adapter imported could change without a new identity.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { aText, anInteger, anObject } from "../evidence/shapes.ts";
import type { Document } from "../wire/document.ts";
import { type Hashes, digestOf } from "./hashes.ts";

export const PROVIDERS = ["jev", "opus", "openrouter-decisions", "external"] as const;
export type Provider = (typeof PROVIDERS)[number];
export type BuiltInProvider = Exclude<Provider, "external">;

export const parseProvider = (value: string): Maybe<Provider> => Maybe.fromNullable(PROVIDERS.find((provider) => provider === value));

/** Schema 1 is the Python harness and its translation; schema 2 is this harness, whose `adapter` digest covers more. */
export const ARM_SCHEMA = 2;

export interface ArmIdentity {
  readonly schema: number;
  /** The digest of the packets file. */
  readonly suite: string;
  readonly provider: string;
  readonly model: string;
  readonly adapter: string;
  readonly adapterRevision: Maybe<string>;
  readonly keyDigest: string;
}

export interface SourceHash {
  readonly name: string;
  readonly sha256: string;
}

export interface ArmSourceHashes {
  /** The harness's own modules, by path from the harness's folder, in path order. */
  readonly harness: readonly SourceHash[];
  /** What an external command runs, in the order found. Empty for a built-in provider. */
  readonly command: readonly SourceHash[];
}

export const adapterDigest = (command: Maybe<readonly string[]>, revision: Maybe<string>, sources: ArmSourceHashes, hashes: Hashes): string =>
  digestOf(
    {
      command: command.map((argv) => [...argv]),
      revision,
      harness: sources.harness.map((source) => [source.name, source.sha256]),
      command_files: sources.command.map((source) => source.sha256),
    },
    hashes,
  );

export const armDocument = (arm: ArmIdentity): Document => ({
  schema: arm.schema,
  suite: arm.suite,
  provider: arm.provider,
  model: arm.model,
  adapter: arm.adapter,
  adapter_revision: arm.adapterRevision,
  key_digest: arm.keyDigest,
});

export const parseArm = (value: unknown): Maybe<ArmIdentity> =>
  anObject.narrow(value).andThen((fields) =>
    Result.struct({
      schema: anInteger.narrow(fields["schema"]).toResult(() => "schema"),
      suite: aText.narrow(fields["suite"]).toResult(() => "suite"),
      provider: aText.narrow(fields["provider"]).toResult(() => "provider"),
      model: aText.narrow(fields["model"]).toResult(() => "model"),
      adapter: aText.narrow(fields["adapter"]).toResult(() => "adapter"),
      adapterRevision: Maybe.fromNullable(fields["adapter_revision"]).match({
        nothing: () => Result.ok<Maybe<string>, string>(Maybe.nothing()),
        some: (revision) => aText.narrow(revision).map((text) => Maybe.some(text)).toResult(() => "adapter_revision"),
      }),
      keyDigest: aText.narrow(fields["key_digest"]).toResult(() => "key_digest"),
    }).toMaybe(),
  );

export type ArmField = "suite" | "provider" | "model" | "adapter" | "adapter_revision" | "key_digest";

export type ArmMismatch =
  /**
   * The run file was started by the Python harness or its translation. Its identity covers that
   * harness's source files, which this harness does not run, so the two cannot be shown to be the
   * same arm and the run is not resumed.
   */
  | { readonly kind: "started-by-earlier-harness"; readonly schema: number }
  | { readonly kind: "another-arm"; readonly differing: readonly ArmField[] };

const differingFields = (saved: ArmIdentity, wanted: ArmIdentity): readonly ArmField[] => {
  const revisionOf = (arm: ArmIdentity): string => arm.adapterRevision.match({ some: (revision) => `given:${revision}`, nothing: () => "not given" });
  const pairs: readonly (readonly [ArmField, boolean])[] = [
    ["suite", saved.suite === wanted.suite],
    ["provider", saved.provider === wanted.provider],
    ["model", saved.model === wanted.model],
    ["adapter", saved.adapter === wanted.adapter],
    ["adapter_revision", revisionOf(saved) === revisionOf(wanted)],
    ["key_digest", saved.keyDigest === wanted.keyDigest],
  ];
  return pairs.filter(([, same]) => !same).map(([field]) => field);
};

/** Whether a saved run belongs to the arm now asked for. */
export const checkSameArm = (saved: ArmIdentity, wanted: ArmIdentity): Result<ArmIdentity, ArmMismatch> => {
  if (saved.schema !== wanted.schema) return Result.err({ kind: "started-by-earlier-harness", schema: saved.schema });
  const differing = differingFields(saved, wanted);
  return differing.length === 0 ? Result.ok(saved) : Result.err({ kind: "another-arm", differing });
};

export const describeArmMismatch = (mismatch: ArmMismatch): string => {
  switch (mismatch.kind) {
    case "started-by-earlier-harness":
      return (
        `the run file was started by another version of the harness (arm schema ${mismatch.schema}; this harness writes ${ARM_SCHEMA}). ` +
        "An arm's identity includes the source of the harness that ran it, and the Python harness's source is not what runs here, " +
        "so the run cannot be resumed. Its answers can still be compared. Collect this arm into a new run file."
      );
    case "another-arm":
      return mismatch.differing.length === 1 && mismatch.differing[0] === "adapter"
        ? "the run file belongs to the same model and packets, but what the arm runs has changed since it began (the harness source, the adapter program or a file it imports). Give the changed arm a new run file."
        : `existing run belongs to another arm or dataset (differs in ${mismatch.differing.join(", ")})`;
    default:
      return unreachable(mismatch, "describeArmMismatch");
  }
};
