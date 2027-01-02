# FAFF-1635: the CI actions hand pull-request-controlled values to their shell scripts as environment variables, never as pasted text

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1635.

Spec for the builder and the human reviewers of `FAFF-1635`. It covers the two composite actions under `.github/actions/`, three lines of `.github/workflows/validate.yml`, and one new repository test.

## 1. WHY

GitHub evaluates a `${{ }}` expression inside a `run:` script by pasting its value into the script text before bash parses it, so the value is read as shell source. A value in `env:` reaches bash as an environment variable, and `"$VAR"` expands it as data. The governance-check action pastes two values derived from file paths in the pull request's tree into its "Run governance-check" script.

**Problem.** A pull request that commits a file under a directory named like `$(cmd)` makes `cmd` run when the "Run governance-check" step starts. The check examines the wrong directory as well. This change moves every `${{ }}` out of the `run:` scripts of faff's actions and workflows into `env:`, and adds a test that keeps it that way.

**Reproduced locally on origin/main `ff65d107`.** A local script, kept outside the repository, extracts the exact `run:` text of the `discover`, `discover-anchors` and `governance-check` steps from `action.yml`, substitutes each `${{ }}` textually as the runner does, and runs the result with bash in a scratch git repository. The commands in the crafted paths only create an empty marker file in that repository. Nothing ran on a GitHub runner.

| Crafted path committed on the head commit | Step output | Result in "Run governance-check" |
|---|---|---|
| `.faff/anchors/run1/$(cmd)/events.jsonl` | `discover-anchors.outputs.dirs` holds `.faff/anchors/run1/$(cmd)` | rendered line `done <<< ".faff/anchors/run1/$(cmd)"`; the marker file appeared; the check then examined `.faff/anchors/run1/` |
| `runs/$(cmd)/run-ledger.json`, with `artifacts-path: runs` | `discover.outputs.dirs` holds `runs/$(cmd)` | rendered line `done <<< "runs/$(cmd)"`; the marker file appeared |
| `.faff/anchors/run1/FAFF-1 two/events.jsonl` (a space) | kept | passed to the command as one argument; no breakage |
| `.faff/anchors/run1/FAFF-é/events.jsonl` (non-ASCII) | dropped | `git diff --name-only` C-quotes the name, so it no longer starts with the anchors path (see OUT OF SCOPE) |

**What the injected command could reach today**, from the workflow files only:

| Question | Answer | Source |
|---|---|---|
| Triggers | `pull_request` only, default activity types | `.github/workflows/governance.yml` lines 24 and 25 |
| Token permissions | `contents: read` for the whole workflow | `governance.yml` lines 27 and 28 |
| Secrets | none referenced in the workflow or the action | `governance.yml`; `action.yml` has no `secrets.` |
| Checkout credentials | `actions/checkout@v4` with no `persist-credentials: false`, so the read-only token is stored in `.git/config` | `governance.yml` lines 35 to 39 |
| Where the action comes from | the pull request's own checkout: `uses: ./.github/actions/governance-check` | `governance.yml` line 46 |
| Which binary runs | the checkout's `plugin/skills/faff/bin/faff` when present | `action.yml` lines 106 to 111, 228 and 334 |
| Pull requests from forks | the workflow has no fork condition, so the `pull_request` trigger runs for them; GitHub gives such runs a read-only token and no secrets | `governance.yml` lines 24 and 25 |

For faff's own repository the injection adds no reach: the same pull request can already rewrite the action (it is loaded from the checkout) and the binary it runs, and the job holds a read-only token and no secrets. The exposure is in copies of the action: an adopter who pins `uses:` to a reviewed faff commit and points `faff-binary` at a binary outside the checkout runs no pull-request code except through this injection. The action is also the reference adopters copy (`docs/guide/governance-check.md`, section 1).

**Design principles**

