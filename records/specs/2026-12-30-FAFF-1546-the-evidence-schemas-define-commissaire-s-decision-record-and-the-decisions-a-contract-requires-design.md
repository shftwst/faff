# FAFF-1546: The evidence schemas define Commissaire's decision record and the decisions a contract requires

> Spec: faffter-dark-nlspec · 2026-12-30 · interactive · claude-code/unknown · faff 0.48.1 · confidence: high. Full spec on Linear FAFF-1546.

This specification is for the build agent that adds Commissaire's decision vocabulary to the v0.4 evidence bundle, and for the people who review that change. It covers two new kinds of ledger record (a decision, and a required decision added during a run), an optional list of required decisions on the admission, an optional record of the decision check on Commissaire's two verdicts, the format of a decision's proof, and the list of record kinds. [FAFF-1499](https://linear.app/shftwst/issue/FAFF-1499) (Commissaire records a decision by a producer other than the runner and refuses an effect or a verdict while a required decision is missing) builds the commands and the check on this vocabulary in later slices. This ticket blocks it and merges first.

Line numbers are at `main` commit `20d706c13` (28 December 2026). Library paths are under `plugin/skills/faff/bin/lib/` unless given in full. "The v0.4 trees" means `verification/evidence/v0.4/` and its byte-identical copy `plugin/skills/faff/contracts/evidence-v0.4/`, and likewise for v0.3. Dates are UTC.

