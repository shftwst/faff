---
name: faff
description: "Run the faff software factory. Route requests for setup, planning, interactive delivery, automated runs and follow-up to the appropriate skill."
---

# faff

## What faff is

faff is an agentic software factory. The operator sets scope and acceptance criteria. Plan the work, prepare specs, review changes before opening pull requests and record each outcome. Return unresolved questions with evidence.

| Mode | Start | Who decides |
|---|---|---|
| Automated | `/faff-beep-boop ISSUE-XX --max 1` | The operator selects eligible work. The factory checks admission, can merge approved changes and parks unresolved decisions. |
| Interactive | `/faff-prep ISSUE-XX`, then `/faff-graft ISSUE-XX` | A person reviews the spec and approval prompts, including the merge decision. |

Name the mode in reports. Reserve numeric levels for command inputs and saved records. Use `/faff-jot` or `/faff-plot` to plan without building. For automated work the tracker-owned `faff-automate` label grants eligibility. Naming an issue alone cannot grant it. Check the resolved label if the project renamed it.

#### What to report

- State which issues were eligible and which entered the run. Distinguish merged work from open PRs, parked items and work the run never reached.
- Link each result to its spec, checks, review and PR where available. Record the reason for a stop and the next decision in the issue and run summary. Use `/faff-wtf` to bring that work back to the operator.
- Commissaire records evidence and checks protected actions. A passing record check cannot establish that a reviewer caught every defect. Separate recorded results from judgement.
- The `prepcheck` and `runcheck` Stop hooks check attachment and run completeness when installed. Approval prompts and the quality of a review still depend on the agent and operator. Tracker claims are best effort.

#### Factory settings

Resolve each slot with `faff config get slots.<name>`. Slots select skills. Appetite limits which decisions those skills may make. Neither grants automation eligibility. The default code reviewer requires a configured independent backend. Surface a missing provider before suggesting an automated build.

`faff lights-out` is an automated preview with additional preflight, isolation and code-blind evaluation requirements. Its banner identifies the controls available at launch. Check the run evidence to see which actually ran.

## Routing

Use the skill names below with the current harness. For interactive handoffs follow [Chaining pattern](references/kernel.md#chaining-pattern).

| Command | Triggers |
|---------|----------|
| `/faff-jot` | "New project", "kick off", "start something", "I've got an idea", "new feature", "add a feature", "file a bug", "capture this", "scope a new thing", "spitball"; or `/faff-jot ISSUE-XX` to shape/gate an **existing** ticket — freeze/thaw its automation hold (see `/faff-jot` → Existing-ticket interactor) |
| `/faff-plot` | "Plan this out", "decompose this app", "break this big thing into a roadmap", "map out the whole project", "plot the build", "turn this idea into initiatives and projects" |
| `/faff-wtf` | "Where to focus", "What should I work on?", "what's happening", "catch me up", "where are we", "where we at", "the 411", "lowdown" |
| `/faff-map` | "Roadmap", "where are we going", "explain the backlog", "do these join up", "workstream view", "strategy view", "what are the chains", "big picture", "walk me through the plan" |
| `/faff-tidy` | "Tidy the backlog", "clean up", "groom", "mess" |
| `/faff-prep ISSUE-XX` | "Prep this", "spec this out", "what does this ticket need?", "scope", "acceptance criteria" |
| `/faff-graft ISSUE-XX` | "Work on", "Start this", "take on", "pick up", "let's build", "fire up" |
| `/faff-beep-boop` | "Run overnight", "fire and forget", "run the factory", "automated", "unattended" |
| `/faff-onboard` | "Set up faff", "onboard", "first run", "no faffrc", "configure faff for this repo", "get faff working here" |

## First run

On any **interactive** entry, offer setup once if `faff config path` exits 3 (neither config file exists). Explain that declining still creates a stub and configures ignores and hooks.

> `No faff config found. Set up faff for this repo now? (y/n)`

- If accepted, invoke `faff-onboard` per **Sibling-skill invocation**. Resume with the new configuration.
- If declined, use `faff config init --set tracking.spec_docs_path=` to create `.faff/config.yaml` with just that empty value. Keep tracker, repository and host unset. This prevents repeat offers. A later `/faff-onboard` recognises this decline-stub and still detects settings.
- After a decline, use the same resolved `"$faff"` to run `"$faff" gitignore-ensure` then `"$faff" hooks-ensure`. Both are idempotent. Report any skipped hooks, including `runcheck` or `prepcheck`. Continue on defaults.
- **Automated runs** never prompt, offer onboarding or create a configuration file. Apply defaults when neither file exists.

Apply the check once at the gateway when loading a skill.

## Routing fallbacks

If the user invokes `/faff` without a request, run `/faff-wtf`.

Use `faff-jot` for a feature, bug or idea, or to freeze or thaw automation on a named ticket. Use `faff-plot` for an application roadmap from initiatives to the first epics. Plot creates new tickets only. On confirmation, jot can pass the brief to plot.
