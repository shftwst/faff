## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — architectural

### [major]: Unreachable grade branch — the spec adds behaviour it explicitly defers the driver for
- claim: The spec adds a dedicated `grade()` branch for `spec-judge-discrimination` that reads `env.ruling`, but it simultaneously defers the live-driver adapter that would populate that env, and it adds no `eval/cases/` fixtures. The branch is therefore unreachable in any production path — it exists only as a unit-test target. This is over-built relative to the stated goal (making `validate-adapters` account for the seam), which is satisfied by the KIND + registry row + frontmatter alone. The `env.ruling` interface is invented without a producer, so its shape is unvalidated against reality and will likely need to be rewritten when the calibration ticket lands.
- evidence: Spec §2 "The gating N-sample live-driver adapter — excluded"; §8 "No `LIVE_KINDS["spec-judge-discrimination"]` adapter are introduced"; §4 "The grade branch" reads `env.ruling` but no producer is specified anywhere in the spec or the supplied context.
- predicted_consequence: The branch and its unit tests rot in isolation. When the calibration ticket adds the live-driver adapter, the actual env shape will differ from the spec's invented `env.ruling` (e.g., the adapter may pass a nested object, a different field name, or a pre-validated enum), forcing a rewrite of the branch and its tests — exactly the kind of churn the spec claims to avoid by importing the enum from `contract-defs.js`.
- spec_anchor: `4-how-behaviour`

### [major]: Silent redefinition of `covered` semantics without updating the registry
- claim: The registry defines `covered` purely as ">=1 case in eval/cases/" — nothing about execution entanglement or stochasticity. The spec argues `covered` is inappropriate because grading the judge is "execution-entangled" and "a recorded single-sample env cannot honestly certify a stochastic judge". This introduces a new rule (execution-entangled seams cannot be `covered`) that is not present in the registry's own definition, creating a semantic drift between the spec's rationale and the registry's documented contract. The registry comment is the SSOT for status meaning; the spec silently amends it.
- evidence: `eval/seam-registry.json` comment: "`status`: covered = >=1 case in eval/cases/; designed = registered, 0 cases yet". Spec §6: "covered: would require ≥1 `eval/cases/spec-judge-discrimination-NNN.json` black-box fixture graded against a recorded env. Con: grading the judge means actually RUNNING it over blinded case files — execution-entangled".
- predicted_consequence: A future ticket adds a single recorded-env fixture to `eval/cases/` for this kind (perhaps from one advisory run), and the registry marks it `covered` per its own definition — but the spec's new rule says it shouldn't be. The registry comment cannot resolve the contradiction, and `validate-adapters` C2 will pass the `covered` status with 1 case, silently violating the spec's stated intent.
- spec_anchor: `6-design-decision-rationale`

### [minor]: Cross-layer import from plugin internals couples eval-harness health to plugin refactors
- claim: `eval/grader.mjs` importing `SPEC_JUDGE_OUTCOMES` from `plugin/skills/faff/bin/lib/contract-defs.js` creates a hard dependency from the eval harness to a plugin's internal implementation file. The eval harness is a top-level system component; importing from a skill's `bin/lib` couples its load-time health to that plugin's internal structure. The spec justifies this as "single source", but the blast radius is asymmetric: a refactor of `contract-defs.js` (renaming the export, moving the file, splitting the module) breaks `eval/grader.mjs` at load time via `assertRegistryConsistent`'s fail-loud path, taking down the entire eval harness for a plugin-internal change.
- evidence: Spec §4 "SPEC_JUDGE_OUTCOMES is imported from `plugin/skills/faff/bin/lib/contract-defs.js` (`:494`)". The supplied `contract-defs.js` context shows it is a large, region-factory file with many exports; nothing in the eval layer currently imports from it.
- predicted_consequence: A routine refactor of `contract-defs.js` (e.g., extracting the spec-judge contract into its own module) causes `node -e 'import("./eval/grader.mjs")'` to throw, and the failure is reported as an eval-harness regression rather than a plugin change — misdirecting the fix and increasing maintenance cost.
- spec_anchor: `4-how-behaviour`

### [minor]: `designed` status with a committed corpus is a truthfulness mismatch
- claim: The registry derives `cases_present` live from `eval/cases/`, and the spec keeps the case-pair in the skill dir, so the registry will report 0 cases for this kind. The spec claims this is "honesty over coverage theatre", but the registry's `designed` status will actively hide the existence of the committed corpus — a reader sees `designed` + 0 cases and reasonably concludes no test material exists, when in fact two pinned cases with oracles are committed in the skill dir. This is a discoverability gap that undermines the spec's own honesty principle.
- evidence: `eval/seam-registry.json` comment: "`cases_present` is NOT stored — it is derived live from eval/cases/ so it cannot go stale". Spec §8 "No black-box fixture is added under `eval/cases/` for this kind (the committed pair stays in the skill dir)".
- predicted_consequence: A future maintainer auditing the registry sees `designed` + 0 cases, assumes the seam has no corpus, and either duplicates the case-pair effort or marks the seam `covered` with a hastily-added fixture — both outcomes the spec explicitly wants to avoid, but which the registry's own reporting actively invites.
- spec_anchor: `8-done-definition-of-done`


<!-- exit=0 -->
