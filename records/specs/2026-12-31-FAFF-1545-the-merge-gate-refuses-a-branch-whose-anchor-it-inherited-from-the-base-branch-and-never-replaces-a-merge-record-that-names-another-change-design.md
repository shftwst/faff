# FAFF-1545: The merge gate refuses a branch whose anchor it inherited from the base branch, and never replaces a merge record that names another change

> Spec: faffter-dark-nlspec · 2026-12-31 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1545.

This specification is for the build agent that changes `faff merge-gate` and `faff merge authorize`, and for the people who review that change. Line numbers are at `main` commit `20d706c13` (28 December 2026). Library paths are under `plugin/skills/faff/bin/lib/` unless given in full. Dates are UTC.

> Revised on 2026-12-31: on the pull request path a stacked head is also checked at the tip of the branch its rebase targets, the merge-record refusal line carries no text from the file, and every refusal line is a single line (spec review rounds 3 and 4; the operator chose to fix both round 3 objections).

> Revised on 2026-12-31 after review round 5: a malformed stack anchor no longer counts as stacked, the assumption check also calls compare with a head that exists only in a fork, and the window in which the base or rebase target moves after the read is owned by FAFF-1610 (the operator's answer "as recommended"). After round 6 the git-only presence read is stated as literal and a tag that shares the base branch's name has an edge row.

> Revised on 2026-12-31 after review round 7: the pull request read says which repository it reads the rebase target from and what happens when the checkout's `origin` is a fork whose default branch differs, and the order with FAFF-1500 is stated as related, with the reason (the operator's answer "yes"). After the next round the fork case is reconciled with the merge-base principle, and the fork compare check compares GitHub's merge base with git's.

