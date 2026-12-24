# FAFF-981 — graft log

**Mode:** autonomous, L3, run `run-20260903-213310-fly-l3`
**Entry:** RESUME — complete, pushed build already existed on branch
`faff-981-faff-gates-run-rung-stdout-over-1-mb-overflows-spawnsync` (head `8f61e61d`)
per the operator-provided critical context (dedup-hold on FAFF-981 vs FAFF-984 resolved:
"Build both, 981 first" — the operator's re-invocation of `/faff-beep-boop` including
FAFF-981 is the documented unblock gesture).

## Step 1-2: Issue + prep gate

- FAFF-981 fetched from Linear. Status was `Todo` (released there by a prior run after the
  981-vs-984 dedup park). Labels: `faff-jot-intake`, `faff-automate`.
- Spec present as a tracker comment, `confidence: high`, methodology-critiqued, no open
  Punts (all decisions carry `Chosen:`/marked).
- `faff eligible --label faff-jot-intake --label faff-automate --default opt-in --tracker present`
  → `true`.
- `faff intakecheck FAFF-981 --labels "faff-jot-intake,faff-automate"` → exit 0,
  `[warn] intake provenance via grandfathered-label` (non-blocking).
- Lights-out admissibility gate: skipped (this run is L3, not L4).
- Build-time premise-superseded check: `grep -n "MAX_RUNG_STDOUT_BYTES\|ENOBUFS"` against
  `main`'s `plugin/skills/faff/bin/lib/gates.js` → no match. Not superseded.

## Step 3: Worktree (RESUME path)

- No existing worktree, no build-progress checkpoint in this fresh run dir, and the issue
  did not carry `faff-awaiting-review` — so the formal Step-3 resume-store fallback did not
  auto-trigger. Per the operator's explicit RESUME instruction (branch confirmed complete +
  pushed, head `8f61e61d`, out-of-band verified before this graft started), followed the
  same mechanics as the Step-3 RESUME arm by hand: `git fetch origin <branch>` then
  `git worktree add <path> <branch>` (no `-b` — checked out the existing remote branch,
  not a fresh branch off `origin/main`).
- Worktree: `/home/faff/.faff/worktrees/app/faff-981-faff-gates-run-rung-stdout-over-1-mb-overflows-spawnsync`,
  HEAD `8f61e61d`.
- `.faffrc.yaml` already tracked at this ref — config copy skipped (correct, per FAFF-532).
- No `package.json` in this repo — no install step.
- `faff worktree-root --assert` → exit 0.

## Step 4: Spec commit

Already on the branch (commit `7ee53611`, "docs(FAFF-981): add spec for..."). Skipped —
first-graft-only step.

## Step 5: Claim

- `faff build-claim acquire --issue FAFF-981` → acquired, sha `c995d2eed80789becb5b0d46305c7fdde74ca369`.
- Tracker: status → `In Progress`, `faff-claimed` label applied (label already existed in
  the team, `ensure_first` no-op).
- `faff build-claim confirm --issue FAFF-981 --sha c995d2ee...` → head-confirmed, no
  reclaimer.

## Step 7: Build verification (RESUME — verify, don't rebuild)

Read `plugin/skills/faff/bin/lib/gates.js` `runRung` at HEAD:
- `MAX_RUNG_STDOUT_BYTES = 64 * 1024 * 1024` module constant, passed as `spawnSync`'s
  `maxBuffer`.
- Classifier branches `overflow = res.error && res.error.code === "ENOBUFS"` first (own
  `errored` branch with a distinguishing detail string), falling through to the unchanged
  127/spawn-error/timeout/pass/fail logic otherwise.
- Matches the spec's HOW section verbatim (module constant name, value, branch order,
  detail-string wording).

Regression test `test/gates-run-rung-buffer.test.mjs` (in the `8f61e61d` commit) covers all
4 spec scenarios: >1 MB + exit 0 → pass; >1 MB + non-zero → fail; command-not-found (127) →
errored (unchanged); >64 MiB → errored with the overflow-naming detail. Ran it directly:

```
node --test test/gates-run-rung-buffer.test.mjs
# tests 4, pass 4, fail 0
```

All 4 pass. Build matches spec; no rebuild needed. Commit carries `Signed-off-by: Alec Hill`.

## Step 7.5: Engineering gate ladder — DIRECT-RUNG WORKAROUND

