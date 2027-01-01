# FAFF-1633: the CI governance check reads the pull request body for criteria about the pull request's description

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1633.

Spec for the builder and the human reviewers of `FAFF-1633`. It covers one change to `faff governance-check` and the reference GitHub Action that runs it.

## 1. WHY

faff proves a criterion about a pull request's own description by recording, at grading, the narrative the criterion was checked against (a `faff-pr-narrative` artifact inside `ac-tool-evidence.json`). The narrative reader, `prNarrativeProblem` in `plugin/skills/faff/bin/lib/pr-narrative-evidence.ts`, then compares that recorded narrative with the pull request's published body. The merge gate hands the reader the body it reads from GitHub; the CI check hands it nothing, so the reader refuses every such criterion.

**Problem.** The required `governance-check` on draft pull request 1729 (`FAFF-1559`) fails with `merge_floor — FAFF-1559: ac-checklist.json missing/incomplete`, whatever the quality of its evidence. The real reason, "PR narrative is unavailable for its passing content criteria", is never shown. This change gives the CI check the pull request body as data, judges the narrative with it as the merge gate does, and names the narrative when it is the reason for a refusal.

**Reproduced on origin/main `27bde803`** with the anchored files of pull request 1729's branch (head `a39de9f8`), read with `git archive` into a scratch folder:

| Call | Result |
|---|---|
| `faff governance-check --anchor-dir <anchor> --issue FAFF-1559 --level L3 --require-evidence-schema` | exit 1, `merge_floor — FAFF-1559: ac-checklist.json missing/incomplete`; integrity and evidence schema pass |
| `readAcFloor(<anchor>, ".", null)` (what the anchor leg calls) | `reason: "PR narrative is unavailable for its passing content criteria"` |
| `readAcFloor(<run>, "FAFF-1559", null, { cwd, headSha, prBody: <graded narrative>, publishedPr: true })` (the merge gate's call) | `complete: true` |
| `readAcFloor(<anchor>, ".", null, <same context>)` | `reason: "PR content tool evidence is invalid"` |
| `readAcFloor(<run>, "FAFF-1559", null, { prBody, publishedPr: true })` (body without a head) | `complete: false`; `readToolEvidenceAgainstSpec` reports "tool evidence requires an observed head SHA" |

The last two rows are why a plain "pass the body" fix is not enough:

- The anchor leg hands the readers the issue segment `"."`. `ac-tool-evidence` and `delivery-scope-reader` resolve `"."` to the issue directory's name; the narrative reader does not, so it validates the evidence against the issue `"."` and fails.
- `readAcFloor`'s `specContext` is read by three readers. Any truthy context switches on the tool-evidence head binding, which needs a head SHA and a checkout. Handing the CI leg a body through `specContext` would swap one wrong refusal for another.

**Design principles**

- **The body is author-controlled data.** It reaches the command through an environment variable and a file. It is never written into script text with a `${{ }}` expression.
- **The command does the judging.** The action only hands the command its inputs: the body file and the flag. No comparison or parsing of the body happens in workflow shell.
- **Narrative only.** The body changes what the narrative reader sees and nothing else. The tool-evidence head binding and the split-delivery body check keep their current CI behaviour.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/pr-narrative-evidence.ts` (+ committed `.js`) | TypeScript | `prNarrativeProblem`, `readPrNarrativeProblem`; gains the `"."` resolution |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js` | JavaScript | `readAcComplete`, `readAcFloor`; gain a narrative-only body input |
| `plugin/skills/faff/bin/lib/governance-check.js` | JavaScript | `cmdGovernanceCheck`, `evaluateMergeFloorLeg`, `evaluateRunDir`, `evaluateAnchorDir`; new flag and reason text |
| `plugin/skills/faff/bin/lib/merge-gate.js` | JavaScript | The merge gate's calls (lines 226 and 268); unchanged, the reference behaviour |
| `.github/actions/governance-check/action.yml` | YAML | "Run governance-check" step hands the body over |
| `.github/workflows/governance.yml`, `docs/guide/governance-check.md` | YAML, Markdown | Trigger types; the adopter workflow snippet and flag docs |
| `test/spec-commit.test.mjs` | JavaScript | Existing fixture that grades a narrative-bound criterion with `graft record-criteria --pr-body` |

**Scope.** One command flag, one reader fix, a reason string, one action step and a trigger line, in faff's CI check only.

## 2. OUT OF SCOPE

- **Full merge-gate parity in CI.** The CI leg also skips the tool-evidence head binding (`readToolEvidenceAgainstSpec` with a context) and the split-delivery body check (`readDeliveryScopeAgainstSpec` with `publishedPr`). Both need a head SHA and a checkout of it. A later ticket would pass a full context from `evaluateMergeFloorLeg`.
- **Reading the body live from the GitHub API.** See the design decisions. A later ticket would add it to `cmdGovernanceCheck` behind its own flag if a live read is ever wanted.
- **Changes to narrative evidence itself** (what grading records, `narrativeCore`, the `## Acceptance Criteria` split). `pr-narrative-evidence.ts` changes only in how it resolves `"."`.
- **The base-commit evidence leg** (`evidence-schema-base`). It validates schemas and never runs the merge floor, so it needs no body.
- **Git-only run-level anchors** (`governance-check --derive-anchor-dirs --from-tree`). There is no pull request and so no body; behaviour stays as today.
- **Pull request 1729 itself.** On 1 January 2027 its body's `Closes FAFF-1559` line used a non-breaking hyphen (U+2011), so `narrativeCore` does not strip it and the body differs from the graded narrative. That pull request will still fail after this change, now with `PR narrative differs from the evidence for faff-1559#done:20`. Fixing the body is the operator's call on that pull request.

## 3. WHAT

**Vocabulary**

| Term | Meaning |
|---|---|
| narrative-bound criterion | A passing checklist criterion whose text `criterionPolicy(ac).pr_content` marks as about the pull request's content |
| published body | The pull request description as GitHub holds it, including the generated `## Acceptance Criteria` section |
| narrative input | The body and its `published` flag, handed to the narrative reader alone |

**Command interface: `faff governance-check`**

```
FLAG --pr-body-file FILE      # optional, arity 1
  # FILE holds the published body as exact UTF-8 bytes.
  # Absent flag: no body; the narrative reader behaves as today.
  # Present and readable: the body is the file's contents, empty included.
  # Present and unreadable: exit 2 with
  #   "faff governance-check: --pr-body-file unreadable: <path>", before any leg runs.
```

The flag is added to `GOVERNANCE_CHECK_SPEC` and to the usage line. It applies to every `--run-dir` and `--anchor-dir` in the call: a call checks one pull request, so one body.

**Reader interface**

```
readAcComplete(runDir, issue, specContext?, narrative?)
readAcFloor(runDir, issue, humanOnly, specContext?, narrative?)

RECORD NarrativeInput:
  body: String | null        # the published body; null means "not supplied"
  published: Boolean         # true: compare only the part before "## Acceptance Criteria"

RULE narrative reader input:
  IF narrative is given: use narrative.body and narrative.published
  ELSE: use specContext?.prBody ?? null and specContext?.publishedPr === true   # today's merge-gate path
  specContext is passed to the delivery-scope and tool-evidence readers exactly as today,
  whether or not narrative is given.
```

`readPrNarrativeProblem(issueDir, issue, body, published)` resolves `issue === "."` to the name of `issueDir` (after `path.resolve`), the rule `readToolEvidenceAgainstSpec` uses, before calling `prNarrativeProblem`.

**Leg interface**

```
evaluateMergeFloorLeg(runDir, issue, level, humanOnly = null, options = {})
  options.prBody: String | null | undefined
  # undefined: no narrative input (today)
  # otherwise: narrative = { body: options.prBody, published: true }
```

The options object is chosen so that open draft pull request 1699 (`FAFF-1500`), which adds `{ stampIssue }` to the same signature, merges as a union of the two keys.

**Reason text.** The merge-floor reason for an incomplete checklist becomes:

```
IF acFloor.reason is a non-empty string:
  "ac-checklist.json incomplete: " + sanitiseDisplay(acFloor.reason)
ELSE:
  "ac-checklist.json missing/incomplete"            # unchanged
```

`acFloor.reason` is set today only by the narrative reader, so the new text appears only when the narrative is the cause. `sanitiseDisplay` is the function `governance-check.js` already imports from `evidence`. The summary table escapes `|` in the reason text (draft pull request 1699 adds the same escape; either order merges).

**Action interface: `.github/actions/governance-check/action.yml`, step "Run governance-check"**

```
env:
  PR_BODY: ${{ github.event.pull_request.body }}
  HEAD_SHA: ${{ github.event.pull_request.head.sha }}
script addition, before the node call:
  IF HEAD_SHA is non-empty:                       # a pull_request event, the test the discovery steps use
    printf '%s' "$PR_BODY" > "$RUNNER_TEMP/faff-pr-body"
    ARGS += (--pr-body-file "$RUNNER_TEMP/faff-pr-body")
```

No new input is added to the action. A null body in the payload arrives as an empty string, which the reader treats as unavailable, as the merge gate does with an empty body.

**Workflow triggers.** `.github/workflows/governance.yml` and the workflow snippet in `docs/guide/governance-check.md` declare:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]
```

**Design decisions**

- **Where the body comes from.** Options: the event payload, or a live read of the pull request at check time.
  **Chosen:** the event payload, with the `edited` trigger. Each edit of the description starts a new run with the new body, so the check follows the body the merge gate will read. A live read needs a `pull-requests: read` token and a network call, either in `governance-check.js`, whose header declares "NO network call anywhere in this file", or in workflow shell, which breaks the operator rule that the workflow only hands the command its inputs.
- **How the body reaches the command.** Options: a `${{ }}` expression in the script; an environment variable read by the command; a file.
  **Chosen:** an environment variable expanded into a file by `printf '%s' "$PR_BODY"`, and a `--pr-body-file` flag. Variable expansion inside double quotes is data, not code. A file keeps the flag usable by hand (`gh pr view N --json body -q .body > body.md`) and on other forges.
- **How the body reaches the narrative reader without switching on other checks.** Options: put `prBody` on `specContext`; add a separate narrative input.
  **Chosen:** a separate narrative input. Any truthy `specContext` makes `readToolEvidenceAgainstSpec` require a head SHA (reproduced above), which the CI leg does not pass today.
- **The run-dir leg.** `evaluateRunDir` calls `evaluateMergeFloorLeg(runDir, issue, opts.level)` with no body, so it has the same gap.
  **Chosen:** fix both legs with the same option. Run dirs under `.faff/runs` are git-ignored in this repository (`.gitignore` re-includes only `.faff/anchors/`), so CI rarely sees one, but a carried run dir must be judged by the same rule.
- **The misleading message.**
  **Chosen:** fixed here, because the ticket's second outcome asks for it and the reason is already computed (`readAcFloor` returns it; the merge gate already lists it as a blocker at `merge-gate.js` line 285).
- **Version skew between the action and the binary.**
  **Chosen:** no capability probe. The action passes `--require-evidence-schema` to the head binary without a probe today; the action and the binary come from the same faff commit (the action's own `faff-version` input says to pin a commit).

## 4. HOW

**Command flow** (`cmdGovernanceCheck`):

```
PROCEDURE governance_check(args):
  1. Parse flags. IF --pr-body-file given:
     a. Read the file as UTF-8. On failure: print the exit-2 message and return 2.
     b. prBody := contents (may be "").
     ELSE prBody := undefined.
  2. FOR each --run-dir: evaluateRunDir(d, { ..., prBody })
       -> evaluateMergeFloorLeg(runDir, issue, level, null, { prBody })
  3. FOR each --anchor-dir: evaluateAnchorDir(d, ..., { requireEvidenceSchema, prBody })
       -> evaluateMergeFloorLeg(dir, ".", level, humanOnly, { prBody })
  4. evaluateMergeFloorLeg:
     a. narrative := (options.prBody === undefined) ? undefined : { body: options.prBody, published: true }
     b. acFloor := readAcFloor(runDir, issue, humanOnly, undefined, narrative)
     c. IF NOT acFloor.complete: push the reason text defined in WHAT.
     d. Review and holdout legs unchanged.
  5. Render, annotate and exit as today.
