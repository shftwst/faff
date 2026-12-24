# Conflict analysis — run-20260904-001053-beepboop-list-c26c98

Mode: explicit-list (`FAFF-984 FAFF-981 FAFF-959`).

## Build-ready set

Only **FAFF-984** reached build-ready. The other two listed issues never entered the build queue:

- **FAFF-981** — `In Progress` + `faff-claimed` → `claimed-by-peer` (a peer orchestrator holds the claim; skipped, not parked, not admitted).
- **FAFF-959** — `In Review` + open PR #848; `faff bundle-recover` returned `refused` (the owning `fly-l3` run-ledger already exists write-once), so the endgame-only landing-resume branch falls through to `claimed-by-peer`. Skipped, not admitted.

## Partition

```json
{
  "independents": ["FAFF-984"],
  "groups": [],
  "inferred": []
}
```

Single independent — no in-queue collisions to serialise.

## Cross-run collision note (out-of-queue; handled by rebase-before-merge)

FAFF-984's spec `**Assumes:** FAFF-981` and both edit the **same** function `runRung` in
`plugin/skills/faff/bin/lib/gates.js`. FAFF-981 is **not in this run's queue** (claimed by a peer),
so it is not an in-queue collision group. The two are serialised across runs by the concurrency
executor's rebase-before-merge: FAFF-984 rebases onto the latest `main` and re-confirms green before
merge, and its spec is written to leave the `res.error` (non-timeout) branch intact so whichever of
the two ships second rebases cleanly onto the first.

## Heuristic 6 (inferred build-order deps)

None — single-issue build-ready set, no producer→consumer pairs to infer.
