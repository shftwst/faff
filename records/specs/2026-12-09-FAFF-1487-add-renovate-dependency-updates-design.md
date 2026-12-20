# FAFF-1487: Add Renovate dependency updates

> Spec: faffter-dark-nlspec · 2026-12-09 · interactive · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear FAFF-1487.

This specification defines repository dependency-update configuration for the build agent and reviewers. It covers the current npm projects, GitHub Actions and production governor image without changing shipped product behaviour.

## WHY

Dependency updates should enter the repository as bounded, reviewable pull requests. The repository currently has two npm manifests with lockfiles, GitHub workflow/action references and a production Docker base image, but no Renovate configuration. Add configuration and contributor guidance while preserving human merge authority and CI.

| Existing source | Managed dependencies |
|---|---|
| `plugin/skills/faff/package.json` and `package-lock.json` | Build-time TypeScript tooling |
| `website/package.json` and `package-lock.json` | Documentation site dependencies |
| `.github/workflows/` and `.github/actions/` | External GitHub Actions references |
| `operations/fly/governor/Dockerfile` | Production Node base image |

## OUT OF SCOPE

- Dependency version changes in this PR. Renovate proposes them after configuration is merged and the GitHub App is enabled.
- Installing or authorising the GitHub App, changing account permissions or proving its installation state. Contributor guidance records these operator prerequisites.
- Automatic merging, weakened required checks, changes to existing workflows or release automation.
- Dependency sources under `test/`, `testdata/` and `verification/`, which contain controlled fixtures and historical evidence. Future intentional coverage is added through configuration changes.
- New runtime dependencies, a new CLI command, or an LLM judgement seam.

## WHAT

**Chosen:** Add one conventional repository-root Renovate JSON configuration and a short dependency-updates section in `CONTRIBUTING.md`. Use Renovate's recommended preset and its npm, GitHub Actions and Dockerfile managers. This uses the hosted App's existing execution model instead of introducing a credential-bearing scheduled workflow.

**Chosen:** Limit discovery to the current sources in the WHY table and exclude fixture/history trees. Configuration must include both npm lockfiles and `.github/actions/` composite actions; local action references remain local references, not external dependencies. No existing manifests, lockfiles, Dockerfiles or workflows are edited by this delivery.

**Chosen:** Set repository-level `automerge`, `platformAutomerge` and `autoApprove` to false. End the local package-rule list with a catch-all guard using `matchPackageNames: ["/.*/"]` and setting the same three values to false. The guard applies to all package names without restricting manager identity, so it also protects a manager added later. This final rule overrides earlier matching preset package rules, so a future recommended-preset change cannot enable merging or approval for those updates. Enable semantic chore-style dependency PR titles and retain existing review, CI and branch protections; add no CI bypass.

## HOW

**Chosen:** Use a weekly Monday 00:00-06:00 UTC update window, at most five concurrently open routine dependency PRs and at most two newly created normal PRs per hour. Group routine non-major npm updates separately for the plugin tooling and website; group routine Actions updates separately from npm updates. Major upgrades remain separate from routine update groups; packages coordinated by the recommended preset may remain coordinated. Production image updates remain separately reviewable. Do not add automatic digest-pinning or other broad policy changes solely as part of enabling Renovate.

**Chosen:** Enable weekly lockfile maintenance for the managed npm projects, using the same UTC window. Contributor guidance explains the cadence, grouping, limits and manual-merge policy, and names the managed paths and fixture exclusions. It links to the official GitHub App installation instructions, notes that an authorised operator must grant access to this repository, and distinguishes a passing local check from activation of the hosted service.

**Chosen:** Validate the configuration using Renovate 45.25.2 with isolated Node 24.22.3 or a compatible supported Node runtime. Run a local-platform, extraction-only dry run against this checkout and save machine-readable discovery and resolved-policy evidence under the gitignored `.local-verification/renovate-1487/` directory, outside the committed product files. The effective-policy check must confirm that the final guard follows inherited package rules and leaves all three merge/approval flags false for every enabled manager, including when an earlier matching rule enables them. This proof must not require tracker or GitHub write credentials, resolve dependency upgrades, publish branches or create PRs. Document reproducible validation/extraction commands and the Renovate version used. If the validation tooling needs to be downloaded, that is a tooling prerequisite, not permission for external repository writes.