- **Data through `env:`, never through script text.** Every value a step reads that is not a literal in the script reaches it as an environment variable and is expanded inside double quotes.
- **No exceptions to carry.** Configuration inputs and constants move too, so the rule the test enforces has no allowlist and needs no judgement about which values a pull request controls.
- **The change is mechanical.** Each step does what it does today with the same outputs; only the way values reach bash changes.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `.github/actions/governance-check/action.yml` | YAML, bash | 29 `${{ }}` uses inside `run:` across nine steps; the two injectable ones are lines 315 and 320 |
| `.github/actions/faff-landing-comment/action.yml` | YAML, bash | 7 uses inside `run:` (lines 46, 51, 56, 57, 59, 102, 132); all are inputs or values the action writes itself |
| `.github/workflows/validate.yml` | YAML, bash | 3 uses inside `run:` (lines 268, 317, 646): `matrix.shard` and `runner.temp` |
| `plugin/skills/faff/bin/lib/gates.js` `extractRunCommandsWithContext` | JavaScript | returns every command line of every `run:` script, in all three `run:` forms; already used by `test/faff-1047-governance-check-discover-guard.test.mjs` |
| `test/faff-924-governance-check-binary-resolution-split.test.mjs`, `test/faff-1047-governance-check-discover-guard.test.mjs`, `test/landing-workflow.test.mjs` | JavaScript | read or substitute the current `${{ }}` text of the two actions and must follow the change |

**Scope statement.** The change sits in faff's own CI definitions and their tests. No faff command, schema or skill prose changes. A sweep of every file under `.github/workflows/` and `.github/actions/` on `ff65d107` found `${{ }}` inside `run:` only in the three files above; `governance.yml`, `dco.yml`, `deploy-docs.yml`, `e2e.yml`, `faff-landing-comment.yml`, `job-surface-probe.yml`, `journeys.yml`, `release-please.yml` and `semantic-pr.yml` already pass values through `env:` or use none.

## 2. OUT OF SCOPE

- **Path names that `git diff --name-only` quotes.** A name with non-ASCII bytes, a double quote, a backslash or a control character (newline included) reaches discovery C-quoted and is dropped without a warning by the head-side discovery (`deriveAnchorDirs`, `governance-check.js` line 430). The base-commit evidence leg reads the diff with `-z` (`action.yml` lines 494 to 498) and fails such an anchor as `anchor-path-unvalidated`, so the check does not pass silently. A follow-up would switch both discovery steps to `-z` input.
- **The run-dir discovery derives the wrong folder for a two-segment `artifacts-path`.** The `awk` at `action.yml` line 172 prints `<artifacts-path>/<second segment of the path>`, so the default `.faff/runs` gives `.faff/runs/runs` and never finds a run dir. `.faff/runs` is git-ignored (`.faff/.gitignore` line 2), so no pull request carries one today. A follow-up ticket; this change keeps the line as it is.
- **A lint that adopters run on their own workflows.** The new test covers faff's repository only. A faff command that checks an adopter's workflows would extend `faff` under `plugin/skills/faff/bin/lib/`.
- **`persist-credentials: false` in `governance.yml`.** It narrows what pull-request code can read from the checkout, but this action needs no credential either way; a separate hardening change in `governance.yml`.
- **`FAFF-1633`'s pull request body handling.** It adds `PR_BODY` and `HEAD_SHA` to the "Run governance-check" step's `env:` and a `--pr-body-file` argument; this spec leaves those lines to it.
- **The fetch-pinned path downloading an incomplete CLI** (`FAFF-1265`). Unchanged.

## 3. WHAT

**Vocabulary**

| Term | Meaning |
|---|---|
| Expression in a script | a `${{ }}` that appears in the text of a `run:` value, in any of its forms (`run: cmd`, `run: |`, `run: >`) |
| Step `env:` | the `env:` map of the same step; allowed in composite action steps and workflow steps |

