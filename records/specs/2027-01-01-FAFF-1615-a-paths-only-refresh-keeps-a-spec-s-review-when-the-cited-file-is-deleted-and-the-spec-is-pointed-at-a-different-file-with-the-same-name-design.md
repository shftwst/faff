# Spec: a paths-only refresh keeps a spec's review only when git recorded the move

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1615.

For the builder of `FAFF-1615` and its human reviewers. Artifact: a change to the paths-only carry classifier (`classifyRefresh`) and the `faff spec-review carry-check` verb, with tests.

## 1. Why

**The mechanism.** When a refreshed spec differs from its approved text only in paths, `classifyRefresh` keeps the approval if each changed path is a move. Today it calls a change a move when the old path is gone and the new path exists. This change adds one more condition: git must hold a rename record from the old path to the new one, made no earlier than the day before the spec's stamp date. The verb's I/O shell asks git for that record. The classifier stays pure and receives the answer through an injected function.

**Problem.** `classifyRefresh` in `plugin/skills/faff/bin/lib/spec-refresh-carry.js` sets `verified: !pathExists(mv.before) && pathExists(mv.after)` (line 307), and the normaliser compares path tokens by their last segment. If `src/a/index.js` is deleted and the spec is pointed at an unrelated `src/b/index.js`, the check exits 0 with `reason: paths-only`. The approval carries and no review lens sees the new file.

**Reproduced on origin/main at `f151d6f7`** (1 January 2027) with a focused test that runs the real CLI in a temporary git repository:

| Case | `carry-check` result | `git diff --name-status -M base HEAD` |
|---|---|---|
| `src/a/` deleted, spec re-pointed to the existing `src/b/index.js` | exit 0, `paths-only`, `{before: "src/a/index.js", after: "src/b/index.js", verified: true}` | `D src/a/index.js` |
| `git mv src/a src/c`, spec re-pointed to `src/c/index.js` | exit 0, `paths-only` | `R100 src/a/index.js src/c/index.js` |

Git tells the two cases apart and the classifier does not.

**Design principles**

- **Keep the shipped carry.** A real directory move committed after approval still carries the review. The operator declined dropping the feature.
- **Fail safe to re-review.** Missing evidence never carries. A shallow clone, a root outside git, a git failure or an uncommitted move all mean "run the review gate", which is what a non-carry does today.
- **The classifier stays pure.** All git calls live in the verb's I/O shell in `spec-review.js`, beside the existing existence check.
- **A caller that has not been updated fails loudly.** A caller that still passes the old `pathExists` function gets an error. It never gets a carry without rename evidence.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/spec-refresh-carry.js` | JavaScript (legacy module) | `classifyRefresh`, the pure classifier; `path_moves` built at lines 305 to 309 |
| `plugin/skills/faff/bin/lib/spec-review.js` | JavaScript (legacy module) | `makePathExists(root)` (line 77) and `cmdCarryCheck` (line 90), the verb's I/O shell |
| `plugin/skills/faff-prep/SKILL.md` line 404 | Skill prose | Path 1 stale-refresh calls `carry-check` and logs its JSON |
| `test/spec-refresh-carry.test.mjs`, `test/spec-review-carry-check.test.mjs` | Node tests | Existing coverage of the classifier and the verb |
| `records/specs/2026-10-26-FAFF-1271-...-design.md` | Design record | The shipped design; its failure-modes section names this case and proposes rename evidence |
| Draft pull request 1726 (`FAFF-1575`, not merged) | TypeScript | Adds a second caller in `prep-attach.ts` stage: `classifyRefresh(seenText, text, makePathExists(a.root))` |

**Scope.** The move check inside the paths-only carry, and every caller of `classifyRefresh`. Nothing else in the normaliser changes.

## 2. Out of scope

- **The rest of the normaliser** (line references, the stamp, `build-tier:`, the fixed refresh note). The ticket excludes it. Lives in `normaliseSpec` in `spec-refresh-carry.js`.
- **Basename renames.** They stay a content change, as shipped. A later ticket would widen `replacePathsAndColonRefs` in `spec-refresh-carry.js`.
- **Recording the commit a spec was approved at.** No spec record holds one today, and this design does not need it (section 6). A future ticket would add it to the prep marker in `prep-attach.ts`.
- **Content drift in a moved file.** A file moved and later edited still carries, as today. Whether a spec's cited code changed is the staleness check in faff-tidy, not this classifier.
- **Skill prose.** `plugin/skills/faff-prep/SKILL.md` already logs the verb's JSON and lists `path_moves` in the evidence comment. The new fields reach the log with no prose change.
- **The `FAFF-1575` restage logic** beyond its one call to `classifyRefresh`. Lives in `prep-attach.ts`.

## 3. What

**Vocabulary**

| Term | Meaning |
|---|---|
| path move | A changed path token pair `{before, after}` as `classifyRefresh` already extracts it |
| rename record | A line in `git log --name-status -M` output of the form `R<score>\t<old>\t<new>` |
| file move | A path move whose `after` is a regular file under the root |
| directory move | A path move whose `after` is a directory under the root |
| move check | The object the classifier receives in place of today's `pathExists` function |

**Types**

```
RECORD MoveCheck:                        # built by the I/O shell, injected into classifyRefresh
  pathExists: (token: String) -> Boolean # unchanged from today's makePathExists
  renameEvidence: (before: String, after: String, since: Date) -> RenameEvidence