```

**Reader flow** (`readAcComplete` and `readAcFloor` in `merge-gate-floor.js`): both narrative calls (today lines 380 and 398) take their body and `published` flag from the rule in WHAT. Nothing else in either function changes.

**Edge cases**

- Body supplied but the checklist has no narrative-bound criterion: `prNarrativeProblem` returns null before it looks at the body. No change in result.
- Empty or whitespace-only body with a narrative-bound criterion: "PR narrative is unavailable for its passing content criteria", now named in the reason.
- Body edited after grading so that it no longer matches: "PR narrative differs from the evidence for <ac_id>; reverify its content", named in the reason. The `ac_id` comes from the PR-authored checklist, so it passes through `sanitiseDisplay` and the existing `escapeWorkflowData` for annotations.
- CRLF line endings from the GitHub web editor: `narrativeCore` already normalises `\r\n`.
- Not a pull_request event (`HEAD_SHA` empty): no flag, behaviour as today.
- Several anchors in one pull request: each anchor's narrative evidence names its own issue; the one body is compared with each.

**Anti-pattern:** writing the body, or any value derived from it, into a `run:` script with `${{ github.event.pull_request.body }}`. Why: the runner pastes the text into the script before bash reads it, so a description containing `$(...)` runs as code.

**Anti-pattern:** passing `{ prBody, publishedPr: true }` as `specContext` from `evaluateMergeFloorLeg`. Why: it switches on the tool-evidence head binding and the split-delivery check without the head SHA they need, so a correct pull request fails for a new reason.

**Failure modes**

- **The failure:** GitHub does not start a run on `edited` for some edit path (for example an edit through the API by an app). **How you'd know:** a pull request whose check shows the old result after a body edit. **What it means:** proceed; the merge gate still reads the live body, and a push or a manual rerun refreshes the check. Record it as a known limit in the guide.

## 5. Scenarios

```
Given an anchor dir whose checklist has a passing narrative-bound criterion with valid narrative evidence
And a body file whose text before "## Acceptance Criteria" matches the recorded narrative
When faff governance-check runs with --anchor-dir on it and --pr-body-file on the file
Then the merge_floor leg passes for that issue
And the command exits 0 when the other legs pass
```

```
Given the same anchor dir
When faff governance-check runs with --anchor-dir on it and no --pr-body-file
Then the merge_floor reason reads "ac-checklist.json incomplete: PR narrative is unavailable for its passing content criteria"
And the command exits 1
```

```holdout
Given the same anchor dir
And a body file whose narrative part differs from the recorded narrative by one word
When faff governance-check runs with --anchor-dir on it and --pr-body-file on the file
Then the merge_floor reason names "PR narrative differs from the evidence for" and the criterion's id
And the command exits 1
```

```
Given a run dir holding the same issue's checklist and evidence
When faff governance-check runs with --run-dir on it and --pr-body-file on the matching body file
Then the merge_floor leg for that issue passes
```

```
Given any valid governance-check arguments
When --pr-body-file names a path that does not exist
Then the command exits 2 and prints "--pr-body-file unreadable"
And no leg result is printed
```

```
Given a checklist whose criteria use tool evidence but none is narrative-bound
When faff governance-check runs on its anchor dir with and without --pr-body-file
Then both runs produce the same verdict and the same reasons
```

## 6. DESIGN DECISION RATIONALE

- **Payload or live read?** The payload with `edited` keeps the evaluator free of network calls and the workflow free of logic; its cost is that an edit path which sends no event leaves a stale check, which the merge gate still catches. A live read always sees the latest body but needs a wider token and a network call. **Chosen:** payload.
- **File or environment variable read by the command?** A command that reads a named environment variable saves one `printf` line but is awkward by hand. **Chosen:** file.
- **Separate narrative input or full context?** A full context would bring CI in line with the merge gate on two more checks, which is a behaviour change beyond this defect and needs a head checkout in CI. **Chosen:** separate narrative input; full parity is named out of scope.
- **Resolve `"."` in the reader or pass the issue from `chain-head.json`?** Draft pull request 1699 passes the chain-head issue for its own reader. The two sibling readers resolve `"."` to the directory name, and for graft's anchors the two are the same (`.faff/anchors/<run>/<issue>/`). **Chosen:** resolve in the reader, as the sibling readers do, so `readAcFloor`'s callers need no new argument.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

**Open questions:** none.

**Assumptions**

- **Assumes:** GitHub's `pull_request` event with type `edited` fires when a person edits the description in the web interface or with `gh pr edit`, and its payload carries the new body. Check: the GitHub Actions events reference for `pull_request` activity types.
- **Assumes:** a required check whose newest run on the head commit is still in progress blocks a merge in the GitHub interface. Check: the same reference, or one test pull request in a scratch repository.

## 8. DONE

### From WHY
- [ ] `faff governance-check --anchor-dir` on an anchor with a passing narrative-bound criterion and a matching `--pr-body-file` passes the merge_floor leg.
- [ ] Without `--pr-body-file`, the same run names "PR narrative is unavailable for its passing content criteria" in its merge_floor reason.

### From WHAT
- [ ] `--pr-body-file FILE` is accepted, listed in the usage line, and an unreadable file exits 2 with "--pr-body-file unreadable" before any leg runs.
- [ ] `readPrNarrativeProblem` resolves the issue segment `"."` to the issue directory's name.
- [ ] `readAcComplete` and `readAcFloor` accept a narrative input that only the narrative reader reads; with no narrative input they behave exactly as today.
- [ ] `evaluateMergeFloorLeg` takes an options object with `prBody`, and both `evaluateRunDir` and `evaluateAnchorDir` pass it through.
- [ ] The merge_floor reason reads "ac-checklist.json incomplete: <reason>" when the AC floor returns a reason, and "ac-checklist.json missing/incomplete" otherwise; the summary table escapes `|` in it.
- [ ] The action's "Run governance-check" step sets `PR_BODY` from `github.event.pull_request.body` in `env`, writes it with `printf '%s'` to a file under `$RUNNER_TEMP`, and passes `--pr-body-file` only when the head SHA is non-empty; no `run:` script in the action contains `pull_request.body`.
- [ ] `.github/workflows/governance.yml` and the snippet in `docs/guide/governance-check.md` declare `types: [opened, synchronize, reopened, edited]`.
- [ ] `docs/guide/governance-check.md` and `docs/guide/cli.md` describe `--pr-body-file`, the reason text, and the known limit from Failure modes.

### From HOW
- [ ] A checklist with tool evidence and no narrative-bound criterion gets the same verdict and reasons with and without `--pr-body-file`.
- [ ] A body that differs from the recorded narrative produces "PR narrative differs from the evidence for <ac_id>" in the reason.
- [ ] The calls to `readAcFloor` in `merge-gate.js` and `merge-gate-local.js` are unchanged.

### Tests and build
- [ ] A test file under `test/` covers each Scenario above through the CLI, building its fixture with `graft record-criteria --pr-body` as `test/spec-commit.test.mjs` does.
- [ ] A test under `test/` asserts that no `run:` block in `.github/actions/governance-check/action.yml` contains `github.event.pull_request.body`.
- [ ] The committed `pr-narrative-evidence.js` and `build-manifest.json` are rebuilt from the edited `.ts` (`npm run build` under `plugin/skills/faff`), and `faff regions check` passes.
- [ ] `lint-cli-coverage` passes with the new flag.

**Integration smoke test**

```
1. Build a narrative-bound fixture with graft record-criteria --pr-body body.md into a run dir.
2. Copy the issue dir to .faff/anchors/<run>/<issue>/ in a scratch repo, with a chain anchor.
3. Write published.md = body.md + "\n\n## Acceptance Criteria\n\n...\n\nCloses <issue>\n".
4. Run faff governance-check --anchor-dir <anchor> --anchors-root .faff/anchors --pr-body-file published.md
   Expect merge_floor pass.
