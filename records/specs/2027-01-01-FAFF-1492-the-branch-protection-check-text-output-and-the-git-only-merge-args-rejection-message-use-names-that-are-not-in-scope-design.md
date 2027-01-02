# Spec: two merge gate messages that read names not in scope

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1492.

Artifact: build spec for FAFF-1492, the ticket that reports two operator-facing messages in the merge gate modules which throw because each reads a name its function cannot see. Audience: the builder and the human reviewers. Code facts were read from `origin/main` at commit `34f190d31`.

## 1. Why

Two merge gate functions build a message for the operator from a name that is not defined where the message is built. JavaScript only finds this out when the line runs, so each command throws a `ReferenceError` at the moment it should print.

| Fault | Command | What the operator sees today | What the operator should see |
|---|---|---|---|
| Text output of the branch protection check | `faff branch-protection-check` without `--json` | `ReferenceError: codeOwnerReview is not defined`, reported through the `faff: unhandled error` line, exit 2, nothing on stdout | One line on stdout with the status, the basis, any required checks and the code owner review setting; exit 0 or 1 |
| Rejection of a `--merge-args` token on the git-only merge gate | `faff merge-gate --local ... --merge-args "--bogus"` | `faff: unhandled error` line naming `MERGE_FLAG_ALLOW is not defined`, exit 2 | `faff merge-gate: unrecognised --merge-args token(s): --bogus (allowed: --squash, --merge, --rebase, --delete-branch, --auto)`, exit 2 |

Problem statement: both commands work on their other paths (`--json` for the first, an accepted token for the second), so the faults stayed hidden. The operator loses the text result of the branch protection check entirely, and loses the explanation of which merge flags are allowed. This change makes both messages print and adds tests that run each path through the real command.

Design principles:

- **The refusal stays a refusal.** The git-only merge gate already exits 2 for a rejected token, by accident of the unhandled error handler. After the fix it still exits 2, still merges nothing, and the only difference is the message.
- **Tests assert the message, not only the exit code.** The second fault kept exit 2 throughout, so a test that reads only the exit code cannot catch it. One existing test does exactly that (see the reference table).

Reference context:

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/merge-gate-gh.js` | JavaScript | `probeBranchProtection` returns a state object carrying `code_owner_review`; `cmdBranchProtectionCheck` prints that object with `--json` and builds the faulty text line without it |
| `plugin/skills/faff/bin/lib/merge-gate-local.js` | JavaScript | `cmdMergeGateLocal` builds the rejection message from the allowed flag set; its import from `./merge-gate-classify` leaves the set out |
| `plugin/skills/faff/bin/lib/merge-gate-classify.js` | JavaScript | Defines and exports the allowed flag set (`MERGE_FLAG_ALLOW`), `parseMergeArgs`, `extractRequiredChecks` and `classifyBranchProtection` |
| `plugin/skills/faff/bin/lib/merge-gate.js` | JavaScript | The pull request path prints the same rejection message and imports the set correctly; it is the model for the git-only path |
| `test/merge-gate.test.mjs` | JavaScript | Existing tests for the merge gate and branch protection check command surface; the only branch protection test there runs `--selftest` |
| `test/merge-gate-local.test.mjs` | JavaScript | Existing tests that run `faff merge-gate --local` through `runCli` against scratch git repositories with no remote |
| `test/helpers/stub-gh.mjs` | JavaScript | Shared stub `gh` placed on `PATH`; answers `repo view` and the branch rules endpoint from a JSON config |
| `test/injection-probes.test.mjs` | JavaScript | Its poisoned-spec probe passes `--squash --admin` to `merge-gate --local` and asserts exit 2 only, so it passes on `main` with the fault present |

Scope statement: two small edits inside existing factory-region merge gate modules, plus tests in `test/`; no command, flag, exit code or JSON shape changes.

## 2. Out of scope

| Item | Reason | Where a future issue would extend it |
|---|---|---|
| A repository-wide check for undefined names (for example a lint rule) | The ticket covers these two faults and their tests; a general check is a separate piece of work and a possible follow-up | Lint configuration and the gates in `scripts/` |
| Distinguishing "unknown" from "not required" in the text line when the code owner review value is `null` | The text line already maps every value other than `true` to "not required"; changing the wording is a behaviour change the ticket does not ask for | The text line in `cmdBranchProtectionCheck`, `merge-gate-gh.js` |
| Converting either module to TypeScript | Whole-module conversion is FAFF-1432, the ticket that converts the legacy JavaScript modules; a small edit to an existing JavaScript module stays JavaScript (AGENTS.md) | `plugin/skills/faff/legacy-js-modules.json` |
| Moving or adding `--selftest` cases | The fix does not touch any existing selftest case, and new tests go in `test/` (AGENTS.md) | `branchProtectionSelftest` in `merge-gate-gh.js` |
| The `--json` output of the branch protection check and `faff run preflight` | Both use the probe function, which is correct; only the text line is faulty | `probeBranchProtection`, `merge-gate-gh.js` |
| Strengthening the poisoned-spec probe in `test/injection-probes.test.mjs` | Its purpose is to show that no merge happens; the new message test covers the wording | `test/injection-probes.test.mjs` |

## 3. What

No new vocabulary, types or interfaces. The existing shapes the builder relies on:

```
RECORD BranchProtectionState:            # returned by probeBranchProtection
  status: "protected" | "unprotected" | "indeterminate"
  basis: Text                            # why the status was reached
  required_checks: List<Text>            # always a list; empty unless protected
  branch: Text
  repo: Text
  code_owner_review: true | false | null # null when no pull request rule was found
                                         # or the rules could not be read

