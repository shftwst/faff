// SHA-256 as the harness needs it: the digest the tracker records for an attachment, so two versions
// of a spec can be told apart, and the digest of a captured spec's bytes, which may not be text.

export interface TextDigest {
  /** SHA-256 of the text's UTF-8 bytes, in lower-case hex. */
  sha256Hex(text: string): string;
  /** SHA-256 of the bytes, in lower-case hex. */
  sha256HexOfBytes(bytes: Uint8Array): string;
}
