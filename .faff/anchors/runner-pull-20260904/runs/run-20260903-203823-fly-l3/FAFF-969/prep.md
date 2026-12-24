# Prep resume — FAFF-969 (autonomous L3, run-20260903-203823-fly-l3)

## Outline
- Gloss: split `adr.mode` so ADR recording is unconditional and only supersession keeps a dial.
- Status: Backlog → parked (faff-parked).
- About: config-semantics + gate redesign across faff-prep/faff-graft/adr.js/config.js.

## Mode
Scenario B resume-at-review-gate. Existing high-confidence spec durable on tracker (comment 76326bab, 2026-09-03T08:27, confidence: high, build-tier: complex). Human resolution (2026-09-03T04:57) already folded (closed 4 punts). No post-spec challenge/resolution comments (only prior faff-prep hold/park notices). Spec production + already-shipped/premise gate skipped per resume rule.

## Prior state
Prior run escalated to needs-human-park at 3/3 turn-budget holds due to a spec-review backend OUTAGE (spark host unresolvable + DUMMY_API_KEY; deepseek fallbacks returning content:null). Orchestrator cleared faff-parked and re-queued this run because the backend was reported repaired.

## Spec-review gate (this run)
- spec-readiness consumer-fold: exit 0 (conformant, confidence high, 8 chosen + 1 assumes).
- Backend: spec_review consumer resolves to [spark-qwen-3-8, deepseek-v4-flash-reasoning, deepseek-v4-flash]. spark (LOCAL_API_KEY unset → empty) and deepseek-reasoning (content:null) fail through; deepseek-v4-flash (reasoning disabled) tail NOW SERVES valid content. Chain healthy again.
  - NOTE: glm/gemma refs in .faffrc are under adversarial.spec_judge, NOT adversarial.spec_review; spec_review still uses the top-level adversarial.refs chain. It cleared only because the deepseek tail recovered.
- Lens selection: tags=[config,architecture-bearing,pure-logic] → lenses [architectural,infosec,QA], mode single-pass (L3/high). methodology skipped.
- Ratified-scope: assembled exit 0 (docs/decisions.md precedents; no PRD container).
- Fan-out (47s, within 300s turn budget): architectural exit0, infosec exit0, QA exit0 (all served by deepseek chain[1]).
- parse-refutation: infosec exit0 (refuted, critical+2major+minor), QA exit0 (refuted, major+minors+2obs), architectural PARSE-FAULT exit1 (deepseek emitted a malformed major block missing `evidence`) → recorded unavailable/config-fault per the fixed transport floor.
- aggregate.mjs --n 3: verdict = needs-human (transport floor from architectural config-fault; carries infosec critical→blocker + majors + architectural blocker placeholder).
- consumer-fold faff contract spec-review-verdict: exit 0, conformant.

## Routing
needs-human (routing table) → park + surface objections for /faff-wtf. Judge bypassed (config-fault needs-human parks directly; not a loop-cap would-be-park). round-1.json written (round_recorded true). pinned-reviewer captured (winner_index 1). inflight marker opened/closed.

## Actions
- faff-parked label added (label-op descriptor via faff label add, applied via tracker save_issue).
- Park comment posted (id f69551f2) with the 11 lensed objections + operator note on the spec_judge/spec_review refs misplacement.
- Stale terminal spec-review-hold.json removed (outage resolved). faff-awaiting-spec-review was not present.

## Return
parked — spec-review needs-human (real verdict, backend healthy). Not promoted. Confidence high (unchanged). Spec durable.