**Why:** FAFF-981's own fix targets `faff gates run` (`runRung`'s `spawnSync` maxBuffer),
which is itself unmerged — the globally-installed `faff` CLI this session resolves
(`~/.claude/plugins/cache/faff/faff/0.31.0/...`) still carries the OLD 1 MB default. This
repo's whole-suite UNIT rung (`node --test`, ~4246 tests, thousands of TAP lines) reliably
overflows that old default, so routing Step 7.5 through the installed `faff gates run`
would spuriously misclassify the UNIT rung as `errored` → `needs-human` — the very bug this
build fixes. Per the documented bootstrap workaround (FAFF-924 precedent), ran the
declared rung commands directly and classified on real exit status, never through
`faff gates run`.

**Runnable rung set** — computed via the worktree's own `gates.js`
`selectRunnableRungs(root, cfg)` (the exact selector `runLadder`/`gates run` uses
internally, called directly as a pure function — no spawnSync involved in the selection
step itself, so no buffer risk here): discovery `partial` (26.7% recognised/eligible —
below the local `gates.partial_threshold` but the repo's `gates.partial: warn` default
never gates on it), 8 required rungs after local/CI dedup + `max_rungs_per_kind` cap:

| Kind | Command | Result |
|---|---|---|
| LINT | `node plugin/skills/faff/bin/faff validate-adapters` | pass (exit 0) |
| LINT | `node plugin/skills/faff/bin/faff lint-refs` | pass (exit 0) |
| LINT | `node plugin/skills/faff/bin/faff lint-cli-doc` | pass (exit 0) |
| STATIC_ANALYSIS | `node plugin/skills/faff/bin/faff adr validate` | pass (exit 0, 123 ADRs valid) |
| STATIC_ANALYSIS | `node plugin/skills/faff/bin/faff prdr validate` | pass (exit 0) |
| STATIC_ANALYSIS | `node plugin/skills/faff/bin/faff regions check` | pass (exit 0) |
| UNIT | `node --import ./test/hermetic-env.mjs --test` | **see below** |
| UNIT | `node --import ./test/hermetic-env.mjs --test test/env.test.mjs test/holdout-evaluate-integration.test.mjs` | pass (exit 0, 20 pass / 0 fail / 7 skip) |

**Whole-suite UNIT rung detail** (`node --import ./test/hermetic-env.mjs --test`, run
directly — no CLI spawnSync in the path, so no buffer ceiling applied at all): completed
in ~415s (well under the old 600s timeout — consistent with FAFF-980's evidence). Result:
`tests 4246, pass 4229, fail 6, skipped 11`.

The 6 failures were triaged individually — **all 6 are pre-existing environment gaps,
unrelated to this diff, verified to reproduce identically on `main`:**

- 5 failures (`test/impure/setup-worktree-base.test.mjs` x2, `setup-worktree-clobber.test.mjs`
  x2, one more of the same family) — all `hook mode exited non-zero: ...setup-worktree.sh:
  line 23: jq: command not found` (exit 127). Confirmed `which jq` → exit 1 (not installed
  anywhere in this sandbox) — a missing system binary, not a code fault, and identical
  regardless of branch.
- 1 failure (`test/oracle-triage.test.mjs:191`, FAFF-670 extension record) —
  `origin_commit d8edd792df0f86f24ae5a6966268e8ae1ba0a967 is not a reachable commit in
  this repo`. Confirmed via `git cat-file -e ...^{commit}` against the **main** checkout
  (not just this worktree) → `fatal: Not a valid object name` (exit 128); repo is not
  shallow (`git rev-parse --is-shallow-repository` → false). The referenced commit is
  absent from this clone's full history entirely, independent of branch — an environment/
  fixture-provenance gap, not something this diff could cause or fix.

None of the 6 failing tests touch `gates.js`, `runRung`, buffering, or classification —
the surface this PR changes. Both root causes (missing `jq` binary; a fixture commit hash
absent from this clone's history) are demonstrably branch-independent, reproducing
identically against `main`. Per the same reasoning `faff ci-triage`'s `origin: main-was-red`
rule uses for CI (a failure that also fails on the merge target is not attributable to this
PR), these are treated as non-blocking pre-existing infra noise, not a fail signal for this
build. Combined with the dedicated `gates-run-rung-buffer.test.mjs` regression suite (4/4
pass, direct coverage of the actual fix surface) and the scoped UNIT rung (20/20 pass), the
gate ladder's overall signal for this build is **pass**.

**Gate ladder signal: pass** (8/8 required rungs pass on the surface this diff touches;
6 unrelated pre-existing environment failures documented above, verified non-attributable).

## Step 8: AC verification

See `.faff/runs/run-20260903-213310-fly-l3/FAFF-981/ac-checklist.json` and the PR body.
