## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — infosec

### observation: both-keys oracle silently drops the `outcome_not` constraint
- claim: The grade branch's `IF … ELSE IF` structure means an oracle carrying **both** `outcome` and `outcome_not` keys is graded by the `outcome` arm alone — the `outcome_not` half is never evaluated, a latent fail-open in the grader's oracle validation. The spec's edge-case list only covers the "neither key" malformed case (clean FAIL), not the both-keys case.

- evidence: Spec §4 step  ́3–4: `IF o has outcome: ok := (ruling === o.outcome)` / `ELSE IF o has outcome_not: …` — a both-keys oracle takes the first arm and never reaches the second. The committed `oracles.json` pair each carries exactly one key, so today's corpus is unaffected; the gap is in the branch's structural handling of a future malformed oracle, not in any committed file.

- predicted_consequence: a future edit to `oracles.json` that accidentally adds a second key to a case would silently weaken that case's oracle to the `outcome` half alone — e.g. `{ "outcome": "AFFIRM_SPEC", "outcome_not": "AFFIRM_SPEC" }` would PASS on `AFFIRM_SPEC` despite the contradiction — a fail-open misgrade in the eval signal. Not attacker-reachable today (the oracles are committed repo files, not untrusted input), so advisory only, non-gating.

- spec_anchor: `4-how-behaviour`


<!-- exit=0 -->