**Environment names per step.** Existing names stay where a step already uses them (`ANCHORS_PATH`, `BASE_SHA`, `HEAD_SHA` in "Check whether the PR touches anchors"). Composite actions do not export inputs as `INPUT_*` variables, so no step relies on that.

```
governance-check/action.yml
  check-binary        FAFF_BINARY   <- inputs.faff-binary
  use-in-checkout     FAFF_BINARY   <- inputs.faff-binary
  fetch-pinned        FAFF_BINARY   <- inputs.faff-binary
                      FAFF_VERSION  <- inputs.faff-version
  discover            ARTIFACTS_PATH <- inputs.artifacts-path
                      BASE_SHA, HEAD_SHA <- github.event.pull_request.base.sha / head.sha
  discover-anchors    FAFF_BIN      <- steps.use-in-checkout.outputs.bin || steps.fetch-pinned.outputs.bin
                                     # the same expression lines 221 and 311 paste today
                      ANCHORS_PATH, BASE_SHA, HEAD_SHA
  derive-issue        ISSUE_INPUT   <- inputs.issue
  anchor-missing      ARTIFACTS_PATH, ANCHORS_PATH, ON_MISSING <- inputs.on-missing
  on-missing          ARTIFACTS_PATH, ON_MISSING
  governance-check    FAFF_BIN
                      RUN_DIRS      <- steps.discover.outputs.dirs
                      ANCHOR_DIRS   <- steps.discover-anchors.outputs.dirs
                      ANCHORS_FOUND <- steps.discover-anchors.outputs.found
                      ISSUE         <- steps.derive-issue.outputs.issue
                      LEVEL, LEGACY_POLICY, EVIDENCE_SCHEMA, ANCHORS_PATH <- inputs
faff-landing-comment/action.yml
  resolve-binary      FAFF_BINARY, FAFF_VERSION
  render              FAFF_BIN      <- steps.resolve-binary.outputs.bin   (joins the existing env)
  upsert              BODY_FILE     <- steps.render.outputs.body_file     (joins the existing env)
validate.yml
  unit shard step     SHARD         <- matrix.shard   (joins the existing env)
  fresh-build shard   SHARD         <- matrix.shard
  coverage aggregate  uses the runner's own $RUNNER_TEMP in place of runner.temp
```

**Script reads.** Each script reads the variable inside double quotes wherever it read the pasted text. The two loops in "Run governance-check" read `<<< "$RUN_DIRS"` and `<<< "$ANCHOR_DIRS"`. Messages that quoted an input in backticks keep the same visible text. The coverage aggregate step in `validate.yml` reads `$RUNNER_TEMP`, which GitHub sets on every runner to the same directory as `runner.temp`, so it needs no `env:` entry.

**The repository test.** A new `node:test` file, `test/ci-run-script-expressions.test.mjs`.

```
INTERFACE run_script_expressions(yaml_text) -> List<{ step_name, line, command }>
  # every line extractRunCommandsWithContext(yaml_text) returns whose text contains "${{",
  # with its 1-based line number in yaml_text

FILES checked:
  every *.yml and *.yaml file directly under .github/workflows/
  every action.yml and action.yaml at any depth under .github/actions/
```

- For each file the list is empty; a failure names the file, the step and the line.
- A fixture YAML text with one expression in each `run:` form, one in a comment line of a `run: |` script and one in a heredoc body gives five entries, and an expression in a step's `env:` gives none. GitHub pastes into the whole script text, comments and heredoc bodies included, so the fixture pins that the extractor keeps those lines (it does today) and the test cannot pass by reading nothing.
- The test also asserts that the directory walk found at least the two actions and `governance.yml`, so an empty file list fails.
- The guard relies on the gate code's `run:` script extractor, `extractRunCommandsWithContext`, which another feature also uses. The fixture is the check on that dependency: its three `run:` forms (the folded one with its expression on a continuation line), comment line and heredoc body pin what the extractor reads, and the per-file item in section 8 fails the test if the extractor reads nothing from one of the named files.
- The file list is read from the directories, so a new workflow or action is covered without editing the test.