Issues X and Y are the two placeholder issues of the probe that [FAFF-1511](https://linear.app/shftwst/issue/FAFF-1511) (the merge gate merges a branch on another change's evidence, because no record it checks names the commit being merged) was filed from: X is built honestly and merged first, Y is the other change. R names a run: its directory, which a call passes as `--run-dir`, and that directory's base name in anchor paths.

## 1. WHY: problem and principles

**How it works after this change.** Before it merges or writes anything, the gate asks two questions, on the git-only path and on the pull request path. First: does the merge base, the commit where the change meets its base branch, already hold the named run's anchor for the named issue? If it does, the change inherited that anchor rather than adding it, and the gate refuses, naming the anchor and the merge base. On the pull request path a stacked head, which the gate may rebase onto the default branch before it merges, is also checked at the tip of that branch, because after the rebase that tip is the merge base. Second: does the named run already hold a merge record for another head or another pull request? If it does, the gate refuses, and no gate path replaces that record. On a governed run, `faff merge authorize` asks the same two questions before it writes a grant. A change that carries its own anchor merges as it does today, and so does a second gate call on a branch the gate has already merged.

**Problem.** The gate reads the anchor at the head under the run and issue its caller names (`merge-gate-floor.js`, lines 56 to 97) and never asks whether the branch added it, so a branch cut from `main` can name any of the 494 per-issue anchors `main` holds. In the probe of 25 December 2026, Y's branch, cut from `main` after X merged and with a failed review of its own, was merged on X's evidence on the git-only path and got `merge-ok` on the pull request path, and the git-only call also rewrote X's `merge-record.json` to name Y's head, because `writeMergeRecord` never reads an earlier record (lines 209 to 244). After this change both calls refuse before any merge or write.

**Design principles**

* **Inherited means present at the merge base, for this issue.** The check looks for `.faff/anchors/<run>/<issue>`, not the run's directory: 53 of the 342 run directories on `main` hold more than one issue's anchor, and a later issue of such a run must still merge after an earlier one.
* **The merge base that counts is the one the merge will have.** The stacked-dependency rebase (`merge-gate-stack.js`, `boundedRebaseOntoMain`, lines 72 to 87) replays a stacked head onto `origin/<main or master>` after the read and before the merge, so for a head that carries a stack anchor the read also checks the tip of that branch. Checking after the rebase is not an option: the rebase force-pushes the branch, and both refusals come before any write. The merge lands on the base repository's branch, so that is the branch the read checks, also when the checkout's `origin` is a fork whose default branch differs (section 4).
* **The pull request path reads its base from GitHub.** The base tip comes from the pull request's live base ref, and the merge base and the anchor's presence are read there by commit id. A local ref can be stale, and a stale base can put the merge base before the anchor arrived.
* **New git reads are safe on their own.** Each new git call turns replace refs off, as the base-branch declaration read does (`merge-gate-declaration.ts`, line 185), and names commits by id or by the exact ref `refs/heads/<base>`. The gate's existing calls stay as they are until [FAFF-1537](https://linear.app/shftwst/issue/FAFF-1537) (the merge gate's git calls ignore replace refs) and [FAFF-1502](https://linear.app/shftwst/issue/FAFF-1502) (the git-only gate passes bare branch names to git) change them.
* **Refuse before any write.** Both refusals come before the stacked rebase's push, the repository's checks, the override record and the merge.
* **No grant for a merge the gate will refuse on these grounds.** `faff merge land-default` and a custom ship producer call `faff merge authorize` before the gate (`builtin-landing.ts`, lines 69 to 72; `plugin/skills/faff-graft/references/landing.md`, the custom producer's authorize step), so authorize refuses on the same two grounds before it declares anything.
* **No new record.** No schema, evidence field, contract or input to `decideFloor` changes.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `merge-gate-local.js` `cmdMergeGateLocal` (lines 151 to 330) | JavaScript | Git-only entry point; gains two calls |
| `merge-gate.js` `cmdMergeGate` (lines 63 to 369) | JavaScript | Pull request entry point; gains two calls |
| `merge-gate-floor.js` `mergeRecordPath`, `writeMergeRecord` (lines 187 to 244) | JavaScript | The only writer of `merge-record.json`; gains the record check |
| `merge-gate-declaration.ts` (lines 182 to 306) | TypeScript | The pattern the new reader follows: local reads with replace refs off, forge reads by id |
| `land-record-plan.ts` (lines 27 to 32 and 85) | TypeScript | Reads a pull request's live base ref through GraphQL, and a merge base through GitHub's compare |
| `merge-authorize.ts` `authorize` (lines 234 to 253) | TypeScript | Writes merge grants; gains the same two checks |
| `builtin-landing.ts` (lines 21 to 30 and 60 to 72) | TypeScript | Already stops when the run's merge record names another target; unchanged |
| `merge-gate-stack.js` `readStackAnchor`, `boundedRebaseOntoMain` (lines 20 to 38 and 72 to 87); `merge-gate-local.js` `resolveLocalBase` (lines 61 to 68) | JavaScript | Say whether a head carries a stack anchor and which branch its rebase targets; read, not edited |

**Scope.** The change sits inside the merge gate's two entry points and `faff merge authorize`, between reading the anchor at the head and any write.

## 2. OUT OF SCOPE

* **Evidence copied, stacked or added to after review.** A branch stacked on X's branch that carries no stack anchor (`stack-parent.json`), so the gate does not rebase it, an unrelated branch carrying a copy of X's anchor, a commit added after the anchor, and their tool-evidence and custody-stamp variants still merge until the later slices of FAFF-1511 compare the head with the change its review passed ([FAFF-1358](https://linear.app/shftwst/issue/FAFF-1358), a pull request merges only if its code review covered the diff being merged). So does a head opened against a base branch that lacks X's change, such as an earlier release branch, because its merge base lacks the anchor the head carries, and, on the pull request path, a head whose history has two merge bases, only one of them holding the anchor (section 4, edge cases). A head that carries a stack anchor leaves this list when the tip of the branch its rebase targets holds the anchor: the read refuses it (section 4). The operator kept this as a named limit on 30 December 2026. All of these cases belong to [FAFF-1565](https://linear.app/shftwst/issue/FAFF-1565) (the merge gate refuses a head that differs from the change its evidence was recorded for), the next slice of FAFF-1511. Extension point: the new reader's module.
* **The CI governance check and the landing comment.** Neither changes here; the landing comment inherits the gate's refusals through its `--check-only` call (`landing-comment.js`, lines 192 to 211). For the landing comment's command the record guard sees only a record that an earlier landing-comment merge in that checkout wrote, because the command passes the anchor directory as its run directory (lines 101 to 107) and no anchor holds a `merge-record.json`. The inherited-anchor check is unaffected. Extension point: the comparison slice of FAFF-1511.
* **Replace refs and bare names in the gate's existing git calls.** FAFF-1537 and FAFF-1502. The head the new check uses is the one the gate already resolves, so FAFF-1502's fix to that read reaches it. Extension point: `gitRun` (`merge-gate-floor.js`, lines 21 to 25) and the reads FAFF-1502 lists.
* **An already-merged call that writes the first record for a head that inherited the named run's anchor.** When no record exists, the git-only shortcut and the pull request reconcile still write one for the head that is merged (`merge-gate-local.js`, lines 225 to 228; `merge-gate-floor.js`, lines 134 to 153). Neither path reads the merge base, and putting the read before them would refuse legitimate second calls (section 6). [FAFF-1493](https://linear.app/shftwst/issue/FAFF-1493) (the git-only already-merged shortcut writes a merge record without checking acceptance, review, holdout or integrity) adds record checks to the git-only shortcut, but the named run's records pass in this case, so its fix does not close it. Left open in this slice. On 30 December 2026 the operator placed it in [FAFF-1565](https://linear.app/shftwst/issue/FAFF-1565), the next slice of FAFF-1511, which lists it as an explicit case. Extension point: the two already-merged branches.
* **A second gate call running at the same time.** [FAFF-1536](https://linear.app/shftwst/issue/FAFF-1536) (the git-only gate refuses a second call for the same run while an earlier call is still running its checks). Extension point: `cmdMergeGateLocal`.
* **Records a repository check can rewrite.** [FAFF-1488](https://linear.app/shftwst/issue/FAFF-1488) (the git-only gate decides on records a check script can rewrite; parked). Extension point: `cmdMergeGateLocal`, lines 237 to 259.
* **A base branch retargeted after the gate reads it.** A retarget between this slice's base tip read and the merge is left open, and so is a rebase target that gains the anchor between the read and the stacked rebase's fetch. Both belong to [FAFF-1610](https://linear.app/shftwst/issue/FAFF-1610) (the merge gate's inherited-anchor read on a pull request is not repeated when the base branch or rebase target moves before the merge), filed on 31 December 2026. [FAFF-1505](https://linear.app/shftwst/issue/FAFF-1505) (a pull request retargeted after the gate reads the base branch's declaration) covers the same window for the declaration read only. Extension point: `cmdMergeGate`.
* **How a git-only run commits its own anchor.** [FAFF-1501](https://linear.app/shftwst/issue/FAFF-1501) (a git-only run commits no anchor on its branch before landing). After this change its fix must commit the per-issue anchor on the branch, because anchors that `faff run close --git-only` committed on `main` are inherited by every later branch. Extension point: `pr-open.ts` and `run-close.ts`.
* **The owner's merge and a sealed landing record.** [FAFF-1532](https://linear.app/shftwst/issue/FAFF-1532) (the owner merges through the merge gate, and a landing record seals it). Extension point: `writeMergeRecord`.
* **A grant or merge record that names the change.** The grant still records level, attendance, holdout and target, and the merge record still names the head and, on the pull request path, the base branch and merge commit GitHub reports. Extension point: `merge-authorize.ts` `authorizeEffect` and `writeMergeRecord`.
* **Graft's landing prose.** `landing.md` already routes `faff merge authorize` exit 1 as a merge block and exit 2 as a park for a person, so its list of exit-1 causes is not edited. Extension point: `plugin/skills/faff-graft/references/landing.md`.

## 3. WHAT: vocabulary, types and interfaces

**Vocabulary**

| Term | Meaning |
|---|---|
| Anchor | The snapshot of an issue's run records committed with the change under `.faff/anchors/<run>/<issue>/`, where `<run>` is the base name of `--run-dir` |
| Base tip | The commit the base branch points at when read: `refs/heads/<base>` on the git-only path, the pull request's live base ref on GitHub |
| Merge base | A common ancestor of the head commit and the base tip, as git computes it locally or GitHub's compare reports it |
| Inherited anchor | The named run's anchor for the named issue already exists at a merge base, or, for a stacked head on the pull request path, at the rebase target's tip |
| Stacked head | A head that carries `.faff/anchors/<run>/<issue>/stack-parent.json`, as `readStackAnchor` reads it; the gate's stacked-dependency interlock rebases it once its parent pull requests have merged |
| Rebase target | The branch the stacked rebase replays a stacked head onto: the name `resolveLocalBase(cwd, null)` gives, `main` or `master` |
| Merge record | `<run-dir>/<issue>/merge-record.json`, written only by `writeMergeRecord` |

**Types**

```
RECORD InheritedAnchorRead:              # returned by the new reader, never written to disk
  state: "own" | "inherited" | "unreadable"
  anchor_path: string                    # ".faff/anchors/<run>/<issue>"
  base_ref: string | null                # "refs/heads/<base>" as read; for "inherited" at the rebase target, "refs/heads/<rebase target>"
  merge_base: CommitId | null            # for "inherited": the merge base that holds the anchor, or the rebase target's tip
  source: "local-ref" | "remote-base"
  detail: string | null                  # for "unreadable": one line naming the failed read, no command output

FUNCTION readInheritedAnchor(args) -> InheritedAnchorRead     # new module merge-gate-inherited-anchor.ts
  args.transport: "local" | "remote"
  args.cwd, args.runDir, args.issue
  args.headSha: CommitId                 # the head the caller already resolved and will merge
  args.base: string | null               # local: the base name the gate resolved; remote: the PR view's baseRefName, may be absent
  args.repoSlug: string | null           # remote: the pull request's own repository
  args.pr: integer | null                # remote
  args.rebaseBase: "main" | "master" | null   # remote: stackedRebaseBase(...) for the same head; null on the git-only path
  args.gh: caller                        # optional test seam; defaults to runGh (merge-gate-gh.js, lines 88 to 99)

FUNCTION stackedRebaseBase(cwd, runDir, issue, headSha) -> "main" | "master" | null   # same module
  # resolveLocalBase(cwd, null) when readStackAnchor(cwd, runDir, issue, headSha) is present and not malformed; null otherwise
  # a malformed stack anchor gives null: the interlock never rebases that head, it exits 2 on it (merge-gate-stack.js, lines 96 to 100; merge-gate.js, line 224)

FUNCTION mergeRecordConflict(runDir, issue, pr, headSha) -> null | { line: string, unreadable: boolean }
  # merge-gate-floor.js; pr is the PR number, or null on the git-only path, where records hold 0
```

**Refusal lines.** Tests assert the prefix and the named values, not the rest of the sentence. Every refusal line is a single line built only from checked values: the issue has passed the id pattern each entry point applies (`merge-gate.js`, lines 103 and 117; `merge-authorize.ts`, line 294), commit ids are 40 or 64 hex, ref names come from a validated base name or from GitHub, and text taken from `--run-dir` (the record's path, `<run>` and the anchor path) has every control character, newline included, replaced with a space before it enters the line, as the new module already does for `detail`.

| Prefix | When | The line names |
|---|---|---|
| `inherited anchor:` | the read returns `inherited` | the anchor path, the commit that holds it (the merge base, or the rebase target's tip) and that commit's ref |
| `inherited anchor check failed:` | the read returns `unreadable` | which read failed: base tip, merge base or anchor presence |
| `merge record:` | `mergeRecordConflict` returns a result | the recorded pull request (or the git-only merge) and head, and the requested ones; or that the record cannot be read |

**What each command returns on these refusals**

| Command | Refusal | Exit | Output |
|---|---|---|---|
| `faff merge-gate`, both paths and both modes | any of the three | 1 | `--json`: `{verdict: "refuse", merged, blockers: [<line>], ci_state, head_sha, integrity, warnings: []}`, plus `committed_declaration` when the integrity result carries one |
| `faff merge authorize` on a governed run | `inherited anchor:`, or `merge record:` for a readable record | 1 | stderr `faff merge authorize: <line>; no grant is written` |
| `faff merge authorize` on a governed run | `inherited anchor check failed:`, or an unreadable record | 2 | stderr `faff merge authorize: <line>` |

`merged` is `false` on the inherited-anchor refusals. On the merge-record refusal it is computed as the custody refusal computes it (`merge-gate-local.js`, line 201; `merge-gate.js`, line 174). `ci_state` is `n/a` on the git-only path, and on the pull request path `not-observed`, or `not-observed-already-merged` when the pull request is merged. Neither command writes a file on any of these refusals. On an ungoverned run `faff merge authorize` still exits 0 and reads nothing (`merge-authorize.ts`, line 301).

## 4. HOW: behaviour

### The inherited-anchor read

Purpose: say whether the merge base already holds the named run's anchor for the issue, reading git with replace refs off and GitHub by commit id.

```
PROCEDURE read_local(cwd, base, head_sha, anchor_path):          # git-only path
  every git call: git --no-replace-objects --literal-pathspecs <args>, with commit ids or refs/heads/<base> only
  1. IF git check-ref-format refs/heads/<base> fails: RETURN unreadable("base tip")
  2. base_tip := show-ref --verify --hash refs/heads/<base>, an exact ref match, so a tag named refs/heads/<base> cannot stand in
     for a missing branch, peeled with rev-parse --verify --quiet <id>^{commit}; on failure of either RETURN unreadable("base tip")
  3. run merge-base --all <head_sha> <base_tip>
     a. exit 0: merge_bases := its lines
     b. exit 1 with no output (no shared history): RETURN own      # the fast-forward check refuses next, as today
     c. anything else: RETURN unreadable("merge base")
  4. FOR each merge base m:
       ls-tree -z --full-tree <m> -- <anchor_path>
       a failed call: RETURN unreadable("anchor presence"); any entry: RETURN inherited(m)
  5. RETURN own
  the path is matched literally: --literal-pathspecs turns pathspec globbing off, so a run name holding *, ? or [ names only itself,
  as the anchor read at the head (git show <head>:<path>, merge-gate-floor.js, line 59) and the GraphQL expression <commit>:<path> do

PROCEDURE read_remote(slug, pr, base, head_sha, anchor_path, rebase_base):     # pull request path, GitHub only
  0. IF slug is unknown: RETURN unreadable("base tip")
  1. GraphQL repository(owner, name) { pullRequest(number: pr) { number baseRefName baseRef { name target { __typename ... on Commit { oid } } } }
                                        rebaseRef: ref(qualifiedName: "refs/heads/<rebase_base>") { target { __typename ... on Commit { oid } } } }
     the rebaseRef field is in the query only when rebase_base is not null
     unreadable("base tip") unless: the call exits 0 with no errors, number = pr, baseRef.name = baseRefName,
       baseRefName = base when the PR view gave one, and target is a Commit with a 40 or 64 hex oid;
       and, when rebase_base is not null, rebaseRef's target is a Commit with a 40 or 64 hex oid
     base_tip := oid; rebase_tip := rebaseRef's oid, or null
  2. gh api repos/<slug>/compare/<base_tip>...<head_sha> --jq '{base: .base_commit.sha, merge_base: .merge_base_commit.sha}'
     unreadable("merge base") unless the call exits 0, base = base_tip and merge_base is a 40 or 64 hex id
  3. GraphQL repository(owner, name) { mergeBase: object(oid: <merge_base>) { __typename }
                                        anchor: object(expression: "<merge_base>:<anchor_path>") { __typename }
                                        rebaseAnchor: object(expression: "<rebase_tip>:<anchor_path>") { __typename } }
     the rebaseAnchor field is in the query only when rebase_tip is not null
     an error, mergeBase not a Commit, or a field the query asked for missing from the answer: unreadable("anchor presence")    # an unknown commit also reads as null
     anchor is an object: RETURN inherited(merge_base, base_ref = refs/heads/<base>)
     rebaseAnchor is an object: RETURN inherited(rebase_tip, base_ref = refs/heads/<rebase_base>)
     RETURN own
```

The two optional fields are added by using a second query text for each step, with its own operation name, so a stacked head still makes exactly three requests. `rebase_base` is only ever `main` or `master`, because `resolveLocalBase` returns no other name. A stacked head whose rebase target does not resolve gets `rebase_base` null: its interlock cannot rebase it (`boundedRebaseOntoMain` returns `conflict` without a base), so no merge follows a rebase there.

`slug` is the repository in the pull request's URL, or the repository the gate resolved (`--repo` or `gh repo view`) when the URL names none, as `faff merge authorize` does (`merge-authorize.ts`, line 109). Every forge call goes through `runGh`. Values reach GraphQL as variables, never spliced into the query text.

The rebase target's ref is read from `slug`, the pull request's base repository, not from the checkout's `origin`. `boundedRebaseOntoMain` fetches `origin` and rebases onto `origin/<main or master>` (`merge-gate-stack.js`, lines 77 and 78), and pushes the result to `origin` (line 83). The base repository's branch is the one that counts, because it is the branch the merge lands on: the gate merges the pull request with `--match-head-commit <the rebased head>` (`merge-gate.js`, line 330), so a merge follows a rebase only when the push to `origin` updated the pull request's own head, and GitHub then merges that head into the base repository's base branch. The gate already reads the trust file from the pull request's repository for the same reason (`merge-gate.js`, lines 233 to 235). When `origin` is the base repository, as it is for a pull request opened from a branch pushed there, both name the same branch. When `origin` is a fork whose default branch differs from the base repository's:

* the base repository's branch holds the anchor and the fork's does not: refused, `inherited anchor:`, with the line naming the base repository's tip and its ref, not calling it a merge base. Here the rebased head's merge base with the base repository's branch is an older common commit, not the tip the read checked, so the principle of section 1 does not hold exactly. The read refuses anyway, because the named run's anchor for this issue is already on the branch the merge lands on, and the merge would add the head's copy to a branch that already holds that path. This fails closed;
* the fork's branch holds the anchor and the base repository's does not: the read returns `own` when the merge base lacks it too. After the rebase the head carries the anchor in commits the base repository's branch does not hold, so the anchor arrives with the pull request, which is the copied-anchor case of section 2, owned by FAFF-1565.

### The merge-record check

```
PROCEDURE mergeRecordConflict(runDir, issue, pr, head_sha):
  1. IF <runDir>/<issue>/merge-record.json does not exist: RETURN null
  2. IF it cannot be read or parsed, is not an object, its merged is not true, its pr is not an integer
     or its head_sha is not 40 or 64 hex:
       RETURN { unreadable: true, line: "merge record: <path> cannot be read as a merge record (<why>); reconcile it before calling the gate again" }
  3. IF record.pr != (pr ?? 0) OR lowercase(record.head_sha) != lowercase(head_sha):
       RETURN { unreadable: false, line: "merge record: <run>/<issue> already records <recorded target> at head <recorded sha>; this call is for <requested target> at head <head_sha>, and the gate never replaces another change's merge record" }
  4. RETURN null
```

No text from the file reaches the line. `<why>` is one of a fixed set of phrases chosen by which test failed: `it vanished`, `it is not JSON`, `it cannot be read`, `it is not an object`, `it does not say merged`, `its pull request is not a number`, `its head is not a commit id`; never a parser message, an exception text or a field value. In step 3 the recorded values the line names are the record's `pr`, already checked to be an integer, and its `head_sha`, already checked to be 40 or 64 hex. `<path>` and `<run>/<issue>` come from the call's own `--run-dir` and `--issue`, with control characters in the run directory's text replaced as section 3 says. The line reaches the `--json` blockers and every caller that reports them, such as the landing comment, and the merge record is a file a repository check can rewrite ([FAFF-1488](https://linear.app/shftwst/issue/FAFF-1488)), so the line holds only these values.

`writeMergeRecord` calls it first. On any result other than `null` it writes nothing, prints `faff merge-gate: warning: <line>` on stderr, which is distinct from its write-failure warning (line 242), and returns the line, which the caller adds to the result's `warnings`. Every caller runs after the entry check, so this happens only when another writer changed the record during the call, after the merge has landed. The record keeps naming the other change. At run end `faff reconcile` reports a recorded head that differs from the merged head as `phantom-merge`, and a missing record as `claimed-shipped-unmerged` (`reconcile.js`, lines 36 to 62).

### Where the checks sit

| Git-only `cmdMergeGateLocal` | Pull request `cmdMergeGate` |
|---|---|
| 1. remote guard, flags, branch and base (lines 169 to 186) | 1. flags and the PR view (lines 115 to 165) |
| 2. custody refusal (199 to 207) | 2. custody refusal (172 to 181) |
| 3. anchor at the head and level (209 to 216) | 3. anchor at the head and level (185 to 196) |
| 4. integrity (218 to 221) | 4. integrity and human-only read (201 to 207) |
| **5. merge-record check, `pr` null** | **5. merge-record check, `pr` from `--pr`** |
| 6. already merged: write record, `merge-ok` (225 to 228) | 6. merged: retrospective floor, record on a pass (213 to 215) |
| **7. inherited-anchor read: `local`, `base`, `headShaBefore`** | **7. inherited-anchor read: `remote`, `hv.data.baseRefName`, `headSha`, `stackedRebaseBase(cwd, runDir, issue, headSha)`** |
| 8. fast-forward check, repository checks, floor, override record, land, record (231 to 329) | 8. stacked rebase (line 223), CI, floor, override record, merge, record (223 to 368) |

The git-only path has no stacked rebase, so its read has no rebase target. In `faff merge authorize`, `authorize()` keeps its order: the already-merged refusal (line 235), then the inputs and the anchor at the head (line 236). The merge-record check and then the inherited-anchor read follow, with the target's base, head, repository and pull request and, on the pull request path, `stackedRebaseBase` for the target's head, before the first declare (line 245). `observe`, `resolveLanding` and `deriveGrantInputs` are unchanged.

### Edge cases

| Case | Result |
|---|---|
| A run with two issues; the first issue's anchor is on `main` | The second issue's call finds its own path absent at the merge base and merges |
| A second gate call on a branch the gate merged | The record names the same pull request (0 on the git-only path) and head, so step 5 passes and step 6 answers as today; step 7 is not reached (section 6 says why it must not be) |
| The same run named for a different head after its merge, such as X's branch with a later commit | Refused by the merge-record check; today the git-only path merges the new commit and rewrites the record |
| Git-only head and base with no shared history | The read returns `own` and the existing fast-forward refusal answers |
| A missing object stops `merge-base` (exit 128) | `inherited anchor check failed:` |
| A shallow history that hides the merge base | `merge-base` finds none (exit 1), the read returns `own` and the existing fast-forward refusal answers. A merge needs the base tip reachable from the head, and then the merge base is the base tip itself, so a shallow clone cannot let an inherited anchor through |
| A tag with the same name as the git-only base branch | The read judges `refs/heads/<base>`, the branch; the tag cannot stand in for it (`read_local`, step 2). Which commit the gate's existing bare-name calls, such as the fast-forward check, resolve in that case is [FAFF-1502](https://linear.app/shftwst/issue/FAFF-1502)'s (section 2). A head that holds the anchor only through the tag's commit carries it relative to the branch, which is the copied-anchor case of section 2 |
| The pull request's base ref is gone, or differs from the PR view's | `inherited anchor check failed:` |
| GitHub's compare fails, unrelated histories included | `inherited anchor check failed:` |
| A history with two merge bases, only one holding the anchor | The git-only read checks every merge base and refuses. The pull request read checks only the merge base GitHub's compare reports, so it can return `own`: a limit of that path, left open with the copied-anchor cases (section 2). It needs a merge commit on the base that brought another branch's commits in, which a rebase-only, squash-merge repository does not make. Where the base holds one, a branch's author can build such a history on purpose by merging that merge commit's two parents into the branch instead of the merge commit; plain `git merge-base` then reports the merge base that lacks the anchor |
| A stacked head whose parent pull request merged, whose merge base before the rebase lacks the anchor, and whose rebase target's tip holds it | Refused, `inherited anchor:` naming the rebase target's tip, before the interlock fetches, rebases or pushes. The case needs no copy: a head stacked on X's branch carries X's anchor through X's commits, X's squash merge puts that anchor on `main` with no merge record when X merged outside the gate, and the rebase drops X's commits and replays the head onto that `main` |
| A stacked head, its own anchor only | The merge base and the rebase target's tip both lack its own anchor, so the read returns `own` and the interlock runs as today |
| A stacked head whose parent has not merged, with the anchor at the rebase target's tip | Refused, `inherited anchor:`, where today the interlock refuses with its dependency blocker. Either way nothing merges |
| A stacked head whose rebase target does not resolve | No rebase target to read; the interlock refuses on `--execute` as today |
| A stacked head on a fork whose checkout's `origin` is the fork, and the fork's default branch differs from the base repository's | The rebase target is read from the base repository's branch, the branch the merge lands on (section 4, the inherited-anchor read). The base repository's branch holding the anchor refuses; the fork's branch alone holding it is the copied-anchor case of section 2 |
| A head whose stack anchor is malformed | Not stacked for the read: `stackedRebaseBase` gives null, so only the merge base is checked and the query texts are the unstacked ones. The interlock then exits 2 on the malformed anchor as today, with no rebase |
| Anchors `faff run close --git-only` committed on `main` | Any later branch naming that run and issue is refused; a resumed issue lands under a new run |
| A run re-landed under the same run after a revert | Refused by the merge-record check when the run's record names the first merge. With no record, refused as inherited while the anchor stays on the base branch; the governance check refuses a pull request that deletes an anchor at its merge base (`.github/actions/governance-check/action.yml`, lines 507 to 524). Land it under a new run |
| `--human-override` or `--accept-review-unavailable` | Excuses neither refusal: both return before the override handling, which writes into the named run |
| A record truncated by a crash | Refused as unreadable, as `faff merge land-default` already stops on one (`builtin-landing.ts`, line 25) |

### Test doubles

Every `gh` stub in the repository's tests exits non-zero on a call it does not know, so each stub that a test puts in front of `faff merge-gate --pr` or `faff merge authorize --pr`, beyond the already-merged path, answers the three new reads. Defaults keep every existing result: the base ref read returns the stub's base branch at a fixed id, the compare returns that id and another fixed id as the merge base, and the object read returns that merge base as a commit and `null` for the anchor path. The stacked variants answer the same way, with the rebase target at the base tip's fixed id and `null` for the anchor at it. A test can set each response or make it fail. The stubs are `test/helpers/stub-gh.mjs` (its new arms go before the arm that answers any `.faff/anchors` path, lines 91 to 94), `test/merge-gate-controlflow.test.mjs`, `test/faff-1087-rebase-mechanics-integration.test.mjs`, `test/faff-1475-ac-floor.test.mjs` and `test/faff-895-pr-custody-basis.test.mjs`; a full `node --test` run finds any other JavaScript stub. The end-to-end qualification forge, `test/beep-boop-e2e/wave_forge.py`, is `gh` for every live beep-boop run (`test/beep-boop-e2e/waves.py`, line 175) and for the workflow suite's fixture-test and live profiles (`test/workflow-suite/run.py`, lines 168 and 174), and `node --test` never runs it. It raises on any GraphQL query other than the landing ref query (lines 108 to 112) and on any other unknown call (line 181), so it gains two arms: the base ref read, answered from the stored pull request with the live base tip, as its landing arm does (lines 113 to 118); and the object read, answered from the arm's bare repository, with the merge base as a commit when it exists there, and an object for the path when `git cat-file -e <merge base>:<path>` succeeds, `null` otherwise. Both arms also answer the stacked query texts: the rebase target's ref from the bare repository, and the anchor at its tip in the same way. Its compare arm already answers by commit ids (lines 119 to 127). `test/beep-boop-e2e/test_wave_forge.py` gains a case for each new arm. The new reads make no `git/ref`, `git/trees` or `git/blobs` request, so the call counts in `test/merge-gate-committed-declaration.test.mjs` (lines 879, 920, 990, 1005, 1059, 1066, 1075 and 1135) stand.

### Probed cases and controls in the tests

The probe's own case names are in parentheses. Git-only cases use real repositories with no remote, as `test/merge-gate-local.test.mjs` does; pull request cases use `test/helpers/stub-gh.mjs` on `PATH`, in `test/merge-gate-inherited-anchor.test.mjs`.

| Case | Path and entry | Set-up | Result after this change |
|---|---|---|---|
| Y cut from `main` after X merged through the gate, Y's review failed (`d`) | git-only, direct | X's branch with its anchor merged by `faff merge-gate --local --execute`; y cut from `main` with one commit; call names R and X | refused, `merge record:`; X's record and `main` unchanged |
| The same, through land-default (`e3`) | git-only, `faff merge land-default --execute --local` | as above | stops before the gate, as today; nothing merges |
| Y cut from `main` after X reached `main` with no merge record | git-only, direct and land-default | `main` fast-forwarded to X's branch by git, no record under R/X | refused, `inherited anchor:`; land-default as in section 8 |
| `faff run close --git-only` put X's anchor on `main`, X parked (`e2`) | git-only, direct and land-default | X's per-issue anchor committed on `main` in a path-limited commit, no record; y cut from `main` | refused, `inherited anchor:`; land-default as in section 8 |
| Y's pull request cut from `main` after X's squash merge (`d`) | pull request, direct | prView for pull request 2 at Y's head, the anchor at the head served as today, the new arms reporting a merge base that holds `.faff/anchors/R/X` | refused, `inherited anchor:`; no `pr merge` |
| X's record names pull request 1, as the gate's already-merged check writes it (`e4`) | pull request, direct and land-default | R/X/merge-record.json naming pull request 1 and X's head; call for pull request 2 | direct: refused, `merge record:`; land-default: stops before the gate, as today |
| Y stacked on X's branch with a stack anchor under R/X naming X's pull request, X squash-merged with no record | pull request, direct, `--execute` and `--check-only` | a checkout with a bare remote whose `main` holds X's squash; the new arms reporting a merge base without `.faff/anchors/R/X` and the anchor at the rebase target's tip | refused, `inherited anchor:` naming that tip; no `git fetch`, `git rebase`, `git push` or `pr merge` |
| The pull request case with no record | pull request, `faff merge land-default --execute --pr 2` | a checkout with a bare remote, so the push and squash probe reports indeterminate; stub on `PATH` | ungoverned: outcome `failed`; governed: authorize exit 1, no grant |

Controls that keep their result: X's own branch and pull request (merge, record names X's head); a second call after X merged (`merge-ok`, `already merged`); Y's own run with no anchor (`anchor-missing`, exit 2); a later issue of a two-issue run (merges); a stacked head with only its own anchor (the dependency blocker while its parent is open and gone once the parent merged, in `test/faff-1087-rebase-mechanics-integration.test.mjs`, whose stub answers the stacked reads with the defaults); the unattended custody cases, with no stamp (refuse) and with their own stamp (`merge-ok`), in the existing custody tests.

### Delivery constraints

* On 28 December 2026 the operator decided that this slice's spec starts now, ahead of the earlier steps in the order of work, that the merge-record guard belongs in it, and that it merges without an eval sweep, because no flow faff drives produces the cases it refuses. The change edits no skill prose.
* [FAFF-1500](https://linear.app/shftwst/issue/FAFF-1500) (a code review cannot pass with an open finding or a serious risk that only the builder accepted) is being built on the same three gate files at other lines. It also adds new TypeScript modules, so both builds edit `plugin/skills/faff/tsconfig.json`, `build-manifest.json` and the expected list in `test/check-no-boundary-cast.test.mjs`. Neither change needs the other to merge first, so the two tickets are linked as related, not as blocking (checked on 31 December 2026 against FAFF-1500's draft [pull request 1699](https://github.com/shftwst/faff/pull/1699)). FAFF-1545 changes no review read. FAFF-1500 changes how the gate reads the review verdict (`readReviewVerdict`, and a new `readReviewState`) and no anchor, merge-base or merge-record read; in the three gate files the two changes meet only in the `require` and `module.exports` lists. Whichever change merges second rebases, merges the include array, the expected list and those two lists, rebuilds `build-manifest.json` and runs the whole suite on the other's code. This slice's tests seed a passing review verdict with no findings, which FAFF-1500's rule still passes.
* The new module is TypeScript in the factory region, with its committed `.js` emit, its `tsconfig.json` entry and a rebuilt `build-manifest.json` (`cd plugin/skills/faff && npm install && npm run build`); the `merge-authorize.ts` edit rebuilds its emit. The JavaScript edits stay JavaScript (`AGENTS.md`).
* The merge-gate source guards cover the new module once it is listed in `test/helpers/merge-gate-modules.mjs` (lines 7 to 18): one `spawnSync("gh"` across the gate's modules (`test/faff-1213-runner-gh-identity.test.mjs`, lines 207 to 224), no Commissaire require, no spec reads.
* No case is added to `merge-gate-selftest.js`. Its git-only cases commit their anchor on the feature branch, so they keep their results. On 28 December 2026 the open draft pull requests that move in-module selftests into `test/` touched `test/merge-gate.test.mjs` ([pull request 1676](https://github.com/shftwst/faff/pull/1676), the decision kernel and contract selftests), `governance-check.js` ([pull request 1692](https://github.com/shftwst/faff/pull/1692), the integrity and readiness selftests) and `landing-comment.js` ([pull request 1686](https://github.com/shftwst/faff/pull/1686), the ADR, PRD and PRDR selftests), none of them a file this change edits. Two open drafts edit `docs/guide/cli.md`, which this change also edits, at other rows: [pull request 1677](https://github.com/shftwst/faff/pull/1677) (move the run-ledger and quality selftests into `test/`) and [pull request 1673](https://github.com/shftwst/faff/pull/1673) (let a governance command prove its boundary with declared test files). The builder checks the open drafts again before starting.
* `test/helpers/stub-gh.mjs` is shared with other suites and with the tests planned for [FAFF-1512](https://linear.app/shftwst/issue/FAFF-1512) (the base-branch declaration read can report the wrong state); the new arms are additive and keep its existing options.

### Failure modes

* **The failure:** GitHub's GraphQL `object(expression:)` might return an error rather than `null` for a path that is absent at a commit. **How you'd know:** every pull request gate call would refuse with `inherited anchor check failed:`, which the stubs cannot show; the assumption check in section 7 shows it before the build relies on it. **What it means:** read presence by walking trees by id, as the declaration reader does, and accept new calls on its counted endpoints.
* **The failure:** GitHub's compare might not answer for a head commit that exists only in a fork, or might answer with a merge base other than the one git computes. **How you'd know:** with no answer, every pull request gate and authorize call for a fork's pull request would refuse with `inherited anchor check failed: merge base`, which fails closed; a different merge base would show only in the assumption check of section 7, whose comparison with `git merge-base` shows either case before the build relies on it. **What it means:** the builder stops and reports it, because a different merge-base source is a change of approach that this spec does not choose.

### Anti-patterns

* **Anti-pattern:** checking the run's directory `.faff/anchors/<run>/`. Why: 53 runs on `main` anchored more than one issue, and their later issues would be refused.
* **Anti-pattern:** reading the pull request's base from `origin/<base>` or `baseRefOid`. Why: both can describe an old base (`land-record-plan.ts`, lines 27 and 28), and an old base can put the merge base before the anchor arrived.
* **Anti-pattern:** adding `--no-replace-objects` to `gitRun` or rewriting the existing bare-name reads here. Why: those are FAFF-1537 and FAFF-1502.
* **Anti-pattern:** making either check a `decideFloor` input. Why: the floor runs after the stacked rebase's push and the repository's checks, and a new input changes the `integrity-floor` contract.
* **Anti-pattern:** putting the authorize checks in `deriveGrantInputs`. Why: `faff pr open` derives its own grant through it (`merge-authorize.ts`, lines 128 to 131), and `resolveLanding` uses it on merged targets, whose merge base can hold the anchor.

## 5. Scenarios

```
Given a repository with no remote whose main holds run R's anchor for issue X, committed in a path-limited commit, and no merge record under R/X
And branch y adds one commit on top of main
When faff merge-gate --local --issue X --run-dir R --branch y --execute --json runs
Then it exits 1 with verdict refuse and one blocker starting "inherited anchor:" that names .faff/anchors/R/X and the merge base
And main does not move and no merge-record.json exists under R/X
```

```
Given issue X's branch merged through faff merge-gate --local, so R/X/merge-record.json names X's head
And branch y is cut from main afterwards and adds one commit
When faff merge-gate --local --issue X --run-dir R --branch y --execute --json runs
Then it exits 1 with one blocker starting "merge record:"
And R/X/merge-record.json is byte-identical to its state before the call and main does not move
```

```
Given the forge reports a merge base for pull request 2 that holds .faff/anchors/R/X, and no merge record exists under R/X
When faff merge-gate --pr 2 --issue X --run-dir R --check-only --json runs
Then it exits 1 with one blocker starting "inherited anchor:" that names the merge base
And no gh pr merge call is made
```

```
Given the forge's base ref read for pull request 2 fails
When faff merge-gate --pr 2 --issue X --run-dir R --execute --merge-args --squash --json runs
Then it exits 1 with one blocker starting "inherited anchor check failed:"
And no gh pr merge call is made
```

```
Given issue X's branch merged through faff merge-gate --local and its record names X's head
When the same gate call for X's branch runs again
Then it exits 0 with verdict merge-ok and note "already merged"
And R/X/merge-record.json still names X's head
```

```
Given a governed run R whose anchor for X is on main, and branch y adds one commit on top of main
When faff merge authorize --local --branch y --run-dir R --issue X runs
Then it exits 1 with stderr naming the inherited anchor
And R/declared-effects.jsonl gains no line
```

```holdout
Given a repository with no remote and a passing declared check, where run R anchors issues X1 and X2, X1's anchor is on main, and branch x2 adds X2's own anchor on top of main
When faff merge-gate --local --issue X2 --run-dir R --branch x2 --execute --json runs with passing records for X2
Then it exits 0 with verdict merge-ok and main moves to x2's head
```

## 6. Design decision rationale

**How does the gate find the merge base and read the anchor at it on each path?**

* Local reads on both paths: the gate reads no base commit on the pull request path today (`merge-gate.js`, line 157), and `origin/<base>` can be stale, so the probe's case could pass again.
* Pull request path with the base tip from GitHub and the merge base and anchor from local objects: the ticket allows local objects for the anchor read, but this needs a second code path for calls made without the objects, such as the landing comment's in CI.
* Pull request path with the anchor's presence read by walking trees by id, as the declaration reader does: up to five calls, all on endpoints whose counts the tests of [FAFF-1490](https://linear.app/shftwst/issue/FAFF-1490) (the merge gate reads the unattended declaration committed on the base branch) assert.
* Pull request path from GitHub only: the live base ref through GraphQL, the merge base from the compare endpoint and the anchor's presence from one GraphQL object read.

**Chosen:** the git-only path reads the local object store with replace refs off (section 4). The pull request path reads GitHub only: the pull request's live base ref, which `land-record-plan.ts` reads for the same reason (lines 27 to 32); the merge base from `repos/<slug>/compare/<base tip>...<head>`, the endpoint `land-record-plan.ts` uses (line 85); and the anchor's presence from GraphQL `object(expression:)`, which answers `null` for an absent path, so no HTTP status is parsed (the existing status probe fails on current gh, [FAFF-1504](https://linear.app/shftwst/issue/FAFF-1504)). The gate refuses when any read fails. One code path per transport matches the declaration reader, which reads that path from the forge by id and never from a local ref.

**How do the new git reads avoid replace refs and bare ref names without taking FAFF-1537's and FAFF-1502's scope?**

**Chosen:** the new module has its own git call that always passes `--no-replace-objects --literal-pathspecs`, as `merge-gate-declaration.ts` does (line 185), checks the base name with `git check-ref-format` (line 104 there) and gives git only commit ids and `refs/heads/<base>`. The head is the commit the gate already resolved, so the check judges the commit the gate lands. `gitRun` and every existing call stay unchanged. Checked with git 2.39.3 on 28 December 2026 in a throwaway repository: a replace ref that grafted Y's commit onto the commit before X's anchor moved the merge base off X's head, and `--no-replace-objects` restored it; a tag named `main` at an older commit made `git rev-parse main` return the tag's commit while `refs/heads/main` still named the branch. On the pull request path no local git read is involved.

**Where do the two refusals sit in each entry point?**

**Chosen:** the merge-record check after the integrity result and before the already-merged path, because that path writes the record. The inherited-anchor read after the already-merged path, and before the stacked rebase's push, the repository's checks, the floor and its override record. It must come after: on the git-only path a merged branch head is an ancestor of the base, so the merge base is the head itself and holds the anchor, and the read would refuse every second call; on the pull request path a merge commit does the same, while a squash merge leaves the old merge base. Both refusals return as the custody refusal does, so neither override flag excuses them.

**How is a stacked head checked, when the gate rebases it after the read?**

What the code does: on the pull request path the interlock (`merge-gate.js`, line 223) rebases a stacked head whose parents have merged onto `origin/<main or master>`, force-pushes it, and the gate merges the new head (line 330). Nothing reads the anchor or the merge base again on the new head; line 243 reads only the skip evidence again. The new head's merge base with the base branch is the rebase target's tip.

The options:

* Read again after the rebase: the read sees the merge base the merge will have, but the rebase has already force-pushed the branch, and both refusals must come before any write.
* Move the interlock's parent-state reads before the inherited read and check the tip only when a rebase will run: exact, but it reorders existing gate steps for a check that can refuse a stacked head either way.
* For every stacked head, also check the rebase target's tip in the same read, with the fields added to the two GraphQL requests the read already makes.

**Chosen:** check the rebase target's tip for every stacked head, before the interlock. When the checkout's `origin` is the pull request's base repository, the rebase lands the head on that tip, so the tip holds the anchor exactly when the rebased head would inherit it. When `origin` is a fork whose default branch differs, the tip checked is the base repository's, not the one the rebase uses, so a head is refused when that tip holds the anchor even if the rebased head's merge base does not; this over-refusal is a deliberate limit and fails closed (section 4, the inherited-anchor read). The cost is one field in each of two queries, read from GitHub like the rest of the pull request read; the rebase target's name comes from `resolveLocalBase`, the same call `boundedRebaseOntoMain` makes. A stacked head whose parent is still open and whose rebase target already holds its named anchor is refused for that reason in place of the dependency blocker; nothing merges either way. `faff merge authorize` passes the same rebase target, so no grant is written for a stacked head the gate will refuse. A rebase target that gains the anchor between this read and the interlock's fetch is left open with the retarget window, in FAFF-1610 (section 2). A head whose stack anchor is malformed does not count as stacked: the interlock exits 2 on it without rebasing, so its merge base is the one that counts and no rebase target is read.

**Does `faff merge authorize` get the same check?**

What the code does today:

* `faff merge land-default` runs authorize before the gate (`builtin-landing.ts`, lines 69 to 72), and graft's landing steps have a custom producer's caller do the same.
* On a governed run authorize declares each merge-step effect and has Commissaire authorise it (`merge-authorize.ts`, lines 241 to 251), from the anchor at the head and the named run's files (lines 131 to 147). On the pull request path land-default adds `--delete-branch` (`builtin-landing.ts`, line 57), so the named run also gets a branch-delete grant naming the pull request's head branch (`merge-authorize.ts`, lines 153 to 157).
* A later authorize call for that run reuses a grant whose recorded inputs match (lines 190 to 204), and the gate accepts any valid grant for the run, issue, step, kind and target (`merge-gate-effects.js`, lines 218 to 249).
* Commissaire's conclusion checks for escapes and for grants covering observed effects (`commissaire.ts`, line 1105 and lines 1174 to 1178), so a grant that no merge followed does not stop it.
* land-default stops before authorize when the run's record names another target (`builtin-landing.ts`, lines 21 to 30), so on that path only the inherited case reaches authorize. A custom producer calls authorize directly.
* authorize already refuses before writing when the target is merged (exit 1, `merge-authorize.ts`, line 235) or the head has no usable anchor (exit 2, lines 134 to 136), and graft routes its exit 1 as a merge block and its exit 2 as a park for a person.

The options:

* Leave authorize unchanged and name the stray grant as open: the cheapest, and the gate still refuses before any merge. The named run keeps a signed merge authorisation, and on the pull request path a branch-delete authorisation for another change's branch, written for a head its change never had, and later calls reuse it instead of asking Commissaire. After this slice the gate refuses every head whose merge base holds the anchor, so the reused grant can serve only a head whose merge base lacks it, such as a copied, stacked or added-to head, which this slice still merges (section 2).
* The inherited check only: closes the land-default path, but a custom producer's authorize would still leave a grant in a run whose record names another change.
* Both checks, with the gate's own functions, before authorize declares anything.

**Chosen:** both checks, before the first declare. A grant left by a refused gate call for the run's own change, on red CI for example, records a decision about that change; a grant written for another change's head does not, and this slice exists to stop one change's records standing in for another's. The cost is two calls in `authorize()`, the forge reads that the gate repeats moments later, and four test cases, one per refusal in section 3; and on a governed pull request landing a failed forge read now parks the landing for a person at authorize (exit 2), where without these checks the gate would refuse the merge and land-default would report it `failed`. `landing.md` needs no edit, because the new refusals use authorize's existing exit 1 and exit 2. Overturning the choice removes the authorize parts: the `merge-authorize.ts` edit and its emit, the authorize rows of section 3, the sixth scenario, the four authorize test cases and the authorize clauses of the DONE items. The gate's refusals do not change. Grants still name no change, so the same question returns when the comparison slice of FAFF-1511 refuses copied or stacked heads at the gate while authorize still grants for them.

**What does a second gate call on a branch the gate has already merged do, today and after this change?**

**Chosen:** the same as today. On the git-only path the branch is an ancestor of the base, so the gate rewrites the record with the same head and returns `merge-ok` with the note `already merged` (`merge-gate-local.js`, lines 225 to 228). On the pull request path a merged pull request gets the retrospective floor, which rewrites the record with the same pull request and head on a pass and refuses with `merged: true` otherwise (`merge-gate-floor.js`, lines 134 to 153). After this change the merge-record check passes, because the record names that pull request and head, and the inherited read is not reached. Through land-default the call replays the record and never runs the gate (`builtin-landing.ts`, lines 60 to 63). A later call that names the run with a different head is refused.

**What counts as the named run's anchor?**

**Chosen:** any entry at `.faff/anchors/<run>/<issue>` at the merge base, the directory the gate reads the level from (`merge-gate-floor.js`, line 57). A run-wide check would refuse the later issues of the 53 runs on `main` that anchored more than one issue (`git ls-tree` on `20d706c13`).

**What does the merge-record check compare, and is an unreadable record replaced?**

**Chosen:** it compares the recorded pull request number, 0 on the git-only path, and head with the call's, and refuses an unreadable or malformed record. `faff merge land-default` already stops on an unreadable record and on one naming another pull request or head (`builtin-landing.ts`, lines 21 to 30; `merge-authorize.ts`, lines 326 to 332), so direct calls now get the same answer. `writeMergeRecord` makes the same check, so no call site, including a write after a merge has landed, replaces a record that changed after the entry check.

**What does a refusal return?**

**Chosen:** exit 1 with the gate's usual refusal JSON and one blocker line, as the custody refusal and the unreadable base-branch declaration do. land-default then reports `failed` with that line as its reason (`merge-delivery-receipt.ts`, lines 32 to 44), and the landing comment shows the line (`landing-comment.js`, lines 200 to 211). Exit 2 with no JSON would leave both with no reason.

**Where does the code live?**

**Chosen:** a new TypeScript module, `merge-gate-inherited-anchor.ts`, for the reader, as `AGENTS.md` asks of new library modules and as FAFF-1490 did for its base-branch reader; the merge-record check in `merge-gate-floor.js` beside `writeMergeRecord`, a small JavaScript edit. `merge-gate-declaration.ts` is not edited, because FAFF-1512 owns it, so the new module keeps its own small git helper.

## 7. Open questions and assumptions

**Open questions.** None.

**Assumptions**

* **Assumes:** GitHub's GraphQL `Repository.object(expression:)` returns `null`, with no error, for a path absent at a commit, and an object for a directory present there. A read-only query against faff's repository on 28 December 2026 gave a `Tree` for `20d706c13:.faff/anchors` and `null` for an absent path, and also `null`, with no error, for a commit GitHub does not have, which is why step 3 of the pull request read also reads the merge base by id. Before relying on it the builder runs `gh api graphql` against faff's repository with `<a main commit>:.faff/anchors` (an object) and `<the same commit>:no-such-path` (`null`), and with `ref(qualifiedName: "refs/heads/main")`, which should name `main`'s tip as a `Commit`. It also calls `repos/<slug>/compare/<base tip>...<head>` with the head commit of a pull request opened from a fork, a commit the base repository's own branches do not hold, whose branch starts from a base commit older than the base tip, so that its true merge base is not the base tip. It expects `merge_base_commit.sha` and `base_commit.sha`, and compares `merge_base_commit.sha` with `git merge-base <base tip> <head>` run in a local clone that has fetched that head (`git fetch origin pull/<number>/head`); the two must be equal. A read-only call on 31 December 2026 against a public repository's closed fork pull request answered with status `ahead` and the base tip as the merge base, which a true answer and a fallback would both give, so that call does not settle the assumption.

## 8. Definition of done

### From WHY

- [ ] Git-only, the state `faff run close --git-only` leaves: with run R's anchor for issue X on `main` in a path-limited commit, no merge record under R/X and branch y one commit ahead of `main`, `faff merge-gate --local --issue X --run-dir R --branch y --execute --json` exits 1 with one blocker starting `inherited anchor:` that contains `.faff/anchors/R/X` and the merge base's id; `refs/heads/main` is unchanged and no `merge-record.json` exists under R/X
- [ ] Git-only, after X merged through the gate: the same call exits 1 with one blocker starting `merge record:`, and R/X/merge-record.json and `refs/heads/main` are unchanged
- [ ] Pull request path, with the forge reporting a merge base that holds `.faff/anchors/R/X`: `faff merge-gate --pr 2 --issue X --run-dir R` exits 1 with one blocker starting `inherited anchor:`, both with `--check-only` and with `--execute --merge-args --squash`, and no `gh pr merge` call is made
- [ ] Pull request path, with R/X/merge-record.json naming pull request 1: the call for pull request 2 exits 1 with one blocker starting `merge record:`, no `gh pr merge` call is made and the record is unchanged
- [ ] `faff merge land-default --execute`, on both paths, with X's anchor at the merge base and no merge record under R/X (on the git-only path, the probe's run-close case): on an ungoverned run it reports outcome `failed` with a reason starting `inherited anchor:`; on a governed run it exits 1 at its authorize stage, with stderr naming the inherited anchor, and R/declared-effects.jsonl gains no line; nothing merges either way
- [ ] `faff merge land-default --execute` with R/X/merge-record.json naming X's merge stops before the gate as it does today, and nothing merges
- [ ] X's own branch, and X's own pull request with a forge merge base that does not hold the anchor, each merge through the gate naming R and X, and the record names X's head
- [ ] A second call after X merged returns `merge-ok` with the note `already merged` on both paths, and R/X/merge-record.json still names X's pull request and head
- [ ] Y's branch naming Y's own run, which holds no anchor, exits 2 with `anchor-missing`, as today
- [ ] After issue X1 of run R merged, issue X2's branch, cut from `main` and adding its own anchor for R/X2, merges through `faff merge-gate --local` naming R and X2

### From WHAT

- [ ] `merge-gate-inherited-anchor.ts` exists in the factory region with its committed `.js` emit, a `tsconfig.json` entry and a rebuilt `build-manifest.json`, and `faff regions check` exits 0
- [ ] The module is listed in `test/helpers/merge-gate-modules.mjs` and in the source list that `test/check-no-boundary-cast.test.mjs` expects
- [ ] On each refusal in section 3, `faff merge-gate` exits 1 and its `--json` line has `verdict` `refuse`, the `merged` value section 3 gives and exactly one blocker with the stated prefix
- [ ] On each refusal in section 3, `faff merge authorize` on a governed run exits 1 or 2 as section 3 gives, prints the line on stderr and adds no line to R/declared-effects.jsonl
- [ ] `docs/guide/cli.md`, in the `merge-gate ... --check-only` row, says that both modes refuse a head whose merge base already holds the named run's anchor for the issue and a run whose `merge-record.json` names another head or pull request, and that `merge authorize` checks both before it writes a grant

### From HOW

- [ ] A git-only call refused on either ground runs no repository check: a `test` script that writes a marker file leaves no marker
- [ ] A replace ref that grafts y's commit onto a commit before X's anchor, and a tag named `main` at that older commit, each leave the git-only inherited-anchor refusal in place
- [ ] A pull request gate call that passes the new read makes, beyond today's requests, exactly one GraphQL base ref read, one compare by two commit ids and one GraphQL object read (or, under the fallback in Failure modes, the tree-walk requests in place of the object read), and none of them is a `git/ref`, `git/trees` or `git/blobs` request outside that fallback
- [ ] `writeMergeRecord` called for R/X with a head other than the recorded one leaves the file byte-identical, prints the warning on stderr and returns the line; called with the recorded pull request and head it rewrites the file as today
- [ ] A pull request gate call with `--execute` that is refused on either ground, for a head carrying a `stack-parent.json` anchor whose parent pull request has merged, runs no `git fetch`, `git rebase` or `git push`
- [ ] A pull request gate call for a head carrying a `stack-parent.json` anchor under R/X whose parent pull request has merged, with the forge reporting a merge base that lacks `.faff/anchors/R/X` and a rebase target tip that holds it, exits 1 with one blocker starting `inherited anchor:` that contains the rebase target tip's id, both with `--check-only` and with `--execute --merge-args --squash`, and runs no `git fetch`, `git rebase`, `git push` or `gh pr merge`
- [ ] `faff merge authorize --pr` on a governed run, for the stacked head of the item above, exits 1 with stderr naming the inherited anchor, and R/declared-effects.jsonl gains no line
- [ ] A pull request gate call with `--check-only` for a head carrying a `stack-parent.json` anchor under R/X whose parent pull request has merged, in a checkout whose `origin` is a fork, a repository other than the pull request's base repository: with the base repository's rebase target tip holding `.faff/anchors/R/X`, the fork's `origin/main` lacking it and the merge base lacking it, the call exits 1 with one blocker starting `inherited anchor:` that contains the base repository's tip id and `refs/heads/main` and does not call that tip a merge base; with the fork's `origin/main` holding the anchor and neither the base repository's tip nor the merge base holding it, the call gives no `inherited anchor:` blocker; in both, the rebase target's ref is read through the forge stub for the pull request's base repository, and no git call reads `origin` for it
- [ ] A pull request gate call for a head with no stack anchor sends the base ref and object queries without the rebase target fields; one for a stacked head sends them with the fields, and still makes three requests in all

### From HOW (edge cases)

- [ ] A failed base ref read, a failed compare, a compare whose `base_commit.sha` differs from the base tip, a failed object read and an object read that finds no commit for the merge base each give exit 1 with one blocker starting `inherited anchor check failed:` and no `gh pr merge` call
- [ ] A git-only head with no history shared with `main` gets the existing fast-forward refusal, not an inherited-anchor one
- [ ] An unreadable R/X/merge-record.json gives `faff merge-gate` exit 1 with a `merge record:` blocker and `faff merge authorize` exit 2, and the file is unchanged
- [ ] A R/X/merge-record.json that is not JSON and contains a marker string, and one that is JSON with that marker string as its `pr` or its `head_sha`, each give a `faff merge-gate` blocker and a `faff merge authorize` stderr line that start `merge record:`, contain no text from the file and carry, in parentheses, one of the fixed phrases section 4 lists
- [ ] A head whose `stack-parent.json` is malformed, with the anchor at the rebase target's tip and not at its merge base, makes the unstacked query texts and gets the interlock's existing exit 2 from `faff merge-gate`, not an `inherited anchor:` blocker
- [ ] A `--run-dir` whose base name contains a newline gives, for a conflicting merge record and for an inherited anchor, a `faff merge-gate` blocker and a `faff merge authorize` stderr line that are each a single line with no newline or other control character

### Tests

- [ ] `node --test` over the whole suite passes; the new cases are in `test/merge-gate-local.test.mjs`, a new `test/merge-gate-inherited-anchor.test.mjs` and `test/merge-authorize.test.mjs`, and the pull request cases use the forge stub
- [ ] Existing test files change only by stub arms, stub defaults and the two module lists (`test/helpers/merge-gate-modules.mjs` and the expected source list in `test/check-no-boundary-cast.test.mjs`); no other existing assertion is edited, with one exception: in `test/merge-gate-committed-declaration.test.mjs`, the test "a --base that git does not accept as a branch name reads as unreadable and refuses" (run with `--base main~1`) changes one assertion, so that its first refusal line matches `^inherited anchor check failed: base tip` in place of the floor's "could not be read", because the inherited-anchor read (`read_local`, step 1) refuses before the floor adds its line; the verdict (`refuse`) and the declaration state (`unreadable`) that test asserts do not change
- [ ] `merge-gate-selftest.js` is unchanged and `faff merge-gate --selftest` exits 0
- [ ] `python3 -m unittest discover -s test/beep-boop-e2e` passes, with a new case in `test/beep-boop-e2e/test_wave_forge.py` for each new forge arm

### Integration smoke test

```
1. git init a repository with no remote and a passing `test` script; commit .faff/anchors/R/X/run-ledger.json (level L2) on main
2. Seed R/X with a passing ac-checklist.json and review-verdict.json
3. git checkout -b y main; commit one file
4. faff merge-gate --local --issue X --run-dir R --branch y --check-only --json
                                         -> exit 1, blocker "inherited anchor: .faff/anchors/R/X ... <merge base id> ..."
5. git checkout -b x main; commit one file and .faff/anchors/R2/X/run-ledger.json; seed R2/X as in step 2
6. faff merge-gate --local --issue X --run-dir R2 --branch x --execute --json
                                         -> exit 0, merge-ok, main at x's head, R2/X/merge-record.json names it
```

## Already shipped against this surface

None of these delivers either refusal; the premise holds.

* FAFF-1490 (Done 27 December 2026) added the base-branch declaration read whose local and forge read pattern the new reader follows.
* [Pull request 1412](https://github.com/shftwst/faff/pull/1412) (sequence built-in landing through grant, merge and observation; merged 4 December 2026) added land-default's check of the run's merge record, which applies only once the issue has merged through faff.
* [FAFF-1426](https://linear.app/shftwst/issue/FAFF-1426) (a governed graft that stopped at PR open authorises its merge later; Done 29 October 2026) added `faff merge authorize`.
* [FAFF-690](https://linear.app/shftwst/issue/FAFF-690) (fixes to the merge floor and to runcheck; Done 8 August 2026) made the gate take the level from the anchor committed at the head.
* [FAFF-1278](https://linear.app/shftwst/issue/FAFF-1278) (CI trust for anchored evidence; Done 15 October 2026) refuses, in CI, a pull request that edits an anchor already at the merge base; it does not judge a branch that merely inherits one, and the gate does not run it.
* [FAFF-796](https://linear.app/shftwst/issue/FAFF-796) (the git-only run-level anchor; Done 15 August 2026) added the run-close commit that puts a run's anchors on the branch it closes from.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

* **Right-sized tickets.** The work is one shared reader with two transports, the merge-record check, two calls in each gate entry point, the same two checks in `faff merge authorize`, the stub arms that keep existing tests passing, and the new tests: about two days, inside the one-to-three-day guide. The authorize checks and the stub arms ship with the refusals they serve, so a split would leave a half that cannot merge alone. No split.
* **Surface dependencies.** FAFF-1545 blocks FAFF-1511 and is linked as related to FAFF-1537, FAFF-1502 and FAFF-1500. The FAFF-1500 link stays related: neither change needs the other first, and the delivery constraints say what the second to merge does. The spec also sets a constraint on FAFF-1501, whose fix must now commit the per-issue anchor on the branch, and it edits `test/helpers/stub-gh.mjs`, which FAFF-1512's planned tests also change; both tickets are linked to FAFF-1545 as related, so the next prep of either sees this slice. FAFF-1493, FAFF-1536, FAFF-1488 and FAFF-1505 are boundaries only and need no link.
* **Risk-aware sequencing.** The one unproven assumption is how GitHub answers the object read for an absent path. The spec has the builder check it against GitHub before building the pull request read, so a surprise arrives on the first day, not after the stubs are written. FAFF-1500's build edits the same three gate files at other lines; whichever merges second rebases and runs the whole suite on the other's code.
* **Workstream fit.** The ticket sits in "Graft evidence is tamper-evident end-to-end" with the merge-gate integrity fixes it borders (FAFF-1537, FAFF-1502, FAFF-1536, FAFF-1493). No issue.

confidence: high
build-tier: complex
admissibility: admissible

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","disposition":"fixed","disposition_rationale":"Probe result restated per path: git-only merged, pull request path merge-ok in check-only."},{"severity":"major","disposition":"fixed","disposition_rationale":"Placement reason split by path: a squash merge keeps the old merge base."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Record check requires merged true, as land-default does."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Authorize checks stated as governed-run only."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Unknown repository slug refuses."},{"severity":"minor","disposition":"fixed","disposition_rationale":"FAFF-1490 linked at first mention."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Warning described without a dash."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Holdout names a passing declared check."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Smoke test branches from main."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Controls split into three DONE items."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Commissaire claim limited to what conclusion checks."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Forge-request item scoped to a passing call."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Cited line numbers corrected after recheck."},{"severity":"minor","disposition":"fixed","disposition_rationale":"R defined as directory and base name."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Base tip read from the live base ref, not by id."},{"severity":"minor","disposition":"fixed","disposition_rationale":"DONE names the run-close case; selftest drafts named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Merge record contents corrected; module-list edits allowed."},{"severity":"major","disposition":"fixed","disposition_rationale":"End-to-end wave forge gains the base ref and object read arms, a forge test and a DONE item."},{"severity":"major","disposition":"fixed","disposition_rationale":"Already-merged first-record case stated as open; FAFF-1493's fix does not close it."},{"severity":"major","disposition":"fixed","disposition_rationale":"Shallow history row split: no merge base reads as own, then the fast-forward refusal."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Authorize options: reuse limit, park cost and what overturning removes stated."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Landing comment command's run directory limit on the record guard stated."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A base branch lacking the other change added to the copied and stacked limits."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Two merge bases on the pull request path added as a limit."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Revert row: the record check refuses first; inherited only while the anchor stays."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Base tip read by exact ref match with show-ref, then peeled."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Object read also reads the merge base by id; the assumption check is recorded."},{"severity":"minor","disposition":"fixed","disposition_rationale":"DONE item added: a refused execute call runs no fetch, rebase or push."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Retarget window stated as open; FAFF-1505 names only the declaration read."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Build files shared with FAFF-1500 and the two cli.md drafts named."},{"severity":"major","disposition":"fixed","disposition_rationale":"Stacked head also checked at the rebase target's tip before the interlock; stacked rows, decision and DONE items added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Merge-record refusal reason limited to fixed phrases and validated values; DONE item added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Fixed-phrase DONE item names the gate and authorize; land-default stops on an unreadable record itself."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Stacked control cites the existing interlock test for what it asserts, not a merge."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A rebase target that gains the anchor after the read added to the retarget limit."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Refusal lines are single lines: run-dir text has control characters replaced; the issue already passes the id pattern; DONE item added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 architectural: stackedRebaseBase now returns null for a malformed stack anchor, matching the interlock, which exits 2 on such a head without rebasing; an edge row and a completion item were added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 architectural: the section 7 assumption check now also calls compare with a fork-only head commit, checked read-only on 31 December 2026, and Failure modes says what a failing compare means."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 infosec: the window in which the base or rebase target moves after the read is named as a limit owned by FAFF-1610, filed on 31 December 2026."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 6 infosec: the git-only presence read is stated as literal (--literal-pathspecs), matching the head read and the GraphQL expression."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 6 architectural: an edge row says the read judges the branch when a tag shares its name, and points the bare-name calls to FAFF-1502."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 architectural: the rebase target is read from the pull request's base repository, the branch the merge lands on; the fork case where origin differs is stated, with an edge row."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 7 architectural: the one-assertion exception for --base main~1 is the operator's decision (\"amend\", 31 December 2026), reviewed without objection in rounds 4 to 6; the verdict and declaration state that test asserts do not change."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 methodology: checked that neither FAFF-1545 nor FAFF-1500 must merge first, so the tickets stay related; the spec says why and what the second to merge does."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 review, architectural: the fork compare check now uses a fork head whose true merge base is older than the base tip and compares GitHub's merge base with git merge-base; the 31 December call is stated as not settling it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 review, architectural: the merge-base principle names the base repository's branch, and the fork case says the rebased head's merge base is older there, the line names the tip without calling it a merge base, and the refusal fails closed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 8 architectural: the section 6 claim that the rebase target's tip holds the anchor exactly when the rebased head would inherit it is limited to a checkout whose origin is the base repository, and the fork over-refusal is named as a deliberate limit that fails closed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 8 QA: a completion item now covers both fork behaviours, so a build that reads the rebase target from origin instead of the pull request's base repository fails it."}]}
```
