# Spec: Register the spec-review judge's weighing as a first-class LLM-judgement eval seam (FAFF-931)

> Spec: faffter-dark-nlspec · 2026-09-03 · autonomous · claude-code/unknown · confidence: high. Full spec on Linear FAFF-931.

This is the buildable spec for FAFF-931, addressed to the coding agent who will register the seam and to the human reviewers who gate it. It completes the item FAFF-922 (the judge scaffold, PR #780) deliberately deferred: now that FAFF-930 has landed a runnable, terminal spec-review adjudicator, this registers that adjudicator's ruling as a graded eval seam so `faff validate-adapters` stops being blind to it. It writes no new judge behaviour and records no baseline number — it wires the seam that already has a committed case-pair waiting for it.

## Refresh log

- **2026-09-03 (autonomous re-prep):** Folded the fail-open fix the served spec-review lenses (architectural + infosec) flagged in the 2026-09-03T09:49 park comment. §4's grade branch previously admitted **any** non-null string on an `outcome_not` oracle (it only tested `typeof env.ruling === "string"`), yet §3, §4 edge-cases, §5 and §8 DONE all assert an **out-of-enum** `env.ruling` must FAIL. As written, a hallucinated/garbage ruling would have PASSed the `case-defect` oracle (`outcome_not: AFFIRM_SPEC`) — exactly the case the discrimination seam exists to catch. The grade branch now gates `env.ruling` on membership of the four-outcome closed set (`SPEC_JUDGE_OUTCOMES`, `contract-defs.js:494`) before the oracle test, so an out-of-enum ruling collapses to `null` → clean FAIL. A born-verifiable out-of-enum scenario was added to §5, a design decision documenting the enum source to §6, and the stale `README.md` line was added to build scope (§1 / §8). This is a correctness alignment of the pseudocode with the spec's own thrice-stated intent — no architectural or interface change; confidence unchanged.

## 1. WHY — Problem and Principles

**The load-bearing idea.** faff's eval harness has one registry, `eval/seam-registry.json`, that maps every grader KIND to the skill whose LLM-judgement seam it grades. Two consumers read it: `eval/grader.mjs` asserts, fail-loud on load, that its `KINDS` enum equals the registry's keys exactly (`assertRegistryConsistent`), and `faff validate-adapters` reconciles each skill's `judgement_seam:` frontmatter against the same registry. A judgement seam that has no registry row is invisible to both — it grades nothing and `validate-adapters` never even reports it owed. Making the judge's ruling "a real seam" therefore means one atomic change across three files that must stay mutually consistent, not one file in isolation.

**Problem statement.** The spec-review adjudicator shipped by FAFF-930 emits a terminal four-outcome ruling (`AFFIRM_SPEC | UPHOLD_REVIEW | SYNTHESIZE | PRD_BOUNDARY`) over blinded case files, and a discriminating case-pair plus pinned oracles are already committed for it — but no grader KIND, no registry row, and no frontmatter declaration exist, so `validate-adapters` is blind to the judge's weighing. This ticket registers that weighing as a graded seam (KIND + eval case + registry row, plus the two consistency edits those force) so the harness accounts for it and emits an honest NEEDS-CASES advisory.

**Design principle — the three registry consumers move together or not at all.** `eval/grader.mjs` `KINDS`, `eval/seam-registry.json` keys, and each surface's `judgement_seam:` frontmatter are cross-asserted for exact equality. An implementation that touches one without the matching others is rejected: adding a registry key without the KIND is a fail-loud load error; adding the row without updating the surface's frontmatter is a `validate-adapters` reconcile FAIL. Treat the KIND, the row, the frontmatter line, and the test-count as one commit.

**Design principle — honesty over coverage theatre.** A single stochastic sample cannot certify a probabilistic judge, so this seam must not claim `covered` (which would assert a graded black-box frontier that does not honestly exist yet) and must not fabricate a calibrated baseline. It registers `designed` — the truthful state for a live-driver seam whose corpus certification is a later human-supervised step.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `eval/seam-registry.json` | JSON | The seam→KIND SSOT; gains the new row. Currently 34 keys, no judge seam. |
| `eval/grader.mjs` | JS (ESM) | `KINDS` enum + `assertRegistryConsistent` + the grade dispatch; gains the KIND and its grade branch. Imports `SPEC_JUDGE_OUTCOMES` from `contract-defs.js` for the ruling enum-membership gate. |
| `plugin/skills/faff/bin/lib/contract-defs.js` | JS | Owns `SPEC_JUDGE_OUTCOMES` (`:494`), the four-outcome closed set the grade branch validates `env.ruling` against; the single source, not re-hardcoded in the grader. |
| `plugin/skills/faff/bin/lib/validate-adapters.js` | JS | `reconcileSeam` / C2 NEEDS-CASES logic; unchanged, but its contract governs the frontmatter edit. |
| `plugin/skills/faffter-dark-spec-review/SKILL.md` | Markdown+frontmatter | The judge's surface; its `judgement_seam:` line must declare the new KIND. |
| `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/` | JSON+MD | The committed case-pair + `oracles.json` this seam grades; referenced, not moved. |
| `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/README.md` | Markdown | Its "Deferred: the gating grader" section still frames the grader KIND + registry row as "the sibling calibrated-corpus ticket's scope" — stale once this ticket lands them; refresh that line (see §8). |
| `test/seam-registry.test.mjs` | JS test | Hardcodes the KIND count (34); must bump to 35. |

**Scope statement.** This sits at the eval-harness registration layer for the `spec_review` slot's adjudicator surface (`faffter-dark-spec-review`) — one altitude below the judge producer itself, which FAFF-930 owns and this spec does not touch.

## Already shipped against this surface

Two Done sibling tickets touch this surface; neither supersedes this ticket's premise:

- **FAFF-930** (Done, landed as commit `407be00b`) shipped the runnable blinded two-sided case-file adjudicator and *committed the discrimination case-pair + `oracles.json` as a "starting frontier" explicitly for this ticket* under `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/`. It did **not** add the grader KIND, the registry row, or the frontmatter declaration.
- **FAFF-922** (Done, PR #780) shipped the judge scaffold and deliberately **deferred this exact item** (register the grader KIND + eval case + seam-registry row), because the judge dispatch shape was then an open human Punt.

The remaining delta this ticket owns — the `spec-judge-discrimination` grader KIND + grade branch, the `eval/seam-registry.json` row, the `faffter-dark-spec-review` frontmatter reconciliation, and the test-count bump — is unbuilt. The premise holds; prep proceeds against the now-settled dispatch shape.

## 2. OUT OF SCOPE

- **Recording or accepting the baseline value** — excluded because certifying a stochastic judge is a human-supervised step (matching FAFF-922's original DONE phrasing). Extension point: `eval/baselines/frontier.json` (`per_kind` + `policy`), consumed by `validate-adapters` C3 (`checkCalibrated`); a future ticket flips the row `designed → calibrated` after the sweep.
- **The gating N-sample live-driver adapter** — excluded because gating needs a calibrated pass-rate threshold over a corpus, which depends on the deferred baseline. Extension point: a `LIVE_KINDS["spec-judge-discrimination"]` entry in `eval/run-live-evals.mjs` (the reconciliation/verdict-build/holdout-live precedent). `prd-readiness` is a `designed` kind that ships today with no `LIVE_KINDS` entry, so this omission is a supported state, not a gap.
- **Any change to the judge producer or its contract** — the two-phase `faff spec-judge-evidence` dispatch, `adjudicate-phase1-reconstruct.md` / `adjudicate-phase2-rule.md`, and `faff contract spec-judge-verdict` are FAFF-930's, already landed. This spec consumes their output shape and changes none of it.
- **The advisory single-sample in-ticket run** — FAFF-930 already ships the non-gating advisory run over the committed pair. This ticket does not add or alter it.
- **Copying the case-pair into `eval/cases/`** — excluded; the committed pair is the live-driver corpus and stays in the skill dir. Copying it in the black-box `<kind>-NNN.json` shape would falsely mark the seam `covered` (see Design Decision Rationale).

## 3. WHAT — Vocabulary, Types, and Interfaces

**Vocabulary.**

| Term | Definition |
|---|---|
| judge / adjudicator | The FAFF-930 spec-review producer that reads a blinded case file and emits one terminal `spec-judge-verdict` ruling. |
| the four-outcome ruling | The closed set `AFFIRM_SPEC | UPHOLD_REVIEW | SYNTHESIZE | PRD_BOUNDARY` (`SPEC_JUDGE_OUTCOMES`, `contract-defs.js:494`). |
| `spec-judge-discrimination` | The new grader KIND registered here for the judge's weighing output. |
| `designed` (registry status) | Registered, 0 cases in `eval/cases/`; `validate-adapters` emits an advisory NEEDS-CASES, never a FAIL. |
| discrimination case-pair | The committed `case-defect.json` (ruling must NOT be `AFFIRM_SPEC`) + `case-taste.json` (ruling MUST be `AFFIRM_SPEC`), with `oracles.json`. |

**The registry row (added to `eval/seam-registry.json` `kinds`).**

```
ENTRY spec-judge-discrimination:
  surface: "faffter-dark-spec-review"   # the skill dir that holds the judge pipeline
  status:  "designed"                    # registered, graded via the live driver, 0 eval/cases/ files
```

**The grader KIND (added to `eval/grader.mjs`).**

```
KINDS ..= "spec-judge-discrimination"          # appended; keeps KINDS === registry keys (35 total)
# NOT added to CLOSED_SET_KINDS — its oracle is a single-value ==/≠ test, not set-equality.
# NOT added to BINARY_SETEQ_KINDS — likewise.
```

**The oracle shape (already committed, unchanged, in the skill dir).** The grade branch reads exactly this — no rewrite of the committed `oracles.json`:

```
ORACLE (one of, per case):
  { outcome:     <one of the four outcomes> }   # ruling MUST equal it        (case-taste → AFFIRM_SPEC)
  { outcome_not: <one of the four outcomes> }   # ruling MUST NOT equal it    (case-defect → not AFFIRM_SPEC)
```

**The grade env the branch reads.**

```
ENV spec-judge-discrimination:
  ruling: <string>   # the judge's emitted outcome. MUST be a member of the four-outcome closed set
                     # SPEC_JUDGE_OUTCOMES (AFFIRM_SPEC | UPHOLD_REVIEW | SYNTHESIZE | PRD_BOUNDARY).
                     # null / non-string / out-of-enum → collapses to null → a clean FAIL, never a throw.
```

**Design decision — where the ruling rides in the env.** The dedicated branch reads `env.ruling`, a field distinct from the `env.verdict` lane that routing / verdict-build / spec-verdict / prd-readiness share. Options: (a) reuse `env.verdict`, (b) a dedicated `env.ruling`. Reusing `env.verdict` would overload a field whose established lane is set-equality against `oracle.closed_set`, whereas this seam grades `==`/`!=` against `oracle.outcome`/`oracle.outcome_not`; keeping them separate prevents a future reader assuming the closed-set math applies. **Chosen:** a dedicated `env.ruling` field, read only by the `spec-judge-discrimination` branch.

**Design decision — validate `env.ruling` against the four-outcome enum before grading.** The judge's ruling is only meaningful if it is one of the four terminal outcomes; a hallucinated or garbage string is not a "different ruling", it is a non-ruling. Options: (a) accept any non-null string and let the oracle equality/inequality decide, (b) gate on membership of `SPEC_JUDGE_OUTCOMES` first, collapsing anything out-of-enum to `null`. Option (a) is fail-open: on an `outcome_not` oracle any out-of-enum string trivially `!==` the forbidden value, so a garbage ruling would PASS the `case-defect` oracle — the exact defect the discrimination seam exists to catch. **Chosen:** (b) — the grade branch imports `SPEC_JUDGE_OUTCOMES` from `contract-defs.js` (the single source, not a re-hardcoded literal) and treats a ruling outside that set exactly as `null` (clean FAIL). This is what makes §4's edge-cases, §5's out-of-enum scenario, and §8's "out-of-enum → FAIL" DONE items true of the pseudocode, not just of the prose.

**Design decision — closed-set membership vs a dedicated grade branch.** Options: (a) route through `CLOSED_SET_KINDS` and re-express both oracle halves as `closed_set`; (b) a dedicated `if (c.kind === "spec-judge-discrimination")` branch. `outcome: AFFIRM_SPEC` could be a one-element `closed_set`, but `outcome_not: AFFIRM_SPEC` is a membership/inequality over the other three values that `setEqual` cannot express, and rewriting the committed oracles to force it would be a lie about what the case tests. **Chosen:** a dedicated grade branch outside `CLOSED_SET_KINDS`, honouring the committed `outcome`/`outcome_not` shape — the same "own branch, not in the closed set" precedent splittable / chain-gap / resolved-elsewhere already follow. Note this is orthogonal to the enum-membership gate above: the branch validates `env.ruling ∈ SPEC_JUDGE_OUTCOMES` itself, it does not delegate that to `CLOSED_SET_KINDS`.

## 4. HOW — Behaviour

**Approach.** One commit makes five coordinated edits — the registry row, the KIND + grade branch, the frontmatter declaration, the test-count bump, and the README refresh — so the three cross-asserted consumers stay consistent and `validate-adapters` reports the seam honestly.

**The grade branch.** Behaviour summary: read the judge's single ruling, reject anything not in the four-outcome enum, and pass iff the (enum-valid) ruling satisfies the case's `outcome`/`outcome_not` oracle; fail closed on anything malformed.

```
IN grade(), a dedicated branch placed with the other own-branch kinds (splittable/chain-gap precedent):
PROCEDURE grade_spec_judge_discrimination(c, env):
  1. # Enum-membership gate: only a member of the four-outcome closed set is a real ruling.
     #   An out-of-enum / non-string / null value is NOT a ruling and collapses to null,
     #   so a hallucinated/garbage ruling can never vacuously satisfy an `outcome_not` oracle.
     inEnum := (typeof env.ruling === "string") AND SPEC_JUDGE_OUTCOMES.includes(env.ruling)
     ruling := inEnum ? env.ruling : null
  2. o := c.oracle
  3. IF o has `outcome`:          ok := (ruling === o.outcome)
  4. ELSE IF o has `outcome_not`: ok := (ruling !== null) AND (ruling !== o.outcome_not)
  5. ELSE: ok := false            # malformed oracle → clean FAIL, never a throw
  6. RETURN { graded: ok ? "PASS" : "FAIL", score: ok ? 1 : 0, tokens,
             signature: JSON.stringify(ruling) }
```

`SPEC_JUDGE_OUTCOMES` is imported from `plugin/skills/faff/bin/lib/contract-defs.js` (`:494`) — the same closed set `faff contract spec-judge-verdict` validates against — never a second hardcoded copy in the grader.

Note steps 1 + 4 together close the fail-open path: a `null` ruling fails `outcome_not` (an absent ruling must not vacuously "pass" a negative oracle by not-equalling the forbidden value), and step 1 routes an out-of-enum ruling (a hallucinated `"AFFIRM_SPECX"` or arbitrary garbage) to `null` **before** step 4, so it FAILs the `case-defect` oracle (`outcome_not: AFFIRM_SPEC`) rather than passing it by mere inequality. Without step 1 the served review lenses' fail-open objection stands; with it, an out-of-enum ruling is graded exactly like a missing one.

**Load-time consistency.** `assertRegistryConsistent(loadSeamRegistry())` runs on module load (`grader.mjs:309`). After the edit, `KINDS` (35 entries) must equal the registry keys (35) exactly; a one-sided edit is a fail-loud `CaseError` — this is the enforcement, not a thing to test around.

**The frontmatter reconciliation.** `reconcileSeam` set-equals a surface's declared seams to its registry rows. `faffter-dark-spec-review` will own two rows (`refutation-spec`, `spec-judge-discrimination`), so its frontmatter line becomes the comma-scalar list `readJudgementSeam` parses:

```
judgement_seam: refutation-spec, spec-judge-discrimination
```

**What `validate-adapters` then reports.** With the row `designed` and 0 files in `eval/cases/`, C2 takes the `designed` arm and prints `NEEDS-CASES  spec-judge-discrimination (surface faffter-dark-spec-review) — registry-status designed, 0 cases yet (advisory)` — advisory, exit 0. This advisory line IS "validate-adapters accounts for the judge seam"; before this ticket the seam produced no line at all. C3 (calibration floor) is untouched because no row is `calibrated`.

**Edge cases and error handling.**
- Null / non-string / out-of-enum `env.ruling` → clean FAIL with a distinct `signature`, never a throw (the confidence/routing fail-safe stance). The out-of-enum case is enforced by step 1's `SPEC_JUDGE_OUTCOMES.includes` gate, not left to the oracle's inequality.
- Malformed oracle (neither `outcome` nor `outcome_not`) → clean FAIL.
- The committed pair staying in the skill dir means `casesPresent("spec-judge-discrimination")` derives 0 from `eval/cases/` — correct for `designed`; do not "fix" it by copying files in.

**Failure modes.**
- **The failure:** marking the seam `covered` (or copying fixtures into `eval/cases/`) to make it look graded. **How you'd know:** `validate-adapters` C2 FAILs (`covered` with 0 cases) — or, if fixtures are copied, a single-sample black-box PASS/FAIL that cannot certify a stochastic judge yet is treated as a frontier. **What it means:** abandon that path; `designed` is the honest state until the calibration ticket runs the corpus sweep.
- **The failure:** editing the registry key or the KIND alone. **How you'd know:** `node -e 'import("./eval/grader.mjs")'` throws `seam-registry KINDS drift`. **What it means:** the two-sided edit is mandatory, by construction.
- **The failure:** admitting any non-null string as a ruling (the pre-fix fail-open). **How you'd know:** the `case-defect` oracle (`outcome_not: AFFIRM_SPEC`) PASSes on a garbage ruling like `"AFFIRM_SPECX"`, so the seam cannot catch a hallucinating judge. **What it means:** step 1's enum-membership gate is missing — restore it.

**Anti-pattern:** adding `spec-judge-discrimination` to `CLOSED_SET_KINDS`. Why: its oracle is `outcome`/`outcome_not` (equality/inequality on one ruling), not a set to `setEqual`; the closed-set path would misgrade the committed `outcome_not` case.

**Anti-pattern:** rewriting the committed `oracles.json` into a `closed_set` shape. Why: the pinned pair is the seam's starting frontier committed for this ticket; the grader adapts to it, not the reverse.

**Anti-pattern:** re-declaring the four-outcome set as a literal inside `grader.mjs`. Why: it must stay a single source with the contract; import `SPEC_JUDGE_OUTCOMES` from `contract-defs.js` so a future outcome addition cannot drift the grader from the contract.

## 5. SCENARIOS — born-verifiable main objectives

```
Given the coordinated edits are applied
When eval/grader.mjs is imported (its load-time assertRegistryConsistent runs)
Then it loads without throwing, and KINDS.length === Object.keys(registry.kinds).length === 35
```

```
Given the spec-judge-discrimination row is `designed` with 0 files in eval/cases/
When `faff validate-adapters` runs
Then it prints a NEEDS-CASES advisory line naming spec-judge-discrimination (surface faffter-dark-spec-review) and exits 0 (no FAIL for this kind)
```

```
Given a case whose oracle is { outcome_not: "AFFIRM_SPEC" } (the case-defect shape)
When the judge ruling in env.ruling is "UPHOLD_REVIEW"
Then the grade branch returns PASS (score 1)
And given the same oracle when env.ruling is "AFFIRM_SPEC" the branch returns FAIL (score 0)
And given env.ruling is null the branch returns FAIL, not a throw
And given env.ruling is an out-of-enum string "AFFIRM_SPECX" (not in SPEC_JUDGE_OUTCOMES) the branch returns FAIL (score 0), not a vacuous PASS
```

```
Given a case whose oracle is { outcome: "AFFIRM_SPEC" } (the case-taste shape)
When env.ruling is "AFFIRM_SPEC" the branch returns PASS (score 1)
And when env.ruling is an out-of-enum string "BANANA" the branch returns FAIL (score 0), not a throw
```

```
Given faffter-dark-spec-review now owns two registry rows
When reconcileSeam compares its judgement_seam frontmatter to the registry
Then declared [refutation-spec, spec-judge-discrimination] set-equals the registry rows and reconciliation passes
```

## 6. DESIGN DECISION RATIONALE

**Register the seam `designed` (live-driver lane) or `covered` (black-box `eval/cases/` fixtures)?**
- `covered`: would require ≥1 `eval/cases/spec-judge-discrimination-NNN.json` black-box fixture graded against a recorded env. Con: grading the judge means actually RUNNING it over blinded case files — execution-entangled, exactly like the existing `designed` live-driver lanes (reconciliation, verdict-build, holdout-live, prd-readiness). A recorded single-sample env cannot honestly certify a stochastic judge, and `validate-adapters` C2 FAILs a `covered` kind with 0 files in `eval/cases/` — where the committed pair does not live.
- `designed`: registered, KIND + grade branch wired, cases referenced from the skill dir, graded via the live driver when the calibration ticket adds the adapter. `validate-adapters` emits NEEDS-CASES (advisory), which is the honest "accounted-for" state and the precedent every other live-driver seam uses.
- **Chosen:** `designed` — it is the only status that is both truthful for a stochastic execution-entangled seam and non-failing given the committed pair's location. At the time of writing the corpus sweep that would justify `calibrated` is out of scope (human-supervised).

**Keep the committed case-pair in the skill dir, or move it into `eval/cases/`?**
- **Chosen:** keep it in `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/` and reference it. Its bespoke `oracles.json` (`grader_kind` + `gating:false` + `advisory_note` + `cases[]`) is the live-driver corpus shape, not the black-box `<kind>-NNN.json` fixture shape; moving it would misrepresent a `designed` seam as `covered` and force a dishonest fixture rewrite.

**How does the grade branch read the ruling and grade it?**
- **Chosen:** a dedicated `env.ruling` field graded by a dedicated `spec-judge-discrimination` branch outside `CLOSED_SET_KINDS`, honouring the committed `outcome`/`outcome_not` oracle (see WHAT). Rejected: reusing the `env.verdict`/`closed_set` set-equality lane, which cannot express `outcome_not`.

**Validate the ruling against the four-outcome enum, or accept any non-null string?**
- **Chosen:** gate `env.ruling` on `SPEC_JUDGE_OUTCOMES.includes(...)` before the oracle test, collapsing anything out-of-enum to `null`. Accepting any non-null string is fail-open on the `outcome_not` oracle: a garbage ruling trivially `!==` the forbidden outcome and would PASS `case-defect`, defeating the seam's whole purpose (catching a hallucinating judge). The enum is imported from `contract-defs.js` (`SPEC_JUDGE_OUTCOMES`, `:494`), never re-hardcoded, so grader and contract cannot drift. This resolves the fail-open contradiction the served spec-review lenses raised and makes §4's edge-cases, §5's out-of-enum scenario, and §8's out-of-enum DONE items true of the code, not just the prose.

**The frontmatter, test-count, and README edits.**
- **Chosen:** update `faffter-dark-spec-review/SKILL.md` `judgement_seam:` to `refutation-spec, spec-judge-discrimination`; bump `test/seam-registry.test.mjs` 34→35; and refresh `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/README.md`'s "Deferred: the gating grader" section so it no longer claims the grader KIND + registry row are "the sibling calibrated-corpus ticket's scope" (they land here; only the calibrated N-sample gating stays deferred). The first two are forced by `reconcileSeam`'s set-equality and a hardcoded count assertion respectively; the README refresh keeps the committed docs honest once the row exists. Documented so the build agent does not ship a row-only change that fails CI or leaves stale docs.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

**Open Questions.** None. FAFF-930 landed (commit `407be00b`), so the judge-dispatch shape that caused FAFF-922's deferral (slot-vs-inline) is settled as an inline `faff-prep` dispatch, and every decision above is a defensible `Chosen`.

**Assumptions.**
- **Assumes:** the FAFF-930 judge producer, its two-phase `faff spec-judge-evidence` dispatch, and `faff contract spec-judge-verdict` with the four-outcome vocabulary `AFFIRM_SPEC | UPHOLD_REVIEW | SYNTHESIZE | PRD_BOUNDARY` exist and emit that ruling. Validation before starting: `faff contract spec-judge-verdict --describe` lists the four outcomes, and `grep -n SPEC_JUDGE_OUTCOMES plugin/skills/faff/bin/lib/contract-defs.js` shows the closed set (confirmed present at authoring time, `contract-defs.js:494`).
- **Assumes:** the committed discrimination pair (`case-defect.json`, `case-taste.json`, `oracles.json`) is present under `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/`. Validation: `ls` that dir before wiring the reference (confirmed present at authoring time).

## 8. DONE — Definition of Done

### From WHY (the seam is accounted for)
- [ ] `eval/seam-registry.json` `kinds` contains `spec-judge-discrimination` with `{ "surface": "faffter-dark-spec-review", "status": "designed" }`, and the map has 35 keys.
- [ ] `faff validate-adapters` prints a NEEDS-CASES advisory line for `spec-judge-discrimination` (surface `faffter-dark-spec-review`) and exits 0 (no FAIL introduced for this kind).
- [ ] `plugin/skills/faffter-dark-spec-review/eval/spec-judge-discrimination/README.md`'s "Deferred: the gating grader" section is refreshed so it no longer frames the grader KIND + `eval/seam-registry.json` row as "the sibling calibrated-corpus ticket's scope" — it records they land in this ticket (`designed`), with only the calibrated N-sample gating still deferred.

### From WHAT (KIND + registry + consistency)
- [ ] `eval/grader.mjs` `KINDS` includes `"spec-judge-discrimination"` (35 entries) and it is NOT in `CLOSED_SET_KINDS` or `BINARY_SETEQ_KINDS`.
- [ ] `eval/grader.mjs` imports `SPEC_JUDGE_OUTCOMES` from `contract-defs.js` and the grade branch validates `env.ruling` against it (no second hardcoded outcome list).
- [ ] `assertRegistryConsistent(loadSeamRegistry())` passes on module load (importing `eval/grader.mjs` does not throw `seam-registry KINDS drift`).
- [ ] `test/seam-registry.test.mjs` asserts the count is 35 (34→35 bumped) and passes.

### From HOW (grade behaviour)
- [ ] `grade()` has a dedicated `spec-judge-discrimination` branch: with `oracle.outcome`, PASS iff `env.ruling === oracle.outcome`; with `oracle.outcome_not`, PASS iff `env.ruling` is a non-null enum-valid string `!== oracle.outcome_not`.
- [ ] An `env.ruling` outside `SPEC_JUDGE_OUTCOMES` (e.g. `"AFFIRM_SPECX"`) yields a clean FAIL (score 0) on BOTH oracle halves — in particular it does NOT vacuously PASS an `outcome_not` oracle.
- [ ] A null / non-string `env.ruling` yields a clean FAIL (score 0), never a throw.
- [ ] A malformed oracle (neither key) yields a clean FAIL, never a throw.

### From HOW (frontmatter reconciliation)
- [ ] `faffter-dark-spec-review/SKILL.md` frontmatter reads `judgement_seam: refutation-spec, spec-judge-discrimination`, and `faff validate-adapters` reports its judgement-seam reconciliation as passing (declared set-equals the two registry rows).

### From OUT OF SCOPE (deferrals held)
- [ ] No black-box fixture is added under `eval/cases/` for this kind (the committed pair stays in the skill dir); `casesPresent("spec-judge-discrimination")` derives 0.
- [ ] No `calibrated` status, no `eval/baselines/frontier.json` row, and no `LIVE_KINDS["spec-judge-discrimination"]` adapter are introduced (calibration/gating stays deferred); C3 remains unaffected.

### Eval coverage
- [ ] This work registers the judge-weighing LLM-judgement seam: grader KIND (`spec-judge-discrimination`), ≥1 eval case (the committed discrimination pair, referenced), and the seam-registry row — all in this ticket. Recording/accepting the baseline value is the separate human-supervised step and is not part of this DONE.

**Integration smoke test.**

```
PROCEDURE smoke():
  1. node -e 'import("./eval/grader.mjs").then(m => { if (m.KINDS.length !== 35) process.exit(1); })'
     # load-time assertRegistryConsistent + KIND count — connectivity of registry↔KINDS
  2. faff validate-adapters | grep -q "NEEDS-CASES  spec-judge-discrimination"
     # the seam is now accounted for, advisory
  3. node --test test/seam-registry.test.mjs
     # count + total-equality hold
  # all three green ⇒ the seam is registered and the three consumers agree
```

confidence: high
build-tier: complex

```faff-contract:spec-readiness
{ "confidence": "high",
  "decisions": [
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "chosen" },
    { "marker": "assumes" }
  ] }
```