**Decisions this spec builds on.** The operator took these on 28 December 2026 (the ticket's description and the comment on FAFF-1499 of that date). They are settled and this spec does not reopen them.

| Decision | What the operator decided |
|---|---|
| The decision record's shape | Every approval, waiver and verification verdict carries meaning, subject, producer, authentication, independence and context, as the draft second addendum to the v5 design (a working draft kept outside the repository) sets them out: meaning is approve, reject, amend or waive, a waiver and an amendment carry a reason, and a waiver carries its scope and expiry; the producer is the principal, its kind (person or agent) and the authority or lane it acted under; independence is the achieved vector relative to the claimant; context is contract revision, rule version and time |
| Authentication | A recorded property with four values, `declared`, `credential`, `signature` and `signature-with-presence`, as a closed field on each decision; a contract may set a minimum per decision. This spec lets a decision state three of them (section 6) |
| Independence | Independence that the checked party reports about itself is only a claim. It counts when another producer writes it, or when Commissaire derives it from facts it can verify. Four named levels are the starting vocabulary: separate call, separate custody, diverse and qualified, different operator |
| Proof on the decision | A decision counts as made by someone other than the runner through a proof it carries. Any admitted producer may register it, the runner included, and Commissaire rates it from the proof and a signer list read from the base branch. This amends the wording of 24 December 2026, "registered by an admitted producer other than the runner" |
| A declared decision never counts | A declared decision, a name nothing verifies, is recorded and never satisfies a requirement |
| Add during the run, never remove | Required decisions are listed at admission and more may be added during the run; none may be removed. Deriving them from conditions is [FAFF-1548](https://linear.app/shftwst/issue/FAFF-1548) (a contract derives its required decisions from conditions over recorded facts, through a policy function it supplies) |
| What FAFF-1499 takes on | A reason on every decision, who may make each required decision, and whether a requirement holds the effect and the verdict or only the verdict; it also records what each decision is about. Tying a decision to the exact effect it permits, effect identity and grants that are used up are [FAFF-1547](https://linear.app/shftwst/issue/FAFF-1547) (a grant names the effect it permits, each effect has one identity, and a grant is used up by the effect it covers), which follows |
| Signature first | The first proof built is a signature from a key listed on the base branch; a key that signs only on a physical touch follows as its own slice, before anything relies on the owner's own signature |

## 1. WHY: problem and principles

**How it works after this change.** The v0.4 bundle, which the CLI uses to check every anchor and every Commissaire record a writer appends, gains two record kinds for `declared-effects.jsonl`. A `decision` record says what a person or an agent decided (approve, reject, amend or waive), what it was about (a subject kind and the SHA-256 of its bytes), who decided (principal, person or agent, role and authority), how they were authenticated, the independence claimed, the context (unit, contract revision, rule version, time and a reference), a reason and, for a waiver, its scope and expiry. Its proof, when it has one, is an OpenSSH signature over the decision's canonical bytes under a namespace kept for decisions, from a key that a signer list on the base branch will name. A `required-decision` record adds one required decision during a run, and the admission may list required decisions from the start. Commissaire's effect decision and its concluding verdict each gain an optional record of the check that will read them. Nothing writes or reads any of these yet: FAFF-1499's later slices add the command that records a decision, the check that holds an effect or the verdict, and the signature verifier.

**Problem.** Commissaire's ledger has seven record kinds and none can say that someone other than the runner decided something (`commissaire.ts`, lines 117 to 126); an admission records the producer, the contract revision, an effect scope, a key fingerprint and the time, and nothing a contract could require (line 839). Every writer checks each record against the bundled schemas inside its append lock and refuses one that fails (`commissaire.ts`, lines 187 to 214; `evidence.js`, lines 339 to 346), so the vocabulary has to ship before any writer (`verification/evidence/README.md`, lines 52 to 55). This ticket ships it, with the proof's format settled by experiment, so the slice that records and checks decisions needs no further schema change.

**Design principles**

* **Vocabulary only.** No writer, reader, command, check, copy list or custody roster changes. The one code edit is the list of record kinds.
* **The record carries its proof; the check rates it.** The authentication a record states is what the registering producer reports. Only a proof and the base-branch signer list can lift a decision above `declared`, and only in the later check.
* **A declared decision cannot count, by construction.** No required decision can name `declared` as its minimum, a record that claims a signature must carry one, and a declared record carries no proof.
* **Nothing specific to software delivery.** Subject kinds, roles, units, scopes and reasons are opaque strings that Commissaire compares and never interprets (FAFF-1499's constraint).
* **The schema checks shape; later code checks meaning.** Rules that need the run, the signer list or other records, such as unique ids, a decision's unit matching its record's unit and signature validity, belong to the later writer and check. Each schema's `description` names them, as `human-only-acs` and `review-acceptance` do.
* **Composed files are generated, never edited by hand.**
* **v0.3 does not change and keeps its seven kinds.** No committed anchor changes its result.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `verification/evidence/README.md` (lines 39 to 58, changelog from line 75) | Markdown | The versioning rule, vocabulary sequencing and the changelog |
| `commissaire.ts` `KIND_AUTHOR` (lines 117 to 126) and its `.js` emit | TypeScript | The list of record kinds and the author of each |
| `scripts/evidence-v0.3-compose.mjs` (lines 97 to 123, 158 and 226) | JavaScript | Fills each per-kind source's envelope and author from `KIND_AUTHOR` and composes `declared-effect.schema.json` for both versions |
| `evidence.js` `classifySchemaChange` (lines 461 to 521), `validateAnchorDir` (lines 585 to 633) | JavaScript | The additive-change classifier and the anchor validator |
| `effects.js` `declaredEffectViolations` (lines 135 to 138 and 179 to 205) | JavaScript | The ledger line validator that runs beside the schema |
| `producer-auth.ts` `canonicalStringify` (lines 111 to 124) | TypeScript | The canonical serialiser Commissaire's HMACs and signatures already cover |
| `contract-engine.js` and `plugin/skills/faff/contracts/validate-schema.mjs` | JavaScript | The two subset validators: `type`, `required`, `properties`, `enum`, `additionalProperties`, `items`, `minItems`, `maxItems`, `pattern` and `discriminator`, with no `uniqueItems`, `minLength` or `$ref` |
| `verification/evidence/v0.4/logs.md` (lines 91 to 103) | Markdown | The table of schema-3 record kinds |
| `verification/commissaire-facade/README.md` (lines 66 to 71) | Markdown | The facade reference's own versioning policy |

**Scope.** The change sits in the evidence vocabulary: the v0.4 trees, the list of record kinds, the evidence README and tests.

## 2. OUT OF SCOPE

* **The command that records a decision, and the check that holds an effect or the verdict.** The check slice. Extension point: a new Commissaire verb, and a pure check in `decision-policy.ts` whose result the verbs record as `decision_check`. That slice also sets what a recorded reject or waiver does to a requirement and how `audit verify` treats the new kinds.
* **Verifying a signature against the signer list.** The signature slice, with the signer list's format and where the governor reads it. Commissaire's trust file is read only from the base branch today (`commissaire-trust.ts`, lines 1 to 14), main has no `.commissaire/trust.toml`, and [FAFF-1218](https://linear.app/shftwst/issue/FAFF-1218) (require human approval for any merge that changes the Commissaire trust file, in Todo) is the ticket that will protect that file; until it is built, nothing does. Extension point: `commissaire-trust.ts`.
* **Rating a touch key.** The touch-key slice reads the presence flag (section 3, "The proof").
* **Recording the spec admission as a decision.** The spec admission slice. The spec admission binds two digests, the spec and the review history (`spec-review-admission.ts`, lines 11 to 14), and the decision record has one subject, so that slice chooses the subject. Extension point: `spec-review-admission.ts`.
* **Turning the acceptance record of [FAFF-1500](https://linear.app/shftwst/issue/FAFF-1500) (a code review cannot pass with an open finding or a serious risk that only the builder accepted) into a decision record.** The follow-up FAFF-1499's comment names. Section 3 compares the two records.
* **Effect parameters, one identity per effect, grants that are used up.** FAFF-1547. A grant still matches an effect on kind and target and covers every later matching effect (`decision-policy.ts`, lines 121 to 126 and 151 to 166).
* **Requirements derived from conditions.** FAFF-1548.
* **An independence minimum on a required decision, and Commissaire working out independence.** [FAFF-1534](https://linear.app/shftwst/issue/FAFF-1534) (independent verification as a required check). Adding the field later is an in-place change, schema first.
* **A risk class and its floors.** [FAFF-1531](https://linear.app/shftwst/issue/FAFF-1531) (a change carries a risk class and is refused acceptance below that class's minimums) decides when faff adds a requirement.
* **An amendment's earlier digest.** Not adopted; [FAFF-1535](https://linear.app/shftwst/issue/FAFF-1535) (a change's contract cites an approved requirements version as its parent) is where an amendment of an inherited criterion first needs it.
* **The facade reference.** No file under `verification/commissaire-facade/` changes; [FAFF-1282](https://linear.app/shftwst/issue/FAFF-1282) (publish the next version of the facade reference so admission records may carry the governor's custody field) and the check slice publish its next versions. Section 3 says how the two fit.
* **A credential proof.** No format exists, so a decision cannot claim `credential` yet (section 6). Extension point: the `authentication` discriminator in `decision.schema.json`.
* **Where a decision made outside a run lives, and what ends the risk accepted on [FAFF-1508](https://linear.app/shftwst/issue/FAFF-1508) (whether an attended run may merge on records no custody stamp covers).** Both are open on FAFF-1499 and not needed here.
* **A uniqueness keyword in the subset validators.** Unique requirement ids stay a writer rule.
* **v0.3.** v0.3 keeps its seven kinds and rejects the new ones, as it rejects `review-acceptance.json`.
* **Eval coverage.** No skill prose and no judgement seam change, so no eval case or sweep is needed.

## 3. WHAT: vocabulary, types and interfaces

**Vocabulary**

| Term | Meaning |
|---|---|
| Decision | A `decision` record: one exercise of authority by a principal about one subject |
| Decider | The principal who decided. The adopted shape calls this field the producer; it is named `decider` because Commissaire already uses "producer" for the party admitted to write records |
| Registering producer | The admitted producer that appends the record, named by the envelope's `producer_id`; the runner may be it |
| Required decision | A decision the contract requires before an effect or the concluding verdict, listed at admission or added during the run by a `required-decision` record |
| Signed bytes | The decision's canonical bytes, which the proof signs (below) |
| Decision digest | The SHA-256 of the signed bytes |
| Signer list | Principals with their kind, roles and public keys, read from the base branch by the signature slice |
| The later slices | FAFF-1499's slices after this one, named in its comment of 28 December 2026 and not yet filed: the check slice (the command that records a decision, and the check that holds an effect or the verdict), the signature slice (verifying a signature against the signer list), the touch-key slice (rating a key that signs only on a touch) and the spec admission slice (recording the spec admission as a decision) |

**Text patterns.** The regular expressions themselves; escape them in JSON. Each matches in linear time.

| Name | Pattern | Used for |
|---|---|---|
| Token | `^[a-z][a-z0-9_-]{0,63}$` | subject kinds, roles, requirement ids |
| Principal | `^[A-Za-z0-9][A-Za-z0-9._@+-]{0,253}$` | a decider's identity; no space, comma, quote or pattern character, so it can be passed to a signer-list lookup as it is |
| One line | `^(?=[^\r\n]*\S)[^\r\n]*$` | reasons, authority, rule version, reference, waiver scope, unit id, contract revision; the linear form that [FAFF-1540](https://linear.app/shftwst/issue/FAFF-1540) (the review acceptance record's text patterns match in linear time) gave `review-acceptance`, which accepts the same strings as its earlier `^[^\r\n]*\S[^\r\n]*$` |
| Digest | `^[a-f0-9]{64}$` | every SHA-256 |
| UTC time | `^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$` | decision and expiry times; `new Date().toISOString()` gives this shape |

**The decision record.** `kind_of_entry: "decision"`. The composer fills the envelope: `schema` 3, `run_id`, `seq`, `ts`, `author: "producer"`, `producer_id`, `contract_revision`, `step`, `prev`, `unit_id` or `issue`, and `producer_hmac`, all required except the unit keys, as for `declare`. The authored source adds a required `payload`. Every object is closed, and every key listed is required unless the line says otherwise.

```
RECORD DecisionPayload:                  # discriminated on meaning; one closed shape per value
  meaning: "approve" | "reject" | "amend" | "waive"
  subject: Subject
  decider: Decider
  authentication: Authentication         # discriminated on method
  independence: IndependenceLevel | null # the level claimed; a claim, never counted here
  context: Context
  reason: OneLine                        # every meaning
  waiver: Waiver                         # present exactly when meaning is "waive"

RECORD Subject:
  kind: Token                            # what kind of thing was decided on, such as spec or review-verdict
  sha256: Digest                         # SHA-256 of the exact bytes the decider decided on

RECORD Decider:
  principal: Principal                   # the identity the signer list names
  principal_kind: "person" | "agent"
  role: Token                            # the role or lane the decider acted under
  authority: OneLine | null              # where that authority comes from, as text; never interpreted

Authentication, discriminated on method:
  { method: "declared" }                                # nothing else allowed
  { method: "signature", proof: Proof }
  { method: "signature-with-presence", proof: Proof }

RECORD Proof:
  format: "sshsig"
  namespace: "commissaire-decision-v1@shftwst.dev"
  signature: string                      # pattern ^U1NIU0lH[A-Za-z0-9+/]*={0,2}$, base64 of the binary
                                         # SSH signature, no armour lines and no line breaks

ENUM IndependenceLevel: "separate-call" | "separate-custody" | "diverse-and-qualified" | "different-operator"

RECORD Context:
  unit_id: OneLine                       # the unit of work the decision is about
  contract_revision: OneLine             # the contract revision it was made under
  rule_version: OneLine | null           # the version of the rule or policy applied, when one is named
  decided_at: UtcTime                    # when the decider decided; the envelope's ts is when it was registered
  reference: OneLine | null              # where the decision is recorded or discussed, such as a tracker link

RECORD Waiver:
  scope: List<OneLine>                   # one or more; what is waived within the subject, such as finding ids
  expires_at: UtcTime | null             # null: no time limit, and the waiver still covers only its subject's digest
```

A waiver's scope and expiry travel in `payload.waiver`, which a `waive` decision must carry and no other meaning may carry, and which sits inside the signed bytes. The source's `description` says that any admitted producer, the runner included, registers the record; that no command writes it until the check slice; and that the later writer and check, not this schema, enforce that `context.unit_id` equals the record's unit, that the stated method matches what the proof shows, that a proof verifies, that the namespace inside the signature is `commissaire-decision-v1@shftwst.dev` and not only the record's `proof.namespace` field, and that `reason` and `context.reference` hold no known secret value and a URL `reference` has no query string, as the review acceptance writer requires of its `reason` and `decision_ref`. It also says that `independence` is the level the decider claims for itself, which no check counts.

**Declared, or able to count.** A declared decision states `method: "declared"` and carries no proof, and the schema refuses a proof on it. It is recorded and never counts. Only a decision with a proof can count, and only when the check slice rates it at or above a requirement's minimum from the proof and the signer list, never from the method it states. In a check record, a requirement that only a declared decision answers stays `missing`.

**Independence.** The adopted shape gives a decision's independence as the achieved vector relative to the claimant, which counts only when another producer writes it or Commissaire derives it from facts it can verify. This slice records only the level the decider claims, inside the bytes it signs, and that claim never counts. An achieved vector cannot sit inside the decider's signed bytes; recording one, for example in Commissaire's check record, is FAFF-1534's, and it lands in place, schema first.

**What each digest is taken over.**

| Digest | Over |
|---|---|
| `subject.sha256` | The exact bytes of the thing decided on, as the decider saw them. The binding says which bytes a subject kind means; for faff, `spec` is the spec file's bytes, as the spec admission's `spec_sha256`, and `review-verdict` is the bytes of `review-verdict.json`, as in FAFF-1500's acceptance |
| A required decision's `subject.sha256` | The same digest a satisfying decision must carry; `null` accepts any subject of that kind |
| Decision digest (`decision_sha256` in a check record) | The signed bytes, defined below |
| The message hash inside the proof | SHA-512, or SHA-256 when the signer asked for it, of the signed bytes, computed by the signing tool as the SSH signature format defines |
| Envelope `prev` and `producer_hmac` | Unchanged: the previous physical line, and the registering producer's HMAC over the whole record, proof included |

**The proof.** Settled by experiment with throwaway keys (OpenSSH 10.3p1, Node 26); section 4, "How the proof format was settled", says what was run and what it showed.

* **Signed bytes.** Take the record's `payload`, remove `authentication.proof`, serialise it with `canonicalStringify` (`producer-auth.ts`, lines 111 to 124) and encode it as UTF-8: keys sorted at every level in JavaScript's default order (UTF-16 code units), no whitespace, strings as `JSON.stringify` writes them, arrays in order. The payload holds only strings, `null` and nested objects and arrays, for which these are also the bytes RFC 8785 (the JSON canonicalisation scheme) gives, so a reader in another language can recompute them. The proof covers everything in the payload except itself, including any field a later version adds, and nothing in the envelope: the decider signs the decision, the registering producer's HMAC signs the line.
* **Container.** The OpenSSH signature format that `ssh-keygen -Y sign` writes: the magic `SSHSIG`, version 1, the signer's public key, the namespace, an empty reserved field, the hash algorithm and the signature. The record holds the base64 of that binary blob, which always begins `U1NIU0lH`. To hand it to `ssh-keygen -Y verify`, put it between `-----BEGIN SSH SIGNATURE-----` and `-----END SSH SIGNATURE-----` lines; OpenSSH accepted the blob on one line and wrapped at 70 or 76 columns.
* **Namespace.** `commissaire-decision-v1@shftwst.dev`, following the `ssh-keygen` manual's advice to name custom namespaces in the form `NAMESPACE@YOUR.DOMAIN`, at a domain the project uses. A signature made for a git commit (namespace `git`) or a file (`file`) does not verify under it, so a person's commit-signing key cannot have a commit signature replayed as a decision. The `v1` changes only if the rule for the signed bytes changes.
* **Key types.** A key's type is inside the signature, so the slice that verifies signatures sets which types count, and accepting more types later changes no schema. The table is the starting rule that slice confirms.

| Key type | Highest rating it can reach | First counted by |
|---|---|---|
| `ssh-ed25519` | `signature` | The signature slice |
| `sk-ssh-ed25519@openssh.com` (a security key) | `signature-with-presence` when the presence flag is set, else `signature` | The touch-key slice, which may also accept `sk-ecdsa-sha2-nistp256@openssh.com` for authenticators without Ed25519 |
| Any other type, including RSA, plain ECDSA and certificates | Not set here | The signature slice decides |

No requirement may rely on the owner's own signature until the touch-key slice has landed.

* **How a touch shows.** A security-key signature carries, after the signature itself, a flags byte and a 32-bit counter. Flag `0x01` is user presence (the touch) and `0x04` is user verification (a PIN or a fingerprint). The authenticator signs the SHA-256 of its application string (`ssh:` by default), the flags, the counter and the SHA-256 of the signed data, so the flags cannot be changed afterwards. No other key type carries the flags, so a hardware key that is not a security key shows nothing about presence. `ssh-keygen -Y verify` accepted security-key signatures with the flags `0x01`, `0x00` and `0x05` alike and printed the flags only at debug level, and an allowed-signers line with `no-touch-required` was refused as an unknown option. The touch-key slice therefore reads the flags itself.
* **What a verifier needs.** The record; the signed bytes recomputed from it; the fixed namespace; the signer list from the base branch, to find a key listed for the decider's principal with the role named; and the public key inside the signature, which must be one of those keys. Nothing secret is needed. `ssh-keygen -Y verify -f <list> -I <principal> -n commissaire-decision-v1@shftwst.dev -s <armoured proof>`, with the signed bytes on standard input, checks the signature and the listing but not presence; `node:crypto` alone checked an Ed25519 proof in prep, so the verifier can stay free of dependencies.

**The required decision.** One closed shape, discriminated on `holds`, used in two places: each entry of the admission's `required_decisions`, and the whole payload of a `required-decision` record. Every key is required except `effect_kinds`, and `subject` and `who_may_decide` are closed with all their keys required.

```
RECORD RequiredDecision:                 # discriminated on holds
  id: Token                              # unique across the run's admission and additions (writer rule)
  meaning: "approve" | "amend" | "waive" # the meaning a satisfying decision carries
  subject: { kind: Token, sha256: Digest | null }
  who_may_decide:
    principal_kinds: List<"person" | "agent">   # one or more
    roles: List<Token>                           # one or more; the signer list says who holds each role
  minimum_authentication: "credential" | "signature" | "signature-with-presence"
  holds: "effect-and-verdict" | "verdict-only"
  effect_kinds: List<EffectKind>         # one or more, present exactly when holds is "effect-and-verdict";
                                         # the 16 EFFECT_KINDS (effects.js, lines 67 to 71)
```

A minimum needs an order. This spec takes the order of the adopted list, `declared`, `credential`, `signature`, `signature-with-presence`, so a minimum is met by its own value or any later one. `declared` is not a minimum, so no requirement can be met by a declared decision.

**The admission.** `payload.required_decisions`: optional, a list of one or more `RequiredDecision`. An admission without it, which every writer produces today, stays valid. A requirement listed here applies to every unit in the run, and each unit needs its own decision.

**The required-decision record.** `kind_of_entry: "required-decision"`, `author: "producer"`, `producer_hmac`, and a required `payload` that is one `RequiredDecision`. The requirement applies to the unit the record's envelope names, or to every unit when that unit is `-`, as on the admission. There is no record that removes a requirement; section 6 says how far custody stops a recorded one being dropped.

**The verdicts' record of the check.** `payload.decision_check`, optional on both `effect-decision-verdict` and `conformed_to_contract`, with one closed shape whose keys are all required; each requirement result is discriminated on `status`:

```
RECORD DecisionCheck:
  pass: boolean                          # true when every requirement the check applied is met
  requirements: List<RequirementResult>  # may be empty: the check ran and nothing was required

RECORD RequirementResult:                # discriminated on status; one closed shape per value
  id: Token
  listed_at_seq: integer                 # 0 for the admission, else the seq of the required-decision record
  status: "met" | "missing"              # a declared decision leaves a requirement missing
  decision_seq: integer when met, null when missing     # the decision record that met it
  decision_sha256: Digest when met, null when missing   # its decision digest
  achieved_authentication: "credential" | "signature" | "signature-with-presence" when met, null when missing
                                         # Commissaire's rating of that decision
```

On an effect decision the check applies the requirements that hold that effect's kind for the unit; on the concluding verdict it applies every requirement for the unit. A held requirement takes effect at an effect decision only when a producer asks Commissaire to decide that effect: faff's runs ask only for `merge`, `branch-delete` and `pr-create` (`merge-authorize.ts`, lines 153 to 157 and 219 to 224; `pr-open.ts`, lines 527 to 537), so in faff's runs a requirement that holds any other kind holds only the verdict. The enum keeps all 16 kinds, because a second domain's effect, such as a refund, can only be declared as `other`. A refusal by `verdict conclude` writes no record today, so a written conclusion always shows `pass: true`. An absent `decision_check` means the record predates the check. The check record does not say which signer list a rating was read from; the signature slice adds that in place if a rating must be replayed after the list changes. `accepted_under_contract`, the frozen earlier name of the conclusion, is unchanged.

**The list of record kinds.** `KIND_AUTHOR` (`commissaire.ts`, lines 117 to 126) gains `decision: "producer"` and `"required-decision": "producer"` after `conformed_to_contract`, reserved like `reconcile`, which also has no writer. Nothing in `commissaire.ts` reads the map; the composer and three tests do. The `.js` emit and `plugin/skills/faff/build-manifest.json` are rebuilt with it (`AGENTS.md`, "TypeScript source and the committed emit"). No selftest case reads the map, so none moves.

**The schema changes at a glance.** Each lands in both v0.4 trees; the composer writes the composed forms and mirrors them.

| Schema | Change |
|---|---|
| `schema/commissaire/decision.schema.json` | New |
| `schema/commissaire/required-decision.schema.json` | New |
| `schema/commissaire/admission.schema.json` | Optional `payload.required_decisions` |
| `schema/commissaire/effect-decision-verdict.schema.json` | Optional `payload.decision_check` |
| `schema/commissaire/conformed_to_contract.schema.json` | Optional `payload.decision_check` |
| `schema/declared-effect.schema.json` (composed) | The schema-3 mapping gains `decision` and `required-decision` after `conformed_to_contract`, and carries the three changed kinds |

**Accept and reject.**

| Field | Accepts | Rejects |
|---|---|---|
| `meaning` | `approve`, `reject`, `amend`, `waive` | `accept-risk` |
| `subject.kind`, `decider.role` | `spec`, `review-verdict`, `finance_manager` | `Spec`, `review verdict`, `""` |
| `decider.principal` | `ada@example.com`, `holdout-evaluator@ci.example` | `Ada Lovelace`, `-ada`, `a,b` |
| `authentication` | `{method: declared}`; `{method: signature, proof}`; `{method: signature-with-presence, proof}` | `{method: credential}`; a signature method without `proof`; `declared` with a `proof` |
| `proof.namespace` | `commissaire-decision-v1@shftwst.dev` | `git`, `file` |
| `proof.signature` | the base64 blob | the armoured text, or any value with a line break |
| `independence` | `null` and the four levels | `independent` |
| `context.decided_at` | `2026-01-01T00:00:00.000Z`, `2026-01-01T00:00:00Z` | `2026-01-01T01:00:00+01:00`, `2026-01-01` |
| `reason` | one line with a visible character | `""`, `"   "`, a value holding CR or LF |
| `waiver` | `{scope: ["src/example.js::missing null check"], expires_at: null}` on a waiver | absent on a waiver; present on any other meaning; an empty `scope` |
| A required decision's `meaning` | `approve`, `amend`, `waive` | `reject` |
| `minimum_authentication` | `credential`, `signature`, `signature-with-presence` | `declared` |
| `holds` with `effect_kinds` | `effect-and-verdict` with `["merge"]`; `verdict-only` alone | `effect-and-verdict` without `effect_kinds`; `verdict-only` with them; a kind outside `EFFECT_KINDS` |
| `who_may_decide` | `{principal_kinds: ["person"], roles: ["operator"]}` | either list empty |
| `required_decisions` | absent; one or more entries | `[]` |
| A check record's requirement result | `met` with an integer `decision_seq`, a digest and one of the three counting values; `missing` with all three `null` | `met` with any of the three `null`; `missing` that names a decision or a rating; `achieved_authentication: "declared"` |

**What the operator's decision on what FAFF-1499 takes on means for these schemas.** On 28 December 2026 the operator first chose to take the tie to the effect into FAFF-1499, asked for more detail, and then gave it a ticket of its own (FAFF-1547). The four things FAFF-1499 keeps land here as follows.

| What FAFF-1499 takes on | Where it is in this slice | What FAFF-1547 still adds |
|---|---|---|
| A reason on every decision | `payload.reason`, required for every meaning, one non-empty line, inside the signed bytes | Nothing |
| Who may make each required decision | `who_may_decide` on every required decision (person, agent or either, and one or more roles); `decider` on every decision (principal, kind, role and authority). The signature slice resolves roles against the signer list on the base branch | Nothing |
| Whether a requirement holds the effect and the verdict or only the verdict | `holds`, with `effect_kinds` naming the effect kinds a held requirement holds | Which instance of an effect a decision permits |
| What each decision is about | `subject` with kind and digest on every decision; kind and optional digest on every required decision | Comparing a decision's subject with an effect's target or parameters |
| Not taken: the tie to the exact effect | Nothing: no effect parameters on a decision or a grant, no effect identity, grant matching unchanged | Parameters on effects and grants, one identity per effect, grants used up |

Until FAFF-1547, one counting decision meets its requirement for every later effect request of the held kinds in its unit, and one grant still covers every later matching effect. Naming the held kinds is the least that makes "holds the effect" checkable: without it, a requirement holding every effect request would block a pull request from being opened before the owner can approve the change that pull request carries, the case [FAFF-1532](https://linear.app/shftwst/issue/FAFF-1532) (the owner merges through the merge gate, with a landing record) needs.

**Compared with FAFF-1500's acceptance record.** FAFF-1500 writes `review-acceptance.json`, whose schema [FAFF-1510](https://linear.app/shftwst/issue/FAFF-1510) (add the review acceptance file and its stamp event to the evidence schemas) put in this tree (`schema/review-acceptance.schema.json`). FAFF-1500's spec, section 3, meant its fields to match this record. The follow-up that turns that acceptance into a decision maps them as follows.

| Acceptance field | Decision record | Difference | Matters for the follow-up |
|---|---|---|---|
| `schema_version` | none | The record kind and the bundle version stand in for it | No |
| `faff_version` | none | Dropped | No: the run's `run-start` event carries the version |
| `issue` | envelope `unit_id` and `context.unit_id` | Renamed | No |
| `decision: "accept-risk"` | `meaning: "waive"` | Different word | Yes: map one to the other |
| `subject` `{kind: "review-verdict", sha256}` | `subject` | Same shape and value | No |
| `accepted` (finding id, severity, title) | `waiver.scope` (finding ids) | Severity and title not copied | Low: both are in the subject verdict, which the digest pins |
| `threshold` | none | Dropped | Low: FAFF-1500's reader applies its own constant, not this list |
| `decided_by` (`Name <email>`) | `decider.principal` with `principal_kind: "person"` | Takes the address; the name is dropped | Yes: the address must fit the principal pattern |
| `role: "operator"` | `decider.role` | Same | No |
| none | `decider.authority` | New | Null, or a pointer |
| `authentication: "self-declared"` | `authentication.method: "declared"` | Different word, same meaning | Yes: a converted acceptance never meets a requirement until the person signs it |
| `reason` | `reason` | Same strings; linear pattern | No |
| `decision_ref` | `context.reference` | Renamed | No |
| `recorded_at` (offset allowed) | `context.decided_at` (UTC only) | Offsets refused | Yes: convert to UTC |
| none | `independence`, `context.contract_revision`, `context.rule_version` | New | Null, the run's revision, and the rule's version or null |
| none | `authentication.proof` | New | None for a self-declared acceptance |
| the `review-acceptance-stamp` event | the ledger chain and the registering producer's HMAC | Different binding | The follow-up decides whether the file stays |

**How this fits FAFF-1282.** [FAFF-1282](https://linear.app/shftwst/issue/FAFF-1282) (publish the next version of the facade reference so admission records may carry the governor's custody field) changes the facade reference under `verification/commissaire-facade/`. This slice changes the evidence bundle, whose admission schema already accepts `custody`, so the two touch different files. The facade reference documents what Commissaire writes, with examples carried from a run, and any change to a documented shape needs a new minor version (`verification/commissaire-facade/README.md`, lines 54 to 71). The new kinds and fields therefore enter it with the slice that writes them, the check slice. That slice and FAFF-1282 each need a new facade version; which number each takes is open on FAFF-1499 and not needed here. Until then facade v0.3 documents seven kinds while `KIND_AUTHOR` lists nine, and the facade agreement test still passes, because it compares the facade v0.3 schemas with the composed v0.3 evidence schema, which this slice leaves alone (`test/evidence-payload-coverage.test.mjs`, lines 16, 40 and 264 to 313). If FAFF-1282 compares its facade version with the v0.4 evidence schemas, it documents or lists `required_decisions` on the admission and `decision_check` on both verdicts.

**Examples.** All synthetic: no UUID, host name, home path or run id other than `run-20260101-000000-example`. In `schema/examples/commissaire/` of each v0.4 tree:

| File | Content |
|---|---|
| `decision.example.json` | New. At seq 1, an approve of a `spec` subject for `FAFF-1` by `ada@example.com` (person, role `operator`), method `signature`, with a real proof the builder makes with a throwaway Ed25519 key over this example's signed bytes. Only the signature is committed; the key is discarded |
| `decision.invalid.example.json` | New. The same record without `authentication.proof` |
| `required-decision.example.json` | New. A `verdict-only` requirement `risk-accepted` for a waive of a `review-verdict` subject named by digest, by a person with role `operator`, minimum `signature` |
| `required-decision.invalid.example.json` | New. The same with `minimum_authentication: "declared"` |
| `admission.example.json` | Changed. Gains `required_decisions` with one `effect-and-verdict` requirement `spec-approved` (approve, subject kind `spec`, digest `null`, `effect_kinds: ["merge"]`, minimum `signature`) |
| `effect-decision-verdict.example.json`, `conformed_to_contract.example.json` | Changed. Gain a `decision_check` that meets `spec-approved` with `decision_seq: 1` and the decision example's digest, rated `signature` |

The three changed examples stay valid, and their invalid twins keep their existing defects. `faff evidence --selftest` pairs each example with its same-named schema (`evidence.js`, lines 1748 to 1765), which is why the new admission shape changes the existing example rather than adding a second file.

**Pages.**

| Page | Change |
|---|---|
| `logs.md` (both v0.4 trees) | The schema-3 table gains `decision` and `required-decision` (author `producer`, no writer yet) and the three new optional fields; a short "Decision records" section gives the signed bytes and the proof's container and namespace, says that the slice that verifies signatures sets the key types, and says a declared decision never counts and the rating belongs to the later check |
| `verification/evidence/README.md` | One dated changelog entry at the top: FAFF-1546 adds the two kinds and the three optional fields to v0.4 in place, schema first, under the rule for a JSONL record; no command writes them yet; the line validator needs no change; v0.3 is unchanged and keeps its seven kinds |

**Tests.**

| File | Change |
|---|---|
| `test/commissaire-decision-schema.test.mjs` | New. Both v0.4 trees hold the two new schemas and v0.3 neither; the composed v0.4 mapping keys equal `KIND_AUTHOR`'s keys then `accepted_under_contract`, each with `KIND_AUTHOR`'s author; every object node in the new and changed parts is closed; every row of the accept and reject table under both validators; the admission's entry shape equals the `required-decision` payload and the two `decision_check` shapes are equal; `effect_kinds` equals `EFFECT_KINDS`; the classifier results of section 4, each against a base derived from the committed schema (section 8); the line validator accepts every valid example unchanged; the decision example's proof verifies with `node:crypto` over the bytes recomputed from it, and fails once a payload field changes; the new examples are synthetic and no file holds `PRIVATE KEY`; both `logs.md` copies name the two kinds and the three fields, and the README's changelog holds the FAFF-1546 entry, found by its heading; the scenarios of section 5 |
| `test/evidence-payload-coverage.test.mjs` | The coverage test (line 49) compares v0.4's per-kind files with `KIND_AUTHOR` plus the legacy name (ten) and v0.3's with that list less the two new kinds (eight); the author test (line 64) covers v0.4 too |
| `test/evidence-v0.3.test.mjs` | The enum-mirror test (line 353) compares v0.3's mapping keys with `KIND_AUTHOR` less the two new kinds |
| `test/evidence-spec.test.mjs` | `V04_PAIRS` (line 70) gains the five changed and new per-kind pairs, so their invalid twins are checked too |

The validator sweep's baseline (`test/fixtures/validator-extension-baseline.json`) does not change: it pairs a schema only with a same-named example in an `examples` folder beside it (`test/helpers-sweep-pairs.mjs`), and the per-kind schemas have none. The composed `declared-effect.schema.json` is paired with `declared-effect.example.json`, which it still accepts.

**Design decisions.** Section 6 argues the six larger choices. The smaller ones:

* **Chosen:** the kinds are named `decision` and `required-decision`, the admission field `required_decisions`, and the verdict field `decision_check`. They follow the ticket's own words.
* **Chosen:** the decider field is `decider`, not `producer`, with the adopted content (principal, kind, role and authority). One record would otherwise hold two "producers" with different meanings.
* **Chosen:** `role` and `authority` are separate. The check needs a role it can compare with `who_may_decide`, and mapping the record onto a refund desk as a second domain showed that an authority source is asked for as well as a role; `authority` is text and never compared.
* **Chosen:** `who_may_decide` names principal kinds and roles, not principals. A contract names roles and the base-branch signer list says who holds them, the shape the design notes of 25 December 2026 give it (a person, an agent or either, with a role); one named person is a role only that person holds.
* **Chosen:** a required decision's `meaning` excludes `reject`. A requirement names what lets work proceed, and a rejection never does.
* **Chosen:** a minimum is met by its own value or any later one in the adopted order, `declared`, `credential`, `signature`, `signature-with-presence`. The draft second addendum lists the values from weakest to strongest.
* **Chosen:** `context` also carries `unit_id` and `reference`. The unit, inside the signed bytes, stops a signed decision about one unit being registered into another; the reference keeps the pointer both of faff's existing decision records carry (`decision_ref`).
* **Chosen:** `waiver.expires_at` is always present and may be `null`. The waiver names its subject by digest, so it never outlives that version of the subject; a time limit is optional on top.
* **Chosen:** `decided_at` and `expires_at` take UTC with `Z` only. One instant then has fewer spellings inside the signed bytes.
* **Chosen:** one-line fields use the linear pattern. The quadratic form is the defect FAFF-1540 fixes in `review-acceptance`.
* **Chosen:** both verdicts carry `decision_check`. The check runs at both places, and an effect decision that denies for a missing requirement should name it.
* **Chosen:** a check record's requirement result discriminates on `status`: `met` names its decision and Commissaire's rating, which excludes `declared`, and `missing` names neither. A requirement met by a declared decision, or by none, cannot exist.
* **Chosen:** `KIND_AUTHOR` gains the two kinds, reserved like `reconcile`. The ticket asks for the list of record kinds to grow, and the composer and tests key every per-kind schema to it.
* **Chosen:** the decision example carries a real signature by a throwaway key. A test then shows the format is complete, and the signature slice can use the example as it is.

## 4. HOW: behaviour

### Why each change lands in place in v0.4

Two parts of the versioning rule apply here (`verification/evidence/README.md`, lines 45 to 50): an additive change to a JSON evidence document lands in place, as `classifySchemaChange` decides; a change to a JSONL record lands in place, schema first and writer second, with the line validator updated with the schema. Every schema in this change describes a line of `declared-effects.jsonl`, a JSONL record whose manifest entry is versioned by the manifest (`anchor-manifest.json`). The classifier, run by prep over each changed schema, gives these answers, and none decides the outcome, because the rule for a JSONL record applies to all of them:

| Schema | `classifySchemaChange(main, head)` | Why |
|---|---|---|
| `effect-decision-verdict`, `conformed_to_contract` | not additive: `/properties/payload/properties/decision_check: new property is not closed` | Each requirement result discriminates on `status`, and the classifier counts a discriminator as not closed (`evidence.js`, line 464) |
| `admission` | not additive: `/properties/payload/properties/required_decisions: new property is not closed` | The entry shape discriminates on `holds`, and the classifier counts a discriminator as not closed (`evidence.js`, line 464) |
| `declared-effect` (composed) | not additive: `/discriminator: discriminator changed` | The classifier compares a discriminator whole (line 506) |
| `decision`, `required-decision` | no earlier version | New kinds, which appear only inside the composed mapping |

The line validator needs no update: both new kinds use only envelope keys it already allows plus `payload` (`effects.js`, lines 135 to 138 and 179 to 193), and it accepted every valid prototype record unchanged. v0.3 stays as it is, as FAFF-1510 kept it.

The CI evidence leg checks anchors with the base commit's CLI and offers the head's bundle as candidate schemas (`.github/actions/governance-check/action.yml`, lines 381 to 391 and 536 to 547). The manifest is unchanged, so it classifies path by path: `declared-effect.schema.json` is rejected as a candidate and falls back to the base schema, which judges this pull request's own anchor correctly because that anchor holds none of the new kinds. The leg fails only on the validator's exit code, so the rejection is reported and does not fail the check.

The facade reference has its own policy: a documented shape change needs a new minor version, with examples from a run (`verification/commissaire-facade/README.md`, lines 66 to 71). This slice documents no facade shape (section 3, "How this fits FAFF-1282").

### How the proof format was settled

Prep ran these with throwaway keys made under its notes folder, never a person's key:

* An Ed25519, an ECDSA P-256 and an RSA 3072 key signed canonical decision bytes with `ssh-keygen -Y sign -n commissaire-decision-v1@shftwst.dev`; `ssh-keygen -Y verify` accepted each against an allowed-signers line, and refused a changed message, another principal and the namespace `git`. The default message hash is SHA-512, and `-O hashalg=sha256` gives SHA-256.
* A parser written with `node:crypto` alone read the blob (magic, version, key, namespace, hash algorithm, signature) and verified the Ed25519 signature over the recomputed bytes; it gave the key's fingerprint exactly as `ssh-keygen` prints it.
* Security-key signatures were built in the shape OpenSSH verifies, from a software Ed25519 key, with flags `0x01`, `0x00` and `0x05`; `ssh-keygen -Y verify` accepted all three. No hardware key was used.
* A prototype of every schema in section 3 validated seven valid and nineteen invalid records with both validators and the line validator, `validateAnchorDir` passed an anchor holding all the valid lines and failed one holding an invalid line, and the bundle on `main` refused a decision line.

### What each check sees after the change

| Check | Input | Result |
|---|---|---|
| `faff evidence validate <dir> --json` | The v0.4 run-ledger example and a `declared-effects.jsonl` holding the five new and changed Commissaire examples | Exit 0, `pass` |
| The same | One of those lines replaced by an invalid example | Exit 1, `declared-effects.jsonl` `fail` |
| Every Commissaire writer's in-lock check | Any record it writes today | Unchanged: no writer emits a new kind or field |
| `node scripts/evidence-v0.3-compose.mjs --check` | The committed trees | Exit 0 |
| A v0.3 reader | A decision or required-decision line | Rejected, as before |
| The installed CLI from before this change | A decision line | Rejected; this is why the vocabulary ships first |

`faff evidence validate` reports a directory as `legacy` and checks nothing when no evidence document in it carries `schema_version` (`evidence.js`, lines 597 to 600), so every check here includes the run-ledger example.

### Edge cases

* **A requirement id repeated across the admission and an addition.** The schema accepts it; the later writer refuses it.
* **A decision whose `context.unit_id` differs from its record's unit.** The schema accepts it; the later writer refuses it and the check ignores it.
* **`signature-with-presence` stated with a plain key, or a proof that does not verify.** The schema accepts it; the check rates the decision by what the proof shows, at most `signature` or `declared`.
* **The same signed decision registered twice.** One decision digest; the check counts it once.
* **A decision signed for one run and registered in another.** The schema accepts it, and the record cannot forbid it: a decision can be made before the run that registers it, as the spec admission is, so the signed bytes carry no run id. A requirement that names its subject's digest accepts only a decision about those exact bytes, in whichever run it is registered. One with a `null` digest accepts a decision about any subject of its kind for the unit and contract revision, including one made for an earlier run, so the check slice must set what binds it, such as a subject digest the run records for the unit.
* **A decision about a `-` unit.** The pattern allows it; what it meets is the check slice's rule.

### Delivery constraints

* Build order: edit `KIND_AUTHOR` and rebuild the emit first, because the composer reads the authors from `commissaire.js` and would otherwise write an author enum of `[null]`; then write the two new and three changed per-kind sources in `verification/evidence/v0.4/schema/commissaire/`; run `node scripts/evidence-v0.3-compose.mjs`; then the examples, pages and tests.
* The rebuilt emit must change `commissaire.js` only by the two entries, and `build-manifest.json` only by the input digest of `bin/lib/commissaire.ts`, the output digest of `bin/lib/commissaire.js` and `output_digest`, which covers every output digest (`plugin/skills/faff/scripts/build-manifest.js`, lines 68 to 72); any other changed byte means the toolchain differs from the one the manifest records.
* At `20d706c13`, `test/review-acceptance-schema.test.mjs` takes the first changelog entry (lines 114 to 116), so a new entry at the top fails it. [Pull request 1695](https://github.com/shftwst/faff/pull/1695), the build of FAFF-1540, changed that test to find each entry by its heading and merged on 29 December 2026 (merge commit `57b1c4dc6`). Build from a `main` that includes it. [FAFF-1539](https://linear.app/shftwst/issue/FAFF-1539) (the evidence README names the current bundle version, and the v0.4 evidence documents page describes the spec-review admission record) edits the same README; that conflict is textual.
* [Pull request 1685](https://github.com/shftwst/faff/pull/1685) (update TypeScript to version 7) changes `plugin/skills/faff/package.json` and `package-lock.json`. The emit and manifest items assume the compiler the committed manifest records, TypeScript 5.9.3.
* Before starting, and again before opening the pull request, the builder checks that the lines cited here still hold and re-reads any a later merge has moved. If [FAFF-1419](https://linear.app/shftwst/issue/FAFF-1419) (retire the in-module selftests into `test/`) has retired `faff evidence --selftest`, the test that replaced its example check must cover the new examples.
* Every new assertion goes in `test/` (`AGENTS.md`, "Tests live in `test/`").

### Failure modes

* **The failure:** a real security key's signature differs from the synthesised ones, for example in how it sets the flags. **How you'd know:** the touch-key slice's test with a real authenticator fails to verify or reads the wrong flags. **What it means:** narrow that slice's rating rule; the schema is unaffected, because the type and flags live inside the signature.

### Anti-patterns

* **Anti-pattern:** a second proof field outside `authentication`. Why: the schema could then no longer refuse a signature claim without a signature, or a declared record with one.
* **Anti-pattern:** editing `declared-effect.schema.json` by hand. Why: it is generated, and `--check` would report it.
* **Anti-pattern:** putting decision fields at the top level of the record. Why: the line validator refuses unknown top-level keys, so it would need a change the payload does not.
* **Anti-pattern:** committing the throwaway private key, or signing with a person's own key. Why: only the signature belongs in the example.

## 5. Scenarios

> 2 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given a directory holding the v0.4 run-ledger example as run-ledger.json and a declared-effects.jsonl whose lines are the v0.4 Commissaire examples admission, required-decision, decision, effect-decision-verdict and conformed_to_contract
When faff evidence validate runs on that directory with --json
Then it exits 0
And the report's status is pass
```

```
Given a directory holding the v0.4 run-ledger example as run-ledger.json and a declared-effects.jsonl whose lines are the v0.4 Commissaire examples admission, required-decision, decision.invalid, effect-decision-verdict and conformed_to_contract
When faff evidence validate runs on that directory with --json
Then it exits 1
And the report lists declared-effects.jsonl with status fail
```

```
Given a directory holding the v0.4 run-ledger example as run-ledger.json and a declared-effects.jsonl whose only line is the v0.4 admission example without its required_decisions
When faff evidence validate runs on that directory with --json
Then it exits 0
And the report's status is pass
```

```
Given the evidence trees as this change commits them
When node scripts/evidence-v0.3-compose.mjs --check runs from the repository root
Then it exits 0
```

## 6. Design decision rationale

**Does each change land in place in v0.4, or does it need a new evidence version?**

* In place in v0.4, with a dated changelog entry.
* A new minor version, v0.5, with its own trees and bundle copy.

**Chosen:** in place in v0.4. Every changed schema describes a JSONL record, which the rule lands in place, schema first (section 4). The classifier's answers show why its verdict cannot decide a JSONL change: the composed ledger schema is never additive once a kind is added. The precedents agree: FAFF-1510 added an event type in place in v0.4, and [pull request 1649](https://github.com/shftwst/faff/pull/1649) (keep effect sources in the sentry checkpoint and trip events) changed event payloads in place in both trees. The anchor validator and every writer's check read only v0.4 (`evidence.js`, lines 42 and 43); a v0.5 would add a third pair of trees and a bundle switch, and no existing anchor would validate differently.

**What format does a decision's proof use?**

* An OpenSSH signature (`ssh-keygen -Y sign`) over the canonical payload.
* A bare Ed25519 signature over the canonical bytes, as Commissaire signs its own records.
* An OpenPGP signature.
* A JSON web signature.

**Chosen:** the OpenSSH signature. People already hold SSH keys and git signs commits in the same format; OpenSSH ships both the signer and a verifier; the namespace keeps a commit or file signature from being reused; security keys sign in the same container with a presence flag a verifier can read, which the operator's signature-first decision leaves to the next slice; and `node:crypto` verified it in prep with no dependency. A bare Ed25519 signature needs a key format and tooling a person does not have. OpenPGP needs `gpg` and a much larger parser. A web signature needs its own key distribution and has no presence flag.

**What bytes does the signature cover?**

* The payload without its proof, canonicalised.
* A separate human-readable statement stored beside the payload.
* Only a digest of the payload.

**Chosen:** the payload without its proof, through `canonicalStringify`. The serialiser is the one Commissaire's HMACs and signatures already use, so the bytes are reproducible by any reader; removing only the proof means every other field, present or added later, is covered. A separate statement could say something other than the fields beside it. Signing a digest adds a step and protects nothing more, since the format hashes the message itself.

**How are the stated authentication and the proof kept consistent?**

* One object, discriminated on `method`, that holds the proof only for the two signature methods.
* Two independent fields, `authentication` and `proof`, with the consistency rule left to the writer.

**Chosen:** one discriminated object. The subset validators have no keyword that ties one field to another except the discriminator, so this is the only way the schema itself can refuse a claimed signature with no proof, or a declared decision with one. `credential` is left out of the mapping, because no credential proof format exists and a claim with nothing to check would only ever rate `declared`. A decision can therefore state three of the four adopted values, which narrows the ticket's "one of the four adopted values"; `credential` stays a valid minimum and a valid rating. The slice that defines a credential proof adds `credential` to the decision in place, so that every credential claim carries a proof from the start: a claim admitted now without one could not later be required to carry one without committed records failing validation, because the anchor test re-validates every committed anchor (`test/evidence-validate.test.mjs`, line 81).

**Who authors the decision and required-decision records?**

* The registering producer, with its HMAC.
* Commissaire, with its signature, after a producer asks.

**Chosen:** the registering producer. The operator decided that any admitted producer registers a decision and that its standing comes from its own proof, so Commissaire's signature would add nothing. A requirement added during the run only makes the run stricter. The governor verifies the chain itself and refuses a view that does not extend the last head it saw (`governor.ts`, lines 308 to 318), and it keeps those heads in memory (line 159), so, while the governor runs, a requirement it has seen cannot be dropped. Under governor custody a requirement that any governor-signed record follows cannot be dropped without breaking that record's signature, which covers its link to the line before; under in-process custody the runner holds the key and the chain proves nothing against it (`commissaire.ts`, lines 7 to 12). A producer-authored record also needs no governor round trip.

**How does a requirement say which effect it holds?**

* `holds` plus the effect kinds it holds, present exactly when it holds an effect.
* `holds` alone, with every effect request of the unit held.

**Chosen:** `holds` plus `effect_kinds`. The operator decided that a requirement holds "the effect and the verdict" or only the verdict, and a run requests many effects, so the record has to say which. Holding every request would deadlock a requirement whose decision follows an earlier effect: the owner's approval of a change comes after the pull request is opened. Kinds are coarse on purpose; the instance a decision permits is FAFF-1547's.

## 7. Open questions and assumptions

**Open questions:** none for this slice. The code and the experiments settle the ticket's two questions (section 6). The questions FAFF-1499 keeps open, named in section 2, do not change these schemas.

**Assumptions**

* **Assumes:** `ssh-keygen` with `-Y sign` (OpenSSH 8.2 or later) is on the builder's path, to sign the decision example with a throwaway key. Check: `ssh-keygen -Y sign` with no further arguments says it is missing a namespace, where an OpenSSH without signing reports `-Y` as an unknown option.

## 8. Definition of done

Section 5's scenarios state what `faff evidence validate` and the composer show; the items below do not repeat them.

### From WHY

- [ ] `git diff --name-only main...HEAD -- verification/evidence/v0.3 plugin/skills/faff/contracts/evidence-v0.3` prints nothing
- [ ] `git diff --name-only main...HEAD` lists exactly the files in Appendix A, plus those graft adds itself (this spec under `records/specs/`, the anchor under `.faff/anchors/`, and any decision record from an ADR promotion intent)
- [ ] `git diff main...HEAD -- plugin/skills/faff/bin` changes only `lib/commissaire.ts` and `lib/commissaire.js`, each by the two `KIND_AUTHOR` entries and nothing else, so no command writes or reads the new records
- [ ] `test/evidence-validate.test.mjs`, test "every git-tracked anchor passes, or is legacy or a listed mixed anchor from before the cutoff", passes unchanged

### From WHAT

- [ ] Both v0.4 trees hold `schema/commissaire/decision.schema.json` and `schema/commissaire/required-decision.schema.json` with the envelope, author, discriminators, closed objects, enums and patterns of section 3, and a `description` naming the registering producer and the rules left to the later writer and check
- [ ] Both v0.4 admission schemas carry the optional `payload.required_decisions` (one or more entries), structurally equal to the `required-decision` payload, and both verdict schemas carry the same optional `payload.decision_check`
- [ ] `effect_kinds` lists exactly the members of `EFFECT_KINDS`
- [ ] `KIND_AUTHOR` maps `decision` and `required-decision` to `producer`, after `conformed_to_contract`, and `plugin/skills/faff/build-manifest.json` changes only the input digest of `bin/lib/commissaire.ts`, the output digest of `bin/lib/commissaire.js` and `output_digest`
- [ ] The composed v0.4 `declared-effect.schema.json` maps, under schema 3, exactly `KIND_AUTHOR`'s keys in order followed by `accepted_under_contract`; the composed v0.3 schema maps the same eight kinds as on `main`
- [ ] Every row of section 3's accept and reject table gives its result under `contract-engine.js` and under `validate-schema.mjs`
- [ ] Each v0.4 tree holds the examples of section 3; each new invalid example differs from its valid twin only in the field section 3 names; the changed examples' invalid twins are unchanged
- [ ] `logs.md` in both v0.4 trees lists both kinds and the three new fields, describes the signed bytes, the container and the namespace, says that the slice that verifies signatures sets the key types, and states the rule that a declared decision never counts
- [ ] `verification/evidence/README.md` holds one changelog entry for this change, at the top, with the content section 3 gives
- [ ] `test/evidence-v0.4.test.mjs` passes, so the two v0.4 trees are identical
- [ ] `test/commissaire-decision-schema.test.mjs` exists, passes under `node --test`, and covers what section 3's test table lists
- [ ] `test/evidence-payload-coverage.test.mjs`, `test/evidence-v0.3.test.mjs` and `test/evidence-spec.test.mjs` pass with the changes section 3 lists

### From HOW

- [ ] `test/commissaire-decision-schema.test.mjs` asserts the four classifier results of section 4, each against a base the test derives from the committed schema by removing the new properties and mapping entries, as `test/faff-1287-ac-ids.test.mjs` does (lines 63 to 71), never a schema read at `main` or `HEAD`
- [ ] `declaredEffectViolations` returns no violation for each valid new or changed example, and `effects.js` is not in the diff
- [ ] The decision example's proof decodes to a blob with magic `SSHSIG`, version 1, namespace `commissaire-decision-v1@shftwst.dev`, hash algorithm `sha512` or `sha256` and key type `ssh-ed25519`, and its signature verifies with `node:crypto` over the bytes recomputed from the example; with the example's `reason` changed it does not verify
- [ ] No file in the diff contains `PRIVATE KEY`
- [ ] `faff evidence --selftest` passes; if FAFF-1419 has retired it, the test that replaced its example check covers the new examples

### From HOW (edge cases)

- [ ] An admission whose two requirements share an id, and a decision whose `context.unit_id` differs from its record's `unit_id`, both pass the schema
- [ ] A `decision` record with `author: "commissaire"` and `commissaire_sig` fails the composed v0.4 schema

### Integration smoke test

```
1. Make a directory holding the v0.4 run-ledger example as run-ledger.json
2. Write declared-effects.jsonl from the five v0.4 Commissaire examples of section 5, one per line
3. faff evidence validate <dir> --json                                   -> exit 0, pass
4. Replace the decision line with decision.invalid.example.json; repeat  -> exit 1, fail
5. Recompute the decision example's signed bytes; verify its proof with
   node:crypto                                                           -> valid
```

## Follow-up tickets

Not filed by this prep, which cannot write to the tracker. Prep has asked the operator to file the first one.

* **The governor's `runner_checks` on admissions.** The governor copies `runner_checks` into every admission payload when its configuration has them (`governor.ts`, lines 331 to 337), and `faff governor install` writes them into that configuration (`governor-install.ts`, line 803). The v0.4 admission schema has no such field: prep checked that an admission carrying it fails the composed v0.4 schema, and the runner refuses a governor admission that fails the schema (`commissaire.ts`, lines 754 to 757). This looks like a defect in governor custody today. It belongs beside FAFF-1282, which already changes the admission payload's documented shape, and not in this slice.
* **The later slices of FAFF-1499**, named in its comment of 28 December 2026, each with a blocker link from this ticket.

## Appendix A: files the build changes

In `verification/evidence/v0.4/` and, mirrored by the composer, in `plugin/skills/faff/contracts/evidence-v0.4/` (28 files):

| File | New or changed |
|---|---|
| `schema/commissaire/decision.schema.json` | New, composed |
| `schema/commissaire/required-decision.schema.json` | New, composed |
| `schema/commissaire/admission.schema.json` | Changed, composed |
| `schema/commissaire/effect-decision-verdict.schema.json` | Changed, composed |
| `schema/commissaire/conformed_to_contract.schema.json` | Changed, composed |
| `schema/declared-effect.schema.json` | Changed, composed |
| `schema/examples/commissaire/decision.example.json` | New |
| `schema/examples/commissaire/decision.invalid.example.json` | New |
| `schema/examples/commissaire/required-decision.example.json` | New |
| `schema/examples/commissaire/required-decision.invalid.example.json` | New |
| `schema/examples/commissaire/admission.example.json` | Changed |
| `schema/examples/commissaire/effect-decision-verdict.example.json` | Changed |
| `schema/examples/commissaire/conformed_to_contract.example.json` | Changed |
| `logs.md` | Changed |

Elsewhere (8 files):

| File | New or changed |
|---|---|
| `plugin/skills/faff/bin/lib/commissaire.ts` | Changed |
| `plugin/skills/faff/bin/lib/commissaire.js` | Changed, emit |
| `plugin/skills/faff/build-manifest.json` | Changed |
| `verification/evidence/README.md` | Changed |
| `test/commissaire-decision-schema.test.mjs` | New |
| `test/evidence-payload-coverage.test.mjs` | Changed |
| `test/evidence-v0.3.test.mjs` | Changed |
| `test/evidence-spec.test.mjs` | Changed |

## Already shipped against this surface

None of these adds a decision record or a required decision; the premise holds. In the project, only FAFF-1510 is Done.

* FAFF-1510 (Done 28 December 2026) added the review acceptance record in place in v0.4, schema first, and made the composer write v0.4.
* [FAFF-1260](https://linear.app/shftwst/issue/FAFF-1260) (closed payload schemas for every event type and effect kind; Done 14 October 2026) built the per-kind Commissaire sources and the composer.
* [FAFF-1224](https://linear.app/shftwst/issue/FAFF-1224) (publish facade schema v0.3; Done 14 October 2026) published the facade reference that stays at seven kinds.
* [FAFF-1225](https://linear.app/shftwst/issue/FAFF-1225) (the conclusion checks that every protected effect was granted; Done 8 October 2026), [FAFF-1177](https://linear.app/shftwst/issue/FAFF-1177) (the governor process; Done 8 October 2026) and [FAFF-1178](https://linear.app/shftwst/issue/FAFF-1178) (grants verified against keys pinned in the trust file; Done 13 October 2026) built the verdicts and the base-branch trust file the later slices extend.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

* **Right-sized tickets.** One concern: the vocabulary for decisions and required decisions, with the proof's format. About a day, close to FAFF-1510: two new and three changed per-kind schemas and the composed one, seven example files and one page in each tree, the evidence README, one map in one module with its emit, and four test files. It cannot merge with the check slice, because the vocabulary must be on `main` and in the installed CLI before a writer emits it. No split and no merge.
* **Workstream fit.** It sits in "Agentic delivery is defensible under a strict quality system", with the tickets that wait on this record shape. No issues.
* **Surface dependencies.** FAFF-1546 blocks FAFF-1499 in the tracker. The later slices FAFF-1499's comment names are not filed, so nothing yet links them to this ticket; when the check slice is filed, a blocker link from FAFF-1546 keeps automation from building it first. FAFF-1540's build, pull request 1695, changed the test that pinned the first changelog entry and merged on 29 December 2026, so this build starts from a `main` that includes it (section 4); FAFF-1539 edits the same README, and that conflict is textual. The runner checks gap above has no ticket yet; prep cannot write to the tracker and has asked the operator to file one.
* **Risk-aware sequencing.** Low risk. The one novel part, the proof's format, was settled before the schema by experiment with throwaway keys, which is the de-risking spike the slice would otherwise need.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","disposition":"fixed","disposition_rationale":"A prose paragraph in Scenarios had no Then; its setup moved into each Given."},{"severity":"major","disposition":"fixed","disposition_rationale":"How a declared decision differs from one that can count is now stated in one place."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A holdout repeated the builder-visible invalid example; it now uses the admission entry."},{"severity":"minor","disposition":"fixed","disposition_rationale":"FAFF-1500, FAFF-1510, FAFF-1260 and FAFF-1282 described and linked at first mention."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Later-slice names defined in the vocabulary; a stray label replaced."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Without the map the composer writes an author enum of [null], not an empty one."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Working documents described rather than cited by name or number."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A change made under the draft rule removed from the in-place precedents."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Two line ranges and the admission summary corrected against the code."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Required keys stated for the required decision and the check record."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Example seq numbers made consistent with the check record."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The new test now also covers the logs page and the changelog entry."},{"severity":"minor","disposition":"refuted","disposition_rationale":"KIND_AUTHOR has no reader in any command; only the composer and tests read it."},{"severity":"minor","disposition":"refuted","disposition_rationale":"The RFC 8785 equivalence is limited to the payload's value types, which hold no numbers."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"A test pins the first changelog entry; the build follows pull request 1695 or makes its heading lookup, and the new test finds its entry by heading."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"build-manifest.json changes three digests, output_digest included; both places now say so."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"FAFF-1218 is in Todo and protects nothing yet; section 2 now says so."},{"severity":"major","disposition":"fixed","disposition_rationale":"A met requirement result could name no decision; the result now discriminates on status, and both verdict schemas classify as not additive."},{"severity":"major","disposition":"fixed","disposition_rationale":"The independence row quotes the whole decision, and section 3 says the field is the decider's claim, not the adopted achieved vector."},{"severity":"major","disposition":"fixed","disposition_rationale":"Section 6 says a decision can state three of the four adopted values, and why credential waits for its proof."},{"severity":"major","disposition":"fixed","disposition_rationale":"The classifier test derives its base from the committed schema; after the merge, main holds the new schema."},{"severity":"major","disposition":"fixed","disposition_rationale":"The key types table is now the starting rule the signature slice confirms; the exclusions with no reason are dropped."},{"severity":"major","disposition":"fixed","disposition_rationale":"The signature-first row carries the qualifier on the owner's own signature, and the key types note repeats it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The facade agreement test passes because it reads the v0.3 composed schema; what FAFF-1282 meets in v0.4 is named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The sweep paragraph names the composed schema's pair, whose result stays pass."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Unit id and contract revision use the one-line pattern, since Commissaire takes any non-empty id."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A cut-off sentence in the comparison table completed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Whether a recorded requirement can be dropped now depends on custody, in sections 3 and 6."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Section 3 says a held requirement over any other kind holds only the verdict in faff's runs."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The order of authentication values carries a Chosen marker."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Recording the signer list a rating used is left to the signature slice, and section 1 claims no more than the check slice needs."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Pull request 1685 and the compiler the manifest records are named in the delivery constraints."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
