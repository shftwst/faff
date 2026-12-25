# ADR 0142 — For the merge gate's integrity leg, a setting that can relax the gate is read from the base branch, and local config can only tighten it

- **Status:** Proposed
- **Provenance:** human
- **Date:** 2026-12-25
- **Issue:** FAFF-1490
- **Acceptance:** Implementation merge

## Context

The merge gate's integrity leg requires a custody stamp (a custody verdict over the run directory, passed to the gate with its digest), or a read-only mount over the run's records, before an unattended run with no dispatcher above it merges. ADR-0130 keys that requirement on run facts, not the level label. For an L3 (automated) run, "unattended" is a declaration in config: `autonomous.unattended: true`, or the legacy `autonomous.sentry_acting: true`.

The gate reads the declaration through `loadConfig`, which merges the git-ignored overlay `.faff/config.local.yaml` over the committed `.faff/config.yaml`. In a repository that commits the declaration, an overlay that sets the key to `false` makes the gate return `merge-ok` on hand-written passing records with no stamp. FAFF-1490 (a local overlay can turn off the stamp requirement) reported the bypass. An uncommitted edit of the tracked file, or a commit on the branch being merged, has the same effect.

ADR-0138 reads review config that lowers finding severity from the review base ref, so the change under review cannot lower its own findings. ADR-0067 warns against config reads that skip the git-ignored overlay. This record settles which copy of the declaration the integrity leg reads.

## Decision

For the merge gate's integrity leg, a setting that can relax the gate is read from the base branch, and local config can only tighten it. Local config can add a requirement but cannot remove one the base branch holds, and neither can the branch being merged.

The unattended declaration is the first setting under the rule, because removing it relaxes the gate. For an L3 run the gate treats the run as unattended when the declaration is committed on the base branch or present in local config. The base branch is the branch being merged into. On the pull-request path the gate reads it from the forge (the code host), never from a local ref. On the git-only path (`faff merge-gate --local`) the gate reads the local branch.

| Condition, first match applies | Integrity leg for an L3 run with no stamp or mount |
|---|---|
| Local config declares the run unattended | Refuses, as before |
| The base branch's committed config declares it, even if local config says `false` | Refuses |
| The base branch's committed config cannot be read (for example a failed forge read, a file that does not parse as a mapping, or a legacy file name) | Refuses |
| Neither declares it: the base branch's committed config is silent or missing | Passes: the run counts as attended, as before |

The base branch read only adds refusals, and each one says why in a blocker line. The gate makes the read only when its answer can change the integrity leg, so merges with a stamp or a mount, dispatched runs, and L1, L2 and L4 runs gain no new read. Only the integrity leg moves to the rule. The other readers of the declaration keep reading local config.

Rejected:

- Ignoring or refusing the key in the overlay, or reading the config at the tip of the branch being merged. Each leaves a commit on the branch being merged able to turn the declaration off.
- Reading only the committed copy, as ADR-0138 does for review config. A declaration made in local config would stop counting, and a local declaration makes the gate refuse today.

## Consequences

- Any later setting that can relax the integrity leg follows the same rule. A read of such a setting from merged local config alone breaks the rule.
- Unstamped L3 merges that passed before are refused when the base branch declares the run unattended and local config does not, or when the base branch's committed config cannot be read. On the pull-request path an outage, or a credential that cannot read the repository, now stops such a merge. A custody stamp, or a human override through the gate (`--human-override`), still lets the change merge.
- The rule protects only a declaration committed on the base branch. One made in an uncommitted edit, a git-ignored file or at job time, as the reference L3 watcher workflow does, can still be undone by a local file. FAFF-1497 (how that workflow declares the run) covers the workflow.
- The rule has three limits:
  - The rule does not yet hold for the acceptance leg's skip of pending human-only criteria. The leg skips them when the branch's `human-only-acs.json` says unattended, and `faff pr open` writes that value from local config, so a local `true` still relaxes it. `faff verification resolve` and `faff merge authorize` also read the declaration from local config. FAFF-1495 (apply this rule to the other readers of the declaration) covers all three commands.
  - The rule does not yet hold for the run level. The declaration applies only at L3 and the gate takes the level from the branch being merged, so a branch that records L2 needs no stamp whatever the base branch declares. FAFF-1494 (the merge gate takes the run level from the branch being merged) covers the run level.
  - The rule does not hold on the git-only path against anyone who can write the repository's git directory. A commit on the local base branch, or a rewritten object file the read follows, changes what the read sees. Whether the read checks objects against their names is a question for FAFF-1498 (what the git-only gate does about repository checks that run as its own OS user).
- The FAFF-1490 spec in `records/specs/` lists the other cases the change leaves open, each with its ticket.
