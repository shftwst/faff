# ADR 0143 — A Commissaire decision's proof is an OpenSSH signature over its canonical payload

- **Status:** Proposed
- **Provenance:** human
- **Date:** 2026-12-30
- **Issue:** FAFF-1546
- **Acceptance:** Implementation merge

## Context

Commissaire's ledger has no record that says someone other than the runner decided something. FAFF-1546 (the first slice of FAFF-1499, which records decisions by a producer other than the runner and refuses an effect or a verdict while a required decision is missing) adds that vocabulary to the v0.4 evidence bundle: a `decision` record and a `required-decision` record. Every writer checks each record against the bundled schemas inside its append lock, so the format of a decision's proof has to be fixed before any writer exists. Left open, it would cost the later slices a second schema change.

The proof has to meet four needs:

- People already hold keys they can sign with, and no new key format or tooling should be needed.
- A signature made for another purpose, such as a git commit or a file, must not be replayable as a decision.
- A verifier must run without secrets and without a heavy dependency.
- A key that signs only on a physical touch must be able to use the same container later, with the touch visible to the verifier.

The alternatives were a bare Ed25519 signature over the canonical bytes (as Commissaire signs its own records), an OpenPGP signature and a JSON web signature. A bare signature needs a key format and tooling that a person does not have. OpenPGP needs `gpg` and a much larger parser. A JSON web signature needs its own key distribution and has no presence flag.

The bytes to sign also had to be settled. The options were the payload without its proof, a separate human-readable statement stored beside the payload, or only a digest of the payload. A separate statement could say something other than the fields beside it. Signing a digest adds a step and protects nothing more, because the signature format hashes the message itself.

## Decision

A decision's proof is an OpenSSH signature over the canonical payload, without its proof, under the namespace `commissaire-decision-v1@shftwst.dev`.

- Signed bytes: take the record's `payload`, remove `authentication.proof`, serialise it with Commissaire's existing canonical serialiser (`canonicalStringify`, which its HMACs and signatures already use) and encode it as UTF-8. Keys are sorted at every level, there is no whitespace, and arrays keep their order. The payload holds only strings, `null` and nested objects and arrays, so these are also the bytes RFC 8785 (the JSON canonicalisation scheme) gives, and a reader in another language can recompute them. The proof covers every field in the payload except itself, including any field a later version adds. It covers nothing in the envelope: the decider signs the decision, and the registering producer's HMAC signs the line.
- Container: the signature format that `ssh-keygen -Y sign` writes. The record holds the base64 of the binary blob, with no armour lines and no line breaks. The blob always begins `U1NIU0lH`, and the schema checks that pattern. To use `ssh-keygen -Y verify`, put the blob between the standard `BEGIN SSH SIGNATURE` and `END SSH SIGNATURE` lines.
- Namespace: `commissaire-decision-v1@shftwst.dev`, in the form the `ssh-keygen` manual recommends for custom namespaces. A signature made under `git` or `file` does not verify under it, so a person's commit-signing key cannot have a commit signature replayed as a decision. The `v1` changes only if the rule for the signed bytes changes. The later writer and check confirm that the namespace inside the signature is this one, not only that the record's `proof.namespace` field says so.
- Key types: the key's type is inside the signature, so the slice that verifies signatures sets which types count, and accepting more types later changes no schema. The starting rule is that an Ed25519 key reaches `signature`, and a security-key Ed25519 key reaches `signature-with-presence` when the presence flag is set. Any other type is left to the signature slice.
- What a verifier needs: the record, the signed bytes recomputed from it, the fixed namespace, the signer list from the base branch, and the public key inside the signature, which must be a key listed for the decider's principal and role. Nothing secret is needed. `node:crypto` alone verified an Ed25519 proof in prep, so the verifier can stay free of dependencies.

This was settled by experiment with throwaway keys (OpenSSH 10.3p1, Node 26). Ed25519, ECDSA P-256 and RSA 3072 signatures verified with `ssh-keygen -Y verify`, which refused a changed message, another principal and the namespace `git`. A `node:crypto` parser read the blob and verified the Ed25519 signature over the recomputed bytes. Security-key signatures with flags `0x01`, `0x00` and `0x05` were built from a software key, and `ssh-keygen` accepted all three. No hardware key was used.

## Consequences

For this slice:

- The two record schemas fix the proof's shape: `format` is `sshsig`, `namespace` is the fixed string above, and `signature` must match the base64 pattern. A record that states a signature method must carry a proof, and a declared record must carry none, so the schema alone refuses an inconsistent pair.
- The committed decision example carries a real signature made with a throwaway key, and only the signature is committed. A test recomputes the signed bytes from the example, verifies the signature with `node:crypto`, and shows the check fails once a payload field changes. No file may hold a private key, and no person's own key may be used.
- A declared decision is recorded but never counts, because no required decision may name `declared` as its minimum.

For the later slices:

- The signature slice recomputes the signed bytes exactly as defined here, checks the namespace inside the signature, checks that the key is listed for the decider's principal and role on the base branch, and sets which key types count. Commissaire's trust file is read only from the base branch today, and no change to the signer list is protected until FAFF-1218 (require human approval for any merge that changes the Commissaire trust file) is built, so a rating is only as strong as that protection.
- The touch-key slice reads the presence flag itself. `ssh-keygen -Y verify` accepts security-key signatures whether or not the touch happened and prints the flags only at debug level, and its allowed-signers option `no-touch-required` is refused as unknown. No requirement may rely on the owner's own signature until that slice has landed.
- The check slice rates a decision from its proof and the signer list, never from the method the record states. A requirement answered only by a declared decision stays missing.
- Changing the rule for the signed bytes means a new namespace version (`v2`).

Accepted trade-offs:

- Verifying an OpenSSH signature needs a small parser for the blob, which is more code than checking a bare signature.
- The proof does not bind a decision to a run, because a decision can be made before the run that registers it. A requirement that names its subject's digest accepts only a decision about those exact bytes. A requirement with a `null` digest also accepts a decision made for an earlier run, so the check slice must set what binds it.
- The decider's independence claim sits inside the signed bytes and never counts. An achieved independence rating cannot sit there and belongs to FAFF-1534 (independent verification as a required check).
