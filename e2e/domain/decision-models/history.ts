// The rules that hold a history case to the repository's past: each piece of its evidence must be
// exactly the named lines of a named file at a named commit.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { aList, aText, anInteger, anObject } from "../json/shapes.ts";

/** Where one piece of evidence was taken from: lines `first` to `last`, counted from 1, of the file stored as `blob`. */
export interface SourceExcerpt {
  readonly path: string;
  readonly first: number;
  readonly last: number;
  readonly blob: string;
}

export interface CaseSource {
  readonly caseId: string;
  readonly commit: string;
  readonly excerpts: readonly SourceExcerpt[];
}

/** The parts of a history case the check reads. */
export interface HistoryCase {
  readonly id: string;
  readonly evidence: readonly { readonly id: string; readonly text: string }[];
}

export type HistoryError =
  /** One JSON object names the same field twice; a reader would keep the last and say nothing. */
  | { readonly kind: "duplicate-field"; readonly source: string; readonly field: string }
  | { readonly kind: "history-file-malformed"; readonly source: string; readonly detail: string }
  /** The case ids must be unique, and the same set as the ids of the sources. */
  | { readonly kind: "case-ids-do-not-match-sources" }
  | { readonly kind: "commit-id-not-full"; readonly caseId: string }
  | { readonly kind: "not-a-commit"; readonly caseId: string; readonly commit: string }
  | { readonly kind: "evidence-count-differs"; readonly caseId: string }
  | { readonly kind: "wrong-blob"; readonly caseId: string; readonly evidence: number; readonly path: string }
  | { readonly kind: "line-range-invalid"; readonly caseId: string; readonly evidence: number; readonly path: string }
  | { readonly kind: "evidence-differs"; readonly caseId: string; readonly evidence: number; readonly path: string; readonly first: number; readonly last: number };

export const describeHistoryError = (error: HistoryError): string => {
  switch (error.kind) {
    case "duplicate-field":
      return `${error.source}: duplicate field '${error.field}'`;
    case "history-file-malformed":
      return `${error.source}: ${error.detail}`;
    case "case-ids-do-not-match-sources":
      return "case IDs must be unique and match source IDs";
    case "commit-id-not-full":
      return `${error.caseId}: expected a full Git commit ID`;
    case "not-a-commit":
      return `${error.caseId}: ${error.commit} is not a commit`;
    case "evidence-count-differs":
      return `${error.caseId}: evidence count differs from source ranges`;
    case "wrong-blob":
      return `${error.caseId} E${error.evidence}: wrong blob for ${error.path}`;
    case "line-range-invalid":
      return `${error.caseId} E${error.evidence}: invalid line range for ${error.path}`;
    case "evidence-differs":
      return `${error.caseId} E${error.evidence}: evidence differs from ${error.path}:${error.first}-${error.last}`;
    default:
      return unreachable(error, "describeHistoryError");
  }
};

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\]:,]/g;

/** The first field that one object of a JSON text names twice. */
export const duplicateField = (text: string): Maybe<string> => {
  const tokens = [...text.matchAll(TOKEN)].map((match) => match[0]);
  // One entry for each object or list still open: the fields an object has named so far, or Nothing for a list.
  const open: Maybe<Set<string>>[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token === "{") open.push(Maybe.some(new Set()));
    else if (token === "[") open.push(Maybe.nothing());
    else if (token === "}" || token === "]") open.pop();
    else if (token.startsWith('"') && tokens[index + 1] === ":") {
      const named = Maybe.fromNullable(open.at(-1)).andThen((fields) => fields);
      const field = Result.attempt<unknown>(() => JSON.parse(token)).toMaybe().andThen(aText.narrow);
      if (named.isSome() && field.isSome()) {
        if (named.value.has(field.value)) return field;
        named.value.add(field.value);
      }
    }
  }
  return Maybe.nothing();
};

