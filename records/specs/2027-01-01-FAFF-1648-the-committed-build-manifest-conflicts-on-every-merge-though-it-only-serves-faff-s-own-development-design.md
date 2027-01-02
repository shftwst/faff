# Spec: FAFF-1648, stop committing the TypeScript build manifest

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1648.

This spec is for the build agent and human reviewers. It makes `plugin/skills/faff/build-manifest.json` an uncommitted, git-ignored build output. The proof that the committed `.js` emit came from the committed `.ts` source with the locked compiler stays where it already lives: the CI and Dagger steps that delete every committed emit, run `npm ci` and `npm run build`, and fail on `git diff --exit-code`.

## 1. Why: problem and principles

**The model.** Two different things are called "the proof" today. The rebuild check (`FAFF-1171`) deletes every committed `.js` named by `tsconfig.json` `include`, installs the compiler from `package-lock.json` with `npm ci`, rebuilds, and fails when the rebuilt tree differs from the commit. That check is what shows the committed `.js` came from the committed `.ts` with the pinned compiler and was not edited by hand. The build manifest (`FAFF-1180`) is a summary written after `tsc`: the locked compiler's version and integrity copied from `package-lock.json`, digests of `tsconfig.json`, `package.json` and the lock, a digest per source and per emit, and one `output_digest` over all emits. Its writer hashes whatever files are on disk and never runs the compiler, so a hand-edited `.js` followed by `node scripts/build-manifest.js write` yields a manifest that matches. The committed manifest adds no proof the rebuild check does not already give; it only records the rebuild check's inputs and outputs in one more file.

**Problem.** Every branch that touches a TypeScript module rewrites the manifest's single `output_digest` line, so any two such branches conflict in git, GitHub marks the later pull request as conflicting and CI does not start on it. On `origin/main` at `371162ae`, 28 of the last 100 first-parent commits changed the file, and replaying each of the 27 consecutive pairs among them as parallel branches with `git merge-file` conflicts in 27 of 27. On 1 January 2027 pull requests 1729, 1735 and 1736 each conflict with `origin/main` on this file and no other (`git merge-tree`). This change stops committing the file, so parallel TypeScript branches no longer conflict on it, and keeps the rebuild check and the build-time compiler guard unchanged.

**Design principles.**