CONSTANT MERGE_FLAG_ALLOW: Set<Text>     # exported by merge-gate-classify
  = { "--squash", "--merge", "--rebase", "--delete-branch", "--auto" }
```

Required behaviour:

| Command | Condition | stdout | stderr | Exit |
|---|---|---|---|---|
| `faff branch-protection-check` without `--json` | Repository resolved | One line: status, then the basis in brackets, then the required checks when the list is not empty, then `code-owner review: required` when `code_owner_review` is `true` and `code-owner review: not required` otherwise | No `unhandled error` line | 0 when `protected`, 1 otherwise |
| `faff merge-gate --local` with a `--merge-args` value holding one or more tokens outside the allowed set | Repository has no remote; `--execute` or `--check-only` given | Empty | `faff merge-gate: unrecognised --merge-args token(s): <rejected tokens joined by ", "> (allowed: --squash, --merge, --rebase, --delete-branch, --auto)` | 2 |

The text line keeps its current wording and separators; only the source of the code owner review value changes.

## 4. How

Both fixes make the message read a value that is already available.

```
PROCEDURE print_branch_protection_text(state):
  1. Build the line from state.status, state.basis and state.required_checks as today
  2. For the code owner review part, read state.code_owner_review
     a. IF it is exactly true: "required"
     b. OTHERWISE (false or null): "not required"
  3. Print the line to stdout; return 0 when state.status is "protected", else 1

PROCEDURE reject_merge_args_on_git_only_path(raw):
  1. parsed = parseMergeArgs(raw)
  2. IF parsed.rejected is not empty:
     a. Write the rejection message to stderr, listing parsed.rejected and the
        members of MERGE_FLAG_ALLOW in their defined order
     b. Return 2 before any gate runs or any ref moves