5. Run it again without --pr-body-file. Expect exit 1 and the named narrative reason.
```

## Already shipped against this surface

- `FAFF-1553` (Done): "The CI evidence check passes a checklist that rests on an attached evidence file". Same CI check, a different reader; it does not supply a body.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request: a flag and a reason string in `governance-check.js`, a narrative-only input in `merge-gate-floor.js`, a one-line reader fix in a TypeScript module with its emit, one action step, a trigger line, two guide pages and one test file. About one day. | No issues |
| Workstream fit | In the project "Agentic delivery is defensible under a strict quality system"; it blocks `FAFF-1559`, whose draft pull request 1729 is the failing case. | No issues |
| Dependencies | Depends on nothing. Draft pull request 1699 (`FAFF-1500`) edits `evaluateMergeFloorLeg`'s signature and the same reason line; Renovate pull requests 1630 and 1684 edit `governance.yml`. | Whichever merges second rebases by hand; the options-object shape merges as a union |
| Risk | The one unverified premise is GitHub's `edited` trigger behaviour, named under Assumptions with a check. Full merge-gate parity in CI is left out on purpose. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"DONE named only faff merge-gate; merge-gate-local.js also calls readAcFloor. Both now listed as unchanged."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The pull request 1729 body observation was written as an Assumes marker although the build does not depend on it. Moved to OUT OF SCOPE as an observed fact."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Concern that changing the reason text breaks a consumer: the literal appears only in governance-check.js and as fixture strings in test/landing-comment.test.mjs, which builds its own blockers; nothing parses it."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Concern that resolving '.' changes the merge gate: merge-gate.js and merge-gate-local.js pass the real issue id, never '.'; only the anchor leg passes '.'. Verified by reading both call sites and by the reproduction (run form with the issue id passes)."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
