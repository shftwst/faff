// A review-decision case as its author writes it: a claim, the evidence for it, the expected answer
// and the reason for that answer. Cases come from a file that holds a list of them.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonObject, aList, aText, anObject } from "../evidence/shapes.ts";
import { type Label, parseLabel } from "./label.ts";

export interface EvidenceEntry {
  readonly id: string;
  readonly text: string;
}

export interface ReviewCase {
  readonly id: string;
  /** Related cases share a group, and a group is never split between calibration and holdout. */
  readonly group: string;
  readonly claim: string;
  readonly evidence: readonly EvidenceEntry[];
  readonly expected: Label;
  /** Why the expected answer is right, for an independent reviewer. */
  readonly basis: string;
}

export type CaseProblem =
  | { readonly kind: "not-an-object" }
  | { readonly kind: "field-missing"; readonly field: "id" | "group" | "claim" | "basis" }
  | { readonly kind: "expected-not-a-label" }
  | { readonly kind: "evidence-missing" }
  /** An evidence entry must hold exactly an id and a text, both with something in them. */
  | { readonly kind: "evidence-malformed"; readonly entry: number }
  | { readonly kind: "evidence-id-repeated" };

export type CaseError =
  | { readonly kind: "not-a-case-list"; readonly source: string }
  /** `position` counts from 1. */
  | { readonly kind: "case-invalid"; readonly source: string; readonly position: number; readonly problem: CaseProblem };

const describeProblem = (problem: CaseProblem): string => {
  switch (problem.kind) {
    case "not-an-object":
      return "is not an object";
    case "field-missing":
      return `needs ${problem.field}`;
    case "expected-not-a-label":
      return "has an expected answer that is not supported, contradicted or insufficient";
    case "evidence-missing":
      return "has no evidence";
    case "evidence-malformed":
      return `has evidence entry ${problem.entry} that is not exactly an id and a text`;
    case "evidence-id-repeated":
      return "repeats an evidence id";
  }
};

export const describeCaseError = (error: CaseError): string =>
  error.kind === "not-a-case-list" ? `${error.source}: expected a list of at least one case` : `${error.source}: case ${error.position} ${describeProblem(error.problem)}`;

/** Text with something in it besides spaces. */
export const filledText = (value: unknown): Maybe<string> => aText.narrow(value).filter((text) => text.trim() !== "");

const parseEvidenceEntry = (value: unknown): Maybe<EvidenceEntry> =>
  anObject
    .narrow(value)
    .filter((entry) => Object.keys(entry).length === 2)
    .andThen((entry) => filledText(entry["id"]).andThen((id) => filledText(entry["text"]).map((text) => ({ id, text }))));

const parseEvidence = (value: unknown): Result<readonly EvidenceEntry[], CaseProblem> => {
  const listed = aList.narrow(value).filter((entries) => entries.length > 0);
  if (listed.isNothing()) return Result.err({ kind: "evidence-missing" });
  const entries: EvidenceEntry[] = [];
  for (const [index, raw] of listed.value.entries()) {
    const entry = parseEvidenceEntry(raw);
    if (entry.isNothing()) return Result.err({ kind: "evidence-malformed", entry: index + 1 });
    entries.push(entry.value);
  }
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) return Result.err({ kind: "evidence-id-repeated" });
  return Result.ok(entries);
};

const field = (row: JsonObject, name: "id" | "group" | "claim" | "basis"): Result<string, CaseProblem> => filledText(row[name]).toResult(() => ({ kind: "field-missing", field: name }));

const parseCase = (value: unknown): Result<ReviewCase, CaseProblem> =>
  anObject
    .narrow(value)
    .toResult((): CaseProblem => ({ kind: "not-an-object" }))
    .andThen((row) =>
      Result.struct({
        id: field(row, "id"),
        group: field(row, "group"),
        claim: field(row, "claim"),
        basis: field(row, "basis"),
        expected: parseLabel(row["expected"]).toResult((): CaseProblem => ({ kind: "expected-not-a-label" })),
        evidence: parseEvidence(row["evidence"]),
      }),
    );

/** The cases of one file. `source` names the file in an error. */
export const parseCases = (source: string, json: unknown): Result<readonly ReviewCase[], CaseError> => {
  const listed = aList.narrow(json).filter((rows) => rows.length > 0);
  if (listed.isNothing()) return Result.err({ kind: "not-a-case-list", source });
  return Result.all(listed.value.map((row, index) => parseCase(row).mapErr((problem): CaseError => ({ kind: "case-invalid", source, position: index + 1, problem }))));
};