- **The rebuild check stays the proof.** Nothing in this change weakens the delete-every-emit, `npm ci`, `npm run build`, `git diff --exit-code` sequence in `.github/workflows/validate.yml` (`source` job) or in the Dagger module's `rebuilt` function. Any implementation that drops a step of that sequence is wrong for this ticket.
- **The build still produces the manifest.** The v5 technical design says the build produces "a manifest binding the build inputs, compiler configuration, and output digest" (`docs/rfc/rfc-superdomestique-runtime/v5/TECHNICAL-DESIGN-v5.md`, TypeScript implementation architecture). `npm run build` keeps writing it, and the writer keeps refusing a compiler that differs from the lock. It is simply not committed.
- **Adopters see no change.** Adopters run the committed `.js` and never build (`AGENTS.md`, adopter floor; `docs/decisions.md`, "stale-emit doctor axis fires only where the TypeScript build is runnable"). No command under `plugin/skills/faff/bin/` reads the manifest.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/scripts/build-manifest.js` | JavaScript | The writer: `write` mode (compiler guard, include coverage, missing emit, then writes) and `check` mode (compares with the committed file) |
| `plugin/skills/faff/package.json` | JSON | `build` is `tsc -p tsconfig.json && node scripts/build-manifest.js write` |
| `plugin/skills/faff/.gitignore` | gitignore | Already ignores `node_modules/` for the same shipped directory |
| `.github/workflows/validate.yml`, `source` job | YAML | Removes each emit and the manifest, rebuilds, runs path-less `git diff --exit-code` |
| `.dagger/modules/ci/src/index.ts` | TypeScript | `compiler` directory includes `build-manifest.json`; `rebuilt` unlinks it, rebuilds and diffs; `snapshot` force-adds every uploaded file with `git add -f .` |
| `test/build-manifest.test.mjs` | JavaScript | Asserts the committed file equals the computed one, plus writer refusals |
| `scripts/affected-inputs.mjs` | JavaScript | Lists the manifest path as an eligible input mapped to the `build-manifest` test |
| `e2e/domain/daily-suite/pr-triage.ts` | TypeScript | Lists the manifest among generated files that carry no behaviour |
| `AGENTS.md`, `CONTRIBUTING.md` | Markdown | Tell contributors to commit the manifest |
| `records/adr/0132-typescript-emit-lands-beside-source-under-the-js-name.md` | Markdown | Requires the committed `.js` emit and a CI freshness check; does not mention the manifest |

**Scope.** This is a change to faff's own build and CI tooling for the TypeScript closure under `plugin/skills/faff/`; no shipped command changes.

## 2. Out of scope

- **Other generated files that conflict the same way**, `plugin/skills/faff/prose-baseline.json` and `eval/baselines/prompt-size.json` (both in the triage tool's generated list). Why excluded: the ticket names only the build manifest, and those files feed ratchet checks with different readers. Extension point: the generated-files list in `e2e/domain/daily-suite/pr-triage.ts`, and a ticket per file.
- **Publishing the manifest as a CI artifact or release asset.** Why excluded: no reader exists; the release process (`release-please-config.json`, `.github/workflows/release-please.yml`) only bumps `plugin/.claude-plugin/plugin.json`. Extension point: the `source` job in `.github/workflows/validate.yml`.
- **Reading the manifest from `faff doctor`.** Why excluded: the doctor stale-emit axis compares modification times and is ratified to fire only where the build runs. Extension point: `gatherStaleEmits` in `plugin/skills/faff/bin/lib/gates-doctor.js`.
- **Editing dated records that mention the committed file**: `verification/audits/2026-10-22-v5-gate-session-824-827.md`, `verification/audits/2026-11-04-skill-determinism-reaudit.md`, `verification/audits/2026-11-14-skill-determinism/entry-skills.md` and `implementation-plan.md`, the frozen tree under `verification/baselines/skill-determinism/pre-release-f767bdd1/`, the `FAFF-1180` spec under `records/specs/`, and `.faff/anchors/`. Why excluded: they describe the repository at their date; no test or script reads them (checked with `git grep` across `test`, `scripts`, `plugin`, `.github`, `.dagger`). Extension point: none needed.
- **Committed `.js` files under `bin/lib` with no `.ts` in `include`.** Why excluded: the rebuild check only visits `include` entries, so an orphaned emit left behind by a deleted `.ts` is not rebuilt; this is the same today and `faff regions check` already refuses a new `.js` module with no `.ts` source unless it is listed in `plugin/skills/faff/legacy-js-modules.json`. Extension point: the removal step in the `source` job and the Dagger `rebuilt` function.
- **Rebasing the open pull requests that carry manifest changes** (1729, 1735, 1736, draft 1699). Why excluded: each gets one modify/delete conflict once this merges, resolved with `git rm plugin/skills/faff/build-manifest.json`; that is branch upkeep, not this deliverable.

## 3. What: vocabulary, interfaces and files

**Vocabulary.**

| Term | Meaning |
|---|---|
| Rebuild check | The CI and Dagger sequence: delete every committed `.js` named by `tsconfig.json` `include`, `npm ci`, `npm run build`, `git diff --exit-code` |
| Build manifest | `plugin/skills/faff/build-manifest.json`, the record the writer produces; its `schema: 1` shape does not change |
| Compiler guard | The writer's refusal when the installed `typescript` version or integrity differs from `package-lock.json` |

**Files after the change.**

```
plugin/skills/faff/build-manifest.json    # removed from git; still written by npm run build
plugin/skills/faff/.gitignore             # gains one line: build-manifest.json
```

**Writer CLI after the change** (`plugin/skills/faff/scripts/build-manifest.js`).

```
CLI: node scripts/build-manifest.js <mode>        # pkgDir = working directory
  write  -> unchanged: exit 1 with the existing message on a missing compiler, a version or
            integrity mismatch, an include gap or a missing emit; else write the manifest, exit 0
  verify -> exit 0 when build-manifest.json exists, parses as JSON, has the seven top-level keys in
            the order schema, compiler, config, lock, inputs, outputs, output_digest, and its
            compiler equals the typescript entry of package-lock.json (name, version, integrity);
            else exit 1 naming the first failed condition. Reads no node_modules
  other  -> exit 2 with a usage line naming "write" and "verify"
