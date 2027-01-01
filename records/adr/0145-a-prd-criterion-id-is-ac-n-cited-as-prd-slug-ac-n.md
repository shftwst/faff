# ADR 0145 — A PRD criterion id is [ac-N], cited as prd:<slug>#ac-N

- **Status:** Proposed
- **Provenance:** human
- **Date:** 2027-01-01
- **Issue:** FAFF-1639
- **Acceptance:** Implementation merge

## Context

A requirements document (PRD) lists its acceptance criteria, and `faff prd validate` checks only their form, and only under `--strict` or a Frozen status. Nothing reads or requires an id. A spec or pull request can therefore cite a PRD criterion only by its text or its list position, and both change when the PRD is edited. FAFF-1639, the ticket asking that every PRD criterion carry a stable id, needs a form for that id and a form for citing it.

Three constraints bear on the choice:

- A spec's acceptance items already use the local id `[ac-N]`, read by `parseLocalAcId`, with a rule for near misses such as `[AC-3]`.
- A spec criterion is cited as `<ticket>#ac-N`, so a PRD citation must not be readable as one.
- The operator rejected a digest of the text as a criterion id on 31 December 2026 (recorded on FAFF-1618), because a typo fix would rename the criterion everywhere.

## Decision

A PRD criterion id is `[ac-N]`, written at the start of the criterion and read by `parseLocalAcId`. It is cited as `prd:<slug>#ac-N`, where `<slug>` is the PRD's file slug.

Reusing the spec grammar gives authors one local id form and one near-miss rule for specs and PRDs alike. A separate prefix such as `[req-N]` would add a second grammar for the same idea. The `prd:` prefix keeps a citation from being read as a spec criterion id. The slug is already unique within the PRD directory, since there is one file per container, so the citation is unique across PRDs while the id itself is unique only within its own document. The id stays fixed when the criterion's text changes, and the PRD stores no digest beside it.

## Consequences

- A spec criterion that comes from a PRD criterion quotes the citation in its text, for example `(from prd:link-shortener#ac-3)`. The citation reaches the pull request checklist with no change to the checklist or the sanitizer.
- `ac-id.js` and the criterion classifier are not changed, so spec scenarios keep their current behaviour.
- A removed id can be reused by a later mint, and an author can retype an id by hand. Neither can be caught until a PRD has versions to compare against, which belongs to FAFF-1535 (a change citing an approved PRD version).
- The digest that shows a citing record has drifted from the PRD text is computed by the record that cites the criterion, not stored in the PRD. That record is FAFF-1535's.
- This record fixes the id and citation forms only. Who writes the ids (authors, plus a `faff prd mint-ids` command) and when `faff prd validate` refuses a missing id (every authored PRD, every mode) are separate choices in the spec.
