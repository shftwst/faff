# FAFF-1522: An accepted code-blind holdout of a faff CLI change judges nothing in faff's own repository, because the environment step has nothing to stand up

> Spec: faffter-dark-nlspec · 2026-12-31 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1522.

This is the design spec for FAFF-1522. It is written for the agent that builds the change and for the operator and reviewers who approve it. File and line references were read at commit `cf6e15890` on 31 December 2026, except the merge gate list in section 1, whose line numbers are from `f55fdd0ab` (the same day, after pull request 1721 merged) and are labelled there. `lib/` means `plugin/skills/faff/bin/lib/`.

The spec covers one slice: the holdout offer tells the operator, before they answer, when nothing can be stood up. The ticket's four design questions were decided by the operator on 31 December 2026; section 7 records each decision with the options that were on the table.

## 1. WHY: problem and principles

The code-blind holdout is a check in which a separate evaluator, which never sees the code, judges a spec's machine-checkable criteria against a running copy of the change. Three steps are involved:

```
build start                      after the build                     merge
-----------                      ---------------                     -----
faff holdout offer        ->     environment step stands      ->     merge gate reads
 asks the operator               up a running copy                   the holdout result
 accept: holdout-marked          evaluator judges criteria
 scenarios are withheld          against it
 from the builder
```

In faff's own repository the middle step has nothing to work from, and neither the first nor the last step knows that.

**Problem statement.** `faff holdout offer` asks the operator whenever the spec has criteria to judge, and reads nothing about whether an environment can be stood up (`lib/holdout-handoff.ts` lines 59 to 99). In this repository an accepted offer withholds the holdout-marked scenarios from the builder, the environment step fails, no evaluator runs, and the merge gate does not refuse. This change makes the offer read the files the environment step works from and tell the operator, before they answer, when there are none.

What was observed, three times:

