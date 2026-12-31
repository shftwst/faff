// The packets file: every packet of a study under its id, in the order they are presented, with the
// digest of the answer key they were prepared with. It holds no answers.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { aText, anObject } from "../json/shapes.ts";
import type { Document } from "../json/document.ts";
import { type Hashes, digestOf } from "./hashes.ts";
import { orderedDocument } from "../json/json-text.ts";
import { type IdentifiedPacket, hasOnlyPublicFields, packetDocument, packetId, parsePacket } from "./packet.ts";

export const MANIFEST_SCHEMA = 1;

export interface PacketManifest {
  readonly keyDigest: string;
  /** In presentation order. */
  readonly packets: readonly IdentifiedPacket[];
}

export const manifestDocument = (manifest: PacketManifest): Document => ({
  schema: MANIFEST_SCHEMA,
  key_digest: manifest.keyDigest,
  packets: orderedDocument(manifest.packets.map(({ id, packet }) => [id, packetDocument(packet)])),
});

/** The identity of a study's packets: the digest of the whole packets file. Run files and the answer key name it. */
export const suiteDigest = (manifest: PacketManifest, hashes: Hashes): string => digestOf(manifestDocument(manifest), hashes);

export type ManifestError =
  | { readonly kind: "manifest-malformed"; readonly source: string; readonly detail: string }
  /** The packet's content does not hash to the id it is filed under: it was changed after it was prepared. */
  | { readonly kind: "packet-hash-mismatch"; readonly source: string; readonly packetId: string };

export const describeManifestError = (error: ManifestError): string =>
  error.kind === "manifest-malformed" ? `${error.source} is not a packet manifest: ${error.detail}` : `${error.source}: packet hash mismatch for ${error.packetId}; the packet was changed after it was prepared`;

const KNOWN_FIELDS: readonly string[] = ["schema", "key_digest", "packets"];

/** Reads a packets file and holds every packet to its id. */
export const parseManifest = (source: string, json: unknown, hashes: Hashes): Result<PacketManifest, ManifestError> => {
  const malformed = (detail: string): Result<PacketManifest, ManifestError> => Result.err({ kind: "manifest-malformed", source, detail });
  const fields = anObject.narrow(json);
  if (fields.isNothing()) return malformed("it is not an object");
  // A field this harness does not know would be left out of the suite digest, and the digest would no longer name the file.
  const unknown = Object.keys(fields.value).find((name) => !KNOWN_FIELDS.includes(name));
  if (Maybe.fromNullable(unknown).isSome()) return malformed(`it has a field this harness does not know (${unknown})`);
  if (fields.value["schema"] !== MANIFEST_SCHEMA) return malformed(`its schema is not ${MANIFEST_SCHEMA}`);
  const keyDigest = aText.narrow(fields.value["key_digest"]);
  if (keyDigest.isNothing()) return malformed("it has no key_digest");
  const filed = anObject.narrow(fields.value["packets"]).map((packets) => Object.entries(packets));
  if (filed.isNothing() || filed.value.length === 0) return malformed("it holds no packets");
  const packets: IdentifiedPacket[] = [];
  for (const [id, raw] of filed.value) {
    const packet = parsePacket(raw);
    if (packet.isNothing()) return malformed(`packet ${id} lacks a question, the three options, a claim or evidence`);
    // A field beyond the public ones is not in the typed packet, so it is refused here and cannot slip past the hash.
    if (!hasOnlyPublicFields(raw) || packetId(packet.value, hashes) !== id) return Result.err({ kind: "packet-hash-mismatch", source, packetId: id });
    packets.push({ id, packet: packet.value });
  }
  return Result.ok({ keyDigest: keyDigest.value, packets });
};
