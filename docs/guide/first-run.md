# Inspect a recorded factory run

A factory job finished. Two tickets were ready to build. Can you close them?

In this tutorial you will check the original run records and write a
handoff for the person who set the budget. All the checks run locally.
You need Git, a shell and Node.js 20 or later. You can complete the
exercise without an agent harness, tracker or credentials.

## 1. Open the sample

Use a checkout of [faff](https://github.com/shftwst/faff). If you already
have one, start at its root and skip these two commands.

```sh
git clone --depth 1 https://github.com/shftwst/faff.git
cd faff
```

The archive holds two snapshots of the run ledger. Start with the one for
the lower ticket number, before later updates. In the same shell, select
the first file in Git's list.

```sh
archive=.faff/anchors/run-20260724-125424-beepboop-full
ledger=$(git ls-files "$archive/*/run-ledger.json" | head -n 1)
run_dir=$(dirname "$ledger")
printf '%s\n' "$ledger"
```

You should see a path under the July run ending in `run-ledger.json`.
If the path is empty, check that you are in the faff checkout. Your own
project will have different records.

## 2. Check whether anything went missing

```sh
node plugin/skills/faff/bin/faff runcheck "$run_dir" --json
```

Find `admitted`. Those are the two tickets the factory accepted for a build.
Both `undispatched` and `invalid_outcomes` are empty. The result is
`"clean": true`, so each ticket has a valid recorded outcome.

Before closing either ticket, find out **which** outcome.

## 3. Find the decision

```sh
node plugin/skills/faff/bin/faff disposition --run-dir "$run_dir" --json
```

Expect exit code `1` here. The top-level `disposition` is
`needs-attention`. Read the three entries in the `attention` list.

| What you see | What it tells you |
|---|---|
| Two entries with `unreached-budget` | Neither ticket reached a build in this snapshot. |
| `budget-escalated(max_attempts)` | The factory stopped at the build attempt limit. |

Read the limit saved with the run.

```sh
node -e 'const fs = require("node:fs")
const run = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
console.log(run.budget.envelope.ceilings.max_attempts)' "$ledger"
```

The answer is `0`. The run could prepare tickets but had no attempts to
spend on building them. This is a historical setting. Use `--phases prep`
for a preparation-only run today.

## 4. Hand the work back

Write down what happened, what remains open and who can decide. Compare
your note with this one.

> Both tickets have an outcome. Neither had a build attempt available at
> this checkpoint. Keep them open. Before retrying, check for later work
> on each ticket and ask the budget owner how many attempts to allow.

You have finished the exercise. You used a saved snapshot, so you can
repeat it without changing any tickets. [Compare this run with one that
merged changes](run-outcomes.md) or [set up your own factory](setup.md).
