// The digest the tracker records for an attachment, so two versions of a spec can be told apart.

export interface TextDigest {
  /** SHA-256 of the text's UTF-8 bytes, in lower-case hex. */
  sha256Hex(text: string): string;
}