**Verification method.** Use Renovate 45.25.2's actual `applyPackageRules` matcher with the resolved configuration captured by local extraction. Exercise representative dependencies from each enabled manager, using the real manifest or workflow path, and assert the resolved `automerge`, `platformAutomerge` and `autoApprove` values are false. For the negative control, prepend a synthetic matching package rule that sets all three flags true before the repository's local rules, then apply those rules through the same matcher. Assert the final three flags are false for every enabled manager and for one currently disabled future-manager identity. The future-manager probe must not enable that manager in the repository configuration. Retain the checker source, extraction records and result log in `.local-verification/renovate-1487/`; no new committed checker or CI workflow is required.

## Scenarios

```
Given the repository contains the two current npm projects, external GitHub Actions and the production governor Dockerfile
When Renovate performs a local-platform extraction-only dry run using the repository configuration
Then discovery includes the plugin npm manifest, website npm manifest, external GitHub Action references and the governor base image
And discovery includes no dependency file under test, testdata or verification
```

```
Given an earlier matching preset package rule enables automatic merging or approval for a dependency update
When the repository configuration and matching package rules are resolved for any enabled manager or a future-manager control
Then automerge, platformAutomerge and autoApprove are false in the effective update policy
And the update remains a reviewable pull request requiring human merge
```

```
Given the repository configuration has been resolved by Renovate
When the effective settings and representative minor and major dependency rules are inspected
Then the timezone is Etc/UTC, the routine window is Mondays 00:00-06:00, and normal PR limits are two per hour and five concurrent
And weekly lockfile maintenance uses that window
And minor plugin, website and Actions updates select their separate routine groups while representative major updates do not select those routine groups
```

## Design decision rationale

- A hosted App plus repository configuration avoids adding a separate scheduled workflow and repository secret lifecycle.
- Bounded weekly batches keep dependency maintenance reviewable without mixing production image, Actions and npm changes in one update group.
- Local extraction proves that the intended sources are recognised. It does not prove App authorisation, future update availability or a hosted run.


## Methodology critique

Agile delivery: one cohesive maintenance increment. Configuration and contributor guidance ship together; no architectural decision record or dependency links are needed for this repository policy. App activation remains an operator prerequisite documented by the increment, not a build blocker or a human acceptance criterion. No further slicing is needed.

## Open questions and assumptions

No blocking decisions remain. GitHub App access is an operator activation step documented by this delivery, not a prerequisite for implementing or verifying the repository configuration.

## DONE

- [ ] Repository-root Renovate configuration passes the selected Renovate release's strict configuration validator, including preset resolution; evidence identifies the tool version.
- [ ] Local-platform extraction evidence contains the two managed npm manifest paths, at least one external GitHub Action and the production governor Dockerfile's Node base image, with no dependency files from the excluded fixture/history trees.
- [ ] Repository-level merge/approval flags are false; the final catch-all package rule matches all package names without a manager restriction and sets `automerge`, `platformAutomerge` and `autoApprove` to false. Saved effective-policy evidence confirms these values remain false for every enabled manager and the future-manager control even after an earlier matching rule enables them.
- [ ] Configuration defines the UTC weekly window, concurrency/rate limits, separate routine npm groups for plugin and website, separate routine Actions grouping, major-update separation and weekly lockfile maintenance described in HOW.
- [ ] Contributor guidance names managed sources and exclusions, explains scheduling/grouping/manual merges, provides reproducible validation and local extraction instructions, and distinguishes operator App activation from repository validation.
- [ ] The delivery changes configuration, contributor guidance and its spec/evidence only; dependency manifests, lockfiles, workflows, Dockerfiles, existing required checks and product code retain their pre-change bytes.

## Integration smoke

Run configuration validation, local extraction and the effective-policy check against the candidate tree, saving results in `.local-verification/renovate-1487/`. Inspect the resulting dependency-file set and resolved update policy, including the earlier enabling-rule control. Confirm that the managed sources are present, fixture/history paths are absent and automatic merging is disabled. No hosted write or actual dependency upgrade is needed for this smoke test.

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","self_review":[],"decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}]}
```