EXPORTS: computeManifest, serialiseManifest, installedCompilerVersion   # unchanged
```

**Design decisions.**

**What should carry the proof that the committed `.js` came from the committed source with the pinned compiler?**

| Option | Proof strength | Parallel branches | What an adopter or auditor loses |
|---|---|---|---|
| Keep the committed manifest as it is | Same as the rebuild check; the file is a copy of the lock plus digests of files git already versions | Conflict on every pair that touches TypeScript (27 of 27 replayed pairs) | Nothing |
| Keep it and add a `.gitattributes` merge driver that regenerates it | Same | A custom driver needs `merge.<name>.driver` in each clone's local config; GitHub's mergeability check does not run it (inferred from how custom drivers are configured), so the pull request is still marked conflicting and CI still does not start | Nothing |
| Commit only the rarely changing part (compiler, config and lock digests) and compute source and emit digests at check time | Same | Conflicts only when `tsconfig.json`, `package.json` or the lock change, which already conflict in their own files | A second copy of lock data |
| Stop committing it; the build still writes it, git-ignored; the rebuild check is unchanged | Same as today: the rebuild check is untouched and the compiler guard still runs inside `npm run build` | No conflict on this file | A committed copy of data that `package-lock.json` and git's own blob ids already record at every commit. Nothing under `plugin/skills/faff/bin/` reads it |

**Chosen:** stop committing the manifest, keep writing it as a git-ignored build output, and keep the rebuild check unchanged. Every option has the same proof strength because the proof is the rebuild check; only this one removes the conflict. The two-part file keeps a duplicate of the lock for no reader. The merge driver does not reach GitHub, where the symptom appears.

**What happens to the writer's `check` mode?**

**Chosen:** remove it, and add a `verify` mode that checks the manifest the build just wrote. `check` compares the tree with the committed file, which no longer exists. `verify` is the single home for the manifest content check that the CI `source` job and the Dagger `rebuilt` function both call, so the key list and the lock comparison live in the writer only. The compiler guard, include-coverage and missing-emit refusals stay in `write` mode and run on every `npm run build`.

**What happens to the two path entries for the manifest in `scripts/affected-inputs.mjs`?**

**Chosen:** remove the `eligible` match for `plugin/skills/faff/build-manifest.json` and its `suite(...)` edge. An untracked file never appears in a diff. Keep `build-manifest` in the "library scans" suite list, because `test/build-manifest.test.mjs` still tests the writer.

**What happens to the triage tool's generated-files list in `e2e/domain/daily-suite/pr-triage.ts`?**

**Chosen:** leave it unchanged. Open branches still carry the file until they rebase, and the entry keeps scoring them correctly; it costs nothing afterwards.

## 4. How: behaviour

**Build.** `npm run build` runs `tsc`, then the writer in `write` mode, exactly as today. The manifest lands in `plugin/skills/faff/` and git ignores it.

**CI `source` job** (`.github/workflows/validate.yml`). The step that removes each `include` entry's committed `.js` keeps its removal loop and its `removed === 0` guard, and drops the manifest existence check and removal. After `npm run build` and before `git diff --exit-code`, one added line runs `node scripts/build-manifest.js verify`. It shows the writer ran and recorded the locked compiler, so a build script that stops chaining the writer, or an output that is missing, unparseable, reshaped or names another compiler, fails CI. It is a tripwire, not a proof: the proof stays the rebuild diff, and the writer's refusal paths are pinned by the existing compiler-guard tests in `test/build-manifest.test.mjs`, which CI runs.

**Dagger module** (`.dagger/modules/ci/src/index.ts`).

```
PROCEDURE rebuilt(fresh):
  1. Delete each literal include entry's .js, with the existing literal-path check
  2. Do not touch build-manifest.json (it is never uploaded; see below)
  3. npm run build
  4. node scripts/build-manifest.js verify
  5. git diff --exit-code
  6. Fail when git ls-files -o --exclude-standard -- bin scripts lists anything (unchanged)
