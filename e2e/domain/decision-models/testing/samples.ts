// Test support: small cases, packets and answers to build studies from.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { ReviewCase } from "../case.ts";
import type { Decision, LabelProbability, UsageCounter } from "../decision.ts";
import type { Hashes } from "../hashes.ts";
import type { Label } from "../label.ts";

export const HASHES: Hashes = {
  sha256Hex: (text) => createHash("sha256").update(text, "utf8").digest("hex"),
  sha512: (bytes) => new Uint8Array(createHash("sha512").update(bytes).digest()),
};

export const reviewCase = (id: string, group: string, expected: Label, more: Partial<ReviewCase> = {}): ReviewCase => ({
  id,
  group,
  claim: `The claim of ${id}.`,
  evidence: [{ id: "E1", text: `what was observed for ${id}` }],
  expected,
  basis: `why ${id} is ${expected}`,
  ...more,
});

/** A case as its file holds it. */
export const caseRow = (reviewCase: ReviewCase): Record<string, unknown> => ({ ...reviewCase, evidence: reviewCase.evidence.map((entry) => ({ ...entry })) });

export interface DecisionExtras {
  readonly model?: string;
  readonly confidence?: number;
  readonly probabilities?: readonly LabelProbability[];
  readonly usage?: readonly UsageCounter[];
}

export const decision = (label: Label, extras: DecisionExtras = {}): Decision => ({
  label,
  model: extras.model ?? "model-1",
  confidence: Maybe.fromNullable(extras.confidence),
  usage: extras.usage ?? [],
  probabilities: Maybe.fromNullable(extras.probabilities),
});

export const distribution = (supported: number, contradicted: number, insufficient: number): readonly LabelProbability[] => [
  { label: "supported", probability: supported },
  { label: "contradicted", probability: contradicted },
  { label: "insufficient", probability: insufficient },
];

/** What a result holds, or a failed assertion that shows the error. */
export const valueOf = <T, E>(result: Result<T, E>): T => result.match({ ok: (value) => value, err: (error) => assert.fail(`expected a value, got the error ${JSON.stringify(error)}`) });

export const errorOf = <T, E>(result: Result<T, E>): E => result.match({ ok: (value) => assert.fail(`expected an error, got the value ${JSON.stringify(value)}`), err: (error) => error });
