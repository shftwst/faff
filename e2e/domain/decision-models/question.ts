// The question a model is asked about a packet: the claim and evidence as one JSON text, the
// instructions, and what each answer means. Only the packet's public fields go into it.

import type { Document } from "../json/document.ts";
import { COMPACT, jsonText } from "../json/json-text.ts";
import type { LabelTexts } from "./label.ts";
import type { Packet } from "./packet.ts";

export interface PublicQuestion {
  /** The claim and the evidence, as compact JSON text. */
  readonly state: string;
  readonly instructions: string;
  readonly criteria: LabelTexts;
}

export const publicQuestion = (packet: Packet): PublicQuestion => ({
  state: jsonText({ claim: packet.claim, evidence: packet.evidence.map((entry) => ({ id: entry.id, text: entry.text })) }, COMPACT),
  instructions: packet.question,
  criteria: packet.options,
});

/** The question in the typed-decision form the providers take: one choice question named `verdict`. */
export const questionDocument = (question: PublicQuestion): Document => ({
  state: question.state,
  questions: {
    verdict: {
      type: "choice",
      instructions: question.instructions,
      criteria: { supported: question.criteria.supported, contradicted: question.criteria.contradicted, insufficient: question.criteria.insufficient },
    },
  },
});