```

- `build-manifest.json` leaves the `compiler` directory's include list.
- A contributor's local, git-ignored manifest must never be uploaded into any Dagger container. `snapshot` runs `git add -f .`, which commits ignored files, so an uploaded stale manifest would be committed in the snapshot and then rewritten by the build, failing step 5. Exclude the path from every host directory the module uploads (the shared `exclude` list is the natural place).

**Tests** (`test/build-manifest.test.mjs`).

- Remove the test that the committed file equals the computed one.
- The determinism and compiler-match tests read `serialiseManifest(computeManifest(PKG))` instead of the committed file, with the same assertions.
- The package copy no longer copies `build-manifest.json`.
- The test that a changed emit byte changes `outputs` and `output_digest` keeps its `computeManifest` assertions and drops its `check` calls.
- The test that `write` succeeds with a matching compiler asserts that the written bytes equal `serialiseManifest(computeManifest(dir))` and that a second `write` produces identical bytes.
- Add: an unknown mode, and the former `check` mode, each exit 2 with the usage line.
- Add: `verify` exits 0 on a freshly written manifest, and exits 1 on a missing file, unparseable JSON, a missing or reordered top-level key, and a `compiler` whose version or integrity differs from the lock.
- Add: `plugin/skills/faff/build-manifest.json` is not tracked (`git ls-files` returns nothing for it) and `plugin/skills/faff/.gitignore` lists it. This test runs in every unit lane on every pull request, so a later commit that force-adds the manifest fails CI; it is the standing check on the untracked state, not a one-time check.

**Contributor guidance.** `AGENTS.md`, "TypeScript source and the committed emit": commit the regenerated `.js` alongside the `.ts`; the build also writes `build-manifest.json`, which git ignores. `CONTRIBUTING.md`, the TypeScript row of the table at line 35: drop `build-manifest.json`.

**Edge cases.**

- A clone made before this change still has a tracked manifest until it pulls; after the pull git deletes it and the next build writes an ignored one. No action needed.
- A branch cut before this change that edits the manifest gets a modify/delete conflict on rebase; `git rm` resolves it.
- `tsconfig.json` `include` is still a literal list; the writer's include-coverage refusal keeps failing the build for a `bin/lib` `.ts` missing from it.

**Anti-pattern:** moving the compiler guard into CI only. Why: the guard in `write` mode also stops a contributor with a drifted `node_modules` from producing an emit with the wrong compiler before CI sees it.

**Anti-pattern:** a CI job that commits a regenerated manifest back to the branch. Why: a conflicting pull request does not run CI at all, and the operator's rule keeps delivery behaviour out of faff's own CI workflows.

## 5. Scenarios

```
Given two branches cut from the same commit after this change, each editing a different TypeScript module under plugin/skills/faff/bin/lib and each with its emit rebuilt and committed
When the second branch is merged with the first using git merge-tree --write-tree
Then the merge has no conflict
```

```
Given a commit after this change in which one committed .js under plugin/skills/faff/bin/lib has one byte edited by hand
When the Dagger module's `verify-emit` function (which runs `rebuilt`) runs on that tree
Then it fails on git diff --exit-code naming that .js
```

```
Given a checkout after this change with typescript installed by npm ci
When npm run build runs in plugin/skills/faff
Then build-manifest.json is written and git status --porcelain prints nothing
```

```
Given a checkout whose installed typescript version differs from package-lock.json
When npm run build runs in plugin/skills/faff
Then the build exits non-zero and its error output contains "does not match package-lock.json"
```

## 6. Design decision rationale

**Does any reader need a committed manifest?** No. Checked on `371162ae`: no command under `plugin/skills/faff/bin/` reads it (one comment in `peer-cred-helper.py` names it); the release process does not (`release-please-config.json`); the doctor stale-emit axis compares modification times; the audits and the skill-determinism baseline are dated records no script or test reads; ADR 0132 requires the committed `.js` and a CI freshness check, not the manifest. The readers are the CI `source` job, the Dagger `rebuilt` function, `test/build-manifest.test.mjs`, `scripts/affected-inputs.mjs` and the triage tool's generated list, all changed or kept as above.

**Is the compiler pinned without it?** Yes. `package-lock.json` records `typescript` 5.9.3 with its integrity; `npm ci` installs exactly the locked tarball and refuses a lock that disagrees with `package.json` (npm behaviour, inferred, not re-tested here); the writer's compiler guard keeps refusing a drifted install at build time.

**Chosen:** the build manifest is an uncommitted build output and the rebuild check is the proof, as set out in section 3.

## 7. Open questions and assumptions

No open questions.

**Assumes:** `git merge-tree --write-tree` is available (git 2.38 or later) where the build verifies the first scenario; check with `git merge-tree -h`.

**Assumes:** the Dagger unit workspace drops the manifest from its index. It soft-resets to ancestor `19ada650`, where the manifest was tracked, then runs `git add -f . ':!node_modules'`, which is expected to stage the file's deletion once the path is excluded from the upload. Check before building: in that workspace after the change, `git ls-files plugin/skills/faff/build-manifest.json` prints nothing; if it does not, the untracked-file test fails there and the workspace must remove the path from its index.

## 8. Done

### From WHY
- [ ] Two branches cut from the same post-change commit, each editing a different `bin/lib` TypeScript module with its emit rebuilt, merge with `git merge-tree --write-tree` exiting 0
- [ ] `git ls-files plugin/skills/faff/build-manifest.json` prints nothing on the branch head

### From WHAT
- [ ] `plugin/skills/faff/.gitignore` contains a `build-manifest.json` line and `git check-ignore plugin/skills/faff/build-manifest.json` exits 0
- [ ] `node scripts/build-manifest.js check` exits 2 with a usage line naming `write` and `verify`
- [ ] `node scripts/build-manifest.js verify` exits 0 after `npm run build`, and exits 1 after the manifest's `compiler.version` is edited
- [ ] The manifest written by `npm run build` has the same top-level keys in the same order as today: `schema`, `compiler`, `config`, `lock`, `inputs`, `outputs`, `output_digest`

### From HOW (build and CI)
- [ ] `npm ci && npm run build` in `plugin/skills/faff` writes a non-empty `build-manifest.json` and leaves `git status --porcelain` empty
- [ ] The `source` job in `.github/workflows/validate.yml` still deletes every include entry's `.js`, keeps the `removed === 0` guard, runs `npm run build`, runs `node scripts/build-manifest.js verify`, and runs `git diff --exit-code`
- [ ] The Dagger `compiler` directory no longer includes `build-manifest.json`, the path is excluded from every uploaded host directory, and `rebuilt` runs `node scripts/build-manifest.js verify` after the build
- [ ] The Dagger verify-emit check passes on the branch head with a locally built, stale `build-manifest.json` present in the working tree (made by running `npm run build` and then editing one digest in the manifest's `outputs` by hand, so the manifest no longer matches the tree while every `.ts` and `.js` is unchanged)
- [ ] The Dagger verify-emit check fails on a scratch copy of the branch head with one byte of a committed `bin/lib` `.js` edited
- [ ] `scripts/affected-inputs.mjs` no longer names `plugin/skills/faff/build-manifest.json`, and still lists `build-manifest` in the "library scans" suite

### From HOW (tests)
- [ ] `test/build-manifest.test.mjs` passes with the changes listed in section 4, including the new tests for the untracked file and the exit 2 usage line
- [ ] The existing compiler-guard tests (typescript not installed, version mismatch, integrity mismatch) pass unchanged
- [ ] `test/affected-tests.test.mjs` and `e2e/domain/daily-suite/tools.test.ts` pass

### From HOW (guidance)
- [ ] `AGENTS.md` no longer tells contributors to commit `build-manifest.json` and says the build writes it as an ignored file
- [ ] The TypeScript row of the table in `CONTRIBUTING.md` no longer names `build-manifest.json`

**Integration smoke test.**

```
1. npm ci && npm run build in plugin/skills/faff   -> exit 0, manifest written, git status clean
2. Dagger verify-emit on the branch head            -> passes
3. Two scratch branches, two modules, rebuilt       -> git merge-tree --write-tree exits 0
```

## Already shipped against this surface

- `FAFF-1180` (Done): added the manifest, its writer and the CI staleness step. This change keeps the writer and the build step and stops committing the output.
- `FAFF-1171` (Done): the rebuild check in CI. Unchanged, and now the only committed-emit proof.
- `FAFF-1172` (Done): the doctor stale-emit axis. Does not read the manifest; unchanged.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One file untracked and ignored, one writer mode removed, edits to one CI step, the Dagger `rebuilt` function and upload lists, one test file, two lines of `scripts/affected-inputs.mjs` and two guidance lines; about one day | No issues |
| Workstream fit | Project-less Backlog. It serves every parallel build in this repository rather than one project's outcome | No issues |
| Dependencies | None blocking. Open pull requests 1729, 1735, 1736 and draft 1699 carry manifest changes and each takes one modify/delete conflict after this merges; 1630 and 1684 change checkout and Node version lines in `.github/workflows/validate.yml`, not the emit step; draft 1673 touches `AGENTS.md` outside the TypeScript section | Merge this early, so the open branches pay one last rebase rather than one per merge |
| Risk | The Dagger snapshot force-adds uploaded ignored files, so a missed exclude would break local verify-emit; the spec names it and a Done item tests it | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","finding":"The compiler-mismatch scenario quoted a message the writer never prints whole (the version message carries the locked version between the two phrases)","disposition":"fixed","disposition_rationale":"The Then now checks only for the substring does not match package-lock.json, which both the version and integrity messages contain (scripts/build-manifest.js writeMode)"},{"severity":"minor","finding":"A locally built, git-ignored manifest would be force-added by the Dagger snapshot and break verify-emit","disposition":"fixed","disposition_rationale":"Section 4 requires excluding the path from every uploaded host directory, with a Done item that runs verify-emit with a stale local manifest present"},{"severity":"minor","finding":"Spec review round 1 (infosec): the CI and Dagger check that the manifest exists and is non-empty does not detect a writer that runs but writes a placeholder","disposition":"fixed","disposition_rationale":"The check now requires the seven keys in order and a compiler entry equal to the package-lock.json typescript entry; refusal paths stay pinned by the existing writer tests"},{"severity":"minor","finding":"Spec review round 2 (architectural): the manifest content check was specified twice, in the workflow and the Dagger module, with the manifest shape known in three places","disposition":"fixed","disposition_rationale":"The check is a new verify mode of the writer, called by both the CI source job and the Dagger rebuilt function"},{"severity":"major","finding":"Spec review round 3 (QA): the stale-manifest recipe regenerates a .js, so verify-emit would fail at git diff for a reason unrelated to the manifest","disposition":"refuted","disposition_rationale":"Refuted in code: rebuilt diffs against a snapshot of the uploaded working tree (snapshot commits it with git add -f), not the branch commit, so a tsc-regenerated .js matches. The recipe is replaced anyway with a hand-edited manifest digest, which leaves every .ts and .js unchanged"},{"severity":"minor","finding":"Spec review round 3 (infosec): nothing keeps the manifest untracked over time","disposition":"fixed","disposition_rationale":"The untracked-file test in test/build-manifest.test.mjs runs in every unit lane; the spec now says so"}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
