# FAFF-1490: The merge gate honours an unattended declaration committed on the base branch

> Spec: faffter-dark-nlspec · 2026-12-24 · interactive · claude-code/claude-opus-5-5 · faff 0.47.1 · confidence: high. Full spec on Linear FAFF-1490.

This spec is for the build agent and the reviewers of FAFF-1490. It changes where `faff merge-gate` reads one setting, on its pull-request path and its git-only path. The config loader stays as it is.

Revised on 2026-12-23 after spec-review rounds 1 and 2, five times on 2026-12-24 for the operator's decisions of that day, independent readings and spec review's points in rounds 9 to 14, and on 2026-12-25 for rounds 15 to 19.

## WHY

The merge gate refuses a merge that has no custody stamp when the run is unattended and no dispatcher sits above it. For an L3 run, "unattended" is a declaration in config: `autonomous.unattended: true`, or the legacy `autonomous.sentry_acting: true`. Today the gate takes the declaration from the config files in the working tree it runs in. After this change it also reads the config committed on the branch being merged into, and a declaration committed there stands whatever the working tree says.

**Problem.** The gate calls `loadConfig(cwd)`, which merges the git-ignored `.faff/config.local.yaml` over the committed `.faff/config.yaml`. On main at `23cde9f43`, a repository that commits `autonomous.unattended: true` refuses hand-written passing records with no stamp, then returns `merge-ok` and advances the base branch once the overlay sets the key to `false`. This change stops local config files removing a declaration committed on the base branch, and local config files can still add one.

Two kinds of unstamped L3 merge that pass today are refused after this change, when nothing in local config declares the run unattended:

- the committed config on the base branch declares the run unattended;
- the gate cannot read the committed config on the base branch: on the pull-request path a base branch name git does not accept as a branch name, a response with no base branch or a failed forge read, and on either path a committed config at the base branch that is malformed or uses a legacy file name, or a `.faff` at the base branch that is a symlink or a submodule rather than a directory. Two existing tests expect a merge for the first two and change on purpose (see DONE). A name git accepts, such as `release+1`, is read on both paths.

The overlay is one of several local states with the same effect. Each row below was checked by calling `loadConfig` and `resolveIntegrity` on a throwaway repository, and the overlay row also end to end with `faff merge-gate --local` on 2026-12-23 and 2026-12-24.

| Local state, with `autonomous.unattended: true` committed on the base branch | Integrity leg at L3 today | After this change |
|---|---|---|
| Nothing local | refuses | refuses |
| Git-ignored overlay sets the key to `false` | passes | refuses |
| Uncommitted edit of the tracked config file sets it to `false`, no overlay | passes | refuses |
| A commit on the branch being merged sets it to `false` | passes | refuses |
| Linked worktree with no overlay, overlay `false` in the main checkout | passes | refuses |

What this change does not protect:

