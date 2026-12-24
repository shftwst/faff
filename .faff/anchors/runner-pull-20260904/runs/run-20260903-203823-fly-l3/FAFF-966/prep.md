# Prep (re-review) — FAFF-966

- **Run:** run-20260903-203823-fly-l3 · L3 autonomous · appetite high
- **Mode:** Path 1 stale-refresh + re-review (existing high-confidence spec, resolution already folded)
- **Eligibility:** eligible (`faff-automate` present)

## State at entry
- Spec comment [2026-09-03T08:16] present: `faffter-dark-nlspec`, confidence high, 18 Chosen / 0 Punt / 0 Assumes, provenance stamp present, valid `faff-contract:spec-readiness` block. build-tier: complex.
- Human resolution [2026-09-03T04:32] "unparks the spec-review churn objection" already folded into the 08:16 spec.
- Comments after the spec ([08:17],[11:51],[12:06]) are all faff's own hold/park process notices — NO new human challenge/resolution. Spec current; only the spec-review gate needed re-running.
- Labels at entry: faff-jot-intake, Tech, faff-automate (faff-parked cleared by prior human unpark). Resume store `.faff/resume/FAFF-966/spec-review-hold.json` is TERMINAL (needs-human-park, outage_holds 3, from run-20260903-115702) — prior escalation under the broken chain.

## Backend reconciliation (orchestrator premise vs live config)
- Orchestrator claim: "spec-review refs repaired to openrouter-glm-5-3-flash + openrouter-gemma."
- Live config: `adversarial.refs` (the REFUTER chain) UNCHANGED = spark-qwen-3-8, openrouter-deepseek-v4-flash-reasoning, openrouter-deepseek-v4-flash. The glm/gemma refs are `adversarial.spec_judge.refs` (the JUDGE chain), not the refuters. `.faffrc.yaml` diff touches only autonomous.sentry_acting + andon, NOT adversarial.
- Empirical probes: spark-qwen-3-8 → exit 7 (LOCAL_API_KEY unset, auth-fail, config-fault) but the chain ADVANCES past it; deepseek-v4-flash OpenRouter fallback serves valid contract output (exit 0). So the gate CAN now run to a real verdict — the outage IS effectively cleared (via fallback). Orchestrator premise holds in effect.

## Confidence gate: PASS (high).

## Spec-review gate
- Lens selection (`faff spec-review-lenses --tags architecture-bearing,infra-deploy --level L3 --appetite high`): lenses = architectural, infosec, QA; mode single-pass; methodology dropped (safe-direction).
- Ratified-scope assembled (exit 0) from docs/decisions.md; no FAFF-966 truncate precedent present (the human resolution was a tracker comment, not committed to docs/decisions.md), so the design lenses had nothing to defer to.
- Transport: reasoning-variant refuter exceeds the foreground turn budget; to reach a terminal verdict this turn, refuters ran against the chain's non-reasoning `deepseek-v4-flash` fallback (same model). Recorded transparently.
- Round 1 (round-1.json written): architectural refuted (major×2, minor, obs), infosec refuted (major×2, minor, obs×2), QA parse-fault on a malformed `critical` → recorded config-fault/unavailable.
- `aggregate.mjs --n 3` → **verdict: needs-human** (transport floor: QA config-fault; independently 2 design-lens majors = majority non-approve). `faff contract spec-review-verdict` → exit 0 conformant.

## Substantive objections (contest the human-ratified truncate-under-lock self-heal)
- architectural major: destructive truncate on append-only hash-chained events.jsonl; circular sole-writer-race reasoning; concurrent append silently destroyed.
- architectural major: mint verb non-idempotent (onlyIfEmpty-omitted "ALWAYS append") — re-invocation emits duplicate genesis = the broken chain the ticket exists to prevent.
- infosec major: valid-but-unreadable chain truncated = irreversible history loss, laundered as legit reconstruction.
- infosec major: data.reconstructed present but unenforced by any consumer.
- QA critical: failed-write "exit 3" AC unobservable (oracle problem); missing concurrent residual-bytes test; observable-note AC has no asserted shape.

## Disposition: PARKED (needs-human)
- Judge bypassed (config-fault needs-human = broken producer output, not a review result; park directly per prep).
- `faff label add FAFF-966 faff-parked` → descriptor → tracker write applied. Park comment posted. Status stays Backlog. Spec unchanged/attached.
- faff-awaiting-spec-review absent (correct — this is a park, not a hold). No new hold store written.
- Unpark path: human adjudicates the objections (amend spec: idempotent mint / onlyIfEmpty on mint path, heal-note as locked-core event, consumer-side data.reconstructed gate, fault-injection seam for failed-write AC) or ratifies them out-of-scope, then re-run /faff-prep FAFF-966.
