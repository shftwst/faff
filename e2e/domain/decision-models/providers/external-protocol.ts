// What passes between the harness and an adapter program: one JSON object on the program's standard
// input, naming the protocol, the model and the packet, and one decision on its standard output.

import { Result } from "../../../kernel/result.ts";
import { aText, anObject } from "../../json/shapes.ts";
import { WIRE, jsonText } from "../../json/json-text.ts";
import { type Packet, packetDocument, parsePacket } from "../packet.ts";

export const EXTERNAL_PROTOCOL = 1;

export interface Envelope {
  readonly model: string;
  readonly packet: Packet;
}

export const envelopeText = (envelope: Envelope): string => jsonText({ protocol: EXTERNAL_PROTOCOL, model: envelope.model, packet: packetDocument(envelope.packet) }, WIRE);

export type EnvelopeError = { readonly kind: "envelope-not-an-object" } | { readonly kind: "protocol-unknown" } | { readonly kind: "model-missing" } | { readonly kind: "packet-malformed" };

export const describeEnvelopeError = (error: EnvelopeError): string => {
  switch (error.kind) {
    case "envelope-not-an-object":
      return "the request on standard input is not a JSON object";
    case "protocol-unknown":
      return "Unknown suite protocol";
    case "model-missing":
      return "the request names no model";
    case "packet-malformed":
      return "the request's packet lacks a question, the three options, a claim or evidence";
  }
};

/** Reads a request as an adapter program receives it. Fields of the packet beyond the public four are left behind. */
export const parseEnvelope = (json: unknown): Result<Envelope, EnvelopeError> =>
  anObject
    .narrow(json)
    .toResult((): EnvelopeError => ({ kind: "envelope-not-an-object" }))
    .andThen((fields) => {
      if (fields["protocol"] !== EXTERNAL_PROTOCOL) return Result.err<EnvelopeError>({ kind: "protocol-unknown" });
      return aText
        .narrow(fields["model"])
        .toResult((): EnvelopeError => ({ kind: "model-missing" }))
        .andThen((model) =>
          parsePacket(fields["packet"])
            .map((packet) => ({ model, packet }))
            .toResult((): EnvelopeError => ({ kind: "packet-malformed" })),
        );
    });