export const parseHistoryCases = (source: string, json: unknown): Result<readonly HistoryCase[], HistoryError> => {
  const malformed = (detail: string): HistoryError => ({ kind: "history-file-malformed", source, detail });
  return aList
    .narrow(json)
    .toResult(() => malformed("expected a list of cases"))
    .andThen((rows) =>
      Result.all(
        rows.map((row, index) =>
          anObject
            .narrow(row)
            .andThen((fields) =>
              aText.narrow(fields["id"]).andThen((id) =>
                aList.narrow(fields["evidence"]).andThen((entries) => {
                  const evidence = Maybe.values(entries.map((entry) => anObject.narrow(entry).andThen((piece) => aText.narrow(piece["id"]).andThen((pieceId) => aText.narrow(piece["text"]).map((text) => ({ id: pieceId, text }))))));
                  return evidence.length === entries.length ? Maybe.some({ id, evidence }) : Maybe.nothing<HistoryCase>();
                }),
              ),
            )
            .toResult(() => malformed(`case ${index + 1} lacks an id or evidence with an id and a text`)),
        ),
      ),
    );
};

const parseExcerpt = (value: unknown): Maybe<SourceExcerpt> =>
  anObject.narrow(value).andThen((fields) =>
    Result.struct({
      path: aText.narrow(fields["path"]).toResult(() => "path"),
      first: anInteger.narrow(fields["first"]).toResult(() => "first"),
      last: anInteger.narrow(fields["last"]).toResult(() => "last"),
      blob: aText.narrow(fields["blob"]).toResult(() => "blob"),
    }).toMaybe(),
  );

export const parseHistorySources = (source: string, json: unknown): Result<readonly CaseSource[], HistoryError> => {
  const malformed = (detail: string): HistoryError => ({ kind: "history-file-malformed", source, detail });
  return anObject
    .narrow(json)
    .toResult(() => malformed("expected an object of sources by case id"))
    .andThen((sources) =>
      Result.all(
        Object.entries(sources).map(([caseId, raw]) =>
          anObject
            .narrow(raw)
            .andThen((fields) =>
              aText.narrow(fields["commit"]).andThen((commit) =>
                aList.narrow(fields["excerpts"]).andThen((ranges) => {
                  const excerpts = Maybe.values(ranges.map(parseExcerpt));
                  return excerpts.length === ranges.length ? Maybe.some({ caseId, commit, excerpts }) : Maybe.nothing<CaseSource>();
                }),
              ),
            )
            .toResult(() => malformed(`the source of ${caseId} lacks a commit or excerpts with a path, first and last line and blob`)),
        ),
      ),
    );
};

/** Each case with its source, when the case ids are unique and are exactly the ids that have a source. */
export const pairCasesWithSources = (cases: readonly HistoryCase[], sources: readonly CaseSource[]): Result<readonly (readonly [HistoryCase, CaseSource])[], HistoryError> => {
  const byId = new Map(sources.map((source) => [source.caseId, source]));
  const ids = new Set(cases.map((entry) => entry.id));
  const pairs = cases.flatMap((entry) => Maybe.fromNullable(byId.get(entry.id)).match({ some: (source): (readonly [HistoryCase, CaseSource])[] => [[entry, source]], nothing: () => [] }));
  const matched = cases.length > 0 && ids.size === cases.length && byId.size === cases.length && pairs.length === cases.length;
  return matched ? Result.ok(pairs) : Result.err({ kind: "case-ids-do-not-match-sources" });
};

export const isFullCommitId = (commit: string): boolean => /^[0-9a-f]{40}$/.test(commit);

/** A text cut into lines as Python's `str.splitlines` cuts it: at every kind of line break Python knows, with no empty last line after a final break. */
export const pythonSplitLines = (text: string): readonly string[] => {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
};

/**
 * Holds one piece of evidence to its source. `position` counts from 1. The evidence must be named
 * E and its position, and its text must be the file's path, a line break, then the lines.
 */
export const checkExcerpt = (caseId: string, position: number, excerpt: SourceExcerpt, evidence: { readonly id: string; readonly text: string }, blobText: string): Result<SourceExcerpt, HistoryError> => {
  const lines = pythonSplitLines(blobText);
  const { path, first, last } = excerpt;
  if (!(first >= 1 && first <= last && last <= lines.length)) return Result.err({ kind: "line-range-invalid", caseId, evidence: position, path });
  const exact = `${path}\n${lines.slice(first - 1, last).join("\n")}`;
  return evidence.id === `E${position}` && evidence.text === exact ? Result.ok(excerpt) : Result.err({ kind: "evidence-differs", caseId, evidence: position, path, first, last });
};