**Design decisions**

**Which expressions move.** Options: only the two injectable ones (lines 315 and 320); every expression of a value a pull request can set (those two plus the SHAs and the issue derived from the branch name); every expression in every `run:` script.
**Chosen:** every expression in every `run:` script of the two actions and `validate.yml`. The 39 uses are all in files this change already edits or three short lines, and the test then needs no allowlist. Deciding per value which ones a pull request controls is the judgement that let lines 315 and 320 through.

**How the rule is kept.** Options: a repository test; a `faff` command; a third-party linter in CI.
**Chosen:** a repository test under `test/` that reuses `extractRunCommandsWithContext`. It runs in the unit gate with no new dependency, and the extractor already reads composite actions for the `FAFF-1047` test. A command for adopters is out of scope; a third-party linter adds a dependency and a CI step for one rule.

**Which lands first, this change or `FAFF-1633`'s build.** `FAFF-1633` is in build and adds an `env:` map to the same "Run governance-check" step.
**Chosen:** `FAFF-1633` first; this change rebases onto it and adds its names to that step's `env:` map. The two changes agree in intent (both pass data through `env:`). `FAFF-1633`'s script line appends `--pr-body-file` to `ARGS`, which does not overlap the loops this change rewrites. If this change lands first, `FAFF-1633` adds its two names to the map this change creates; either order is a small rebase.

## 4. HOW

**Approach.** For each step listed under WHAT, add or extend the step's `env:` map with the listed names and replace each `${{ }}` in the script with `"$NAME"`. Keep the statements, the order, the `set` lines, the outputs and the comments.

```
PROCEDURE move_expression(step, expr, NAME):
  1. step.env[NAME] := "${{ " + expr + " }}"      # unchanged expression, now in env:
  2. IF the script assigns it once to a variable (BIN="${{ ... }}"):
       replace with BIN="$NAME"
     ELSE replace each occurrence in the script with "$NAME" (inside the existing quotes)
  3. IF step.if or step.name used expr: leave them; only run: text changes
```

**Edge cases**

- **Multi-line outputs.** `RUN_DIRS` and `ANCHOR_DIRS` keep their newlines in the environment; `while IFS= read -r d; do …; done <<< "$RUN_DIRS"` reads them line by line as today. An empty value gives one empty line, which `[ -n "$d" ]` skips as today.
- **`set -u`.** A step's `env:` defines the name even when the expression is empty, so `set -euo pipefail` does not trip on an empty input.
- **Backticks in messages.** Lines 265 and 293 escape backticks for Markdown; `"$ARTIFACTS_PATH"` keeps that text.
- **The `outputs.verdict` value expression and the `if:` conditions.** They are evaluated by GitHub, not bash, and are not in `run:`; they stay.
- **The three existing tests.** `test/landing-workflow.test.mjs` runs the extracted "Upsert landing comment" script after replacing `${{ steps.render.outputs.body_file }}` with a file name; it sets `BODY_FILE` in the environment of its bash call instead. `faff-1047` substitutes the `${{ }}` text of the discover step; it sets `ARTIFACTS_PATH`, `BASE_SHA` and `HEAD_SHA` in the environment of its bash call instead. `faff-924` asserts the literal `BIN="${{ … }}"` lines; it asserts the `env:` entry and the `BIN="$FAFF_BIN"` or `BIN="$FAFF_BINARY"` line instead. Every assertion keeps its purpose; none is deleted.

- **Local gate discovery reads `validate.yml`.** `faff gates discover` strips a `--test-shard=<value>` token whatever its value (`gates-discover.js` line 324), so `--test-shard="$SHARD"/8` gives the same local rung as `--test-shard=${{ matrix.shard }}/8`. The coverage line still holds a runner variable (`$RUNNER_TEMP`), which the github-context exclusion already treats like `${{ }}` (`gates-select.js`, the comment at line 65). On the base commit `faff gates discover --json` lists neither a rung nor an exclusion for the coverage aggregate line, so the expected head output has no entry for that line either.