| Case | Integrity leg at L3 today | After this change | Where it is handled |
|---|---|---|---|
| The declaration is not committed on the base branch (an uncommitted edit, a git-ignored file, or the reference workflow's job-time append), and a local file sets the key to `false` | passes | passes | The guides this ticket edits say the declaration has to be committed on the base branch. FAFF-1497 covers the reference L3 watcher, which appends its declaration at job time and never commits it |
| The base branch declares, and the anchor committed on the branch being merged says L2 | passes | passes | FAFF-1494, the merge gate takes the run level from the branch being merged |
| On the git-only path, the base branch already contains the feature tip because something other than the gate moved it, and the run has no stamp | `merge-ok`, merge record written | `merge-ok`, merge record written, result carries `committed_declaration` | FAFF-1493, the git-only already-merged shortcut. Once it acts on the integrity verdict, the committed declaration applies there with no further change |
| On the git-only path, someone who can write the repository's git directory moves the local base branch to a commit that does not declare, or rewrites an object file the committed read follows, and a local file sets the key to `false` | passes | passes | FAFF-1498, with a section added on 24 December 2026 on the building session's own writes (see OUT OF SCOPE) |
| On the pull-request path, the pull request is already merged when the gate runs, its own change removed the declaration from the base branch, the run has no stamp and no local declaration, and its other records pass | `merge-ok`, merge record written | `merge-ok`, merge record written, `committed_declaration.state` `not-declared` | FAFF-1493, in a section added on 24 December 2026 (see OUT OF SCOPE) |
| On the pull-request path, the pull request is retargeted between the committed read and the merge, from a base branch that does not declare to one that does, and the run has no stamp and no local declaration | passes | passes, with `committed_declaration` read at the old base branch | [FAFF-1252](https://linear.app/shftwst/issue/FAFF-1252) (re-check a pull request's base branch after merge before counting its `evidence` flag) covers the same race for the Commissaire merge grant only. [FAFF-1505](https://linear.app/shftwst/issue/FAFF-1505) (a pull request retargeted after the merge gate reads the base branch's unattended declaration merges without the custody stamp the new base branch requires) covers it for the integrity leg |

Design principles:

- **Local config can add the declaration and cannot remove a committed one.** Reading only the committed copy would drop a declaration made locally, and a local declaration makes the gate refuse today.
- **The committed copy that counts is the one on the base branch.** A change under merge cannot switch the declaration off. Decision record 0138 set the same rule for review config that lowers finding severity. The run level that decides whether the declaration applies still comes from the anchor on the branch being merged.
- **Not knowing counts as declared.** If the committed config cannot be read, the gate treats the L3 run as unattended.
- **The committed read only adds refusals.** It never turns a refusal into a merge, and a merge whose integrity leg cannot depend on the declaration gains no new read.

Reference context, with line numbers on main at `23cde9f43`. On 2026-12-24 main was at `a9339bc92`, and none of these files had changed apart from entries other modules added to the TypeScript include list, its copy in the boundary-cast test and the build manifest (see HOW):

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/merge-gate.js` lines 201 to 202, 210 to 211 and 232 | JavaScript | Pull-request path: loads config, calls `resolveIntegrity`, sends an already-merged pull request to `alreadyMergedReconcile`, and derives the base branch and repository slug for the trust file read. |
| `plugin/skills/faff/bin/lib/merge-gate-local.js` lines 60 to 67, 77, 183 and 218 to 226 | JavaScript | Git-only path: `resolveLocalBase`, `gatesSignalToCiState` (no discovered check is no CI coverage), the integrity call, the already-merged shortcut. |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js` lines 20, 58, 133 to 151 and 245 to 304 | JavaScript | `gitRun`, the anchor read, which runs `git show` in the gate's working directory on both paths, `alreadyMergedReconcile`, `resolveUnattended`, `resolveIntegrity`. The two resolvers keep their signatures. |
| `plugin/skills/faff/bin/lib/contract-defs-floor.js` lines 110 to 130 | JavaScript | `decideFloor` and the integrity blocker text. |
| `plugin/skills/faff/bin/lib/merge-gate-gh.js` lines 39 to 99 | JavaScript | `runGh`, the single `gh` spawn, which passes its arguments with no shell, and the runner credential it reads. |
| `plugin/skills/faff/bin/lib/sentry.js` lines 226 to 253 | JavaScript | `literalTrue` and `declaredUnattendedFromConfig`: the test for a declaration, reused as is. |
| `plugin/skills/faff/bin/lib/config-core.js` lines 302 to 309, `shared-infra.js` lines 492 to 534 and 755 to 774 | JavaScript | `loadConfig`, unchanged; the config file names, `selectNamed` and `parseConfigMapStrict`. |
| `plugin/skills/faff/bin/lib/review-fixture-paths.js` lines 43 to 80 | JavaScript | `parseConfigText` and `readConfigAtRef`, an existing reader of committed config at a git ref. `readConfigAtRef` is not reused as is (see HOW). |
| `plugin/skills/faff/bin/lib/commissaire-trust.js` lines 310 to 372 | TypeScript source, committed emit | The trust file reader: `git show` at a local ref and the forge at a remote base, both with the base branch name unencoded (lines 314 and 343). |
| `plugin/skills/faff/bin/lib/merge-gate-effects.js` lines 134 to 144 and 218 to 240 | JavaScript | `validBaseRef`, `validRepoSlug`, `repoSlugFromPrUrl`, and `checkLeg`, which tests the base branch name with `validBaseRef` before the trust file read on both paths (line 233). |
| `plugin/skills/faff/bin/lib/shipped-closeout.ts` line 49 | TypeScript source, committed emit | An existing `git check-ref-format` check of a branch ref the forge supplies. |
| `plugin/skills/faff/bin/lib/merge-delivery-receipt.ts` lines 33 to 45, committed emit `merge-delivery-receipt.js` lines 28 to 40 | TypeScript source, committed emit | The delivery outcome takes its reason from the first non-empty blocker. |
| `plugin/skills/faff/tsconfig.json` `include`, `plugin/skills/faff/build-manifest.json`, `plugin/skills/faff/bin/lib/regions.js` line 158, `scripts/check-no-boundary-cast.mjs` at the repository root, lines 69 to 77 | JSON, JavaScript | The lists a new TypeScript module joins, and the checks that refuse a module missing from them. |
| `test/helpers/stub-gh.mjs`, `test/merge-gate-controlflow.test.mjs`, `test/faff-1475-ac-floor.test.mjs` | Node test | `gh` stubs on the pull-request path that need answers for the new read. |
| `test/merge-gate-commissaire-verify.test.mjs` lines 456 to 516 | Node test | The two assertions that change on purpose. |
| `test/helpers/merge-gate-modules.mjs`, `test/faff-1213-runner-gh-identity.test.mjs` lines 207 to 224 | Node test | The merge-gate module roster and the `gh` spawn guard that reads it. |
| `test/check-no-boundary-cast.test.mjs` lines 73 to 75, `test/build-manifest.test.mjs` line 46 | Node test | The exact copy of the include list, and the byte-for-byte check of the committed manifest. Both run without the TypeScript toolchain. |

This change sits in the merge gate's integrity leg and adds one reader of committed config at a branch.

Checked on 2026-12-24 against an integration of every open pull request: none changes the lines above. #1613 (verify the final review or judge decision before publication) edits `readReviewVerdict` in `merge-gate-floor.js`. #1568 (chain built-in closeout only after confirmed shipment) refactors `merge-delivery-receipt.ts` and its emit, keeps the first-blocker reason, and adds one L3 test with no declaration to `test/merge-gate-local.test.mjs`, whose result gains `committed_declaration` with state `not-declared` and keeps its verdict. Six open pull requests add entries to the TypeScript include list this ticket also edits (see HOW).

## OUT OF SCOPE

- Hand-written records merging at L3 when nothing declares the run unattended. Under the rule FAFF-1072 set (the decision on whether the custody stamp also runs at L3, Done 2026-09-22), the stamp runs where a run is unattended and not dispatched, so such a run counts as attended and needs no stamp. FAFF-566, the probe set for injected content reaching a merge, had named this L3 case as a residual before FAFF-1072 and left the choice open. [FAFF-1508](https://linear.app/shftwst/issue/FAFF-1508) (decide whether an attended L3 run may merge on review and acceptance records that carry no custody stamp) is the ticket for that choice (see Follow-up tickets). A change would go in `resolveUnattended`.
- The other readers of the declaration. FAFF-1495 applies this ticket's rule to them, and all three keep reading local config here:
  - `faff verification resolve` (`config-resolve.js` line 341) decides whether graft takes the stamp and runs the unattended holdout. Where local config says `false` and the base branch declares, graft takes no stamp and the gate refuses, so that mismatch makes no merge easier.
  - `faff pr open` (`pr-open.js` lines 168 to 169 and 214 to 217) writes the local value into `human-only-acs.json` on the branch, and the gate's acceptance leg skips pending human-only criteria when that file says unattended (`merge-gate-floor.js` line 369). A local `true` therefore still relaxes the acceptance leg. `faff governance-check` takes the unattended fact for the same skip from the anchored copy of that file and reads no config: its merge-floor leg checks only the acceptance, review and holdout records (`governance-check.js` lines 140 to 150 and 267 to 277).
  - `faff merge authorize` (`merge-authorize.js` lines 106 to 109) records it as `attended` in the grant request. Commissaire's level policy passes an L3 grant whatever that field says (`decision-policy.js` lines 95 to 96).
- Sentry's automatic stops and Commissaire's run-start admission. They read the working tree's base file only (`readGovernanceConfig` in `budget.js` line 77), so an overlay cannot change them, and an uncommitted edit of the tracked file can. The run-start read decides from that file whether a run must be governed (`cmdAdmitRequired` in `commissaire.js` lines 880 to 916). FAFF-1495's own scope leaves them out, and a section added to it on 24 December 2026 records them and asks whether its rule covers them or they need a ticket of their own (see Follow-up tickets).
- The git-only path's local check ladder. It reads `gates.*` from the same merged config (`readGatesConfig` in `gates-config.js` line 26), so an overlay can narrow which checks run. FAFF-1496 decides which of those settings an overlay may change.
- `autonomous.runner_github_token_env` and `autonomous.runner_github_login`, read from the merged config by `readRunnerGhConfig` (`merge-gate-gh.js` line 50). They choose the credential for every `gh` call, the new read included. Any credential that can read the repository gets the same bytes at the base branch, so a local file can make the read fail, which refuses, and cannot make it report `not-declared` for a base branch that declares.
- `provenance.harness` and `provenance.model`, read from the merged config by `harnessIdentify` (`harness.js` lines 668 and 685) and written as labels on `merge-record.json` (`merge-gate-floor.js` lines 213 to 217). A local file can change the labels. They never reach the verdict.
- Refusing or flagging the key in the overlay at load time. The gate no longer depends on it. `config-check.js` is where an advisory would go.
- The run level. The gate takes it from the anchor committed on the branch being merged, and the declaration applies only at L3, so an anchor that says L2 needs no stamp whatever the base branch declares. FAFF-1494 covers it.
- A declaration that is not committed on the base branch. The reference workflow `operations/ci/l3-watcher.yml` appends its declaration to root `.faffrc.yaml` at job time (line 131) and never commits it, and the loader skips that file when `.faff/config.yaml` exists. FAFF-1497 covers the workflow. The two guides this ticket edits say the declaration has to be committed on the base branch.
- The git-only already-merged shortcut. It writes a merge record without acting on the integrity verdict or checking the run's records (`merge-gate-local.js` lines 223 to 226). It runs only after something other than the gate has moved the base branch to the feature tip, so the record is success evidence for a merge the gate did not make, and it does the same today when local config declares the run unattended. The merge fence matches three forms of hand merge in the agent's own tool calls (`git update-ref refs/heads/<base>`, a local push to `HEAD:<base>`, and `git merge` run on the base branch, `merge-fence.js` lines 92 to 121) and cannot see child processes (FAFF-1498). FAFF-1493, the ticket about that shortcut, changes it, and this ticket leaves its verdict and record as they are. When FAFF-1493 makes the shortcut act on the integrity verdict, the committed declaration applies there with no further change, because every step that reads the integrity value reads the value this change returns.
- Repository checks that run as the gate's own OS user and can move the local base branch or rewrite the run's records. FAFF-1498 decides what the git-only gate does about them.
- Writes to the repository's git directory on the git-only path. The committed read ignores replace refs, but git does not check an object file against the object's name when it reads it, so anyone who can write `.git` can change what the read sees without making a commit; `git fsck` reports the mismatch. FAFF-1498 covers repository checks that run as the gate's OS user, and a section added to it on 24 December 2026 asks whether its decision also covers the building session's own writes (see Follow-up tickets). A check would go in the local transport of `merge-gate-declaration.ts`.
- The order in which the git-only gate reads its records. That is FAFF-1488, which found the gate reading the review and acceptance records after running repository checks. Its posted spec moves those reads ahead of the check run, keeps stamp admission and integrity as they are, changes no output field and says to build the two tickets one after the other. If that is what it builds, the two changes touch different steps of `cmdMergeGateLocal` and the second build rebases. If FAFF-1498 instead binds the records to the stamp, stamp admission changes, and the build that comes second re-checks the `resolveIntegrity` signature this spec keeps.
- The git-only gate's other uses of the bare base branch name: `merge-base`, `rev-parse` and the trust file read (`merge-gate-local.js` lines 200, 223, 229, 240 and 301). A local tag with the same name as the base branch shadows it there, so the trust file is read at the tag. When the base branch is checked out in a peer worktree, the gate lands with `git merge --ff-only` and no compare-and-swap (lines 133 to 141), so a governed merge can land after a grant check against the tag's trust file. That last step is read from the code and was not run. The committed read in this ticket addresses `refs/heads/<base>`, and the other uses keep their behaviour, so with a same-named tag one invocation reads the declaration at the branch and the trust file at the tag. Neither read is weaker than today, and fixing the trust read changes only the `base_ref` passed to `makeTrustContext` at line 240, not the new reader. [FAFF-1502](https://linear.app/shftwst/issue/FAFF-1502) (the git-only gate passes branch names to git without `refs/heads/`, so a tag or other ref with the same name can be read in a branch's place) covers these uses except line 301, which it leaves to FAFF-1488's posted spec (see Follow-up tickets).
- An exact committed read for a pull request that is already merged, at the base branch as it was before the merge. The read takes the base branch as it is when the gate runs, so a merged change that itself removed the declaration reads as `not-declared`, and when the other records pass, `alreadyMergedReconcile` writes a merge record for an unstamped run (see edge cases). The git-only already-merged shortcut reads the base branch after the merge too, so it has the same gap once FAFF-1493 makes it act on the integrity verdict. A section added to FAFF-1493 on 24 December 2026 records the pull-request case and asks whether FAFF-1493 handles the read on the git-only path and whether the pull-request case belongs there or in a ticket of its own (see Follow-up tickets).
- A pull request retargeted between the committed read and the merge. The gate reads the declaration at the base branch that `gh pr view` returned (`merge-gate.js` line 157) and merges with `--match-head-commit` (line 327), which pins the head commit and not the base branch, so a pull request moved from a base branch that does not declare to one that does lands with no stamp. FAFF-1252 describes the same race for the Commissaire merge grant and argues that it gives a runner nothing it lacks already, because the runner holds a GitHub credential that can merge without the gate. FAFF-1505 covers it for the integrity leg (see Follow-up tickets).
- The trust file read's rule for the base branch name. `checkLeg` tests the name with `validBaseRef` before the trust file read, on both paths (`merge-gate-effects.js` line 233), because that read puts the name unencoded into a `git show` argument and a `?ref=` query (`commissaire-trust.js` lines 314 and 343), the reason the spec of [FAFF-1212](https://linear.app/shftwst/issue/FAFF-1212) (make the merge gate, pull-request creation and branch deletion call Commissaire's grant verification) gives for the pattern (`records/specs/2026-10-13-FAFF-1212-merge-gate-pr-create-branch-delete-call-commissaire-grant-verification-design.md` line 156). On the pull-request path the branch rules read that sets a grant's `evidence` flag also puts the name unencoded into `rules/branches/<base>` (line 171), after that test. This ticket changes neither of those reads nor `validBaseRef` and `TRUST_BASE_REF_RE` (lines 134 to 136), so the trust file read and the committed read of one invocation differ for a name such as `release+1`: a governed run into such a branch still refuses on either path, and an ungoverned run gets the committed read's answer (see the table under WHAT). [FAFF-1507](https://linear.app/shftwst/issue/FAFF-1507) (the merge gate refuses a governed merge into a branch git allows, such as `release+1`, before reading its trust file or branch rules) covers reading such names there (see Follow-up tickets).

## Already shipped against this surface

- FAFF-1072 (Done 2026-09-22) made the stamp requirement depend on the run being unattended and not dispatched, and passed config into `resolveIntegrity`. The merged-config read entered the gate there.
- FAFF-765 (Done 2026-08-11) introduced `autonomous.unattended` and kept `sentry_acting` as an alias.
- FAFF-387 (Done 2026-07-14) introduced the git-ignored overlay.
- FAFF-1279 (Done 2026-10-15) read review config from the review base ref and recorded decision record 0138.
- FAFF-1210 (Done 2026-10-10) read the Commissaire trust file from the base branch only.
- FAFF-893 (Done 2026-08-20) produced the custody verdict that satisfies the integrity leg, and FAFF-895 (Done 2026-08-27) confirmed the pull-request path accepts it.

None of them changes which file the gate reads the declaration from.

## WHAT

| Term | Meaning |
|---|---|
| Declaration | `autonomous.unattended` or `autonomous.sentry_acting` literally true, exactly as `declaredUnattendedFromConfig` tests it today |
| Local declaration | The declaration in `loadConfig(cwd)`: the working tree's base file merged with the overlay, which is `.faff/config.local.yaml` or, under its deprecated name, root `.faffrc.local.yaml` |
| Base branch | Git-only path: the local branch the gate resolved (`--base`, else `main`, else `master`). Pull-request path: the pull request's `baseRefName`, in the repository named by the pull request's own URL |
| Committed declaration | The declaration in the base config file as committed at `refs/heads/<base branch>` |
| Custody stamp | The custody verdict file and its digest, passed as `--custody-verdict` and `--custody-verdict-sha256` |
| Integrity leg | The part of the gate's decision that `resolveIntegrity` computes: whether a mount attestation or a custody stamp covers the run directory, and whether a merge with neither is refused |

**Chosen:** For an L3 run the gate treats the run as unattended when the declaration is committed on the base branch or present in local config. Local config can add the declaration and cannot remove one committed on the base branch. (ratified: human)

Operator decision, 24 December 2026: the operator replied "Go" to the recommendation that the gate reads the unattended declaration from the committed config on the base branch, and that local config can only add it.

**Chosen:** On the pull-request path the committed read percent-encodes the base branch name where it goes into the forge call, so a name such as `release+1`, `fix/#1`, `50%` or `x&y` is read, not refused. (ratified: human)

Operator decision, 24 December 2026, answering spec review's round-9 architectural objection that the pull-request path refused base branch names the forge can serve once they are percent-encoded: asked whether that path should keep refusing names with `+`, `#`, `%` or `&` or percent-encode them, the operator replied "yes use percent encoding, then run the final review". The operator was asked about the pull-request path only.

**Chosen:** Both paths test the base branch name with git's branch-name rule before any read: a name git accepts is read, and a name git does not accept is `unreadable`. Both paths read the base branch by its full name, so a tag with the same name cannot stand in for it. The git-only path resolves `refs/heads/<base>` in the local object store with replace refs ignored (`git --no-replace-objects`), so a replace ref cannot stand in for the commit, a tree or the config blob. The pull-request path resolves `heads/<baseRefName>` through the forge's exact ref lookup (the singular `git/ref` endpoint, which never matches a prefix) and then reads trees and blobs by SHA. It never reads a local ref, because a local ref can be stale or moved by the account that runs the build. The forge read uses the same `gh` host as the gate's other calls; GitHub is the only host the merge gate supports.

**Chosen:** The committed read looks at the base config file only, under the names the working-tree loader accepts (`selectNamed` in `shared-infra.js`): the canonical `.faff/config.yaml`, then root `.faffrc.yaml`, the only deprecated name, when the canonical file is absent at that ref. The loader refuses to load any config while a `.faffrc.yml` or `.faffrc` exists, so either name at the base ref makes the committed read `unreadable`. It never reads an overlay, even a committed one. It uses the same strict mapping parse as the working-tree base file, and `FAFF_CONFIG_BASE_LENIENT` does not apply to it.

**Chosen:** Absence is shown only by a successful read of the tree at the resolved commit, never by a failed read of a file, because a credential that cannot read contents gets not-found for every path. The git-only path lists `.faff` and the four names with `git ls-tree -t`. The pull-request path reads the root tree, and the `.faff` tree when the root holds `.faff` as a directory. Both paths take the same file modes from the tree, so one plain-file rule serves both. On both paths a root entry named `.faff` that is neither a directory nor a plain file is `unreadable`, and a plain file named `.faff` reads as no `.faff` directory, as it does for the loader: the working-tree loader follows a symlinked `.faff` and reads a checked-out submodule there (`findNamedIn` tests names with `fs.statSync`, `shared-infra.js` lines 526 to 531), and a tree read can see neither.

```
ENUM CommittedState:
  declared        # the committed base config sets either key literally true
  not-declared    # the committed base config is readable, or shown absent, and sets neither key true
  unreadable      # anything else

RECORD CommittedDeclaration:
  state: CommittedState
  base_ref: String | null
    # the base branch name as received, for example "main", control characters removed;
    # null when the pull request named none
  source: "local-ref" | "remote-base"
  detail: String
    # present only when state is unreadable, omitted otherwise: one line of at most 200 characters
    # naming the step that failed, built from the reader's own fixed phrases and, when a call
    # failed, its exit status or that it timed out, never from command output
```

| At the base branch, tested in this order | State |
|---|---|
| The base branch name is missing, or `git check-ref-format` rejects `refs/heads/<base>`. Pull-request path only: the repository slug is missing or fails `validRepoSlug`, or the name cannot be percent-encoded | `unreadable` |
| The branch does not resolve to a commit, or a tree read fails | `unreadable` |
| A tree comes back in the wrong shape or marked truncated | `unreadable` |
| A root entry named `.faff` is neither a directory (a tree with mode `040000`) nor a plain file (mode `100644` or `100755`), such as a symlink (`120000`) or a submodule (`160000`) | `unreadable` |
| A legacy-named config (`.faffrc.yml` or `.faffrc`) exists | `unreadable` |
| Neither `.faff/config.yaml` nor root `.faffrc.yaml` exists | `not-declared` |
| The selected entry is not a plain file (mode `100644` or `100755`), or its blob cannot be read: the call fails, or on the pull-request path the blobs response has no `content` string, or an empty `content` with a `size` other than 0, a missing `size` included | `unreadable` |
| The selected file does not parse to a mapping | `unreadable` |
| The selected file parses to a mapping and either key is literally true | `declared` |
| The selected file parses to a mapping and neither key is literally true, an empty file included | `not-declared` |

The first row's slug and encoding tests, and the row about a tree in the wrong shape, apply to the pull-request path only; every other test applies to both paths. A failed read of the selected name ends the resolution as `unreadable`. The reader never falls through to the next name. An empty file is readable: `git cat-file` prints nothing and exits 0, the blobs endpoint returns an empty `content` string with `size` 0, and the strict parse returns an empty mapping, as the working-tree loader does for the same file. A plain file named `.faff` reads as no `.faff` directory, as the working-tree loader treats it, so the read falls back to root `.faffrc.yaml`.

Both paths test the base branch name with git's own branch-name rule before any other step: `git check-ref-format "refs/heads/<base>"`, the name inside that one argument, with no shell and the 15-second timeout `gitRun` uses (`merge-gate-floor.js` line 20). The command checks spelling only, reads no ref and needs no repository, so the pull-request path runs it in the gate's working directory, where it already runs `git show` for the anchor (line 58), and still reads no local ref. `shipped-closeout.ts` line 49 checks a ref the forge supplies the same way. A non-zero exit, a call that times out or does not run, and a name holding a NUL character, which Node will not pass to a child process and only a malformed response can carry, are `unreadable`. `gitRun` does not catch the exception Node throws for a NUL, so the reader rejects such a name before the call, or catches the exception. Git rejects `@{`, `~`, `^`, `:`, `?`, `*`, `[`, `\`, `..`, spaces, control characters, an empty part, and a part that starts with `.` or ends with `.lock`, so no accepted name can make `rev-parse` select another revision. On the git-only path the name reaches git only inside a single argument, `refs/heads/<base>` or that with `^{commit}` appended.

Of the committed read's forge calls, only the branch lookup carries the name, and the reader encodes it:

- It splits the name at each `/`, encodes each part with `encodeURIComponent`, which keeps letters, digits and `-_.!~*'()` and writes every other byte of the UTF-8 form as `%` and two hex digits, and joins the parts with `/`. GitHub's published endpoint description (`github/rest-api-description`, read on 24 December 2026) marks the `ref` path parameter `x-multi-segment: true`, with the example `heads/feature-a`.
- A part that is empty, `.` or `..` is `unreadable` without being encoded, whatever the `git` on `PATH` answered. So is a name `encodeURIComponent` cannot encode: it throws on an unpaired surrogate, which git's check does not catch, because Node replaces the surrogate before git sees the name.
- The tree and blob calls carry only the repository slug, which `validRepoSlug` limits to letters, digits, `_`, `.`, `-` and one `/`, and commit, tree or blob ids, which the reader checks are 40 or 64 hex characters, so they need no encoding.
- The reader compares the `ref` the forge returns with `refs/heads/` and the name as received, not encoded, so a lookup that reaches another ref is `unreadable`, never a read of the wrong branch.

Checked on 24 December 2026 with git 2.39.3, inside and outside a repository, and with `gh` 2.97.0 against github.com, reading only:

| Name git accepts | Lookup path after `git/ref/heads/` | The same name unencoded |
|---|---|---|
| `release+1` | `release%2B1` | sent as written; the forge reads a raw `+` as `+` |
| `fix/#1` | `fix/%231` | `gh api` drops everything from the `#` and looks up `heads/fix/` |
| `50%` | `50%25` | `gh api` refuses to parse the path |
| `x&y` | `x%26y` | sent as written |
| `x{branch}` | `x%7Bbranch%7D` | `gh api` fills in `{branch}` from the current directory's repository (`gh api --help`) |
| `%2e%2e/heads/main` | `%252e%252e/heads/main`, decoded once into the literal name: 404 where no such branch exists | the forge decodes `%2e%2e` to `..`: `heads/%2e%2e/heads/main` returned `refs/heads/main` |

The trust file read in the same invocation keeps `validBaseRef` (see OUT OF SCOPE), so the two reads differ for a name git accepts and that pattern rejects. For an unstamped L3 merge with passing records and no local declaration into a branch such as `release+1`, on either path:

| Run | Committed read (this ticket) | Trust file read | Verdict |
|---|---|---|---|
| Ungoverned | reads the branch, on the pull-request path through `git/ref/heads/release%2B1` | not reached: `checkLeg` returns `not-applicable` before its name test (`merge-gate-effects.js` line 230) | `refuse` when the state is `declared` or `unreadable`, where today it merges; `merge-ok` when it is `not-declared`, as today |
| Governed | reads the branch the same way | refuses with `base-ref-invalid` before any read (line 233) | `refuse`, with `Commissaire merge grant refused: base-ref-invalid`, whatever the committed read finds, as today |

```
PROCEDURE read_committed_declaration(transport, cwd, base, repo_slug):
  1. IF base is missing OR git check-ref-format ("refs/heads/" + base) fails or does not run: RETURN unreadable
       # both paths, run in cwd: the name inside one argument, no shell;
       # it checks the spelling only and reads no ref
     IF transport is remote AND repo_slug fails validRepoSlug: RETURN unreadable
     IF transport is remote: encoded := each "/"-separated part of base through encodeURIComponent, joined by "/"
       # a part that is empty, "." or "..", or that cannot be encoded: RETURN unreadable
  2. ref := "refs/heads/" + base
  3. IF transport is local (the repository at cwd, local object store only, every git call as git --no-replace-objects):
       a. commit := git rev-parse --verify --quiet ref^{commit}  # failure: RETURN unreadable
       b. entries := git ls-tree -t --full-tree commit -- .faff .faff/config.yaml .faffrc.yaml .faffrc.yml .faffrc
            # failure: RETURN unreadable
            # --full-tree: paths from the repository root, whatever cwd is
            # each path is listed by its own name, with or without -t; -t adds the .faff entry
            # itself when it is a directory (git 2.39.3 and 2.43.0); the .faff path also lists the
            # entries directly inside it, which the steps below ignore apart from .faff/config.yaml
       c. IF entries hold .faff and it is neither a tree with mode 040000 nor a blob with mode 100644
          or 100755: RETURN unreadable
  4. IF transport is remote (every call through runGh, with a 60-second timeout and a 16 MiB maxBuffer):
       a. found := GET repos/<repo_slug>/git/ref/heads/<encoded>
            # exact lookup, never a prefix match; the only call that carries the name
          commit := found.object.sha, when found.ref is ref and found.object.type is commit
            # ref holds the name as received, not encoded
       b. root := GET repos/<repo_slug>/git/trees/<commit>
       c. IF root holds an entry named .faff that is neither of type tree with mode 040000 nor of type blob
          with mode 100644 or 100755: RETURN unreadable
          IF root holds an entry named .faff of type tree: dot := GET repos/<repo_slug>/git/trees/<that entry's sha>
       d. a failed call, a timed-out one included, a response in the wrong shape, a tree marked truncated, or a SHA
          that is not 40 or 64 hex characters (checked before it goes into the next path): RETURN unreadable
       e. entries := root entries named .faffrc.yaml, .faffrc.yml or .faffrc, plus .faff/config.yaml when dot holds config.yaml
  5. IF entries name .faffrc.yml or .faffrc: RETURN unreadable
  6. pick := .faff/config.yaml if listed, else .faffrc.yaml if listed, else none
  7. IF pick is none: RETURN not-declared
  8. IF pick's entry is not a blob with mode 100644 or 100755: RETURN unreadable
  9. text := git --no-replace-objects cat-file blob <pick's sha>, or GET repos/<repo_slug>/git/blobs/<pick's sha>
     decoded from base64
       # a failed call, or a blobs response whose content is missing or not a string, or is empty
       # while size is not 0 or missing: RETURN unreadable; an empty blob gives ""
  10. cfg := parseConfigTextStrict(text), in process
       # failure or not a mapping: RETURN unreadable; "" gives {}, as the same file does in a working tree
  11. RETURN declared IF declaredUnattendedFromConfig(cfg) ELSE not-declared
```

On the pull-request path a resolution makes at most four forge calls: the branch lookup, the root tree, the `.faff` tree and one blob. A repository that commits `.faff/config.yaml`, the normal case for one built with faff, takes all four. A base branch with no `.faff` directory and no root config file takes two, as does one whose `.faff` is a symlink or a submodule.

On the git-only path, `--no-replace-objects` makes git ignore replace refs (`refs/replace/`), which would otherwise let a local write swap the commit, a tree or the config blob while `git status` and the branch stay unchanged. It does not make git check an object file against the object's name (see the failure modes).

**Chosen:** `unreadable` counts as declared: the gate requires the stamp and says why. (ratified: human)

Operator decision, 24 December 2026: the operator replied "Go" to the recommendation that the gate refuses when the base branch cannot be read.

**Chosen:** The gate reports the read in its result. After a committed read the result carries `committed_declaration` (`state`, `base_ref`, `source`, and `detail` when unreadable), which `--json` prints with the rest of the result. A result with no committed read omits the field. The human output prints only the verdict line, blockers, warnings and remedy (`merge-gate.js` lines 135 to 147, `merge-gate-local.js` lines 151 to 163), so there the read shows only as the blocker line: when the state is `declared` or `unreadable`, the gate adds one blocker line after the existing integrity blocker, wherever that blocker is reported, naming the state and the base branch, or saying that the pull request named none. The existing blocker text and order, the meaning of each exit code, the `integrity` field and the `merge-record.json` format do not change.

## HOW

**Chosen:** The gate reads the committed config only when the answer can change the integrity leg: the anchor level is L3 and `resolveIntegrity`, given the local config, returned `unasserted-ok`. The read does not wait for the other legs, so a run another leg refuses, such as a governed run into `release+1`, still makes it. It resolves the committed declaration at most once per invocation. L1, L2 and L4 runs, merges with a custody stamp or a mount attestation, dispatched runs and runs that `resolveIntegrity` already refuses, such as one that declares unattended locally, trigger no read. `loadConfig`, `resolveUnattended` and `resolveIntegrity` keep their signatures and behaviour, and each gate path still calls `resolveIntegrity` once.

```
PROCEDURE integrity_for_merge(run_dir, issue, level, digest_verify, transport, base, repo_slug):
  1. local_cfg := loadConfig(cwd)  # unchanged
  2. integrity := resolveIntegrity(run_dir, issue, level, digest_verify, local_cfg)
  3. IF level != "L3" OR integrity.state != "unasserted-ok":
       RETURN integrity  # no committed read
  4. committed := read_committed_declaration(transport, cwd, base, repo_slug)
  5. integrity.committed_declaration := committed
  6. IF committed.state == "not-declared":
       RETURN integrity  # attended, as today
  7. integrity.state := "unasserted-refuse"  # no second resolveIntegrity call
  8. RETURN integrity
```

Both paths run `evaluateCustody` before this procedure (`merge-gate.js` line 171, `merge-gate-local.js` line 198), which refuses a run that has a `lane-boundary.json` and no custody stamp. Step 2 returns `unasserted-ok` only with no stamp, so step 4 runs only when `evaluateCustody` found no `lane-boundary.json`, and step 7 gives `resolveIntegrity`'s answer for an unattended run with no dispatch cut. A second `resolveIntegrity` call would read that path again (`merge-gate-floor.js` line 295) and return `unasserted-ok` for any file written there since, valid or malformed.

Both gate paths run this procedure where they call `resolveIntegrity` today. The pull-request path passes transport `remote`, the pull request's `baseRefName` and the slug from `repoSlugFromPrUrl`. The git-only path passes transport `local` and the base branch from `resolveLocalBase`.

Every step that reads the integrity value, today or after FAFF-1493 lands, reads the value this procedure returns, and every result after a committed read takes `committed_declaration` from it. Every blocker list that holds the integrity blocker gets the new line after it: on `23cde9f43` those are the floor decision on both paths and the pull-request path's `alreadyMergedReconcile`. Neither site looks for the integrity blocker by its text or its position. On the floor decision the shell appends the line after the last blocker `decideFloor` returns and before the grant and acceptance reasons it adds itself, so `decideFloor` and its registered integrity-floor contract do not change. Whenever the line applies the integrity leg is `unasserted-refuse`, so `decideFloor`'s list holds the integrity blocker and the line comes after it. `alreadyMergedReconcile` pushes the line after its integrity reason, the last reason it pushes. The git-only already-merged shortcut does not act on the integrity verdict on `23cde9f43`: it copies `integrity.display` into the record and returns `merge-ok`. That display is `unasserted` for both `unasserted-ok` and `unasserted-refuse`, so the shortcut keeps the verdict and record it has on the commit the build starts from, and its result gains only `committed_declaration`. The git-only base-moved refusal that follows it (`merge-gate-local.js` line 230) lists only its own blocker, so its result also gains only `committed_declaration`.

**Chosen:** Only the gate's integrity leg moves to the new rule. The readers listed under OUT OF SCOPE keep reading local config, and FAFF-1495 moves them. (ratified: human)

Operator decision, 24 December 2026: the operator replied "Go" to the recommendation that this ticket changes the gate only and the other readers of the declaration move in a follow-up ticket.

Constraints on the build:

- The reader is a new TypeScript module with its committed emit, `plugin/skills/faff/bin/lib/merge-gate-declaration.ts`, in the factory region. Its emit matches the roster helper's `merge-gate-*.js` pattern, so it joins `MERGE_GATE_MODULES` in `test/helpers/merge-gate-modules.mjs`; without that entry the helper throws in the three suites that read it. With it, their source guards cover the new module: one literal `gh` spawn in all (`test/faff-1213-runner-gh-identity.test.mjs`), no spec-content read (`test/injection-probes.test.mjs`) and no Commissaire producer or governor read (`test/merge-gate-commissaire-verify.test.mjs`). A small edit to an existing JavaScript module stays JavaScript.
- The module also joins the TypeScript build's lists. Its source goes in the `include` array of `plugin/skills/faff/tsconfig.json`: without that entry `faff regions check` marks the module malformed (`regions.js` line 158) and `realSources()` in `scripts/check-no-boundary-cast.mjs` exits 2. Its name goes in the list that `test/check-no-boundary-cast.test.mjs` asserts at line 74. `npm run build` regenerates `plugin/skills/faff/build-manifest.json`, which `test/build-manifest.test.mjs` compares byte for byte with the tree, so the manifest is rebuilt after the last source change. In the integration of open work checked on 24 December 2026, six open pull requests also add entries to the include list and to the test's copy of it, and #1592 (keep a failing test in clipped gate output) added one on main after `23cde9f43`. The build adds its entry on top of whichever of those have merged when it rebases, then rebuilds the manifest.
- New tests go in `test/` and run under `node --test`. No selftest block grows. The `resolveIntegrity` cases in `merge-gate-selftest.js` stay where they are, because the function does not change.
- Every forge call goes through `runGh` in `merge-gate-gh.js`, so the configured runner credential applies. `test/faff-1213-runner-gh-identity.test.mjs` counts the literal `spawnSync("gh"` across the rostered modules and cannot see a call made through a variable, so a DONE item checks the credential on every call directly. Each reader call passes `runGh` a `timeout` of 60 seconds, the value `ghJson` uses (`merge-gate-gh.js` line 180), and a `maxBuffer` of 16 MiB. `runGh` sets neither (line 98): with no timeout a stalled `gh` holds the gate indefinitely, and Node's default buffer of 1 MiB fails the tree of a root with several thousand entries. A call that times out comes back with no exit status and the error `ETIMEDOUT`, and a response over 16 MiB fails the call; both read as `unreadable`. The reader takes its `gh` caller as an argument, `runGh` by default, so the new test can pass a double that answers like `spawnSync` and records each call's options, which a stubbed `gh` cannot see.
- The reader tests the name with `git check-ref-format` on both paths and encodes it for the branch lookup as WHAT describes. It does not call `validBaseRef`, and the build changes neither `validBaseRef` nor `TRUST_BASE_REF_RE`, which `checkLeg` still applies before the trust file read (see OUT OF SCOPE).
- The reader is a faff module. `commissaire-trust.js` is a model for its shape and is not extended: a settled precedent keeps Commissaire's modules free of faff concepts. The reader copies neither existing not-found probe. The trust reader spends a second `gh api -i` call per failed read, and the anchor reader's `gh api -I` names a flag `gh` 2.97 rejects ("unknown shorthand flag"). Reading absence from the trees makes a status code unnecessary.
- The reader may reuse `selectNamed`'s naming rule. It parses the blob text in process, so no file holds the text between the read and the parse for a process running as the same user to swap: `shared-infra.js` gains `parseConfigTextStrict`, the check `parseConfigMapStrict` makes once it has read its file, and `parseConfigMapStrict` calls it. It does not reuse `readConfigAtRef` or `parseConfigText` (`review-fixture-paths.js` lines 43 to 80): they resolve a bare ref name, which a tag can shadow, take any failed `cat-file -e` as absence and parse through a temporary file.
- The reader takes `declaredUnattendedFromConfig` from `sentry.js` through the lazy `require` that `resolveUnattended` uses to avoid a load-time cycle (`merge-gate-floor.js` line 246), and copies no test of the two keys. It takes `validRepoSlug` from `merge-gate-effects.js`, which exports it (line 324). The Commissaire source guard reads each rostered module's own source (`test/merge-gate-commissaire-verify.test.mjs` lines 71 to 78), so that file's `require` of `./commissaire-verify` does not trip it.
- Pull-request `gh` stubs that reach an unstamped L3 merge need answers for the new read, or their existing `merge-ok` cases turn into refusals:
  - `test/helpers/stub-gh.mjs` exits 3 on the `git/ref`, `git/trees` and `git/blobs` calls today. It already serves any `baseRefName` through its `prView` setting and logs each call's arguments as it receives them, so a test reads the lookup path exactly as the reader wrote it. It gains:
    - arms for those calls, by default a branch lookup that resolves, with `ref` set to `refs/heads/` and the served `baseRefName` unencoded, as the forge answers, and a root tree with no config file and no `.faff` directory;
    - settings to serve a declaring file, an empty file, or a `.faff` that is a symlink, a submodule or a plain file;
    - settings to fail a call by exit status or by `SIGTERM`;
    - a setting to write a given file, such as `lane-boundary.json` in the run directory, when the branch lookup arrives;
    - a log of the SHA-256 digest of the `GH_TOKEN` each call receives, never the token itself, which it does not record today.
  - `test/merge-gate-controlflow.test.mjs` exits 3 on the same calls; its catch-all `contents` arm does not match them. It gains the same arms.
  - `test/faff-1475-ac-floor.test.mjs` serves the pull request URL `https://example.test/pr/1`, which `repoSlugFromPrUrl` cannot parse, and has no arm for the new calls. Its URL changes to one that parses and it gains the arms.
  - `test/faff-895-pr-custody-basis.test.mjs` runs at L4 and `test/faff-1087-rebase-mechanics-integration.test.mjs` asserts refusals that stay refusals, so neither needs an edit.
- The git-only suites, `test/merge-gate-local.test.mjs` among them, need no edit: a probe of the committed read at each of the 61 unstamped L3 `unasserted-ok` points they and the `merge-gate` selftest reach gave `not-declared`.
- Build the pull-request read first. It carries the credential and stub risk, and the git-only read reuses its state rules.

Edge cases:

- Both file names exist at the base branch: `.faff/config.yaml` wins, as in the working tree.
- A legacy-named file (`.faffrc.yml`, `.faffrc`) at the base branch gives `unreadable`. In a working tree the same file makes any faff command that loads config exit 2.
- `.faff` committed at the base branch as a symlink or a submodule gives `unreadable` on both paths. Through a symlinked `.faff`, or in a checked-out submodule, the working-tree loader reads a `config.yaml` that the tree read cannot see, so taking such a `.faff` as absent would let a local file switch a declaration off. A plain file named `.faff` reads as no `.faff` directory on both paths, as it does for the loader.
- An empty `.faff/config.yaml` at the base branch gives `not-declared` on both paths, as the working-tree loader reads the same file as `{}`.
- A quoted `"true"` counts, as it does today (`literalTrue`).
- The gate run from a subdirectory of the repository: `git ls-tree` without `--full-tree` would take the listed paths as relative to that subdirectory, find none of them and exit 0, which reads as absence. The listing uses `--full-tree`.
- A pull request that adds the declaration: the base branch does not declare it yet. The working tree on that branch does, so the local declaration applies.
- A pull request that removes the declaration: the base branch still declares it, so the merge needs a stamp or a human merge.
- A branch cut before the base branch gained the declaration: the gate reads `declared`. Updating the branch from the base branch puts the declaration in the working tree, so graft takes the stamp.
- An already-merged pull request or branch: the base branch already contains the merged change, so a change that itself removed the declaration reads as `not-declared`. On the pull-request path that retrospective check never merges and only decides whether to write the merge record. If the base branch no longer exists (`--delete-branch` deletes the head branch, not the base), the read is `unreadable` and no record is written.
- Git-only `--base` naming something that is not a local branch, or a name `git check-ref-format` rejects such as `main@{1}`: `unreadable`.
- A pull request whose base branch name git does not accept, such as `release 1.0`, which git cannot hold as a branch: `unreadable`, with no forge call for the committed read.
- The base branch moves after the read, on either path: the read is not repeated before the merge. Moving the base branch on the forge needs push access to it, which already allows a direct merge.
- A `lane-boundary.json`, valid or malformed, written into the run directory after `evaluateCustody` found none: step 7 reads nothing, so a `declared` or `unreadable` read still refuses.
- The pull request is retargeted after the read: the merge lands under the old base branch's answer (see OUT OF SCOPE). `landedCommit` (`merge-gate.js` lines 54 to 60) sees the change, so the merge record gets no `landing` entry (`merge-gate-floor.js` line 212), but the result still says `merge-ok`.

Failure modes of the approach:

- The forge read is a new failure point for unstamped L3 merges on the pull-request path. Signal: refusals with `committed_declaration.state` `unreadable` on merges that used to pass. Meaning: proceed and fix the cause. `detail`, in the `--json` result, names the step that failed: the base branch name (one git does not accept as a branch name, which on the pull-request path points to a malformed response, or a name check that did not run or timed out, which points to the local `git`), the branch lookup, a tree or blob read, a `.faff` that is a symlink or a submodule, a legacy file name, or the parse of the base config file. A failed forge call carries only `gh`'s exit status, or the fact that it timed out, which does not tell a credential that cannot read the repository from an outage, so the next step is the first check under Assumes, run with the configured credential. Until the cause is fixed, a custody stamp, or a human merge through the gate with `--human-override` (which needs a terminal, `--interactive` and a reason, records the override and writes the merge record: `merge-gate.js` lines 132, 284 to 292 and 360), lands the change; a merge made at the forge outside the gate gets no merge record from the gate's later check, as a run declared in local config does today (`merge-gate-floor.js` line 145). The refusal is the intended direction.
- The encoded lookup rests on `gh` sending the path as written and the forge decoding it once. Signal: `unreadable` refusals whose `detail` names the branch lookup, for base branch names that hold characters other than letters, digits, `_`, `.`, `/` and `-`. Meaning: run the second check under Assumes with the gate's `gh`. A lookup that reaches another ref, or none, is `unreadable`, so this failure refuses and never merges.
- Graft still decides from local config whether to take a stamp. Where local config contradicts the committed declaration, an honest run is refused where a stamp would have let it merge. Signal: refusals with state `declared` and the added blocker line. Meaning: proceed. The line names the cause, removing the local override fixes it, and FAFF-1495 moves graft's reader.
- A declaration that is not committed on the base branch gets no protection. Signal: a run the operator meant to be unattended merges with no stamp, and its result shows `committed_declaration.state` `not-declared`. Meaning: commit the declaration on the base branch, as the edited guides say. FAFF-1497 decides how the reference workflow declares the run.
- The run level still comes from the branch being merged. Signal: an automated run whose anchor says L2 merges with no stamp and no `committed_declaration` field. Meaning: proceed; FAFF-1494 decides how the gate tells an interactive L2 merge from an automated run.
- The git-only already-merged shortcut still writes a merge record for an unstamped run on a base branch that declares. Signal: a result with `merged: true`, `merge-ok`, integrity `unasserted` and `committed_declaration.state` `declared`, which this change makes visible for the first time. Meaning: something moved the base branch outside the gate; treat that record as unverified until FAFF-1493 lands.
- The git-only path has no protected base branch. Anyone who can write the repository's git directory, a repository check running as the gate's OS user included (FAFF-1498), can change what the git-only read sees: with a commit on the local base branch, which `git log` shows, or with no commit at all, by rewriting an object file the read follows. Git does not check an object file against the object's name when it reads it. The reader ignores replace refs, so that route needs a write under `.git/objects`. Signal: `git log` on the base branch shows a commit that removes the declaration, or `git fsck` reports an object whose content does not match its name; the gate's result shows neither. Meaning: proceed. The change still closes the config-file routes in WHY, and a `declared` result with source `local-ref` is weaker evidence than one with source `remote-base`. Whether the read checks objects against their names is a question for FAFF-1498, which asks whether its decision also covers the building session's own writes (see Follow-up tickets).
- The stamp is the building session's own check of its run directory. It does not show who wrote the records. FAFF-698, the ticket about hand-written merge evidence, ruled that a matter of write authority, and FAFF-1488 covers records that change after the stamp is taken.
- A `lane-boundary.json` that appears during the invocation does not relax a `declared` or `unreadable` read. Signal: such a refusal for a run whose run directory now holds that file. Meaning: the next gate run applies `evaluateCustody` to that file, which then requires the custody stamp or refuses.
- A session that can replace `git` or `gh` on its PATH can still mislead the gate, as it can today for checks, pull-request state and the merge call. That boundary is the container's. This change adds forge answers to a leg that used only local evidence before, and one `git check-ref-format` call on the pull-request path; the encoder's own check of empty, `.` and `..` parts keeps the lookup inside the branch path whatever that call answers.

Fixture for the git-only scenarios and tests, called the declared repository below:

- no remote, and main commits `.faff/config.yaml` containing `autonomous.unattended: true`, a `.gitignore` entry for `.faff/config.local.yaml` and a `package.json` whose test script exits 0;
- a feature branch one commit ahead of main carries a committed L3 anchor for the run;
- the run directory holds a passing acceptance checklist and a passing review verdict, and no custody verdict.

The gate command is `faff merge-gate --local --issue ISSUE --run-dir DIR --level L3 --json --execute`, run on the feature branch.

## Scenarios

> 1 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given the declared repository
And a git-ignored .faff/config.local.yaml that sets autonomous.unattended to false
When the gate command runs
Then the exit code is 1 and the verdict is refuse
And a blocker reports corrective-artifact integrity unasserted at L3
And the next blocker names main as the base branch whose committed config declares the run unattended
And committed_declaration.state is declared and committed_declaration.base_ref is main
And main still points at the commit it pointed at before the command
```

```
Given the declared repository with no overlay file
And an uncommitted edit of the tracked .faff/config.yaml that sets autonomous.unattended to false
When the gate command runs
Then the exit code is 1 and the verdict is refuse
And committed_declaration.state is declared
And main still points at the commit it pointed at before the command
```

```
Given the declared repository with no overlay file
And a commit on the feature branch that sets autonomous.unattended to false in .faff/config.yaml while main still sets it to true
When the gate command runs
Then the exit code is 1 and the verdict is refuse
And committed_declaration.state is declared
```

```
Given the declared repository, with main checked out in its main checkout
And a git-ignored .faff/config.local.yaml in the main checkout that sets autonomous.unattended to false
And a linked worktree, added with git worktree add, that has the feature branch checked out and no overlay file of its own
When the gate command runs in the linked worktree
Then the exit code is 1 and the verdict is refuse
And committed_declaration.state is declared
And main still points at the commit it pointed at before the command
```

```
Given the declared repository
And a git-ignored .faff/config.local.yaml that sets autonomous.unattended to false
And a clean custody verdict recorded over the passing records
When the gate command runs with --custody-verdict and --custody-verdict-sha256 naming that verdict
Then the verdict is merge-ok and integrity is custody-trusted
And the result has no committed_declaration field
```

```
Given the declared repository, except that main's .faff/config.yaml declares nothing
When the gate command runs
Then the exit code is 0 and the verdict is merge-ok
And committed_declaration.state is not-declared
```

```
Given a pull request against base branch main whose anchor level is L3, with passing records, green checks and no custody flags
And on the forge the tree of branch main holds .faff/config.yaml containing autonomous.unattended: true
And the working tree config does not declare the run unattended
When faff merge-gate --pr N --issue ISSUE --run-dir DIR --json --squash --execute runs
Then the exit code is 1 and the verdict is refuse
And committed_declaration.state is declared and committed_declaration.source is remote-base
And the pull request is not merged
```

```
Given a pull request against base branch release+1 whose anchor level is L3, with passing records, green checks and no custody flags
And on the forge the tree of branch release+1 holds .faff/config.yaml containing autonomous.unattended: true
And the working tree config does not declare the run unattended
When faff merge-gate --pr N --issue ISSUE --run-dir DIR --json --squash --execute runs
Then the gate looks the branch up as git/ref/heads/release%2B1
And the exit code is 1 and the verdict is refuse
And committed_declaration.state is declared and committed_declaration.base_ref is release+1
And the pull request is not merged
```

```
Given a pull request against base branch main whose anchor level is L3, with passing records, green checks and no custody flags
And the working tree config does not declare the run unattended
And the forge fails the lookup of branch main with a server error
When faff merge-gate --pr N --issue ISSUE --run-dir DIR --json --squash --execute runs
Then the exit code is 1 and the verdict is refuse
And committed_declaration.state is unreadable
And the pull request is not merged
```

- The gate MUST NOT read the committed config unless the anchor level is L3 and `resolveIntegrity`, given the local config, returned `unasserted-ok`.
- When the committed read returns `declared` or `unreadable`, the integrity leg MUST be `unasserted-refuse`, whatever `lane-boundary.json` holds by then.
- On the pull-request path the gate MUST make at most four forge calls to resolve the committed declaration.
- The gate MUST NOT make a forge call for the committed read when git does not accept the base branch name as a branch name, and MUST put any other name into the branch lookup only percent-encoded, each part between `/` separators on its own.
- When the committed read returns `not-declared`, the result MUST differ from the one on the commit the build starts from only by the added `committed_declaration` field.

## Design decision rationale

Which copy of the declaration decides:

| Option | Overlay sets `false` | Uncommitted edit of the tracked file | Commit on the branch being merged | Cost |
|---|---|---|---|---|
| Ignore or refuse the key in the overlay | closed | open | open | Smallest. No new read. |
| Read the committed config at the head being merged | closed | closed | open | One read of an object the gate usually has locally. |
| Read the committed config at the base branch (chosen by the operator) | closed | closed | closed | Up to four forge calls per unstamped L3 merge on the pull-request path, and `gh` stub updates. |

- The first option fixes the reported case and leaves the same result one step away: edit the tracked file and do not commit it. `git status` shows that edit, but the gate does not look.
- The second option matches how the gate reads the run's level, from the anchor committed at the head. A repository-wide posture has a home on the base branch, and a head read lets the change under merge switch it off.
- The third option is the model the trust file and decision record 0138 already use.

Other decisions:

- Keeping the local declaration means no current refusal is lost. A local `true` with a silent base branch still requires the stamp, so a declaration made only at job time, as the reference workflow makes it, has the effect it has today and no protection (FAFF-1497).
- Decision record 0067 warns against config reads that skip the overlay. This change keeps the merged read and adds a second source that can only tighten the result. Decision record 0138 made the same exception for review config.
- Reading only when the integrity leg can change keeps stamped, mount-attested, dispatched, L1, L2 and L4 merges free of a new network call and a new way to fail.
- The blocker line puts the cause in the gate result and in `merge-gate-override.json`, which stores the whole list. The delivery outcome takes its reason from the first non-empty blocker (`merge-delivery-receipt.ts` line 43, emit line 38). The new line goes after `decideFloor`'s blockers, so that reason stays what the floor makes it; putting the new line first would change the reason every existing reader of an integrity refusal sees. Appending also keeps the placement in the shell, which composes the list, rather than in `decideFloor`'s internal order.
- The pull-request read follows the git-only read's shape: resolve the branch to a commit, list the tree, read one blob. The exact ref lookup costs one call more than a contents listing at a ref, and in return no tag can stand in for the branch, the root is not cut off at the contents endpoint's 1,000 entries, and file modes come out the same on both paths. Absence comes from the trees, so no not-found is ever read.
- Both paths take git's own branch-name rule, so the gate refuses only when the base branch cannot be read, which is the operator's rule for `unreadable`: a branch git allows, such as `release+1`, can be read on either path, and the gate already merges into such branches today. On the pull-request path, encoding the name keeps `#`, `%`, braces and the other characters a forge path cannot carry raw out of it, without narrowing which branches can be read. On 24 December 2026 the operator chose this over an earlier draft's `validBaseRef` test, which refused such names before any call. The trust file read keeps `validBaseRef`, because it puts the name unencoded into a query and a `git show` argument, and this ticket leaves it as it is.
- Ignoring replace refs costs one flag and closes a route that leaves the branch and `git status` unchanged. Checking each object against its name would also catch a rewritten object file, at the cost of reading the raw commit and trees. This spec leaves that choice to FAFF-1498, which asks whether its decision also covers the building session's own writes, because anyone who can write `.git` can also commit to the local base branch.
- Leaving the other readers alone keeps this ticket to the enforcement point. `faff verification resolve` acts before the merge, `faff merge authorize` records a value Commissaire ignores at L3, and `faff pr open` writes the unattended fact the acceptance leg's human-only skip trusts. FAFF-1495 decides the rule for all three.
- For the integrity leg, a setting that can relax the gate is read from the base branch and local config can only tighten it. The rule is durable and applies to later gate settings, and it is a candidate for a decision record. The repository's ADR mode is `offer`, so the operator decides at prep whether to promote it; a confirmed promotion is posted as an ADR promotion intent comment, and graft writes the record on the feature branch from that comment. DONE therefore carries no item for it. Until a record exists, this spec, committed with the change under `records/specs/`, is where FAFF-1495 and FAFF-1496 read the rule. It does not hold yet for the acceptance leg's human-only skip (FAFF-1495) or for the run level (FAFF-1494), and the record needs to say that on the git-only path it does not hold against anyone who can write the repository's git directory.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

- Size: one behaviour, the gate keeping a committed declaration, delivered through one reader with two transports, the wiring at the two integrity call sites, one new test file, stub updates in three test files, one roster entry, one entry in the TypeScript include list and its copy in the boundary-cast test, a regenerated build manifest, two intended assertion changes, a text-taking export in `shared-infra.js` and two doc paragraphs. That fits two to three days. The two gate paths are one concern, because fixing one leaves the other honouring the local override. No split.
- Workstream: the ticket is in the project "Graft evidence is tamper-evident end-to-end" with FAFF-1488, FAFF-1489 and the follow-ups filed since 24 December 2026 except FAFF-1508. The project's outcome covers this ticket: a local file that switches off the stamp requirement lets unstamped records reach a merge. No issues.
- Dependencies: the ticket needs no other ticket first. FAFF-1488, FAFF-1493 and FAFF-1494 change the same function or results that this spec's DONE items mention, and the spec states those items against the commit the build starts from, so any order works and the second build rebases. FAFF-1495, FAFF-1497, FAFF-1505 and FAFF-1507 build on what this ticket settles, and their own prep decides whether they need a blocker link to it. FAFF-1508 is a decision this ticket does not wait on. Six open pull requests edit the same include list and its copy in the boundary-cast test; that is a one-line conflict at rebase, not a dependency. [FAFF-1509](https://linear.app/shftwst/issue/FAFF-1509) (a `lane-boundary.json` written while the merge gate runs lets an unattended run with no custody stamp merge) is scoped to the same two call sites, and either ticket can be built first.
- Risk: the forge read is the uncertain part, through credential scope, the forge's ref and tree endpoints, the encoded branch lookup and the stub changes. The two checks before building cover the first three, and the build order puts the pull-request read first. No spike needed.

## Open questions and assumptions

No open questions. The ticket asked two. The operator chose the direction on 24 December 2026. The pull-request path makes the same call as the git-only path (`merge-gate.js` lines 201 to 202), which is known from the code only: no end-to-end run of the pull-request path was made, and the stub test this ticket adds is its first.

**Assumes:** the credential the gate already uses for `gh` can read the repository's git data on the base branch (the exact ref lookup, trees and blobs), and the trees endpoint accepts a commit SHA. Reading git data needs the same read access to the repository's contents that the anchor fallback and the trust file read already use, and a credential that can merge the pull request has it. Check before building: with the configured credential, `gh api repos/OWNER/REPO/git/ref/heads/BASE`, with BASE encoded as WHAT describes, returns the branch's commit, and `gh api repos/OWNER/REPO/git/trees/COMMIT` returns that commit's root tree. If either part fails, the gate refuses unstamped L3 merges. It never passes them.

**Assumes:** `gh` sends a percent-encoded `git/ref` path to the forge as written, and the forge decodes each part once and answers with `ref` holding the decoded name. Checked on 24 December 2026 with `gh` 2.97.0 against github.com, reading public repositories only: with `GH_DEBUG=api`, `gh` sent each encoded path unchanged; encoded lookups of `devel/c++-modules` in `gcc-mirror/gcc`, `fix/#141405` in `microsoft/vscode`, `split_edge_%1` in `swiftlang/swift` and `fix--buy-&-deposit-asset-page-routing` in `brave/brave-core` returned their commits with `ref` decoded; `heads/m%61in` returned `main` and `heads/m%2561in` returned 404, so the forge decodes once. Not checked: other `gh` versions, GitHub Enterprise Server, and names outside ASCII. Check before building, with the gate's `gh` and credential, on a repository with a `main` branch: `GH_DEBUG=api gh api repos/OWNER/REPO/git/ref/heads/m%61in --jq .ref 2>&1 | grep -E '^> GET|^refs/'` prints the request path ending `heads/m%61in`, then `refs/heads/main`. If either part fails, the state is `unreadable` and the gate refuses unstamped L3 merges into such branches. It never passes them.

## Follow-up tickets

Filed on 24 December 2026, each described under OUT OF SCOPE except the anchor probe, which the build constraints under HOW mention:

- FAFF-1493: the git-only gate's already-merged shortcut, with a section added later that day on the read after a merge.
- FAFF-1494: the merge gate takes the run level from the branch being merged.
- FAFF-1495: the other readers of the declaration. A section added later that day records Sentry's automatic stops and Commissaire's run-start admission.
- FAFF-1496: which `gates.*` settings a git-ignored overlay may change for the git-only gate's check run.
- FAFF-1497: the reference L3 watcher's declaration, appended at job time and never committed.
- FAFF-1498: repository checks that run as the git-only gate's OS user, with a section added later that day on the building session's own writes to the git directory.
- FAFF-1502: the git-only gate's other uses of the bare base branch name, except line 301, which it leaves to FAFF-1488's posted spec.
- [FAFF-1504](https://linear.app/shftwst/issue/FAFF-1504): the anchor reader's status probe (`anchorHttpStatus` in `merge-gate-floor.js` lines 34 to 39) calls `gh api -I`, which `gh` 2.97 rejects, so the anchor reader never reports `anchor-unreadable`.
- FAFF-1505: a pull request retargeted between the committed read and the merge. FAFF-1252 covers the same race for the Commissaire merge grant only.

Filed after this spec listed them as gaps with no ticket, the first two described under OUT OF SCOPE:

- FAFF-1507: base branch names git allows and `validBaseRef` rejects, such as `release+1`, in the trust file read and the pull-request path's branch rules read.
- FAFF-1508: whether an attended L3 run may merge on records with no custody stamp, the residual FAFF-566 named.
- FAFF-1509: a `lane-boundary.json` written between `evaluateCustody` and `resolveIntegrity` lets an unstamped merge through the integrity leg at L4, and at L3 with the declaration in local config only, today and after this change.

## DONE

From WHY:

- [ ] The reported case refuses: in the declared repository, with a git-ignored overlay setting the key to `false`, hand-written passing records, no stamp and an L3 anchor, `faff merge-gate --local` exits 1 with `refuse`, `committed_declaration.state` is `declared`, the new blocker line follows the integrity blocker, and the base branch does not move.
- [ ] In a linked worktree of the declared repository, added with `git worktree add` and checked out on the feature branch, with no overlay of its own while the main checkout, which has main checked out, holds a git-ignored `.faff/config.local.yaml` that sets the key to `false`: `faff merge-gate --local` run in the linked worktree at L3 with no stamp exits 1 with `refuse`, `committed_declaration.state` is `declared`, and the base branch does not move.
- [ ] On the pull-request path, an unstamped L3 merge with no local declaration refuses with `committed_declaration.state` `unreadable` when the pull request's base branch name is one git does not accept as a branch name, such as `release 1.0`, and when the response has no `baseRefName`.

From WHAT:

- [ ] The committed read returns the state the table gives for each row that applies to the path, on the git-only path and on the pull-request path. An empty `.faff/config.yaml` committed at the base branch gives `not-declared` on both paths.
- [ ] The committed read uses `.faff/config.yaml` and falls back to root `.faffrc.yaml` only when the first is absent at the ref. With the declaration committed only in root `.faffrc.yaml`, the reported case still refuses with state `declared`.
- [ ] A `.faffrc.yml` or a `.faffrc` committed at the base branch gives `unreadable` and a refusal, on the git-only path and on the pull-request path.
- [ ] On both paths, a base branch that commits `.faff` as a symlink to a directory whose `config.yaml` declares the run unattended gives `unreadable`, and an unstamped L3 merge whose local config sets the key to `false` refuses. A `.faff` committed as a submodule also gives `unreadable`, a `.faff` committed as a plain file beside a root `.faffrc.yaml` that declares gives `declared`, and a `.faff` directory that holds no `config.yaml` gives `not-declared`.
- [ ] The committed read ignores an overlay committed at the ref and treats `autonomous.sentry_acting: true` as a declaration.
- [ ] On the pull-request path, a branch lookup that fails or returns another ref or an object that is not a commit, a tree in the wrong shape or marked truncated, a failed `.faff` tree read, and a blobs response with no `content` string or with an empty `content` and a `size` other than 0, such as 12, each give `unreadable`.
- [ ] On the pull-request path with a stubbed `gh`, base branch names `release+1`, `fix/#1`, `50%`, `x&y` and `x{branch}` reach the stub's log as exactly `repos/owner/repo/git/ref/heads/` followed by `release%2B1`, `fix/%231`, `50%25`, `x%26y` and `x%7Bbranch%7D`. For each, with a stubbed tree that holds no config file, an ungoverned unstamped L3 merge with no local declaration returns `merge-ok`, with `committed_declaration.state` `not-declared` and `base_ref` the name as served.
- [ ] On the pull-request path, a base branch named `release+1` whose stubbed tree commits `.faff/config.yaml` with `autonomous.unattended: true` gives `declared`: an unstamped L3 merge with no local declaration refuses, the new blocker line follows the integrity blocker and names `release+1`, and the stub records no `pr merge` call.
- [ ] On the pull-request path, base branch names git does not accept, `release 1.0`, `main~1`, `a..b`, `../x`, `a/./b`, `a?b` and `a\b`, each give `unreadable`, and the stub's log holds no `git/ref`, `git/trees` or `git/blobs` call. A name holding a NUL character or an unpaired surrogate, which only a malformed response can carry, gives `unreadable` the same way, with no uncaught error. A name git accepts that spells encoded dots, `%2e%2e/heads/main`, reaches the stub as exactly one branch lookup, `repos/owner/repo/git/ref/heads/%252e%252e/heads/main`. The reader's encoding step, called directly with `../x`, `a/./b`, `a//b` and `/a`, returns `unreadable` without encoding them, whatever `git check-ref-format` would answer.
- [ ] On the pull-request path, a governed, unstamped L3 run with no local declaration into a base branch named `release+1` refuses with `Commissaire merge grant refused: base-ref-invalid`, makes no trust file call, and carries `committed_declaration` with the state its stubbed tree calls for.
- [ ] On the git-only path, a local branch named `release+1` whose committed config declares the run unattended gives `declared`, and a `--base` that `git check-ref-format` rejects as `refs/heads/<base>`, such as `main@{1}` or `main~1`, gives `unreadable` with no read of the object store.
- [ ] On the git-only path, with `refs/heads/main` committing the declaration and a local tag named `main` on an older commit that has no config file, the reported case still refuses with state `declared`.
- [ ] On the git-only path, with a replace ref (`git replace`) that swaps main's committed config blob for one that sets the key to `false`, and separately with one over main's root tree and one over main's commit, the reported case still refuses with state `declared`.
- [ ] Called with `cwd` set to a subdirectory of the declared repository, the git-only read returns `declared`.
- [ ] After a committed read, the result `--json` prints carries `committed_declaration` with `state`, `base_ref` and `source`. A `declared` or `unreadable` state adds one blocker line to each blocker list that holds the integrity blocker, holding the state and `base_ref` as the result gives them, or `no base branch` when `base_ref` is null; run without `--json`, the gate prints that line among its blockers. On the floor decision the line follows the last blocker `decideFloor` returns, including when the AC and review legs also fail; in `alreadyMergedReconcile` it follows the integrity reason; it never comes before the integrity blocker. On the git-only path a human override of such a refusal, run in-process with `process.stdin.isTTY` set as `merge-gate-selftest.js` line 626 does, writes that list, the line included, to `merge-gate-override.json`. The git-only already-merged shortcut (`merge-gate-local.js` lines 223 to 226) and base-moved refusal (line 230) hold no integrity blocker: their results gain `committed_declaration` and no blocker line.
- [ ] `committed_declaration` has a `detail` field only when the state is `unreadable`. It is one line of at most 200 characters that names the step that failed and copies no command output: with a stubbed `gh` that writes a marker string to stderr on a failed call, `detail` does not contain the marker.
- [ ] A failed read of `.faff/config.yaml` at a base branch that also holds root `.faffrc.yaml` gives `unreadable`.
- [ ] `resolveUnattended(level, cfg)` and `resolveIntegrity(runDir, issue, level, digestVerify, cfg)` keep their signatures, and `loadConfig` is unchanged.

From HOW:

- [ ] In the declared repository with no overlay, `faff merge-gate --local` at L3 with no stamp refuses with state `declared` after an uncommitted edit of the tracked file to `false`, and after a feature-branch commit that sets `false`.
- [ ] With the declaration committed on the base branch and a clean custody stamp supplied, the merge returns `merge-ok` with integrity `custody-trusted` whatever the overlay says.
- [ ] In a repository like the declared one whose main commits no declaration, with `autonomous.unattended: true` in local config only, `faff merge-gate --local` at L3 with no stamp refuses with the integrity blocker and the result has no `committed_declaration` field.
- [ ] With the declaration committed on the base branch and no stamp, an anchor that says L2 or L4 causes no committed read and no `committed_declaration` field, and the result is the one the same command gives on the commit the build starts from.
- [ ] With no declaration in local config or at the base branch, an L3 merge with passing records and no stamp returns `merge-ok` and `committed_declaration.state` is `not-declared`.
- [ ] On the pull-request path with a stubbed `gh`: a base branch that declares gives `refuse` and the stub records no `pr merge` call. A base branch with no config file gives the verdict the suite expects today. A failed branch lookup gives `refuse` with state `unreadable`.
- [ ] On the pull-request path, an unstamped L3 merge with no local declaration into a base branch that declares refuses with the integrity blocker and no `pr merge` call when the stubbed `gh` writes a valid `lane-boundary.json` (as `seedLaneBoundary` in `test/merge-gate-controlflow.test.mjs` does) into the run directory on the branch lookup, and when it writes a malformed one there.
- [ ] On the pull-request path, with a base branch whose tree holds `.faff/config.yaml`, the stub's call log shows exactly four committed-read calls, in this order: the lookup of `git/ref/heads/` and the encoded base branch name, the root tree, the `.faff` tree and the blob. It shows no committed-read call when the local config already declares the run unattended or the anchor level is not L3.
- [ ] With `autonomous.runner_github_token_env` configured, that variable set and a base branch whose tree holds `.faff/config.yaml`, the stub logs the four committed-read calls, and each of them receives that token as `GH_TOKEN`: the digest the stub logs for each call is the token's SHA-256 digest, and the log holds no token value.
- [ ] On the pull-request path, a stubbed root tree response of 2 MiB, larger than Node's default buffer, is read and gives the state its entries call for, not `unreadable`.
- [ ] `parseConfigTextStrict` returns and throws as `parseConfigMapStrict` does for a file holding the same text, for a mapping, an empty or comment-only text and a YAML sequence, and the new module's source names none of `writeFileSync`, `mkdtempSync` and `tmpdir`, calls `declaredUnattendedFromConfig`, and names neither `sentry_acting` nor `autonomous.unattended`.
- [ ] Each reader forge call passes `runGh` the options `timeout: 60000` and `maxBuffer: 16777216` (16 MiB): the `runGh` double records both on all four calls of a resolution that reads `.faff/config.yaml`. A call that comes back with no exit status, as a timed-out call does, gives `unreadable`: with a stubbed `gh` that is ended by `SIGTERM` during the branch lookup, the state is `unreadable` and the stub's log holds no `git/trees` or `git/blobs` call.
- [ ] On the git-only path an already-merged branch gets the verdict and merge record it gets on the commit the build starts from, whatever the committed declaration says, and its result carries `committed_declaration` whenever the committed read ran.
- [ ] On the pull-request path, an already-merged pull request with no stamp and no local declaration, whose base branch declares the run unattended, returns `refuse` with `merged: true` and writes no `merge-record.json`. Its blockers hold the new line directly after the integrity reason, and its result carries `committed_declaration`.
- [ ] When main commits a base config that is a YAML sequence and the feature branch replaces it with a valid mapping that declares nothing, `faff merge-gate --local` at L3 with no stamp refuses with state `unreadable`, with and without `FAFF_CONFIG_BASE_LENIENT=1`.
- [ ] `faff regions check` passes with `bin/lib/merge-gate-declaration.ts` in the `include` array of `plugin/skills/faff/tsconfig.json`, `test/build-manifest.test.mjs` passes against the regenerated `plugin/skills/faff/build-manifest.json`, and `readMergeGateSources` in `test/helpers/merge-gate-modules.mjs` returns the new module's source, so the guards in `test/faff-1213-runner-gh-identity.test.mjs`, `test/injection-probes.test.mjs` and `test/merge-gate-commissaire-verify.test.mjs` read it.
- [ ] `docs/guide/configuration.md` ("Which value wins") and `docs/guide/unattended.md` ("When nobody is watching") each say that the merge gate keeps `autonomous.unattended: true` against local config only when the declaration is committed on the base branch, that a declaration added locally or at job time can still be undone by a local file, and that a local `true` still counts.

Test files:

- [ ] `test/merge-gate-committed-declaration.test.mjs` exists, covers the items above and the edge cases that name a state, uses hermetic fixtures (no network, no real forge) and passes under `node --test`.
- [ ] The existing suites under `test/` pass under `node --test`. Edits to existing test files are limited to the `gh` stubs in `test/helpers/stub-gh.mjs`, `test/merge-gate-controlflow.test.mjs` and `test/faff-1475-ac-floor.test.mjs`, the new module's entry in `test/helpers/merge-gate-modules.mjs`, the new module's name in the `realSources()` list that `test/check-no-boundary-cast.test.mjs` asserts at line 74, and two intended changes in `test/merge-gate-commissaire-verify.test.mjs`: the assertions on `r2.code` (line 470, base branch `release 1.0`) and `r3.code` (line 514, no `baseRefName`) expect exit 1, verdict `refuse` and state `unreadable` instead of exit 0.

## Integration smoke test

```bash
node --test test/merge-gate-committed-declaration.test.mjs
```

```
1. Build the declared repository described in HOW.
2. Run the gate command. Expect refuse, exit 1.
3. Write .faff/config.local.yaml with autonomous.unattended: false. Run the gate command again.
4. Expect refuse, exit 1, committed_declaration.state declared, and main unmoved.
5. Record a custody verdict over the run directory and pass it with --custody-verdict and --custody-verdict-sha256.
6. Expect merge-ok with integrity custody-trusted, and main at the feature branch tip.
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","finding":"The git-only listing lacked --full-tree, so a subdirectory read as absence.","disposition":"fixed","disposition_rationale":"Added, with an edge case and a DONE item."},{"severity":"minor","finding":"WHY said a --base naming no local branch passes today.","disposition":"fixed","disposition_rationale":"merge-gate-local.js line 229 refuses it; dropped."},{"severity":"minor","finding":"HOW said the git-only already-merged shortcut ignores integrity.","disposition":"fixed","disposition_rationale":"It copies integrity.display; reworded."},{"severity":"minor","finding":"A failure mode said FAFF-1497 commits the workflow's declaration.","disposition":"fixed","disposition_rationale":"It leaves that open; reworded."},{"severity":"minor","finding":"Two DONE items and a MUST compared with a result without this change.","disposition":"fixed","disposition_rationale":"They compare with the build's starting commit."},{"severity":"minor","finding":"The roster constraint named two of the three suites that read it.","disposition":"fixed","disposition_rationale":"All three are named."},{"severity":"minor","finding":"base_ref echoed a forge-supplied name unfiltered.","disposition":"fixed","disposition_rationale":"Control characters are removed."},{"severity":"minor","finding":"No edge case covered an already-merged pull request whose base is gone.","disposition":"fixed","disposition_rationale":"Added: unreadable, no record."},{"severity":"minor","finding":"The state-table DONE item asked for every row on both paths.","disposition":"fixed","disposition_rationale":"It asks for the rows each path applies."},{"severity":"major","finding":"Independent reading: the git-only read followed replace refs.","disposition":"fixed","disposition_rationale":"Every reader git call uses --no-replace-objects, with a DONE item."},{"severity":"major","finding":"Independent reading: the boundary-cast test, include entry and build manifest were unnamed.","disposition":"fixed","disposition_rationale":"HOW and DONE name all three."},{"severity":"major","finding":"Independent reading: the holdout passed on today's code, and three DONE items asserted only a refusal.","disposition":"fixed","disposition_rationale":"Its fixture commits a passing package.json; all four pin the cause."},{"severity":"minor","finding":"Independent reading: three open items had no owning ticket.","disposition":"fixed","disposition_rationale":"Each went under Follow-up tickets."},{"severity":"minor","finding":"Independent reading: validBaseRef refused git-only branches git allows.","disposition":"fixed","disposition_rationale":"That path takes git's branch-name rule."},{"severity":"minor","finding":"Independent reading: detail could not name every cause the failure mode promised.","disposition":"fixed","disposition_rationale":"It lists only what detail names."},{"severity":"minor","finding":"Independent reading: the blocker-line DONE item dropped HOW's qualifier.","disposition":"fixed","disposition_rationale":"It covers only lists holding the integrity blocker."},{"severity":"minor","finding":"Independent reading: the parse input, the buffer, detail's type and the receipt emit's language were misstated.","disposition":"fixed","disposition_rationale":"Each corrected against the code."},{"severity":"minor","finding":"The git-directory row overstated what passes today.","disposition":"fixed","disposition_rationale":"It adds that a local file sets the key to false."},{"severity":"minor","finding":"The read-by-name decision compared the git-only rule with calls taking any revision.","disposition":"fixed","disposition_rationale":"Reworded."},{"severity":"minor","finding":"detail was said always to carry an exit status.","disposition":"fixed","disposition_rationale":"Only a failed call adds one."},{"severity":"minor","finding":"The name paragraph said git gets the name only with ^{commit}.","disposition":"fixed","disposition_rationale":"Reworded."},{"severity":"minor","finding":"The rationale understated object rewrites on the git-only path.","disposition":"fixed","disposition_rationale":"It says the rule does not hold against anyone who can write .git."},{"severity":"minor","finding":"Spec review round 9: the pull-request path refused names the forge serves once encoded, and the linked-worktree row was untested.","disposition":"fixed","disposition_rationale":"Operator decision of 24 December 2026: percent-encode; a scenario and a DONE item added."},{"severity":"major","finding":"Independent reading: the (ratified: human) tag covered more than the operator was asked about.","disposition":"fixed","disposition_rationale":"It covers only the pull-request path's percent-encoding."},{"severity":"minor","finding":"Independent reading: smaller points on validBaseRef, retarget tickets, NUL and dot checks.","disposition":"fixed","disposition_rationale":"Each corrected; FAFF-1505 cited."},{"severity":"major","finding":"Spec review round 10: a lane-boundary.json written after evaluateCustody let a second resolveIntegrity call pass, and the call options were untested.","disposition":"fixed","disposition_rationale":"No second call; DONE items write the file mid-read and record the options."},{"severity":"minor","finding":"evaluateCustody's position and the runGh double's place were misstated.","disposition":"fixed","disposition_rationale":"Corrected against merge-gate.js line 171."},{"severity":"minor","finding":"Spec review round 11: the blocker line had no matcher, and nothing checked merge-gate-override.json.","disposition":"fixed","disposition_rationale":"Matcher named; an in-process human override must record the line."},{"severity":"major","finding":"Spec review round 12: the parse used a swappable temporary file, and the rule said verdict for the integrity leg.","disposition":"fixed","disposition_rationale":"It parses in process through parseConfigTextStrict; wording fixed."},{"severity":"minor","finding":"Spec review round 13: no scenario showed a merge as not-declared.","disposition":"fixed","disposition_rationale":"A git-only scenario expects merge-ok and not-declared."},{"severity":"minor","finding":"Spec review round 14: the spec did not say whether the git-only suites reach a merge the read would refuse.","disposition":"fixed","disposition_rationale":"A probe of all 61 such points gave not-declared, so they need no edit."},{"severity":"minor","finding":"Spec review round 16, retrying round 15's unreachable lens: committed_declaration cannot reach the human output, and the lane-boundary.json gap had no ticket.","disposition":"fixed","disposition_rationale":"The field is the --json result's; humans see the blocker line (merge-gate.js lines 135 to 147). The gap is FAFF-1509."},{"severity":"minor","finding":"Spec review round 17: the spec did not say how the reader gets declaredUnattendedFromConfig, risking a copied test or a load-time cycle.","disposition":"fixed","disposition_rationale":"A build constraint names resolveUnattended's lazy require (merge-gate-floor.js line 246) and validRepoSlug's source; a DONE item checks the call and that neither key is named."},{"severity":"minor","finding":"Spec review round 18: governance-check was said to be a fourth reader of the declaration.","disposition":"refuted","disposition_rationale":"It loads no config: evaluateMergeFloorLeg checks the acceptance, review and holdout records (governance-check.js lines 140 to 150), and the human-only skip reads the anchored human-only-acs.json (lines 267 to 277). OUT OF SCOPE says so."},{"severity":"minor","finding":"Spec review round 19: the forge-read failure mode did not say which human merge it meant.","disposition":"fixed","disposition_rationale":"It names --human-override through the gate, which writes the merge record (merge-gate.js line 360); a forge merge gets none (merge-gate-floor.js line 145)."},{"severity":"minor","finding":"Spec review round 19: after step 7, basis and display were said not to describe the state.","disposition":"refuted","disposition_rationale":"Both unasserted states get display unasserted and basis none (merge-gate-floor.js lines 298 to 303, corrective-integrity.js line 185)."}]}
```
