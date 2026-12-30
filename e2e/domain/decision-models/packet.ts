// A packet is what a decision model is shown: the question, what each answer means, the claim and
// the evidence. It carries nothing that tells the expected answer. Its id is the SHA-256 of its
// canonical JSON text.

import { Maybe } from "../../kernel/maybe.ts";
import { aList, aText, anObject } from "../evidence/shapes.ts";
import type { Document } from "../wire/document.ts";
import type { EvidenceEntry, ReviewCase } from "./case.ts";
import { type Hashes, digestOf } from "./hashes.ts";
import { type LabelTexts, OPTION_DEFINITIONS, QUESTION } from "./label.ts";

export interface Packet {
  readonly question: string;
  readonly options: LabelTexts;
  readonly claim: string;
  readonly evidence: readonly EvidenceEntry[];
}

export interface IdentifiedPacket {
  readonly id: string;
  readonly packet: Packet;
}

export const packetOf = (reviewCase: ReviewCase): Packet => ({ question: QUESTION, options: OPTION_DEFINITIONS, claim: reviewCase.claim, evidence: reviewCase.evidence });

const labelTextsDocument = (texts: LabelTexts): Document => ({ supported: texts.supported, contradicted: texts.contradicted, insufficient: texts.insufficient });

/** The packet as the packets file holds it and as an adapter program receives it. */
export const packetDocument = (packet: Packet): Document => ({
  question: packet.question,
  options: labelTextsDocument(packet.options),
  claim: packet.claim,
  evidence: packet.evidence.map((entry) => ({ id: entry.id, text: entry.text })),
});

export const packetId = (packet: Packet, hashes: Hashes): string => digestOf(packetDocument(packet), hashes);

const parseLabelTexts = (value: unknown): Maybe<LabelTexts> =>
  anObject
    .narrow(value)
    .filter((texts) => Object.keys(texts).length === 3)
    .andThen((texts) =>
      aText
        .narrow(texts["supported"])
        .andThen((supported) => aText.narrow(texts["contradicted"]).andThen((contradicted) => aText.narrow(texts["insufficient"]).map((insufficient) => ({ supported, contradicted, insufficient })))),
    );

const parseEntry = (value: unknown): Maybe<EvidenceEntry> => anObject.narrow(value).andThen((entry) => aText.narrow(entry["id"]).andThen((id) => aText.narrow(entry["text"]).map((text) => ({ id, text }))));

const parseEntries = (value: unknown): Maybe<readonly EvidenceEntry[]> =>
  aList.narrow(value).andThen((rows) => {
    const entries = Maybe.values(rows.map(parseEntry));
    return entries.length === rows.length ? Maybe.some(entries) : Maybe.nothing();
  });

/**
 * Reads the four public fields of a packet: a question, a meaning for each of exactly the three
 * answers, a claim, and evidence entries with an id and a text. Any other field is left behind,
 * so nothing beyond the public fields can travel on to a model.
 */
export const parsePacket = (value: unknown): Maybe<Packet> =>
  anObject.narrow(value).andThen((fields) =>
    aText
      .narrow(fields["question"])
      .andThen((question) =>
        parseLabelTexts(fields["options"]).andThen((options) => aText.narrow(fields["claim"]).andThen((claim) => parseEntries(fields["evidence"]).map((evidence) => ({ question, options, claim, evidence })))),
      ),
  );

const fieldCount = (value: unknown): number => anObject.narrow(value).match({ some: (fields) => Object.keys(fields).length, nothing: () => 0 });

/** Whether a packet read by `parsePacket` held nothing besides its public fields. */
export const hasOnlyPublicFields = (value: unknown): boolean =>
  anObject
    .narrow(value)
    .filter((fields) => Object.keys(fields).length === 4)
    .andThen((fields) => aList.narrow(fields["evidence"]))
    .match({ some: (entries) => entries.every((entry) => fieldCount(entry) === 2), nothing: () => false });
