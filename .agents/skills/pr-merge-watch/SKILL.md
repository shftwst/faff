---
name: pr-merge-watch
description: Rank GitHub PRs for landing, explain the next pick, and watch for merges to rebase and verify the next candidate.
---

Read the repository landing rules, open PRs, ticket priorities, dependencies, and checks on the current heads. Prefer a candidate that clears a blocker and can pass the landing rules. Evaluate stacked PRs in dependency order.

For every recommendation, name the ticket and link the PR. Explain why it ranks first, compare the strongest alternative, and identify remaining blockers. Report an unlinked PR by number. A rebase requires fresh checks on the new head.

When authorized to prepare a branch, rebase in an isolated worktree, preserve sign-offs and required signatures, and run focused checks. Use an explicit force-with-lease against the observed old head when authorized to push. Landing and gate overrides require separate authorization.

## Continuous watching

Use an authorized GitHub merge event trigger where available. For local watching with authorized branch updates, run [watch.sh](scripts/watch.sh) from the target GitHub checkout in a managed background terminal. Run it with `--probe` to check the signal without starting a watcher.

The local watcher needs Bash, authenticated GitHub and Codex CLIs, `flock`, `timeout`, and `sha256sum`. It polls every five seconds while idle and performs an hourly fallback check. It serializes reviews and checks for intervening merges when a review finishes. It writes recommendations to `latest.md` in the per-repository state directory printed at startup. Share that path with the user. To stop the watcher, end its terminal session. The process ends when its container stops.
