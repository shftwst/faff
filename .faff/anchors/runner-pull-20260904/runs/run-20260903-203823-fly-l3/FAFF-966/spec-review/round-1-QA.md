## Refutation — QA

### CRITICAL — Oracle problem: "ledger write did not land" is unobservable in the exit-3 ACs

**DONE item:** "The verb ... fails closed if the ledger write does not land (exit 3)" and the edge-case row "Verb mint where the ledger write does not land (lock-budget exhaustion) → exit 3, no genesis emitted, no success reported."

**Gating objection:**

This criterion cannot be verified by any test that a reviewer or CI could run. "Lock-budget exhaustion" is the only named mechanism, but there is no test that can force the ledger write to fail — the spec does not describe any injectable failure point (e.g. a fault-injection seam, a full-disk simulation, a permission-denied run-dir), and the auxiliary `run-ledger.js` foreground says the ledger write happens "under the locked core every ledger write uses" with no mention of a failure-mode test hook. A concrete oracle question: **what command would you run, and what filesystem state would you construct, to make the ledger write deterministically fail while the command still reaches that code path?**

The spec's own §8 test list has no test for this AC: of the four tests, none exercises a failed ledger write — the mint test "mirroring `run-ledger-init-interactive.test.mjs`" only asserts the happy path and guards. An AC with no test and no observable fault-injection mechanism is not decidable.

The exit-2 (bad `--id`) and exit-3 (live run) guards are testable — they have falsifiable inputs. The failed-write exit-3 branch is not, unless the spec names a fault-injection point.

**Fix:** the spec must either (a) name a concrete fault-injection seam (e.g. "the ledger write is preceded by a `FAFF_TEST_DISABLE_LEDGER_WRITE` env check" or "write to a chmod-000 directory"), or (b) drop the failed-write AC from the verifiable DONE list and leave it as a design intent.

---

### GATING — Scenario gap: zero-byte vs torn-tail on the *mint* path is not covered by the anchor scenarios

The spec's scenarios cover the self-heal for: absent `events.jsonl` (scenario 2), residual-bytes (whitespace/torn — scenario 3), and valid chain (scenario 4). The DONE criteria for the mint verb (§8) demand the verb mints a valid genesis with `prev == SHA256(run_id)` and `seq == 0`. The integration smoke test covers that mint path (step 2). So the mint path is covered.

However, the self-heal's **under-lock truncate decision** is asserted in the spec prose (§4, "the emptiness check ... the truncate ... and the seq-0 emit all happen under the same lock") but the spec never names **how a test would observe the truncate happened under the lock** as distinct from merely happening before the emit. The concurrent-racer test in the DoD ("two anchors racing on an empty log produce exactly one genesis") exercises the `onlyIfEmpty` abort, but the *residual-bytes* scenario (scenario 3) is tested only sequentially in the DoD ("test asserts the residual-bytes ... heal truncates-under-lock"). A concurrent test on residual-bytes — where the truncate is the destructive operation — is never named. If a buggy implementation truncated outside the lock but before emitting, every named test would still pass.

**Oracle:** the DoD says "concurrent (not merely sequential) test" only for the *empty-log* racers. The residual-bytes concurrent case — where a truncate racing a write could destroy a good chain — is the same class of risk, and the spec calls the whole truncate-under-lock design the "resolution of the prior standing round-2 objection." The test criterion must name the residual-bytes concurrent case, or the named review focus (sole-writer reconciliation) has no automated cover.

---

### MAJOR — Acceptance gap: "observable note" has no test and no assertable shape

**DONE item:** "The self-heal emits an observable note (stderr line / event marker) when it fires."

**Oracle problem:** What is the expected result? The spec gives two alternatives ("stderr line / event marker") with no decision. If the implementation chooses an event marker, is it a new `events.jsonl` record (which would change the chain the heal just minted — the chain would then have two records, only one of which is the genesis, and the byte-copy at step 3 would include it)? If it is a stderr line, what exact text? Neither is asserted in any test list. The DoD test list has no item for this AC.

A criterion that is satisfied by *either* of two disjoint mechanisms, neither of which is tested, is not decidable. Also note the trade-off the spec overlooks: an event-marker note appended *after* the genesis would make the anchor carry a non-genesis-only chain — a subtle behavioural consequence of the note mechanism that the spec never analyses.

---

### MAJOR — Regression surface: the shared-helper refactor of existing mints is unasserted

The spec says the shared helper is used by "the existing mints where the refactor lands cleanly" — a conditional. The DoD says "and the existing mints where the refactor lands cleanly." The regression risk: `mintLightsOut` (L4) and `initInteractive` (L2) currently emit byte-identical genesis records. A build that extracts the helper but changes the L4/L2 emitted record's shape (field order, `ts` format, or drops `data.level` in one path) would pass every new test (which tests only L3 and the heal) while silently breaking FAFF-930's corroboration read and any existing golden-file comparison in the L2/L4 test suites.

The spec assumes the refactor "lands cleanly" but never asserts the L2/L4 emitted records remain byte-identical to their pre-refactor output. No AC, no scenario, and no test guards this.

**Oracle:** a test comparing pre-refactor golden output (or at minimum a record-shape assertion on `initInteractive` and `mintLightsOut` genesis records) is needed. The spec's integration smoke test covers only `init-self-drain`.

---

### MINOR — Scenario asserts an AC that is not in the DoD

Scenario 4 ("a run dir whose `events.jsonl` already holds a valid seq-0 record → ... seq sequence stays contiguous from 0") asserts a post-condition ("seq sequence stays contiguous") that the DoD's corresponding AC ("An `events.jsonl` with ≥1 valid record is never re-genesised or truncated") does not require. The contiguity claim is a stronger property that no test checks — if the implementation replaced the file with a fresh chain (contiguity broken) while never truncating the *existing* file per the AC's literal wording, both the scenario (read verbatim) and the AC could be satisfied. This is a small scope-creep in the scenario relative to the doable AC, but it creates an ambiguity over which is binding.

---

### Observation (deferred): failed-write AC vs ratified scope

The `cross-box-liveness-for-a-read-only-recovery-verb` precedent in the ratified scope concerns read-only recovery verbs and their lack of liveness machinery; it does not settle the failed-ledger-write testability question, so the critical stands.

---

**Summary of concrete fixes required before this spec is verifiable:**

1. Name a fault-injection seam for the ledger-write failure, or downgrade that AC to design intent.
2. Add a concurrent residual-bytes racer test, or explicitly state the sequential residual-bytes test is sufficient and why.
3. Pick one note mechanism (stderr line vs event marker) and add a test asserting its exact shape; if event marker, analyse the two-record chain consequence.
4. Assert byte-identical genesis output for L2/L4 after the helper refactor, or a record-shape regression test.