**Anti-pattern:** quoting or escaping the value before pasting it into the script (for example filtering `$` in `deriveAnchorDirs`). Why: it leaves the value in the script text, and the next unfiltered value repeats the defect.

**Anti-pattern:** moving the value to `env:` and then writing it back into script text with `eval` or an unquoted expansion. Why: the same defect through another route.

## 5. Scenarios

```
Given a scratch git repository whose head commit adds .faff/anchors/run1/$(touch marker-anchor)/events.jsonl
When the extracted discover-anchors and "Run governance-check" scripts of action.yml run with bash, their env: set as GitHub would set it
Then no file named marker-anchor exists afterwards
And the governance-check command receives --anchor-dir with the literal directory .faff/anchors/run1/$(touch marker-anchor)
```

```
Given a scratch git repository whose head commit adds runs/$(touch marker-run)/run-ledger.json
And artifacts-path is runs
When the extracted discover and "Run governance-check" scripts run with bash, their env: set as GitHub would set it
Then no file named marker-run exists afterwards
And the governance-check command receives --run-dir with the literal directory runs/$(touch marker-run)
```

```
Given a scratch git repository whose head commit adds one anchor and no run dir
When the extracted discover, discover-anchors and "Run governance-check" scripts run with bash, their env: set as GitHub would set it
Then the governance-check command receives exactly one --anchor-dir argument
And it receives no --run-dir argument
```

```
Given a YAML text with one ${{ }} expression in each form of run:, one in a comment line of a run: script, one in a heredoc body and one in a step env:
When the repository test's expression finder reads it
Then it reports five expressions with their line numbers
And it reports none for the env: value
```

```
Given the repository after this change
When the repository test reads every *.yml and *.yaml file directly under .github/workflows and every action.yml and action.yaml at any depth under .github/actions
Then it reports no ${{ }} expression inside a run: script
```

```
Given the issue input is empty and GITHUB_HEAD_REF is faff-12-x
When the extracted derive-issue script runs with bash, ISSUE_INPUT set to the empty string
Then the step output file holds issue=FAFF-12
```

```
Given the discover and discover-anchors outputs are both empty
When the extracted "Run governance-check" script runs with bash, RUN_DIRS and ANCHOR_DIRS set to the empty string
Then the governance-check command receives no --run-dir and no --anchor-dir argument
```

- The "Run governance-check" step MUST pass exactly the same arguments to `faff governance-check` as before the change for an ordinary anchor path such as `.faff/anchors/run-20270101-000000-graft-FAFF-1/FAFF-1`.

## 6. DESIGN DECISION RATIONALE

**Which expressions move.** Options: the two injectable ones; every value a pull request controls; every expression in a `run:` script. The first leaves the pattern in place next to the fix; the second needs a per-value judgement the test cannot make. **Chosen:** every expression in a `run:` script, for the reasons in section 3.

**How the rule is kept.** Options: repository test, `faff` command, third-party linter. **Chosen:** repository test, for the reasons in section 3.

**Whether to quote the path in the command instead.** Options: reject `$`, backtick and quote characters in `deriveAnchorDirs` and the `awk`; pass values through `env:`. Rejecting characters changes which legitimate paths are checked and leaves the pasting in place. **Chosen:** `env:`.

**Order with `FAFF-1633`.** **Chosen:** `FAFF-1633` first, for the reasons in section 3.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

**Open Questions.** None.

**Assumptions**