RECORD RenameEvidence:
  found: Boolean
  commit: String | null        # full 40-hex commit id of the commit holding the rename record; null when not found
  similarity: Integer | null   # the record's score, 0 to 100; null when not found
  missing: ENUM MissingReason | null   # null when found

ENUM MissingReason:
  no-rename-record      # full history searched, no matching record
  rename-before-spec    # a matching record exists, but its commit is older than `since`
  files-removed         # directory move: a file left the old directory after `since` with no matching rename
  files-added           # directory move: the new directory held a file, by the last move commit, that did not come from the old one
  history-shallow       # no matching record, and the repository is a shallow clone
  history-unavailable   # root is not in a git work tree, git is absent, or a git call failed or timed out

RECORD PathMove:               # one entry of CarryResult.path_moves (extended)
  before: String               # unchanged
  after: String                # unchanged
  verified: Boolean            # unchanged meaning: true only when this move may carry
  rename_commit: String | null # RenameEvidence.commit when verified; otherwise null
  unverified_because: ENUM | null   # null when verified; otherwise one of:
                                    #   old-path-exists, new-path-missing, no-spec-date,
                                    #   or a MissingReason value
```

**The bound date.** `since` is the first `YYYY-MM-DD` date on the before text's `> Spec:` stamp line, minus one day. The day of slack covers a stamp written in a time zone ahead of UTC. A before text with no stamp line, or a stamp line with no date, gives `no-spec-date` for every path move, and git is not called.

**Trust in the before text.** The stamp date adds no trust the check did not already place in the before text. The before text is the untouched original that prep preserves (`plugin/skills/faff-prep/SKILL.md`, Path 1 "Refresh files"), and `faff prep attach` writes its stamp. The same text supplies the `spec-review:` approval line the carry keeps. Anyone able to backdate its stamp could write the approval line itself, so a forged before text is outside what this check can detect, today and after this change.

`CarryResult`'s other fields, the `reason` vocabulary and the exit codes (0 carry, 1 no carry, 2 usage or read error) are unchanged. An unverified move still gives the existing reason `path-move-unverified` (`spec-refresh-carry.js` line 312).

**Interfaces**

- `classifyRefresh(beforeText, afterText, moveCheck)`. The third argument must be an object with `pathExists` and `renameEvidence` functions. Anything else throws a `TypeError` before any comparison.
- `makeMoveCheck(root) -> MoveCheck`, exported from `spec-review.js`. `makePathExists(root)` stays exported, unchanged, and supplies `pathExists`.
- `faff spec-review carry-check --before F --after F [--root DIR]`. Same flags. `cmdCarryCheck` passes `makeMoveCheck(root)`.

## 4. How

### Classifier

`classifyRefresh` decides each path move from existence first, then rename evidence, and asks git only about moves that passed the existence checks.

```
PROCEDURE verify_move(mv, moveCheck, since):       # since: the bound date, or null
  1. IF moveCheck.pathExists(mv.before): RETURN unverified("old-path-exists")
  2. IF NOT moveCheck.pathExists(mv.after): RETURN unverified("new-path-missing")
  3. IF since is null: RETURN unverified("no-spec-date")
  4. ev := moveCheck.renameEvidence(mv.before, mv.after, since)
  5. IF ev.found: RETURN { verified: true, rename_commit: ev.commit, unverified_because: null }
  6. RETURN unverified(ev.missing)