```

The git-only path reaches the rejection step only after two earlier guards, which stay as they are and stay in this order:

| Order | Guard | Message when it fires |
|---|---|---|
| 1 | Neither `--execute` nor `--check-only` given | `pass --execute to merge or --check-only to preview` |
| 2 | Repository has a remote, or its remote state cannot be read | `repo has a remote ... use the PR path` |
| 3 | Rejected `--merge-args` token | The rejection message above |

Edge cases:

- A value that mixes allowed and rejected tokens (`--squash --admin`) lists only the rejected ones.
- With `--json`, the rejection message still goes to stderr and stdout stays empty, matching the pull request path.
- For the branch protection check, a failed `gh` rules call gives status `indeterminate`, `code_owner_review` of `null`, and a printed line ending `code-owner review: not required`, exit 1.

**Anti-pattern:** copying the allowed flag names into the message as a literal string. Why: the list would drift from the set `parseMergeArgs` enforces.

**Anti-pattern:** a test that asserts exit 2 alone for the rejected token. Why: the fault already exits 2, so the test passes with the fault present.

Merge note: draft pull request #1699 (refuse a review pass with an open finding) edits the line directly below the import this fix changes in `merge-gate-local.js`. Whichever lands second may need a one-line textual conflict resolved; the two changes do not interact.

## Scenarios

```
Given a repository whose default branch rules include a required status check named "validate" and a pull request rule that requires code owner review
When the operator runs faff branch-protection-check with --repo and --branch and without --json
Then stdout is one line that starts with "protected (basis: " and contains "required: validate" and ends with "code-owner review: required"
And the exit code is 0
And stderr does not contain "unhandled error"
```

```
Given a repository whose branch rules hold no required status check and no pull request rule
When the operator runs faff branch-protection-check with --repo and --branch and without --json
Then stdout is one line that starts with "unprotected (basis: " and ends with "code-owner review: not required"
And the exit code is 1
```

```
Given a git repository with no remote, a feature branch one commit ahead of main, and a run directory
When the operator runs faff merge-gate --local --check-only --issue X-1 --run-dir DIR --merge-args "--bogus"
Then stderr contains "faff merge-gate: unrecognised --merge-args token(s): --bogus (allowed: --squash, --merge, --rebase, --delete-branch, --auto)"
And the exit code is 2
And stderr does not contain "unhandled error"
```

```holdout
Given a git repository with no remote, a feature branch one commit ahead of main, and a run directory
When the operator runs faff merge-gate --local --execute --issue X-1 --run-dir DIR --merge-args "--squash --admin --force"
Then stderr contains "unrecognised --merge-args token(s): --admin, --force (allowed: --squash, --merge, --rebase, --delete-branch, --auto)"
And the exit code is 2
And the main branch points at the same commit as before the command
```

## Design decision rationale

### Where the text line gets the code owner review value

| Option | For | Against |
|---|---|---|
| Read `code_owner_review` from the state object the probe returns | The value is already there and is what `--json` prints, so the two outputs cannot disagree | None found |
| Return the value from the probe a second way, or hoist the variable to module scope | None | Two sources for one fact; module state in a probe that is otherwise self-contained |

**Chosen:** read `code_owner_review` from the returned state object.

### Wording when the code owner review value is not `true`

The line today prints "required" for `true` and "not required" for everything else, which includes `null` (no pull request rule found, or the rules could not be read). `docs/guide/governance-check.md` directs operators to `--json` when they need to tell `null` from `false`. The ticket asks for the command to print its result, not for new wording.

**Chosen:** keep the existing mapping; a separate wording for `null` is listed under Out of scope.

### How the git-only path gets the allowed flag set

| Option | For | Against |
|---|---|---|
| Add the set to the module's existing import from `merge-gate-classify` | One-name change; matches the pull request path in `merge-gate.js` | Message text stays duplicated across the two paths, as it is today |
| Move the message into a shared function both paths call | Removes the duplicate | A refactor across three modules for a missing import; wider than the ticket |

**Chosen:** add the set to the existing import.

### Where the tests go and how they run

New tests go in `test/` under `node --test` and add no `--selftest` case (AGENTS.md). Both faults are visible only when the real command runs, so the tests spawn the `faff` entry point through `runCli` and read stdout, stderr and the exit code. The merge gate case joins `test/merge-gate-local.test.mjs`, which already scaffolds repositories with no remote. The branch protection cases join `test/merge-gate.test.mjs`, which already covers that command's surface, with `gh` replaced by a stub on `PATH` and `--repo` and `--branch` passed so the stub only has to answer the branch rules call.

**Chosen:** command-level tests in the two existing test files, with a stub `gh` on `PATH` for the branch protection cases.

### The existing probe that asserts exit 2 only

The poisoned-spec probe in `test/injection-probes.test.mjs` passes on `main` with the fault present because it reads only the exit code and the unchanged base branch. Its claim (no merge happens) is true before and after the fix.

**Chosen:** leave the probe unchanged and cover the message in the new `test/merge-gate-local.test.mjs` case.

## Open questions and assumptions

No open questions. The ticket's one open question (does the second fault throw when run) was answered on the ticket on 2027-01-01: it throws and exits 2.

### Stub `gh` for the branch protection tests

The shared stub in `test/helpers/stub-gh.mjs` answers the branch rules endpoint with a fixed set of rule lists, none of which holds a required status check. The protected scenario needs a rule list with a `required_status_checks` rule and a `pull_request` rule that sets `require_code_owner_review`. The builder either adds that answer to the shared stub or writes a small stub in the test file, as `test/merge-gate-controlflow.test.mjs` does. Check before starting: `git grep -n "rules/branches" -- test/helpers/stub-gh.mjs` returns a match.

**Assumes:** a stub `gh` on `PATH` (the shared `test/helpers/stub-gh.mjs` or a file-local one) exists as a test approach and can be given a rule list with a required status check.

## Done

### From why

- [ ] [ac-1] `faff branch-protection-check --repo R --branch B` without `--json`, against a stubbed `gh`, prints one line to stdout and stderr holds no `unhandled error` line.
- [ ] [ac-2] `faff merge-gate --local --check-only --issue X-1 --run-dir DIR --merge-args "--bogus"` in a repository with no remote writes `faff merge-gate: unrecognised --merge-args token(s): --bogus (allowed: --squash, --merge, --rebase, --delete-branch, --auto)` to stderr, exits 2, and stderr holds no `unhandled error` line.

### From what

- [ ] [ac-3] For rules with a required status check `validate` and required code owner review, the text line starts with `protected (basis: `, contains `required: validate`, ends with `code-owner review: required`, and the exit code is 0.
- [ ] [ac-4] For rules with no required status check and no pull request rule, the text line starts with `unprotected (basis: `, ends with `code-owner review: not required`, and the exit code is 1.
- [ ] [ac-5] `faff branch-protection-check --json` output for the same stubbed rules is unchanged from `main`: it still carries `status`, `basis`, `required_checks`, `branch`, `repo` and `code_owner_review`.

### From how

- [ ] [ac-6] A `--merge-args` value of `--squash --admin` on the git-only path lists only `--admin` as rejected, exits 2, and the base branch points at the same commit as before.
- [ ] [ac-7] With `--json` added to the rejected-token command, stdout is empty and the rejection message is on stderr.
- [ ] [ac-8] When the stubbed `gh` rules call fails, the text line starts with `indeterminate (basis: `, ends with `code-owner review: not required`, and the exit code is 1.
- [ ] [ac-9] The rejection message lists the allowed flags from the set exported by `merge-gate-classify`; `merge-gate-local.js` holds no literal copy of the flag names.

### Tests

- [ ] [ac-10] `test/merge-gate.test.mjs` holds cases for [ac-3], [ac-4] and [ac-8] that run the command without `--json` through `runCli`, and the file passes under `node --test`.
- [ ] [ac-11] `test/merge-gate-local.test.mjs` holds cases for [ac-2], [ac-6] and [ac-7] that assert the stderr text as well as the exit code, and the file passes under `node --test`.
- [ ] [ac-12] Each new case for [ac-2], [ac-3], [ac-4], [ac-6], [ac-7] and [ac-8] fails when the two fixes are reverted.
- [ ] [ac-13] No new `--selftest` case is added, and both modules remain JavaScript entries in `plugin/skills/faff/legacy-js-modules.json`.

### Integration smoke test

```
PROCEDURE smoke:
  1. Create a scratch git repository with no remote, a main branch and a feature
     branch one commit ahead; create an empty run directory
  2. Run: faff merge-gate --local --check-only --issue X-1 --run-dir DIR --merge-args "--bogus"
     EXPECT exit 2 and the rejection message with the five allowed flags on stderr
  3. Put a stub gh on PATH that answers the branch rules call with one
     required status check and a pull request rule requiring code owner review
  4. Run: faff branch-protection-check --repo owner/repo --branch main
     EXPECT exit 0 and one stdout line ending "code-owner review: required"
```

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"The explore findings said no test on main passes a rejected --merge-args token to merge-gate --local. test/injection-probes.test.mjs does (its poisoned-spec probe) and asserts exit 2 only. The spec now names the probe, explains why it passes with the fault present, and records the decision to leave it unchanged."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The draft assumed the shared stub gh could already answer a protected branch. test/helpers/stub-gh.mjs serves only rule lists without a required status check. The assumption now says the builder adds that answer or writes a file-local stub."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The draft did not say what the text line prints when code_owner_review is null. The spec now states the existing mapping (anything other than true prints not required), records keeping it as a decision, and lists new wording under Out of scope."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The ticket cites line 175 for the faulty message in merge-gate-local.js; on origin/main at 34f190d31 it is line 177. The spec refers to functions and messages by name and carries no line numbers."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The first merge gate scenario required stderr to equal the rejection message exactly, which a trailing newline or an unrelated warning would break. It now requires stderr to contain the message and to hold no unhandled error line."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The red-first test criterion asked for evidence in a build record, which is process filing, not delivered behaviour. It now states the checkable fact: the new cases fail when the two fixes are reverted."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