**Assumes:** a composite action step accepts an `env:` map whose values are `${{ }}` expressions over `inputs` and `steps`. Check before starting: the action already does this in "Check whether the PR touches anchors" (`action.yml` lines 194 to 197) and "Resolve trusted faff CLI" (lines 353 to 356). Lines 354 and 355 (`steps.check-binary.outputs.in-checkout`, `steps.fetch-pinned.outputs.bin`) and lines 411 to 415 (the `steps.anchors-touched` and `steps.resolve-trusted-cli` outputs in "Evidence schema (base commit)") already pass `steps.*` values through a composite step's `env:`.

## 8. DONE

### From WHY
- [ ] A head commit adding `.faff/anchors/run1/$(touch marker-anchor)/events.jsonl` runs no command when the extracted discover-anchors and "Run governance-check" scripts run, and the anchor directory is passed literally
- [ ] A head commit adding `runs/$(touch marker-run)/run-ledger.json` with `artifacts-path: runs` runs no command when the extracted discover and "Run governance-check" scripts run, and the run directory is passed literally

### From WHAT
- [ ] No `run:` script in `.github/actions/governance-check/action.yml` contains `${{`
- [ ] No `run:` script in `.github/actions/faff-landing-comment/action.yml` contains `${{`
- [ ] No `run:` script in `.github/workflows/*.yml` or `.github/workflows/*.yaml` contains `${{`
- [ ] Each moved value reaches its step through that step's `env:` under the name listed in section 3, and the script reads it inside double quotes
- [ ] The step outputs of both actions (`bin`, `dirs`, `found`, `issue`, `verdict`, `evidence_result`, `files_file`, `head_ref`, `body_file`, `render_ok`) are unchanged in name and meaning

### From HOW
- [ ] An ordinary anchor path produces the same `faff governance-check` arguments as before the change
- [ ] Empty `dirs` outputs still add no `--run-dir` or `--anchor-dir` argument
- [ ] With the `issue` input empty and head branch `faff-12-x`, the derive-issue step still writes `issue=FAFF-12`
- [ ] The `outputs.verdict` expression and every `if:` condition are unchanged
- [ ] `faff gates discover --json` run on the pull request's head lists the same runnable rungs and exclusions for `validate.yml` as the same command run on its base commit

### Tests
- [ ] `test/ci-run-script-expressions.test.mjs` exists, reads every workflow and action file named in section 3 (both extensions, nested action folders), and passes
- [ ] Its fixture case finds the five expressions (three `run:` forms, a comment line, a heredoc body) with line numbers and none in `env:`
- [ ] Its per-file scan sees at least one `run:` command in each of `.github/actions/governance-check/action.yml`, `.github/actions/faff-landing-comment/action.yml` and `.github/workflows/validate.yml`, so the guard cannot pass on an empty read
- [ ] A test under `test/` runs the extracted scripts against the crafted anchor path, the crafted run-dir path and an anchor-only diff, and asserts no marker file, the literal arguments and no empty `--run-dir`
- [ ] A test under `test/` runs the extracted derive-issue script with an empty `ISSUE_INPUT` and `GITHUB_HEAD_REF=faff-12-x` and reads `issue=FAFF-12`
- [ ] `test/faff-924-governance-check-binary-resolution-split.test.mjs`, `test/faff-1047-governance-check-discover-guard.test.mjs` and `test/landing-workflow.test.mjs` pass against the new `env:` form, with every assertion kept for its original purpose
- [ ] `test/faff-1278-governance-check-base-commit-leg.test.mjs` and `test/ci-validation-matrix.test.mjs` pass against the new `env:` form: each changes only the one pattern that pinned a pasted expression (`if [ "${{ inputs.evidence-schema }}" = "require" ]` in 1278, `--test-shard=${{ matrix.shard }}/N` in the matrix test) to its `"$NAME"` form and asserts the step's `env:` entry for that name, with every assertion kept for its original purpose; `test/faff-1342-holdout-delegated-schema.test.mjs` passes unchanged