```

Every earlier return (`no-prior-approval`, `approval-line-changed`, `confidence-changed`, `content-changed`) still happens before any move check, so those refreshes never call git. A refresh with no path change never calls git either, so it still carries in a directory outside git.

### Rename evidence (I/O shell)

`renameEvidence` looks for a rename record in the history reachable from the root's `HEAD`. It needs no base commit.

```
PROCEDURE rename_evidence(root, before, after, since):
  1. b := before without a trailing "/"; a := after without a trailing "/"
  2. IF the root is not inside a git work tree, OR it is not the work tree's top level
     (git rev-parse --show-prefix prints anything): RETURN missing("history-unavailable")
  3. Each commit in the log output carries its full id and its committer time (%ct), read as a UTC day.
     "Recent" means committer date on or after `since`.
  4. IF a is a directory on disk:                       # directory move, one hop
       out := git log -M --name-status --format=<commit marker> -- b a
       removals := every record in a recent commit whose old path starts with b + "/"
                   (rename records and deletion records)
       IF removals is empty:
         IF any rename record from inside b to the matching path inside a exists: RETURN missing("rename-before-spec")
         GO TO step 5
       IF NOT every removal is a rename record whose new path == a + "/" + (old without the prefix b + "/"):
         RETURN missing("files-removed")
       m := the newest commit holding one of those renames
       tree := git ls-tree -r --name-only m -- a     # the new directory's files as m left it
       IF any path in tree is not the new path of one of those renames:
         RETURN missing("files-added")               # the new directory held other files at the move
       RETURN found(m, lowest score among those renames)
     ELSE:                                              # file move, any number of hops
       out := git log --follow -M --name-status --format=<commit marker> -- a
       current := a
       FOR each rename record (score, old, new) under commit c, newest first:
         IF new == current:
           IF old == b:
             IF c is recent: RETURN found(c, score)
             RETURN missing("rename-before-spec")
           current := old
  5. IF git rev-parse --is-shallow-repository prints "true": RETURN missing("history-shallow")
  6. RETURN missing("no-rename-record")
  ON a git exit other than 0, a spawn error or a timeout at any step: RETURN missing("history-unavailable")