| Build | Date | What happened |
|---|---|---|
| FAFF-1490 (a git-ignored local config overlay can turn off the merge gate's custody stamp requirement) | 27 December 2026 | Offer accepted, one scenario withheld, environment step failed, nothing judged |
| FAFF-1510 (add the review acceptance file and its stamp event to the evidence schemas) | 28 December 2026 | Offer accepted, environment handle failed, no evaluator, no holdout record |
| FAFF-1493 (the git-only merge gate's already-merged shortcut writes a merge record without checking acceptance, review, holdout or integrity) | 31 December 2026 | Offer accepted, 6 scenarios withheld, the run ledger recorded that no environment stood, the cases were checked only by the builder's tests |

What the merge gate does afterwards, read from the code (the ticket listed this as unchecked). The line numbers in this list are from `origin/main` at `f55fdd0ab`, after pull request 1721 merged:

1. `resolveCanRun` (`lib/merge-gate-floor.js` lines 622 to 627) reads the run ledger's recorded fact that the environment did not stand. With that fact `false` and no holdout record on disk it returns `absent`.
2. `resolveHoldoutPosture` (`lib/contract-defs-floor.js` lines 68 to 79) turns any `absent` capability into `pass-through`. This holds whether or not an evaluator cage was promised. Only a faulted read gives `strict`.
3. `resolveHoldoutLeg` (`lib/merge-gate-floor.js` lines 635 to 640) then reports the holdout as `not-applicable` without reading a verdict, and `decideFloor` refuses only under `strict` (`lib/contract-defs-floor.js` lines 123 to 124).
4. The merge gate does not read the offer marker.

So after an accepted offer and a failed environment step, the withheld scenarios are absent from the builder's copy of the spec, unjudged by the holdout, and no merge gate check stops the merge at any level. The only trace is the label `no-born-verifiable-dod-or-standable-sut` on the merge record.

**Design principles**

- **The offer never decides for the operator.** The graft procedure says "Never infer consent or decline" (`plugin/skills/faff-graft/SKILL.md` line 142). The offer may add information to the question. It may not answer it.
- **Say "nothing can be stood up" only when that is certain.** The notice is shown only when the default environment provisioner is configured and every file it works from is absent. Any doubt gives no notice and today's behaviour.
- **Behaviour goes in the command.** `plugin/skills/faff-graft/SKILL.md` is one of three files whose byte growth fails `faff prose-size check` (`lib/prose-size.js` line 16). The question and the notice are text the command returns.
- **A repository with something to stand up sees no change in the decision.** The ticket requires that such a repository gets the offer and the holdout it gets today.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `lib/holdout-handoff.ts` | TypeScript | Holds `cmdHoldoutOffer`, which this change extends |
| `lib/spec-commit.ts` lines 138 to 153 | TypeScript | `holdoutDisposition` reads the offer marker and decides whether scenarios are withheld. Not changed |
| `lib/profile.js` lines 313 to 337 | JavaScript | `faff profile show`: how an infra profile is found, and exit 3 when there is none |
| `lib/env.js` lines 288 to 296 | JavaScript | `envResolveAppOverride`: the four compose file names looked up at the repository root |
| `lib/manifest.js` line 85 | JavaScript | `validateManifest`, the binding manifest check |
| `lib/config-core.js` line 23 | JavaScript | Default occupant of the `env` slot, `faffter-noon-env-compose` |
| `plugin/skills/faffter-noon-env-compose/SKILL.md` line 22 | Skill prose | With no proposal, no profile and no compose file the provisioner emits a handle that is not ready |
| `plugin/skills/faff-beep-boop/SKILL.md` lines 264 to 271 | Skill prose | The holdout procedure graft reuses, including the rule that a malformed architecture proposal is treated as absent |
| `test/holdout-handoff.test.mjs` | JavaScript | Existing tests of the offer |

**Scope statement.** The change is in the `faff holdout offer` command and the one sentence of the graft procedure that tells the agent what to ask.

## 2. OUT OF SCOPE

| Item | Why it is excluded | Where a later ticket would extend it |
|---|---|---|
| A surface the environment step can provision for the faff CLI | Follow-up work by the operator's decision in section 7; needs a trial before a design | A committed binding manifest, `plugin/skills/faff/bin/faff-bridge-node.mjs`, `plugin/skills/faffter-noon-env-code-interface/SKILL.md` |
| What happens to withheld scenarios when an accepted holdout judges nothing at run time | Its own ticket by the operator's decision: FAFF-1611 (withheld scenarios are checked by nobody when an accepted holdout judges nothing at run time). Every option changes the spec commit, the graft loop or the merge gate | `lib/spec-commit.ts`, graft Step 8c, `lib/merge-gate-floor.js` |
| Library-only subjects | FAFF-1237 (the holdout environment cannot reach library-only subjects without a committed binding manifest) covers them | `.faff/binding-manifest.json` and the bridge |
| The decision recorded for automated runs | The ticket is about an operator who accepts. `auto` and `skip` are recorded as today, with the new fact added to the marker | `cmdHoldoutOffer` lines 81 to 82 |
| The merge gate | This slice does not change what the gate refuses | `resolveCanRun`, `resolveHoldoutPosture` |
| Environment failures when a source exists (Docker unavailable, a health check that never passes) | The offer cannot know them at build start | Graft Step 8c and FAFF-1611 |
| Environment provisioners other than the default | A replacement occupant of the `env` slot may need none of the four files, so the offer reports `unknown` for it | `readEnvironmentSources` in the new module |

## 3. WHAT: vocabulary, types and interfaces

**Vocabulary**

| Term | Definition |
|---|---|
| Environment source | One of the four inputs the default provisioner can build an environment from: an architecture proposal in the spec, an infra profile, a compose file at the repository root, a binding manifest |
| Withheld count | Counted in criteria, not scenarios: a scenario with several holdout-marked criteria adds each of them. The number of holdout-marked criteria in the full spec, which is what an accept removes from the builder's copy (`dodClassify(...).holdout_counts.holdout`, `lib/admissibility.js` lines 335 to 336) |
| Notice | The text the offer returns when no environment source exists, for the agent to show the operator before the question |

**Types**

```
ENUM SourceState:
  present     # found and usable
  absent      # not there
  unusable    # there, but it does not parse or does not validate
  unread      # the read failed before this source was established

ENUM EnvironmentState:
  none        # default provisioner configured and all four sources absent
  some        # default provisioner configured, every source read, and at least
              # one source present
  unknown     # anything else: another provisioner is configured, or no source is
              # present and at least one is unusable, or a read failed

RECORD EnvironmentSources:
  state: EnvironmentState
  env_slot: String                      # the configured occupant of slots.env
  sources:
    architecture_proposal: SourceState  # present | absent | unread
    infra_profile: SourceState
    compose_file: SourceState           # present | absent | unread
    binding_manifest: SourceState

  CONSTRAINT state == none  IMPLIES env_slot is the default AND every source == absent
  CONSTRAINT state == some  IFF env_slot is the default AND no source == unread
                                AND at least one source == present
  CONSTRAINT env_slot is not the default  IMPLIES state == unknown
  CONSTRAINT any source == unread  IMPLIES state == unknown
  CONSTRAINT no field holds a filesystem path
```

How each source is read:

| Source | `present` | `absent` | `unusable` |
|---|---|---|---|
| `architecture_proposal` | The spec text has a fenced block opened by `faff-contract:architecture-proposal` whose body parses as JSON | No such block, or the body does not parse (the holdout procedure treats a malformed block as absent, `plugin/skills/faff-beep-boop/SKILL.md` line 264) | Not used |
| `infra_profile` | `profileSources(root, config)` reports a stored profile that parses or a non-empty `infra` override. That function is extracted from `faff profile show`, which calls it too, so the two conditions have one home (today they are inline, `lib/profile.js` lines 314 to 336) | Neither | The file exists and does not parse, and there is no `infra` override |
| `compose_file` | One of the names in `ENV_COMPOSE_NAMES` exists at the repository root. The list is exported from `lib/env.js` and `envResolveAppOverride` iterates the same constant (today the four names are inline at line 289) | None exists | Not used |
| `binding_manifest` | `.faff/binding-manifest.json` exists, parses, and `validateManifest` returns no violations | The file does not exist | The file exists and does not parse or has violations |

**One home for each lookup.** The new module holds no file name list and, with the one exception in the last row, no parse rule of its own. It calls what the commands already use:

| Source | Lookup the module calls | Change to the existing module |
|---|---|---|
| `infra_profile` | `profileSources(root, config)` in `lib/profile.js` | Extract the stored-file and override conditions of `faff profile show` (lines 313 to 337) into this exported function; `show` calls it. No behaviour change |
| `compose_file` | `ENV_COMPOSE_NAMES` in `lib/env.js` | Export the four names as a constant; `envResolveAppOverride` iterates it. No behaviour change |
| `binding_manifest` | `validateManifest` in `lib/manifest.js` | None; it is exported today |
| `architecture_proposal` | The fence tag `faff-contract:architecture-proposal` | None. No command extracts this block from a spec today (the `lib/` modules only validate a block handed to them), so the fence scan and JSON parse in the new module are the one exception to this table. The rule that a malformed block counts as absent is written in `plugin/skills/faff-beep-boop/SKILL.md` line 264 |

Both edits are small changes to existing JavaScript modules, so they stay JavaScript.

**Chosen:** reuse the commands' lookups, and state the limit that remains. The list of *which* sources the default provisioner consults lives in the prose of `plugin/skills/faffter-noon-env-compose/SKILL.md`, which no command reads, so a provisioner that later gains a fifth input is not caught by any test here. Two things bound the harm: the notice says the holdout "is expected to" judge nothing and never that it cannot, and it only advises, so the operator can still accept. A committed input list that a lint checks against the skill's prose was the alternative; it adds a lint, a file and an edit to a size-capped skill. Operator decision of 31 December 2026, after the architecture reviewer's round 1 objection. (ratified: human)

**Command output.** `faff holdout offer` keeps its flags, exit codes and decision logic. Its two outputs gain fields.

```
RECORD OfferAsk:                 # stdout when the operator must be asked; no marker is written
  action: "ask"
  question: String               # "Run the code-blind holdout after build completes? (y/n)"
  notice: String?                # present when environment.state == none, or for the
                                 # broken-source case below
  next: String                   # instruction to the agent, see section 4
  judged_count, integration_count, delegated_count: Integer   # unchanged
  withheld_count: Integer
  environment: EnvironmentSources

RECORD OfferMarker:              # <run-dir>/<issue>/holdout-offer.json, also printed with action "recorded"
  issue, source_sha256, decision, attended,
  judged_count, integration_count, delegated_count, decided_at   # unchanged
  withheld_count: Integer        # new
  environment: EnvironmentSources  # new
```

When the output is `recorded` and the decision is `accept`, the printed object also carries `notice` whenever one applies: the "nothing can be stood up" notice for state `none`, or the broken-source notice. This is the only place a pre-accepted run shows either. The marker file never stores `notice`.

**Broken-source notice.** When the default provisioner is configured, no source is present or unread, and at least one is `unusable`, the state stays `unknown` and the offer prints a second, hedged line in the same `notice` field, with the same sentence about `W` after it when `W` is greater than 0:

```
An environment source was found in this checkout but could not be used (<names of the unusable sources, comma-separated: infra profile, binding manifest>). If you accept, the holdout may judge nothing (criteria to judge: J; withheld from the builder: W).
```

**Chosen:** add the hedged line for this one case. The default provisioner cannot use a profile that does not parse or a manifest that fails validation, so staying silent hides the case most like `none`. The line says "may", not "is expected to", and names only source kinds, never a path. A failed read (`unread`) and a replacement provisioner still get no notice. Operator decision of 31 December 2026, after the security reviewer's round 3 finding. (ratified: human)

**Notice text.** With `J` the judged count and `W` the withheld count:

```
Nothing in this checkout can be stood up for the holdout: the spec has no architecture proposal, and there is no infra profile, compose file or binding manifest. If you accept, the holdout is expected to judge nothing (criteria to judge: J; withheld from the builder: W).
```

When `W` is greater than 0, this sentence follows after one space:

```
The withheld ones would be checked by neither the builder nor the holdout. If you decline, they stay in the builder's acceptance checks.
```

**New module.** `lib/holdout-environment.ts`, in the `factory` region, with its committed `.js` emit. It exports:

```
INTERFACE holdout-environment:
  classifyEnvironment(env_slot, default_slot, sources) -> EnvironmentSources   # pure
  readEnvironmentSources(root, spec_text, config) -> EnvironmentSources        # file reads; never throws
  environmentNotice(environment, judged_count, withheld_count) -> String?      # pure; text for state none and for the
                                                                               # broken-source case, else null
```

**Design decisions**

**Chosen:** the fact is reported inside `faff holdout offer`; no new command or subcommand is added. The offer is the only place the operator is asked, and the ticket's third acceptance arm is "told before answering the offer". A separate read command has no caller in this slice.

**Chosen:** the new fields are added to the marker in every decision (`accept`, `decline`, `auto`, `skip`), not only when the notice fires. The readers of the marker select named fields and ignore the rest (`lib/spec-commit.ts` lines 138 to 153; graft Step 8c reads `attended` and `decision`), so the addition breaks no reader, and a later reader can tell what the offer knew.

**Chosen:** the marker and the outputs carry source states and never a path. The marker sits in the run directory, and the rule that nothing handed towards the evaluator carries a path into the code (`plugin/skills/faffter-noon-env-code-interface/SKILL.md` line 57) is kept by construction.

## 4. HOW: behaviour

`cmdHoldoutOffer` reads the environment sources once, after it has classified the spec, and adds the result to whatever it prints and writes. The decision ladder at `lib/holdout-handoff.ts` lines 80 to 89 is not changed.

```
PROCEDURE read_environment_sources(root, spec_text, config):
  1. env_slot := config value of slots.env, or the registered default when unset
  2. sources.architecture_proposal := present IF spec_text has a parseable
       faff-contract:architecture-proposal fenced block ELSE absent
  3. sources.infra_profile, sources.compose_file, sources.binding_manifest :=
       per the table in section 3, each read under root
  4. RETURN classify_environment(env_slot, default_slot, sources)
  ON any unexpected error in steps 1 to 3:
       RETURN { state: unknown, env_slot (or "" if unresolved), sources read so far as read,
                every source not yet read: unread }

PROCEDURE classify_environment(env_slot, default_slot, sources):
  1. IF env_slot != default_slot: state := unknown      # the four sources say nothing
                                                        # about another provisioner
  2. ELSE IF any source == unread: state := unknown
  3. ELSE IF any source == present: state := some
  4. ELSE IF every source == absent: state := none
  5. ELSE: state := unknown                             # an unusable source, none present

**Chosen:** the occupant and an unread source are checked before any source's presence. A replacement provisioner may use none of the four files, so a present file proves nothing about it; and a read that failed part-way has not established the full set. The error path in `read_environment_sources` returns `unknown` with the sources it did read, which this order agrees with. The notice is shown only for `none`, so the order changes the recorded state and never the notice.
```

```
PROCEDURE holdout_offer (changes only):
  1. counts, withheld_count := classify(full spec)          # withheld_count = holdout_counts.holdout
  2. environment := read_environment_sources(root, spec text, loaded config)
  3. notice := environment_notice(environment, judged_count, withheld_count)
  4. Run the existing decision ladder unchanged.
  5. IF the ladder reaches "ask":
       print { action: "ask", question, notice (only if non-null), next, counts, withheld_count, environment }
       exit 0, write no marker                              # as today
  6. ELSE:
       write marker := existing fields + withheld_count + environment
       print { action: "recorded", marker fields, notice (only if decision == accept AND notice non-null) }
       exit 0
```

`next` is one of two fixed strings:

| Case | `next` |
|---|---|
| `notice` present | `Show the operator the notice, then the question, and stop. Only pass --answer with their explicit reply.` |
| No `notice` | `Put the question to the operator and stop. Only pass --answer with their explicit reply.` |

**Graft procedure.** In `plugin/skills/faff-graft/SKILL.md` line 142, the words

```
On `ask`, ask "Run the code-blind holdout after build completes? (y/n)" and
```

become

```
On `ask`, show its `notice` if present, ask its `question` and
```

Nothing else in that file changes. The replacement is shorter than the text it replaces, so the file does not grow.

**Operator documentation.** The `holdout offer` row in `docs/guide/cli.md` (line 631) gains one sentence: on `ask` the output carries the question and, when nothing can be stood up, a notice to show first.

**Edge cases and error handling**

| Case | Behaviour |
|---|---|
| `judged_count` is 0 | Decision `skip` as today. `environment` and `withheld_count` are still recorded. No notice |
| The operator answers yes after the notice | Decision `accept` is recorded as today. The answer is theirs |
| The run pre-accepts the holdout (`--holdout`, or `verification.holdout: true`) and the state is `none` | Decision `accept` as today, with `notice` in the printed output. No question is asked, because none is asked today |
| Automated mode | Decision `auto` or `skip` as today. `environment` is recorded. `notice` is not printed |
| A configured `env` occupant other than the default | State `unknown`, no notice |
| An unusable profile or manifest and no present source, default provisioner | State `unknown`, the broken-source notice |
| An environment read throws | State `unknown`, no notice. The offer still exits as it would have |
| Config cannot be loaded | Exit 2 as today: line 78 already loads the config inside the same `try` |

**Failure modes**

- **A hidden notice.** A source counts as present by the commands' own lookups, and a compose file counts by its name alone, so an empty or planted `compose.yaml` at the repository root gives state `some` and no notice. How it would show: a marker with `environment.state: some` on a run whose ledger records that no environment stood.

  **Chosen:** keep the lookups as they are and treat the notice as an aid for the operator, not a control. The offer runs at build start, before the spec commit and before any builder is dispatched (`plugin/skills/faff-graft/SKILL.md`, the holdout offer precedes Step 4), so on a first build no builder exists to plant a file. A process that can already write to the checkout can also change `slots.env` or the config, and a hidden notice leaves exactly today's behaviour. Counting only tracked files would report "nothing" where an untracked file does stand an environment up, and parsing the compose file puts a parse rule back in the offer. FAFF-1611 owns the control: what happens when an accepted holdout judges nothing. Operator decision of 31 December 2026, after the security reviewer's round 3 finding. (ratified: human)
- **A false "nothing can be stood up".** The offer reads sources under the root that `findRoot()` resolves from its working directory. The infra profile is a git-ignored file in this repository (`.faff/.gitignore` ignores everything under `.faff/` except a named list). If the offer runs in a worktree without the profile and the environment step later reads one from another checkout, the notice is wrong. How it would show: a marker with `environment.state: none` on a run whose ledger records that the environment stood. What it means: narrow the read to the checkout the environment step uses, as a follow-up fix. The wording "in this checkout" and "is expected to" is chosen so the notice is still true.
- **The default provisioner gains an input.** The four sources are the ones its skill names today. If it later consults a fifth, the offer can record `none` when an environment exists. How it would show: the same signal as above, a marker with `environment.state: none` on a run whose ledger records that the environment stood. What it means: add the source to the new module in the same change that adds it to the provisioner.
- **The agent does not relay the notice.** The notice reaches the operator only if the agent follows the one sentence in the graft procedure and the `next` text. How it would show: an operator who accepted on a `none` run and says they were not told. What it means: the relay needs a mechanical check, for example the offer refusing `--answer` on a `none` run without a flag that says the notice was shown. That is a larger change and is not built here.
- **The notice is rarely seen.** Runs that pre-accept the holdout are never asked, and automated runs have no operator present. This slice gives those runs a recorded fact and nothing more.

**Anti-patterns**

**Anti-pattern:** recording `decline` or `skip` because nothing can be stood up. Why: the graft procedure forbids inferring a decline, and `skip` withholds the scenarios just as `accept` does (`lib/spec-commit.ts` line 150), so it would not return them to the builder.

**Anti-pattern:** showing the "nothing can be stood up" notice when a source is unusable, or any notice when another provisioner is configured or a read failed. Why: the offer would be claiming something it has not established.

**Anti-pattern:** adding the notice wording to `plugin/skills/faff-graft/SKILL.md`. Why: the file fails `faff prose-size check` on growth, and the command can carry the text.

**Anti-pattern:** a new `--selftest` block for the new module. Why: `AGENTS.md` lines 68 to 70 require new tests in `test/` under `node --test`.

## Rule inventory

| Prose rule | Command behaviour | Covering test | Disposition |
|---|---|---|---|
| `ask "Run the code-blind holdout after build completes? (y/n)"` | `faff holdout offer` returns the same words in `question` | test/holdout-handoff.test.mjs | changed: the command returns the question text and the procedure tells the agent to ask it |

## 5. Scenarios

```
Given a repository with no architecture proposal in the spec, no infra profile, no compose file and no binding manifest
And the default environment provisioner is configured
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with no answer
Then the command prints action "ask" and exits 0
And the output has environment.state "none" and withheld_count 1
And the output has a notice that contains "criteria to judge: 3; withheld from the builder: 1"
And no holdout-offer.json marker exists
```

```
Given a repository whose only environment source is a file named compose.yaml at its root
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with no answer
Then the command prints action "ask" and exits 0
And the output has environment.state "some" and environment.sources.compose_file "present"
And the output has no notice field
```

```
Given a repository with none of the four environment sources
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with --answer yes
Then the command prints action "recorded" with decision "accept" and exits 0
And the marker file has environment.state "none" and withheld_count 1
And the marker file has no notice field
```

```
Given a repository with none of the four environment sources
And the config sets slots.env to an occupant other than the default
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with no answer
Then the output has environment.state "unknown"
And the output has no notice field
```

```
Given a repository whose only environment source is a .faff/binding-manifest.json that is not valid JSON
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with no answer
Then the output has environment.sources.binding_manifest "unusable" and environment.state "unknown"
And the output's notice field names the binding manifest and says the holdout may judge nothing
```

```
Given a repository with none of the four environment sources
And a run directory with a run ledger at level L2
And a full spec with 2 criteria to judge and none holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with no answer
Then the notice contains "criteria to judge: 2; withheld from the builder: 0"
And the notice does not contain "neither the builder nor the holdout"
```

```
Given a repository with none of the four environment sources
And a run directory with a run ledger at level L4
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When faff holdout offer runs in autonomous mode
Then the command prints action "recorded" with decision "auto" and exits 0
And the marker file has environment.state "none"
And the output has no notice field
```

```
Given a repository with none of the four environment sources
And a run directory with a run ledger at level L2
And a full spec with 3 criteria to judge, 1 of them holdout-marked
When the operator's agent runs faff holdout offer in interactive mode with --holdout and no answer
Then the command prints action "recorded" with decision "accept"
And the output has a notice field
```

- For every combination of flags and config that existed before this change, the `decision` the offer records MUST equal the decision it recorded before.

## 6. Design decision rationale

**Should the notice appear when it is only likely that nothing can be stood up?**

- Show it whenever the profile is missing: simple, but wrong for a repository with a compose file or a binding manifest, and wrong for a replacement provisioner.
- Show it only when the default provisioner is configured and all four sources are absent: can miss a case (an unusable file), never asserts something untrue about files the offer has read.

**Chosen:** the second. The provisioner's own rule for that exact case is to emit a handle that is not ready (`plugin/skills/faffter-noon-env-compose/SKILL.md` line 22), so the claim rests on a written rule. Every other case gives `unknown` or `some` and today's question.

**Should a pre-accepted run stop and ask when nothing can be stood up?**

- Stop and ask: the operator is told, but the command overrides a choice the operator made by flag or config.
- Record the accept and print the notice: no decision changes.

**Chosen:** record and print. "Never infer consent or decline" (`plugin/skills/faff-graft/SKILL.md` line 142) covers a choice already made as much as one not yet made, and the ticket's wording is about an operator who is asked.

**Where does the question text live?**

- In the graft procedure, with the notice added beside it: grows a file that fails the size check on growth.
- In the command output: the procedure line gets shorter and the text has a test.

**Chosen:** the command output, with the rule inventory row above recording the move.

**Should any scenario in this spec be marked as a holdout?**

**Chosen:** no scenario in this spec is marked as a holdout. In this repository an accepted holdout judges nothing, so a holdout-marked scenario would be withheld from the builder and checked by nobody, which is the fault this ticket describes.

## 7. Open questions and assumptions

### Open questions

The four questions are the ticket's own. The operator answered all four on 31 December 2026 and each is recorded below as a ratified decision, with the options that were on the table. The spec above builds what the first answer needs.

| Answer to question 1 | Effect on this spec |
|---|---|
| Notice only | Build as written. No follow-up for a surface |
| Both (recommended) | Build as written. File the surface work as a follow-up |
| Surface only | Do not build this spec. The ticket needs a new spec after the trial in question 2. The `environment` fact in the marker could still be kept on its own |

**Chosen:** both, the notice first. This ticket builds the notice at the offer; the surface for the faff CLI is follow-up work that starts with a trial. Operator decision of 31 December 2026, from the options below. (ratified: human)

| Option | What it costs | What it leaves open |
|---|---|---|
| Notice at the offer | One small module, one changed command, one sentence of procedure | The holdout still judges nothing for faff's own CLI changes. Pre-accepted and automated runs get a recorded fact and no stop |
| Provisionable surface | A trial first (question 2), then a committed binding manifest or a new way to run commands for the evaluator. `.faff/.gitignore` ignores `.faff/binding-manifest.json` today, so that rule needs an exception | An adopter repository with nothing to stand up still gets a question that leads nowhere |
| Both | The sum, in two tickets | Nothing from this list |

Reason given with the recommendation the operator accepted: both, the notice first. The notice is useful to any repository with nothing to stand up, and it does not depend on the trial.

**Chosen:** settle it with a time-boxed trial of the second option below (a committed module that runs the CLI in a scratch directory, bound in a manifest), as follow-up work and not in this ticket. Operator decision of 31 December 2026. (ratified: human)

What the code shows: the bridge serves the symbols one binding manifest declares for one built module, over four calls (open, call, call_static, close; `plugin/skills/faff/bin/faff-bridge-node.mjs` lines 8 to 9). A call returns a value or a thrown error. A faff command writes its result to standard output and returns an exit code (for example `lib/holdout-handoff.ts` lines 86 to 87), and most scenarios start from files on disk, such as a run directory and a ledger.

| Option | What it costs | What it leaves open |
|---|---|---|
| Bind command functions directly in a manifest | A manifest only | The evaluator would see exit codes and not the output, and could not set up the files a scenario starts from |
| Commit a small module that runs the CLI in a scratch directory and returns exit code, output and files, and bind that | One module, one manifest, no bridge change | Whether the evaluator can drive it from a spec's scenarios is untested |
| A separate command-runner service as a new environment occupant | A new occupant and a new way for the evaluator to call it | The largest change; touches contracts described as frozen in `plugin/skills/faffter-noon-env-code-interface/SKILL.md` line 10 |
| Decide a CLI is out of the holdout's reach | Nothing | The holdout never judges faff's own CLI changes; the notice is the whole answer |

Reason given with the recommendation the operator accepted: a time-boxed trial of the second option on one already-merged CLI change, filed as its own ticket. Reading the code does not settle whether the evaluator can use it.

**Chosen:** not in this ticket. This ticket relies on the notice, so the operator can decline and keep the scenarios with the builder. A follow-up ticket designs the run-time case and chooses between the third and fourth options below. Operator decision of 31 December 2026. (ratified: human)

| Option | What it costs | What it leaves open |
|---|---|---|
| No. Rely on the notice | Nothing beyond this spec | A run where a source exists and the environment still fails at run time leaves withheld scenarios unchecked, and the merge gate passes the holdout through (section 1) |
| Yes, at the offer: when nothing can be stood up, do not withhold | A new marker decision and a change to `holdoutDisposition` | Takes the choice from the operator, against "Never infer consent or decline". Does not cover a run-time failure |
| Yes, after the failed environment step: commit the full spec and verify again | A new command and a second build and verify pass after the checkpoint; the spec commit is the branch's first commit and its digests are read later | Once revealed, those scenarios cannot be judged code-blind on that build |
| No, and the merge gate refuses or parks when an accepted offer has withheld scenarios and no verdict | A change in the governance region of the merge gate, which pull request 1721 (the fix for FAFF-1493, merged on 31 December 2026) last edited; the gate does not read the offer marker today | Stops the merge without checking the scenarios. Changes what every repository without an environment gets at merge |

Reason given with the recommendation the operator accepted: the first option for this ticket, and a follow-up ticket to choose between the third and fourth for the run-time case. Both need design this slice does not.

**Chosen:** separately. This ticket ships the notice alone, and the surface trial joins FAFF-1237 (the holdout environment cannot reach library-only subjects without a committed binding manifest), so one trial covers the CLI and library modules. Operator decision of 31 December 2026. (ratified: human)

| Option | What it costs | What it leaves open |
|---|---|---|
| Together | One larger ticket that waits on the trial in question 2 | The notice is delayed behind work with an unknown outcome |
| Separately, this slice first | Nothing extra | FAFF-1237 stays in Backlog |
| Separately, with the surface trial joined to FAFF-1237 | One trial covers both the CLI and library modules, since both need the manifest and the bridge | FAFF-1237's scope grows and needs its description updated |

Reason given with the recommendation the operator accepted: the third option. The notice does not depend on FAFF-1237. The surface work does.

### Assumptions

**Assumes:** `dodClassify` returns `holdout_counts.holdout` for the full spec. Check: `lib/admissibility.js` lines 335 to 336 and line 373.

**Assumes:** `validateManifest` is exported from `lib/manifest.js` and returns a list of violations. Check: lines 85 and 186 to 189.

**Assumes:** no reader of `holdout-offer.json` rejects unknown fields. Check: search the tree for `holdout-offer`; at `cf6e15890` the only readers are `lib/spec-commit.ts` and the graft procedure.

**Assumes:** the replacement sentence in `plugin/skills/faff-graft/SKILL.md` is shorter in bytes than the text it replaces. Check: `faff prose-size check --base <merge-base>` without `--allow-growth`.

**Assumes:** other open pull requests edit files this build also changes (draft 1699 edits `plugin/skills/faff-graft/SKILL.md`, `docs/guide/cli.md` and `plugin/skills/faff/build-manifest.json`; 1718 edits `build-manifest.json`; draft 1673 edits `docs/guide/cli.md`). None blocks the build. Check: after any rebase, rebuild `build-manifest.json` and rerun `faff prose-size check`.

## 8. Definition of done

### From WHY

- [ ] In a repository with the default provisioner and none of the four environment sources, `faff holdout offer` in interactive mode with no answer prints a `notice` and a `question`. Checked by a test in `test/holdout-handoff.test.mjs`.
- [ ] For every case in the existing tests of `test/holdout-handoff.test.mjs`, the recorded `decision` is unchanged. Checked by those tests passing after only their expected marker shape gains `withheld_count` and `environment`.

### From WHAT (types and interfaces)

- [ ] `lib/holdout-environment.ts` exists with its committed `lib/holdout-environment.js`, carries the `factory` region marker, and is absent from `plugin/skills/faff/legacy-js-modules.json`. Checked by `faff regions check` exiting 0.
- [ ] `plugin/skills/faff/build-manifest.json` is regenerated. Checked by `npm run build` in `plugin/skills/faff` leaving `git status` clean.
- [ ] `classifyEnvironment` returns `none` only for the default slot with all four sources absent, `some` only for the default slot with every source read and at least one present, and `unknown` otherwise. The table includes a non-default slot with a present source (`unknown`) and a present source beside an unread one (`unknown`). Checked by a table-driven test in `test/holdout-environment.test.mjs`.
- [ ] `readEnvironmentSources` reads each source as the table in section 3 says, including an unparseable profile, an invalid manifest, an architecture proposal block whose body does not parse (read as `absent`), the config `infra` override and each of the four compose file names. Checked by tests in `test/holdout-environment.test.mjs` over temporary directories.
- [ ] `readEnvironmentSources` returns state `unknown` and does not throw when a read fails, with each source not yet read recorded as `unread` and none recorded as `unusable` for that reason. Checked by a test that makes a source path a directory.
- [ ] `lib/env.js` exports `ENV_COMPOSE_NAMES` and `envResolveAppOverride` iterates it; `lib/profile.js` exports `profileSources` and `faff profile show` calls it. Checked by a text search finding each compose file name once in `lib/env.js` and none in the new module, and by the existing `faff profile` and `faff env` tests passing unchanged.
- [ ] `profileSources` reports a stored profile, an unparseable stored profile, an `infra` override and neither. Checked by a table-driven test in `test/holdout-environment.test.mjs` or the existing profile test file.
- [ ] The marker and both outputs carry `withheld_count` and `environment`, and no value in `environment` is a filesystem path. Checked by a test in `test/holdout-handoff.test.mjs`.
- [ ] The marker file never contains a `notice` key. Checked by a test in `test/holdout-handoff.test.mjs`.
- [ ] `environmentNotice` returns the exact text in section 3 for a withheld count of 0 and of 1 or more, the broken-source text when the default slot has no present or unread source and one or two unusable ones, and null for `some`, for a non-default slot and for an unread source. Checked by a test in `test/holdout-environment.test.mjs` comparing whole strings.

### From HOW (behaviour)

- [ ] `next` equals the first fixed string when a notice is present and the second when not. Checked by a test in `test/holdout-handoff.test.mjs`.
- [ ] A `recorded` output carries `notice` only when the decision is `accept` and a notice applies (state `none`, or the broken-source case). Checked by a test covering `--answer yes`, `--answer no`, `--holdout` and autonomous mode for state `none`, and `--holdout` with a binding manifest that is not valid JSON, whose output carries the broken-source notice.
- [ ] `plugin/skills/faff-graft/SKILL.md` line 142 reads as section 4 says and the file has no other change. Checked by two commands: `git diff --numstat <merge-base>` reporting 1 line added and 1 removed for that file, and `grep -cF` for the exact replacement sentence from section 4 returning 1 in the file.
- [ ] `faff prose-size check --base <merge-base>` exits 0 without `--allow-growth`.
- [ ] `faff rule-inventory check --base <merge-base>` exits 0.
- [ ] `faff validate-adapters` exits 0.
- [ ] The `holdout offer` row of `docs/guide/cli.md` names the `question` and the `notice`. Checked by `faff lint-cli-doc` exiting 0 and by review.

### From HOW (edge cases)

- [ ] A `judged_count` of 0 records `skip` with `environment` present and prints no notice. Checked by a test.
- [ ] A non-default `slots.env` gives state `unknown` and no notice. Checked by a test.
- [ ] No new `--selftest` block is added. Checked by `faff lint-cli-coverage` exiting 0 and by review of the diff.

### Test and gate

- [ ] `node --test test/holdout-handoff.test.mjs test/holdout-environment.test.mjs` passes.
- [ ] `faff graft verify-build` passes.

### Integration smoke test

```
PROCEDURE smoke:
  1. Create an empty git repository with a run directory and a run ledger at level L2.
  2. Write a spec with one holdout-marked scenario and one visible scenario.
  3. Run: faff holdout offer --spec <spec> --issue X-1 --run-dir <run> --mode interactive
  4. EXPECT exit 0, action "ask", environment.state "none", a notice, no marker file.
  5. Write an empty compose.yaml at the repository root and repeat step 3.
  6. EXPECT exit 0, action "ask", environment.state "some", no notice.
  7. Run step 3 again with --answer no.
  8. EXPECT action "recorded", decision "decline", marker with environment and withheld_count 1.
```

## Follow-up tickets

Follow-up work from the operator's decisions of 31 December 2026. The build files nothing; the tickets below were filed during prep, and each is linked as related to FAFF-1522 on the tracker (FAFF-1611 is also linked to FAFF-1237). The three links were confirmed by a read of FAFF-1522's relations on 31 December 2026, after the tickets were filed; this is a prep fact, so the build has no step for it.

- A trial of reaching the faff CLI through the reflection bridge with a committed command-running module and a binding manifest, covering the `.faff/.gitignore` exception the manifest needs. Added to FAFF-1237's description on 31 December 2026 by the operator's decision, so one trial covers the CLI and library modules.
- FAFF-1611 (filed 31 December 2026): a decision and design for withheld scenarios when an accepted holdout judges nothing at run time: return them to the builder, or have the merge gate stop.
- FAFF-1612 (filed 31 December 2026): a check of automated runs at level L3 that are not declared unattended. Read from the code and not run: the offer records `skip` (`lib/holdout-handoff.ts` line 82), `holdoutDisposition` withholds on any decision other than `decline` (`lib/spec-commit.ts` line 150), and graft Step 8c returns without running the holdout when the run is not unattended and the marker is not an attended accept (`plugin/skills/faff-graft/SKILL.md` line 278). If a run confirms it, holdout-marked scenarios on those runs are withheld and never judged.
- Not ticketed, on purpose: a mechanical check that the notice was shown before an accept is recorded. File it if an operator who accepted on a run with nothing to stand up reports they were not told.
- Not ticketed, on purpose: narrowing the source read to the checkout the environment step uses. File it if a marker with `environment.state: none` appears on a run whose ledger records that the environment stood.

## Appendix A: files the build changes

| File | Change |
|---|---|
| `plugin/skills/faff/bin/lib/holdout-environment.ts` and `.js` | New |
| `plugin/skills/faff/bin/lib/holdout-handoff.ts` and `.js` | Offer output and marker gain fields; `Classify` type gains `holdout_counts` |
| `plugin/skills/faff/bin/lib/env.js` | Export `ENV_COMPOSE_NAMES`; `envResolveAppOverride` uses it |
| `plugin/skills/faff/bin/lib/profile.js` | Extract and export `profileSources`; `show` uses it |
| `plugin/skills/faff/build-manifest.json` | Regenerated |
| `plugin/skills/faff-graft/SKILL.md` | One sentence on line 142 |
| `docs/guide/cli.md` | The `holdout offer` row |
| `test/holdout-environment.test.mjs` | New |
| `test/holdout-handoff.test.mjs` | New cases; expected marker shape updated |


## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

Disposition of the findings below (31 December 2026): 1 and 3 filed as FAFF-1611 and FAFF-1612; 2 done (FAFF-1237's description updated and linked); 4 stated as deliberately not ticketed, with the checkout item added to the follow-up list; 5 and 6 corrected in the text; 7 added as an assumption.

Read: the spec, the ticket description, the explore findings, the checkout at `cf6e15890`, and the open pull requests on GitHub. The tracker was not read, so project placement and existing links are not assessed. The operator's four decisions of 31 December 2026 are taken as settled.

### Verdict by lens

| Lens | Result |
|---|---|
| Size (principle 4) | Fits one ticket. One new module, one changed command, one sentence of procedure, one docs row, two test files. No split or merge suggested |
| Workstream fit (principles 1, 5) | The slice has one outcome: the operator knows before answering that nothing can be stood up. Project placement not checked |
| Dependencies (principle 6) | Nothing blocks the build. Four findings below on work the spec names that has no ticket or link |
| De-risking spike (principle 7) | The uncertain part (whether the evaluator can reach a CLI) is already separated out as a time-boxed trial. One finding below on where the trial is recorded |
| Integration risk | Two findings below |

### Findings

| # | Principle | What is there | Why it is a problem | Suggested action |
|---|---|---|---|---|
| 1 | 6, surface dependencies | The ticket's "Expected" sentence ends "no scenario withheld from the builder goes unchecked by both". The spec meets the third arm of "Done when" (the operator is told) and says in section 4, failure modes, that pre-accepted and automated runs get "a recorded fact and nothing more". The run-time case is the second item under "Follow-up tickets", with the note "None is filed by this build" | When FAFF-1522 closes, the tracker holds no record that withheld scenarios can still go unchecked on a pre-accepted run, an automated run, or a run whose environment fails after a source was found. The merge gate passes the holdout through in that case (spec section 1) | File the run-time ticket before FAFF-1522 merges, and link it as related to FAFF-1522. It carries the choice the operator deferred: commit the full spec and verify again, or have the merge gate stop |
| 2 | 6, surface dependencies | The spec says the surface trial is "Added to FAFF-1237's scope by the operator's decision" (FAFF-1237: the holdout environment cannot reach library-only subjects without a committed binding manifest). The same section says nothing is filed by this build, and the ticket description still says FAFF-1237 "does not cover a CLI change" | The decision lives only in this spec. FAFF-1237 is in Backlog with its old scope, so whoever preps it next will not find the CLI trial, the `.faff/.gitignore` exception for `.faff/binding-manifest.json`, or the time box | Update FAFF-1237's description with the CLI trial (a committed command-running module bound in a manifest, tried on one already-merged CLI change, time-boxed) and link FAFF-1522 to it as related. This is a prep step, not a build step, so name who does it |
| 3 | 6, surface dependencies | Third follow-up item: at level L3, an automated run not declared unattended records `skip`, `holdoutDisposition` withholds on any decision other than `decline` (`lib/spec-commit.ts` line 150, confirmed), and graft Step 8c returns without running the holdout. The spec says this was read from the code and not run | If a run confirms it, holdout-marked scenarios on those runs are withheld and judged by nobody, with no operator present and no notice. That is a wider fault than this ticket and has no ticket | File it as its own bug ticket in Backlog, worded as a check to run first. It is independent of FAFF-1522 and of the trial |
| 4 | 6, surface dependencies | Two conditional follow-ups have no ticket: a mechanical check that the notice was shown before an accept is recorded (fourth follow-up item, and an accepted major risk in the self-review), and narrowing the source read to the checkout the environment step uses (section 4, first failure mode, not in the follow-up list at all) | Both are "if it shows up" items. Unfiled, the trigger and the signal described in the spec are lost once the spec is merged | Either file one small Backlog ticket for each with the signal the spec names, or state in the spec that they are deliberately not ticketed. Add the checkout item to the follow-up list so the list is complete |
| 5 | 4, right-sized | The spec's opening says the four design questions "are left open in section 7", and section 2 calls the run-time case "Open question 3". Section 7 records all four as ratified | A builder reading the opening would treat the scope as provisional. The slice is small only because the questions are closed | Reword the opening paragraph and the section 2 row to say the questions were decided on 31 December 2026 |
| 6 | 7, risk-aware (integration) | The spec was read at `cf6e15890`. Main is now `f55fdd0ab`: pull request 1721 (the fix for FAFF-1493, the git-only merge gate's already-merged shortcut) merged. Section 7 still calls it open. It added 2 lines near line 123 of `lib/merge-gate-floor.js`, so the section 1 citations for `resolveCanRun` and `resolveHoldoutLeg` are 2 lines out | No behaviour in the slice changes, since the slice does not touch the merge gate. The stale citations and the word "open" would mislead a reviewer checking section 1 | Re-read the three merge gate citations at `f55fdd0ab` and correct "open pull request 1721" to merged |
| 7 | 7, risk-aware (integration) | Open pull requests share files with this build. Draft 1699 (refuse a review pass with an open finding) edits `plugin/skills/faff-graft/SKILL.md`, `docs/guide/cli.md` and `plugin/skills/faff/build-manifest.json`. Pull request 1718 (record the provider and model of a review's second opinion) edits `build-manifest.json`. Draft 1673 edits `docs/guide/cli.md`. The explore findings say 1699 does not touch the holdout files, which is true, and do not mention the shared files | `faff-graft/SKILL.md` fails `faff prose-size check` on growth, and the definition of done checks "1 line added and 1 removed" against the merge base. `build-manifest.json` is regenerated, so whichever of these merges second has to rebuild. Neither blocks the build | No blocker link needed. Add one line to the spec's assumptions: rebuild `build-manifest.json` after a rebase, and rerun the prose-size check if 1699 merges first |

### Follow-up work the spec names that has no ticket

1. Withheld scenarios when an accepted holdout judges nothing at run time: return them to the builder, or have the merge gate stop (finding 1).
2. The CLI surface trial. No new ticket by the operator's decision, but FAFF-1237 needs its description and a link updated (finding 2).
3. Automated runs at level L3 not declared unattended: scenarios withheld and never judged, to be confirmed by a run (finding 3).
4. A mechanical check that the notice was shown before an accept is recorded (finding 4).
5. Narrowing the environment source read to the checkout the environment step uses, if a marker with `environment.state: none` appears on a run whose ledger records that the environment stood (finding 4).

### Sequencing note

The notice ships standalone value to any repository with nothing to stand up and does not wait on the trial, so building it first is the value-first order. Of the follow-ups, item 3 is the one with a possible live fault and the cheapest check; item 1 depends on a design choice; the trial in FAFF-1237 is the only one with an unknown outcome.

```faff-contract:spec-readiness
{"confidence": "high", "decisions": [{"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "assumes"}, {"marker": "assumes"}, {"marker": "assumes"}, {"marker": "assumes"}], "self_review": [{"severity": "major", "disposition": "fixed", "disposition_rationale": "The draft check reported two prose units in Scenarios (the shared starting state and a decision paragraph). The starting state is now in each scenario's Given lines and the decision moved to section 6; the recheck reports no major entries."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The citation for withholding on any decision other than decline pointed at lines 149 to 150 of spec-commit.ts; the rule is on line 150 and the citations now say so."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The check for a one-line change to the graft procedure named git diff --stat, which does not show it exactly; it now names git diff --numstat with 1 added and 1 removed."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The line range for the infra profile conditions in profile.js stopped before the exit 3 branch; it now reads 314 to 336."}, {"severity": "major", "disposition": "accepted-risk", "disposition_rationale": "The notice reaches the operator only if the agent follows one sentence of the graft procedure and the command's next text. A mechanical check is larger than this slice and is listed under failure modes and follow-up tickets."}, {"severity": "minor", "disposition": "accepted-risk", "disposition_rationale": "Whether the offer and the environment step resolve the same checkout root was not verified by a run; the spec records it as a failure mode with the signal that would show it."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
