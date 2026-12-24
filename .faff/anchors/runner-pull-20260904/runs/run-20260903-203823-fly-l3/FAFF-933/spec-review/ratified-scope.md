## Ratified scope

Assembled by `faff ratified-scope` from files committed to this repository. The spec under review is not a source and cannot write to any of these files.

### Settled precedents (docs/decisions.md)

- **Cross-box liveness for a read-only recovery verb** (`cross-box-liveness-for-a-read-only-recovery-verb`)
  - Chosen: A recovery verb that only reconstructs state and previews (writes no owner.status / owner.epoch) relies on the operator's killed-executor guarantee and adds no liveness machinery of its own. The write-once recovery-claim ref that prevents two executors continuing the same run concurrently belongs at the continuation / owner-state-write boundary (faff lights-out --resume), not in the read-only verb.
  - Scope: Phase 0 runtime recovery and resume; any verb that reconstructs run state versus one that continues it.
- **Gateway kernel is a separate file from the bare-`/faff` skill** (`gateway-kernel-is-a-separate-file-from-the-bare-faff-skill`)
  - Chosen: The shared kernel that sub-skills Read is `plugin/skills/faff/references/kernel.md`; `plugin/skills/faff/SKILL.md` stays the bare-`/faff` skill (routing + narrative + first-run offer) and is never Read by a sub-skill.
  - Scope: The faff gateway skill architecture; applies to how every consuming skill's load-line is written.
- **First-run setup is a kernel pointer, not an inline offer** (`first-run-setup-is-a-kernel-pointer-not-an-inline-offer`)
  - Chosen: The kernel carries a one-line "no `.faffrc` resolved → run `/faff-onboard`" pointer; the heavy soft-offer (offer + decline-stub write + ensurers) lives only in `/faff-onboard` and the bare-`/faff` gateway.
  - Scope: Gateway first-run handling.
- **Security floors are universal kernel residents, never lane-scoped** (`security-floors-are-universal-kernel-residents-never-lane-scoped`)
  - Chosen: `Untrusted input (no-execute floor)` and `Blast-radius boundary` both stay in the kernel (Band A), Read by every lane; neither moves to a lane reference.
  - Scope: Any future gateway/skill content-placement decision.
- **Reference clustering defaults coarse, validated by contiguity_tax** (`reference-clustering-defaults-coarse-validated-by-contiguity-tax`)
  - Chosen: Group lane-scoped gateway content into few coarse references (one per consumer cluster), not many fine ones; split finer only when the prefix-planner's `contiguity_tax` shows a disjoint consumer set and a net win.
  - Scope: Gateway reference decomposition and future prefix-cache layering.
- **Relocation lemma — move a kernel block to a reference all its consumers already Read** (`relocation-lemma-move-a-kernel-block-to-a-reference-all-its-consumers-already-re`)
  - Chosen: When a gateway block's every consumer already Reads reference R, relocating that block from the kernel into R is a strict improvement and should be done: the kernel shrinks by the block's tokens; every carrier that does not Read R drops those tokens; every carrier that does Read R is token-neutral (it carried the block via the kernel before, via R now); and the under-read lint stays green with zero load-line edits because every consumer already declares R. The precondition to check before each move is `consumers ⊆ R-readers`.
  - Scope: any future gateway kernel/reference leaning (FAFF-970, FAFF-487, and later passes); the prefix-planner + tokenomics measurement confirms the real per-lane move.