```

- The `found(c, score)` for a multi-hop file move is the commit of the hop that left `b`. Only that hop is checked against `since`; later hops are moves of the same file.
- The committer date is used, not the author date, because a rebase or a merge that brings a move onto the branch gives it a new committer date. An old move merged by a merge commit keeps its old date, so it re-reviews: the safe direction.
- For a directory, every file that left the old directory since `since` must have moved to the matching path in the new one, and the new directory must hold nothing else by the last move commit. A move that dropped a file, or that landed in a directory already holding other files, re-reviews.
- A file added under the new directory after the last move commit carries, as an edit to a moved file does. Both are content drift, which the out-of-scope list leaves to faff-tidy's staleness check.

**How git is run.**

- `spawnSync("git", [...])` with an argument array, `cwd` set to the root, a 15-second timeout and a bounded output buffer. This is the pattern `gitRun` in `merge-gate-floor.js` uses.
- The global options `--no-optional-locks`, `--no-replace-objects` and `--literal-pathspecs` go before the subcommand, and `--` goes before the paths. Path tokens come from spec text, so `--literal-pathspecs` stops a token being read as pathspec magic or a glob.
- `-M` is passed explicitly, so a user's `diff.renames=false` config cannot switch detection off. Git's default similarity threshold (50 per cent) is kept.
- `makeMoveCheck(root)` caches the answers of the work-tree check (step 2) and the shallow check (step 5), so each runs at most once per `makeMoveCheck`. The `git log` runs once for each path move that reaches step 4 of `verify_move`, plus one `git ls-tree` for a directory move that gets that far.

**Anti-pattern:** comparing the deleted file's last content with the new file's content. Why: an unrelated file with identical content, such as an empty `index.js` or a licence file, would pass as a move. A rename record is stronger because git reports one only when the new path appears in the same change that removes the old path.

**Anti-pattern:** treating a missing `renameEvidence` as found, or defaulting it. Why: a caller written for the old signature would then carry with no evidence. That is the exact gap this ticket closes.

### Callers

- `cmdCarryCheck` in `spec-review.js` builds `makeMoveCheck(root)` in place of `makePathExists(root)`.
- Every other caller of `classifyRefresh` on the build's base branch passes `makeMoveCheck(root)`. On main at `27bde803` (after pull request 1725 merged) there is no other caller. Draft pull request 1726, not yet merged, adds one in `prep-attach.ts`, and whichever of the two changes merges second updates that line. If this change merges first, the restage in 1726 throws a `TypeError` on a paths-only refresh, so its paths-only test fails until the call is updated.
- The header comments that say "No git" (`spec-review.js` lines 9 and 76, and the `spec-refresh-carry.js` header) are corrected to say where git is called.
- The `carry-check` row in `docs/guide/cli.md` (line 581) says "Detect a missing or changed record after a rewrite", which does not describe the verb. It becomes: "Decide whether a refreshed spec keeps its review: only paths changed, and git recorded each move."

### Edge cases

| Case | Result |
|---|---|
| Old path deleted, spec re-pointed to an unrelated file with the same name | `git log --follow` on the new path holds no rename from the old path: `no-rename-record`, exit 1 |
| File renamed before the spec was written, a new file later created at the old path, cited, then deleted | The only rename record is older than `since`: `rename-before-spec`, exit 1 |
| Directory re-pointed after one file was moved into the new directory and the rest of the old directory was deleted | The deletions are removals without a matching rename: `files-removed`, exit 1 |
| Directory moved into a directory that already held other files, or moved together with a new file in the same commit | A record under the new directory that is not one of the renames: `files-added`, exit 1 |
| Before text has no stamp line | `no-spec-date` for every path move; git is not called |
| Move plus a small edit in one commit (similarity 50 or more) | A rename record exists: carries |
| Move plus a rewrite in one commit (similarity below 50) | Git sees a delete and an add: `no-rename-record`, exit 1 |
| File moved in two commits (`a` to `c`, then `c` to `d`), spec refreshed from `a` to `d` | `--follow` walks both hops: carries |
| Directory moved in two hops (`b` to `c`, then `c` to `a`) | One hop only for directories. If the first hop is on or after `since`, its renames out of `b` do not land in `a`: `files-removed`. If it is older, only the old `b` to `c` record exists and no record reaches `a`: `no-rename-record`. Exit 1 either way |
| Move made on a branch and brought in by a merge commit or a squash commit | The rename record is in the history reachable from `HEAD`: carries |
| Shallow clone whose history stops before the move | `history-shallow`, exit 1 |
| Shallow clone whose history includes the move | Carries: the record is evidence wherever it is found |
| `--root` not in a git work tree, or git not installed | `history-unavailable` for each move that reaches step 4 of `verify_move`; a refresh with no path change still carries |
| `--root` is a subdirectory of a work tree | `history-unavailable`: git prints paths from the top level, so a comparison from a subdirectory could not match |
| Move made in the work tree but not committed | `no-rename-record`, exit 1 |
| Git-only mode (no tracker) | Unchanged. Git-only mode means no tracker, not no git; the repository and its history are present |
| A path token that starts with `-` or contains `*` | `--` and `--literal-pathspecs` make git read it as a literal path |

### Failure modes

- **The failure:** the bound date is a day, not a commit, so a rename record made in the day before the spec's stamp, or on the same day before the spec was written, still counts. **How you'd know:** `rename_commit` in the logged JSON has a committer date earlier than the spec's staging time. **What it means:** the window is one to two days and needs a rename, a re-creation at the old path and a citation of the new file inside it. Proceed. A commit-exact bound needs a recorded approval commit, which is the out-of-scope item above.
- **The failure:** rename detection is too strict for real refactors, so moves that used to carry now re-review. **How you'd know:** after release, refreshes in the prep logs show `unverified_because: no-rename-record` on moves a person recognises as real. **What it means:** the fallback is a full review round, not a wrong carry. Narrow by tuning the similarity threshold only if it happens often.

## 5. Scenarios

```
Given a git repository where src/a/index.js and an unrelated src/b/index.js were committed, and a later commit deletes src/a
And an approved spec citing src/a/index.js, refreshed to cite src/b/index.js with no other change
When faff spec-review carry-check runs on the two texts with --root set to the repository
Then it exits 1 with reason path-move-unverified
And the path_moves entry for src/a/index.js to src/b/index.js has verified false and unverified_because no-rename-record
```

```
Given a git repository where a committed directory docs/design was moved to docs/archive/design with git mv and committed
And an approved spec citing the directory docs/design/, refreshed to cite docs/archive/design/ with the fixed refresh note
When faff spec-review carry-check runs with --root set to the repository
Then it exits 0 with reason paths-only
And the path_moves entry has verified true and rename_commit equal to the move commit's full id
```

```
Given a git repository where src/a/index.js was moved to src/c/index.js in one commit and to src/d/index.js in a later commit
And an approved spec citing src/a/index.js, refreshed to cite src/d/index.js
When faff spec-review carry-check runs with --root set to the repository
Then it exits 0 with reason paths-only
```

```
Given a repository whose one commit moved src/a/index.js to src/e/index.js and replaced its content entirely
And an approved spec citing src/a/index.js, refreshed to cite src/e/index.js
When faff spec-review carry-check runs with --root set to the repository
Then it exits 1 with reason path-move-unverified and unverified_because no-rename-record
```

```
Given a git repository where a committed docs/design holding x.md and y.md was changed in one commit dated after the spec's stamp: x.md moved to docs/archive/design/x.md and y.md deleted
And an approved spec citing docs/design/, refreshed to cite docs/archive/design/ only
When faff spec-review carry-check runs with --root set to the repository
Then it exits 1 and the entry has unverified_because files-removed
```

```
Given a git repository where docs/archive/design/other.md was committed, and a later commit moved docs/design/x.md to docs/archive/design/x.md
And an approved spec citing docs/design/, refreshed to cite docs/archive/design/ only
When faff spec-review carry-check runs with --root set to the repository
Then it exits 1 and the entry has unverified_because files-added
```

```
Given a git repository where docs/archive/design/tmp.md was committed and then deleted, and a later commit moved docs/design/x.md to docs/archive/design/x.md
And an approved spec citing docs/design/, refreshed to cite docs/archive/design/ only
When faff spec-review carry-check runs with --root set to the repository
Then it exits 0 with reason paths-only
And the path_moves entry has verified true, because tmp.md is not in the new directory's tree at the move commit
```

```
Given a git repository where src/a/index.js was moved to src/b/index.js in a commit dated before the spec's stamp date minus one day, and a new src/a/index.js was committed later and then deleted
And an approved spec citing src/a/index.js, refreshed to cite src/b/index.js only
When faff spec-review carry-check runs with --root set to the repository
Then it exits 1 and the entry has unverified_because rename-before-spec
```

```
Given a depth-1 clone of a repository whose move of docs/design to docs/archive is older than the clone's one commit
And a refresh that changes docs/design/x.md to docs/archive/x.md only
When faff spec-review carry-check runs with --root set to the clone
Then it exits 1 and the entry has unverified_because history-shallow
```

```
Given a directory that is not a git work tree, holding docs/archive/x.md but not docs/design/x.md
When faff spec-review carry-check runs on a refresh that changes docs/design/x.md to docs/archive/x.md only
Then it exits 1 and the entry has unverified_because history-unavailable
And a refresh of the same spec that adds only the fixed refresh note exits 0 in the same directory
```

## 6. Design decision rationale

**What counts as evidence of a move?**

| Option | For | Against |
|---|---|---|
| Existence only (shipped) | No git | The reported gap; the operator declined dropping the carry, not the gap fix |
| Content comparison: the deleted file's last content against the new file | Exact | Needs git anyway, because the deleted content exists only in history. Any edit during the move fails it. An unrelated identical file passes it |
| A digest of each cited file recorded at approval | Works without history | No approval records one today, so every existing approved spec would lose its carry. It also adds a new field to the prep marker, which pull request 1726 is rewriting |
| Git's rename record | Git reports a rename only when the new path appears in the change that removes the old one. Tolerates small edits. Measured at about 0.15 seconds a lookup on this repository (1,810 commits) | Needs history: a shallow clone or a root outside git cannot carry moves |

**Chosen:** git's rename record. It catches the reported case, keeps the real directory move (the `docs/specs` to `records/specs` move in this repository's history shows as `R100` records), and every gap it has fails towards a review round.

**Where is the evidence computed?**

- The `FAFF-1271` design record said a follow-up would give the verb a rename-evidence input that prep computes outside it, so the verb stays free of git.
- That would put a git command and a file handoff in skill prose, and pull request 1726's in-process caller would need the same git code anyway.

**Chosen:** in the verb's I/O shell (`makeMoveCheck` in `spec-review.js`), injected into the pure classifier. One deterministic command does the whole check, and no skill prose changes. The purity the `FAFF-1271` design protected is the classifier's, and it is kept.

**Which history is searched?**

- A diff from a base commit (`git diff -M base HEAD`) needs the commit the spec was approved at, and no record holds one. The stamp carries a date, and mapping a date to a commit is unreliable after rebases.
- A base diff also collapses a move followed by a large edit into a delete and an add.

**Chosen:** the history reachable from `HEAD`, path-limited to the move, with `--follow` for files so multi-hop moves across several merges carry. Directories get one hop, because `--follow` takes a single file.

**What does a directory move need?**

- One rename record from inside the old directory is enough to catch the reported gap, but a committer could move one placeholder file and delete the rest, and the review would then cover a directory it never saw.
- Listing the old directory's tree at its last commit needs two more git calls and is fragile across merges.
- The log the check already runs lists every deletion and rename out of the old directory.

- The reverse case, a move into a directory that already held other files, also lets the review cover files it never saw.

**Chosen:** every record that removes a file from the old directory in a commit on or after the bound date is a rename to the same relative path in the new directory, there is at least one, and by the last such commit the new directory holds nothing that did not arrive by those renames. It uses the same single `git log` call, plus one `git ls-tree` of the new directory at the last move commit.

**How is the search bounded in time?**

- Without a bound, a rename made long before the approval can verify a refresh that is not a post-approval move.
- A commit-exact bound needs the approval commit, which no record holds.
- The before text's stamp line already carries the date the spec was written, and the classifier already reads the before text.

**Chosen:** the rename's commit must have a committer date on or after the stamp date minus one day. A before text with no stamp date does not carry a path move.

**How does an old caller fail?**

- An optional fourth argument would let a caller written for the old signature carry with no evidence, or silently never carry.

**Chosen:** the third argument becomes a `MoveCheck` object and anything else throws a `TypeError`, so a stale caller fails its own tests.

**Does this ticket wait for pull request 1726?**

**Chosen:** no. The design stands on main. The two changes meet at one line in `prep-attach.ts`, and whichever merges second changes that line from `makePathExists(a.root)` to `makeMoveCheck(a.root)`. The `TypeError` makes a missed update fail loudly rather than carry without evidence.

**New module or existing module?**

**Chosen:** add `makeMoveCheck` to `spec-review.js` beside `makePathExists`. Both modules are legacy JavaScript (`legacy-js-modules.json`). The change is a small edit to each, and `spec-review.js` is already this verb's I/O shell.

## 7. Open questions and assumptions

No open question blocks the build.

**For the operator:** running git inside the verb reverses the note in the `FAFF-1271` design record that the verb stays free of git and that prep computes rename evidence outside it. Section 6 gives the reasons for the choice. If you prefer the original note, the change is to move `makeMoveCheck`'s git calls into a separate command whose output `carry-check` reads; the classifier design is the same either way.

## 8. Done

### From why

- [ ] A refresh that deletes a cited file and re-points the spec at an unrelated file with the same name exits 1 with `path-move-unverified`
- [ ] A directory move committed with `git mv` after approval still exits 0 with `paths-only`

### From what

- [ ] Each `path_moves` entry carries `rename_commit` (full commit id or null) and `unverified_because` (null or one of `old-path-exists`, `new-path-missing`, `no-spec-date`, `no-rename-record`, `rename-before-spec`, `files-removed`, `files-added`, `history-shallow`, `history-unavailable`), with `rename_commit` non-null exactly when `verified` is true
- [ ] `since` is the first date on the before text's `> Spec:` line minus one day; with no such date every path move reports `no-spec-date` and no git command runs
- [ ] `classifyRefresh` throws a `TypeError` when its third argument is not an object with `pathExists` and `renameEvidence` functions
- [ ] `makeMoveCheck` is exported from `spec-review.js` and `makePathExists` stays exported
- [ ] `carry-check` keeps its flags, its `reason` values and its exit codes

### From how

- [ ] `renameEvidence` is called only for moves whose old path is absent and whose new path exists; a refresh with no path change runs no git command
- [ ] A file move found through several rename hops carries when the hop that left the old path is on or after `since`; an older hop reports `rename-before-spec`
- [ ] A directory move carries only when every removal from the old directory on or after `since` is a rename to the matching path in the new directory, and the new directory's tree at the last move commit holds only those renamed files; a deletion reports `files-removed` and another file reports `files-added`. Files added to the new directory before the move and deleted again before it do not block the carry
- [ ] Git is run with an argument array, `--literal-pathspecs`, `--no-optional-locks`, `--no-replace-objects`, an explicit `-M`, `--` before paths and a 15-second timeout
- [ ] A shallow clone with no matching record reports `history-shallow`; a root outside git, a missing git or a failed git call reports `history-unavailable`
- [ ] Every caller of `classifyRefresh` on the build's base branch passes `makeMoveCheck`
- [ ] The "No git" header comments in `spec-review.js` and `spec-refresh-carry.js` are corrected, and the `carry-check` row in `docs/guide/cli.md` describes the verb

### Tests

- [ ] `test/spec-refresh-carry.test.mjs` covers each `unverified_because` value and the `TypeError` with an injected fake `MoveCheck`, and its existing cases pass with a `MoveCheck` in place of the `exists` helper
- [ ] In `test/spec-refresh-carry.test.mjs`, a before text with no stamp date and a refresh with no path change each leave the fake `MoveCheck`'s `renameEvidence` call count at zero
- [ ] `test/spec-review-carry-check.test.mjs` runs the real CLI in temporary git repositories for the ten scenarios in section 5, with commit dates set through `GIT_COMMITTER_DATE`, including the deleted-and-re-pointed case reproduced on `f151d6f7`
- [ ] The existing CLI test "verified directory move → exit 0" builds its fixture as a git repository with the move committed
- [ ] `node --test test/spec-refresh-carry.test.mjs test/spec-review-carry-check.test.mjs test/prep-attach.test.mjs` passes

### Integration smoke test

```
1. In a temporary directory: git init; commit docs/design/x.md and src/a/index.js and src/b/index.js
2. git mv docs/design docs/archive (docs/archive does not exist yet, so x.md lands at docs/archive/x.md); git rm -r src/a; commit
3. before.md has a "> Spec:" line dated 2026-12-01, cites docs/design/x.md and src/a/index.js, and ends with "confidence: high" and "spec-review: approve"
4. after.md is before.md with docs/archive/x.md in place of docs/design/x.md only
5. faff spec-review carry-check --before before.md --after after.md --root . → exit 0, rename_commit set
6. after2.md is after.md with src/b/index.js in place of src/a/index.js
7. faff spec-review carry-check --before before.md --after after2.md --root . → exit 1, the src/a entry unverified_because no-rename-record
```

## Already shipped against this surface

- `FAFF-1271` (Done): shipped `classifyRefresh` and `carry-check`. Its design record names this case under failure modes and proposes rename evidence as a follow-up. This ticket is that follow-up, so the premise holds.

## Methodology critique

Lens: agile delivery (`issue-critique`).

- **Size:** one deliverable of about a day. It changes two existing modules, one documentation row and two test files, in one pull request. No split or merge is needed.
- **Workstream fit:** the ticket has no project. Its only relation is to `FAFF-1575`, whose restage reuses this classifier.
- **Dependencies:** no blocker. The change meets draft pull request 1726 at one call in `prep-attach.ts`; whichever merges second updates it, and the `TypeError` makes a missed update fail its tests, so no tracker edge is needed to keep the order.
- **De-risking:** no spike needed. The rename lookups were run against real git output in this prep, in a temporary repository and on this repository's history.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"major","finding":"The directory scenario cited docs/design/ refreshed to docs/archive/, which changes the last path segment, so the normaliser reports content-changed before any move check","disposition":"fixed","disposition_rationale":"Scenario now moves docs/design to docs/archive/design, keeping the segment; checked against replacePathsAndColonRefs and a prototype run in a git repository"},{"severity":"minor","finding":"Git prints rename paths relative to the work tree top level, so a --root below the top level would never match a record","disposition":"fixed","disposition_rationale":"Step 2 of rename_evidence returns history-unavailable when git rev-parse --show-prefix is non-empty, and an edge-case row states it"}]}
```

confidence: high
build-tier: complex
admissibility: admissible
