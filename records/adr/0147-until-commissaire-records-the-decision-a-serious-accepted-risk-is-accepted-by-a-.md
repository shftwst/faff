# ADR 0147 — Until Commissaire records the decision, a serious accepted risk is accepted by a person running a terminal command that writes a self-declared, anchored record

- **Status:** Accepted
- **Provenance:** human
- **Date:** 2026-12-28
- **Issue:** FAFF-1500
- **Acceptance:** Implementation merge

## Context

ADR-0146 decides when a review pass stands. One condition is that an acceptance covers each serious accepted risk: a `critical` or `major` finding, or one with no valid severity, that the builder settled as `accepted-risk`. An acceptance is a record made by someone other than the builder, and the builder is the session that built the change. ADR-0146 leaves open who counts as someone other than the builder and how the record is written.

The builder writes the review verdict and every finding's outcome, so a rationale that says a person agreed is the builder's own statement. As of 27 December 2026, 13 rationales on record say a person agreed, and nothing checks any of them. Commissaire, faff's governance subsystem, is meant to record such a decision. FAFF-1499 (Commissaire records a decision by a producer other than the runner) has not shipped. The operator decided on 24 December 2026 that decision evidence, the record of who decided what and how the decider was identified, is built in Commissaire, not in faff first.

An interim answer has to work for the CI check (`faff governance-check`). The check reads only the committed anchor, a snapshot of a ticket's evidence committed with the change, and makes no network call by design. The check decides every merge on this repository, merges made with the GitHub button included (ADR-0146).

## Decision

Until Commissaire records the decision, a serious accepted risk is accepted by a person running a terminal command that writes a self-declared, anchored record. The operator chose this on 25 December 2026 from four options.

Someone other than the builder, in the sense ADR-0146 uses, is a person who runs `faff review-acceptance record` at a terminal. The builder is the session, and the person is whoever sits at the terminal. Neither graft nor an automated run records an acceptance, and ADR-0146 says what each does instead.

The person runs `record` with each finding accepted and a reason. `record` is the only sanctioned writer of the acceptance, and it works through these steps:

| Step | What `record` does |
|---|---|
| Terminal | Refuses unless standard input is a terminal, as faff already requires for human-only merge-gate flags (FAFF-375, fence human-only merge-gate flags to a real terminal) |
| Identity | Takes `decided_by` as `Name <email>` from the repository's git `user.name` and `user.email`, and refuses if either is unset; signs nothing |
| Verdict | Reads the current `review-verdict.json` and refuses unless the verdict is a `pass`, each named finding appears in it as `accepted-risk` at or above the threshold ADR-0146 sets, and the reason is not empty |
| Write | Under the issue's lock, reads the verdict again and refuses if its digest changed; writes `review-acceptance.json`, replacing any earlier one for the issue; appends a `review-acceptance-stamp` event carrying the SHA-256 of the file's exact bytes |

The file names each accepted finding by id and binds to the SHA-256 of the exact verdict bytes. The file also carries `role: operator`, `authentication: self-declared`, a one-line reason and an optional pointer to where the decision is recorded (`decision_ref`). The reason and the pointer are stored with known secret values redacted, and a URL pointer is stored without its query string. FAFF-1510 (add the review acceptance file and its stamp event to the evidence schemas) shipped the schema and the stamp event type first.

The file is anchored: the anchor carries it with the rest of the ticket's evidence, so the CI check reads it from the committed anchor and fails any later pull request that edits that anchor. The reader trusts the file only when the latest `review-acceptance-stamp` event for the issue hashes its bytes, as the reader of the human-only criteria file (which lists the done-items that need a person) does. A file with no matching stamp reads as no acceptance. A second `record` replaces the first, and putting the first file's bytes back fails the stamp check.

Two of the four options can be read from the committed anchor: a record the builder writes, and a record a terminal command writes. Only the terminal command checks that a person ran it, and the check stops an agent that runs the command by mistake. A process set on faking a record passes the check, so the record says it is self-declared. The v5 technical design describes a name written into a record in the same terms: producer identity declared without independent verification (`docs/rfc/rfc-superdomestique-runtime/v5/TECHNICAL-DESIGN-v5.md`). Authenticating the person is FAFF-1499's work.

The record reuses the fields of the spec admission record (pull request 1469, which keeps a person's acceptance of a spec beside its review history). The file's fields match what FAFF-1499 asks its record to carry: what was decided, the digest of the subject, the role, and how the decider was identified, which here is not at all. Decision evidence is built in Commissaire, not in faff first, so the file stays one narrow record kind, like the spec admission record.

Rejected:

- The builder records the person's answer, as the spec admission record does for a spec. With no terminal check, the record would show only that the builder says a person agreed, as the rationales already on record do, and nothing would stop a builder writing it unasked.
- A terminal-only flag at the merge gate, recorded in `merge-gate-override.json`, as FAFF-912 (a narrow operator accept of a review outage at the merge gate) did. The CI check reads only the committed anchor, so the check would keep failing the same verdict. A merge made with the GitHub button never runs the merge gate, and FAFF-1441 (keep the GitHub button while recording the merge) was in Backlog on 27 December 2026. The flag would work only for the git-only gate (`faff merge-gate --local`).
- Counting a GitHub approving review from an account other than the pull request's author. The CI check would need a network read, and the check makes none by design. A review cannot name the findings it accepts. As of 27 December 2026, the `Main` ruleset requires no approving review. This repository's pull requests are opened and merged under the operator's own account because no separate runner identity is configured, so a second account would have to approve.

## Consequences

- The record proves little, and says so. The record shows that a process with a terminal on standard input ran the command, and that git held a name and email at that moment. The record signs nothing, so `decided_by` authenticates nobody. `docs/guide/cli.md` says the record is self-declared, and a reviewer or auditor who cites `decided_by` as authenticated misreads the record.
- The record has two further limits:
  - The terminal check is the only gate, and a determined process passes it. A process can open a pseudo-terminal, for example with `script`. A process can also write the file and append a matching stamp itself, because `faff events append` accepts any event type the profile lists, as it does for the human-only criteria stamp today.
  - `record` does not check for a run in flight, because it writes into a run directory by design. The spec admission record, which writes outside any run, refuses while one is in flight. For a run still in flight, the terminal check is the gate, and a dispatched lane has no terminal in normal operation.
- A re-collation of the verdict, including one under a plugin release that stamps a different `faff_version`, changes the verdict bytes. The acceptance then reads as stale and the person records it again.
- This decision lasts until FAFF-1499 ships. The Commissaire record replaces the acceptance file, a later adapter maps the fields one to one, and a later decision record supersedes this one. The `authentication` field and its reader are the extension point for authenticating the person. The schema allows `self-declared` as the only authentication value and `operator` as the only role, so a stronger claim needs a schema change first.
- FAFF-1508 (decide whether an attended automated run may merge on review and acceptance records with no custody stamp) asks whether its own decision rests on this one.
- ADR-0077 (Proposed) splits run artifacts by who may write them: a dispatched lane returns its evidence to its dispatcher by digest, and an interactive session, which no dispatcher sits above, writes evidence directly. An acceptance is only recorded in an interactive run, so the file stays out of the roster of files a dispatched lane returns by digest. The file joins the files the anchor carries, the roster the custody stamp covers and the list of files restored when a run is recovered from a bundle. A change that lets a dispatched lane record an acceptance revisits the lane roster.