**Correction, 1 January 2027.** The item above first read "`test/faff-1278-governance-check-base-commit-leg.test.mjs` and `test/faff-1342-holdout-delegated-schema.test.mjs` pass unchanged". The build found it contradicted the items under "From WHAT": line 108 of the 1278 test requires `if [ "${{ inputs.evidence-schema }}" = "require" ]` inside the "Run governance-check" `run:` script. `test/ci-validation-matrix.test.mjs` pins `--test-shard=${{ matrix.shard }}/N` in a `run:` script of `validate.yml` and was not named. The item was corrected after the build found this, before any criterion was graded or the change committed. The two tests now follow the change, in addition to the three named under HOW, Edge cases. Nothing else in the spec changed in this correction.

**Correction, 2 January 2027.** After review round 4, two edits were made outside the item above: the DONE item on workflows names `*.yaml` beside `*.yml`, matching the test's file list, and section 3 says the coverage aggregate step reads `$RUNNER_TEMP`. Neither edit changes behaviour or what gets built.

**Correction, 2 January 2027, after review round 5.** The item on the per-file scan seeing at least one `run:` command in each of the two actions and `validate.yml` was added after review round 5. It adds one assertion to the new test, and it is a requirement the build does not yet meet.

**Correction, 2 January 2027, after review round 6.** A scenario was added for the derive-issue step. It restates the existing DONE items on derive-issue and changes nothing the build must do.

**Correction, 2 January 2027, after review round 7.** A sentence was added to section 3 naming the fixture as the check on the extractor the guard relies on. It changes nothing the build must do.

**Correction, 2 January 2027, after review round 8.** A scenario was added for empty `dirs` outputs, restating the existing DONE item, and section 4 now states the expected `faff gates discover` result for the coverage aggregate line, as read on the base commit. Neither changes what the build must do.

**Integration smoke test**

```
1. In a scratch repo, commit a base, then a head adding .faff/anchors/run1/$(touch marker)/events.jsonl.
2. Extract the discover-anchors and "Run governance-check" run: scripts from action.yml.
3. Run each with bash, setting its env: names from the step's env: map and the previous step's outputs.
4. Expect: no file named marker; the rendered argument list holds the literal path.
```

## Already shipped against this surface

- `FAFF-1047` (Done): guarded the discover step's errexit abort; its test harness extracts the same step and is updated here.
- `FAFF-924` (Done): split the binary resolution into three gated steps; its structural test is updated here.
- `FAFF-860` (Done): the landing-comment action, which already passes its branch name through `env:` (`faff-landing-comment/action.yml` lines 94 to 96).

None supplies the `env:` form for the governance-check scripts.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | Mechanical edits to two action files and three lines of `validate.yml`, one new test file, one behaviour test and updates to three existing tests. About one day. | No issues |
| Workstream fit | In the project "Agentic delivery is defensible under a strict quality system"; the governance check is the required check a hand-merging adopter relies on. | No issues |
| Dependencies | `FAFF-1633` (in build) edits the same step's `env:`. Renovate pull requests 1630 and 1684 change action versions in `validate.yml`, not the three lines here. | Land after `FAFF-1633` and rebase |
| Risk | The live exposure on faff's own repository is nil (section 1). The risk of the change is a broken CI step, caught by the behaviour test and the first CI run of the pull request. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"test/landing-workflow.test.mjs runs the Upsert landing comment script after replacing the body_file expression; it was listed as passing unchanged. Now listed with the tests to update, with the env form it uses."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The silent-drop citation pointed at governance-check.js line 431; the startsWith check is line 430."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Moving matrix.shard out of validate.yml could change what faff gates discover derives locally. Checked gates-discover.js line 324: the --test-shard token is stripped whatever its value. Added the edge case and a DONE item comparing gates discover output."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Concern that a path line could equal the GOVDIRSEOF or GOVANCHORSEOF delimiter and inject step outputs: every emitted line is <path>/<run>[/<issue>], never a bare delimiter word, and git quotes names with newlines."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
