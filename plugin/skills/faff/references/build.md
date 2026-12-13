# Faff gateway reference — build lane

### Implementor (innermost lane)

Interpret the spec, plan the architecture and make technical decisions. Read and write code, docs and tests. Iterate fixes through review. Leave tracker access, work order and stakeholder communication to the orchestrator.

**Bare-executor.** At L1-assist, L2, L3 or L4, the orchestrator may offload self-contained builds, repo exploration or large tests to a disposable context. This can save context independently of the `concurrency` slot’s parallelism and worktree isolation.

- Use **Sibling-skill invocation → Producer dispatch**. Send only the spec, worktree path, definition of done and gate. The bare-executor loads no gateway, contracts or graft skill.
- Return a compact diff or `{ issue, outcome, pr }` plus the gate verdict. The orchestrator owns process, gates and human interaction and verifies returns against files and Git, never the transcript.

L3/L4 concurrency executors and beep-boop’s isolation floor apply this separation. This rule alone implements no executor schema, compaction schedule or isolation mechanism.

### Issue claim & status monotonicity (multi-orchestrator safety)

Graft acquires `refs/faff/build-claims/<issue>` in the configured `bundle_store`. The default `local` shares that ref among linked worktrees of one Git repository. Independent clones have separate claims. With `git-remote`, clones sharing `origin` contend for one remote ref. Git-only uses the same store selection. Tracker status and the configured `claimed` role record progress.

- Read live status and eligibility labels together at admission. Follow `faff graft admit` for owned, peer-held, stale and missing refs. Skip completed or merged work. A `claimed-by-peer` refusal stays out of the autonomous ledger's `admitted` array. Interactive graft reports the refusal.
- Graft Step 5 owns acquisition and release. Run `faff build-claim acquire` before work, keep the acquired SHA, and confirm it immediately before the first worktree write or commit. A refused acquisition, unavailable store or superseded SHA stops the build. Release against that SHA. Git-only skips tracker writes.
- Read live status immediately before every status write. Advance through `Backlog < Todo < In Progress < In Review < Done`. Skip a forward move already reached. Only the following two paths can move `In Progress` back to `Todo`:
  - **Claim-holder hold.** On a pre-PR Step 9 `hold`, preserve the resumable checkpoints under `.faff/resume/<issue>/`, apply the returned awaiting-review or awaiting-adjudication role, release the holder's own claim and requeue. Use the Step 9 notice and disposition.
  - **Tidy stale-claim reclaim.** Require live `In Progress`, a `stale` verdict from `faff claim-verdict` using `claim_ttl_hours`, and the configured `claimed` label. Move to Todo, remove the label, attempt `faff build-claim release-if-stale` and post the reclaim comment. A live ref survives stale tracker age. Surface a human-set or unprovable stale claim for a human.

Leave `In Review` and `Done` intact on either requeue path.

### Worktree policy

Graft provisions worktrees with `faff worktree ensure` (`setup-worktree.sh`; also used by the legacy `WorktreeCreate` hook). Beep-boop and concurrency executors use the same policy.

- **Isolation.** Every build, sequential or parallel, has its own checkout outside the repository. The implementor sees only that worktree; holdout/evaluator work stays separate. Never place a checkout under Git's `.git/worktrees/` metadata directory.
- **Root.** Use `FAFF_WORKTREE_ROOT`, then configured `worktree_root`, each as-is. Default: `~/.faff/worktrees/<repo>/<branch-directory>`. Keep a slashed Git branch name intact; only its directory replaces `/` with `-`.
- **Branch and resume.** Let `worktree ensure` resolve the issue's checkout and reuse it on re-entry without repeating the spec commit. Fresh branches use the supplied stack base, otherwise the fetched remote default, or local `HEAD` when there is no origin. An unresolvable required base stops creation.
- **Provisioning.** Setup creates the branch and checkout, copies untracked local config (including `.env*` and `.claude/settings.local.json`) and runs the package-manager install / project setup. Set `SKIP_NPM_PACKAGES_INSTALL=1` to skip install, e.g. on a cross-platform bind mount.
- **Unexpected dirt.** Park an unexpectedly dirty autonomous worktree; commit this unit's WIP on its own branch before parking.
- **Cleanup.** If an ephemeral checkout disappeared, prune only owned dangling metadata with `faff worktree-prune --issue <id>`, `--branch` or `--own <path>`. Never run repository-wide `git worktree prune`; skip unproven ownership and protect peers. If merged worktree or branch cleanup fails, log it under _Human follow-ups_ and continue the queue.
