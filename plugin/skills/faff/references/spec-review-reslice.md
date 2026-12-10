# Autonomous re-slice

On the L4 autonomous `re-slice` action, hand the parent to plot. Size alone never parks at L4. A genuine risk or undecidable scope can still park.

1. Resolve the parent slice and container as plot's `TargetRef` (explicit over inherited). Without an anchor, park the parent.
2. Invoke `/faff-plot --autonomous` via the Skill tool. Plot owns its L4 ledger, outward-only guard, topology writes and loop caps. Prep writes no tracker structure and mints no ledger.
3. On plot refusal (self-directed, no-target or inadmissible), log the reason and park the parent without retry.
4. On success, log `{parent, objecting lens(es), target}` and return `re-slice-handoff`. Do not re-spec the parent. Plot creates the new epics in Backlog; the existing run drains them through its wave loop. The children get fresh spec reviews. If the churn check detects no convergence across them, escalate through the existing needs-human/churn park protocol.
