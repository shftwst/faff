# faff-prep (autonomous, resume-at-spec-review) — FAFF-933

Run: run-20260903-213310-fly-l3 (L3). Disposition: **parked** (spec-review needs-human).

## Context
- Resume of a durable, high-confidence, build-tier `complex` spec (refreshed by run-20260903-203823). Spec NOT re-produced from scratch; resumed at the spec-review gate.
- Eligibility: `faff eligible` = true (faff-automate present). Status: Backlog.
- Adversarial backend chain (spec_review = faffter-dark-spec-review): primary spark-qwen `LOCAL_API_KEY` unset (auth-fails), leaned on OpenRouter deepseek fallback. OPENROUTER_API_KEY present.
- Lens selection (surface = pure-logic, L3, appetite high): architectural + infosec + QA (methodology dropped). mode single-pass; occupant ran adversarial per-lens refuters via fan-out.mjs.

## Spec-review loop (4 rounds, in-place re-plan on design-lens reject-approach)
- R1: reject-approach, 15 gating (arch 2maj/1min; infosec 2min; QA 5maj/5min). churn n/a.
- R2 (after fixes): reject-approach, 11 (arch 1maj/2min; infosec 1min; QA 2maj/5min). churn=false; convergence=true (15->11).
- R3 (after fixes): reject-approach, 9 (arch 3min; infosec 1min; QA 1maj/4min). churn=false; convergence=true (15->11->9, strictly decreasing, blocker-free, no new lens).
- R4 (after fixes + simplification: dropped shape_drift guard + the wrong tokens_at_start suppression clause; added ledger-string sanitization; fixed --session-id scenario; added per-model/cost/per_issue assertions): architectural + infosec returned valid refutations (arch 1maj/3min; infosec 1min); QA lens hit transport-floor outage (deepseek empty-content exit 11; spark-qwen fallback auth-unset -> chain exhausted). In-turn QA retries failed (empty/killed). Aggregate -> needs-human. NOT coerced to approve.

## Verdict + routing
- Round-4 founded verdict: needs-human (transport floor from QA config-fault outage + standing arch/infosec objections). Consumer-fold (faff contract spec-review-verdict) routed needs-human -> park.
- Two independent grounds for human: (a) spec converges but does not clear the strict-majority adversarial gate after 4 in-place re-plan rounds; (b) under-configured adversarial fallback chain (LOCAL_API_KEY unset) — a single deepseek transient exhausts it.

## Artifacts
- Fully revised spec (folds ~13 objections across 4 rounds): FAFF-933/spec-review/spec.md
- Per-lens transcripts: FAFF-933/spec-review/round-{1,2,3,4}-{architectural,infosec,QA}.md
- Round records: round-{1,2,3,4}.json ; verdict blocks: verdict-*.txt
- Durable spec on tracker UNCHANGED (round-1 refreshed version). Park comment posted (id 562b73b6). faff-parked applied; status stays Backlog.

## To unpark
1. Fix adversarial fallback config (set LOCAL_API_KEY, or add a reachable second fallback).
2. Rule on standing objections (mostly in-place-fixable spec-precision: §1 estimate-path qualification; --by model/class estimate-path warning; session-id path sanitization; plus two scope/taste fold-complexity calls).
3. Re-run /faff-prep FAFF-933, or accept spec as build-ready and carry objections into build.
