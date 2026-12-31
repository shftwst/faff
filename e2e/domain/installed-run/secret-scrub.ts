// Keeping secrets out of what a run leaves behind. The harness's own credential stays out of the
// agent's shell, but the review gateway's key must reach it, so anything the agent wrote may hold
// the key: every kept file is swept, and the repository's history is searched.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { mapText } from "../json/document-value.ts";
import type { Document, DocumentValue } from "../json/document.ts";

export const REDACTED = "[redacted]";

/** The values of the named variables that are set and not empty. */
export const secretsIn = (environment: ReadonlyMap<string, string>, names: readonly string[]): readonly string[] =>
  names.flatMap((name) => Maybe.fromNullable(environment.get(name)).filter((value) => value !== "").match({ some: (value) => [value], nothing: () => [] }));

export const redactText = (text: string, secrets: readonly string[]): string => secrets.reduce((clean, secret) => clean.replaceAll(secret, () => REDACTED), text);

export const redactValue = (value: DocumentValue, secrets: readonly string[]): DocumentValue => mapText(value, (text) => redactText(text, secrets));

export const redactDocument = (document: Document, secrets: readonly string[]): Document =>
  Object.fromEntries(Object.entries(document).map(([key, value]) => [redactText(key, secrets), redactValue(value, secrets)]));

/** A file inside a git folder is left as it is: rewriting git's own files would corrupt the repository. History is searched instead. */
export const isSweptFile = (pathParts: readonly string[]): boolean => !pathParts.some((part) => part.endsWith(".git"));

/** What the search of one repository's history showed. */
export type HistorySearch =
  | { readonly kind: "clean"; readonly repository: string }
  | { readonly kind: "no-repository"; readonly repository: string }
  | { readonly kind: "holds-secret"; readonly repository: string }
  /** The search did not run to an answer, so the history is not known to be clean. */
  | { readonly kind: "not-established"; readonly repository: string; readonly detail: string };

/** Why a run folder is not safe to keep. */
export type KeptFilesFault =
  | { readonly kind: "secret-in-history"; readonly repositories: readonly string[] }
  | { readonly kind: "history-not-searched"; readonly repository: string; readonly detail: string }
  | { readonly kind: "files-not-swept"; readonly detail: string };

export const describeKeptFilesFault = (fault: KeptFilesFault): string => {
  switch (fault.kind) {
    case "secret-in-history":
      return `a secret is in the git history of ${fault.repositories.join(" and ")}`;
    case "history-not-searched":
      return `the git history of ${fault.repository} could not be searched for secrets (${fault.detail}), so it is not known to be clean`;
    case "files-not-swept":
      return `the kept files could not be swept for secrets (${fault.detail})`;
    default:
      return unreachable(fault, "describeKeptFilesFault");
  }
};

/** A secret found counts before a search that failed: it is the more certain reason to delete the folder. */
export const historyFault = (searches: readonly HistorySearch[]): Maybe<KeptFilesFault> => {
  const holding = searches.flatMap((search) => (search.kind === "holds-secret" ? [search.repository] : []));
  if (holding.length > 0) return Maybe.some({ kind: "secret-in-history", repositories: holding });
  return Maybe.first(searches.flatMap((search) => (search.kind === "not-established" ? [search] : []))).map((search) => ({ kind: "history-not-searched", repository: search.repository, detail: search.detail }));
};
