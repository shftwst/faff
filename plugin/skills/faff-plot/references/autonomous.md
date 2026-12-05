## Autonomous mode (`--autonomous`) — the gate-answering harness

`/faff-plot` is **primarily interactive**, for the same reason `/faff-jot` is: deciding the shape of a whole application is direction-setting. `/faff-beep-boop` does **not** invoke `/faff-plot` (unchanged) — beep-boop drains the backlog; it does not plan new applications.

The **`--autonomous` argument** is the sole exception: a *manually-ignited* pass answers its per-level gates within the L4 topology-write envelope, down to first-slice epics without prompts. Bare `/faff-plot` and `/faff-plot rehome` stay unchanged. An accidental autonomous invocation **without** `--autonomous` still writes only `.faff/intake/…`, surfaces the skeleton and creates nothing. The **gate→verdict seam** below supplies this exception's authority; other sections drive, log and park it.

### Ignition (`/faff-plot --autonomous`) + the outward-only guard

Replaces the former stub guard (a minted-ledger-only assert) with the real run-start OUTWARD-only predicate, sequenced before any write:

- **Resolve the target** — `TargetRef {container, repo, source}` — **explicit > inherited > methodology-default**, from live reads only (never hard-coded `true` — the `contain.js` honesty rule). This is the same container the §gate→verdict seam below records as the run ledger's `prd_root_container`.
- **Resolve `SelfRef`** via the repo-slug oracle (no `tracking.self` knob): `self.repo := faff config get tracking.repo`; `self.container := faff config get tracking.container` (null by construction); `self.is_self := target.repo != null AND target.repo == self.repo`.
- **Compute the signal** — `faff run-outward --target <TargetRef> --self <SelfRef> --json` → `OutwardSignal {target, outward, reason}`. A non-zero exit (malformed input) is treated as **refuse**, fail-safe, never an implicit proceed.
- **Nested reuse vs standalone mint.** Classify the inherited handoff — `faff run-record-prd --classify --json` (defaults `--run-dir` to `$FAFF_RUN_DIR`; report-only, exit 0 regardless of verdict) — before deciding whether to mint at all:
  - **`fault`** — `FAFF_RUN_DIR` is set but names no readable ledger, an unparseable one, or an L4 ledger that isn't a lights-out mint. **REFUSE ignition loudly: zero writes, surface the payload's `reason`, STOP.** Distinct from the run-start refuse below — this is a foreign/invalid handoff, not a policy refusal, and it is checked first.
  - **`inherited-l4`** — a nested invocation (e.g. `/faff-plot --autonomous` called from `faff-beep-boop` §0a's `plan` branch): `runDir := $FAFF_RUN_DIR`. **Self-mint nothing.** When `TargetRef.container` is resolved, record it onto the ONE ledger — `faff run-record-prd --run-dir "$runDir" --prd-creative-licence <licence> --prd-root-container <TargetRef.container>`, where `<licence>` is whichever is already known (the inherited ledger's `prd_creative_licence` if set, else the value `faff-beep-boop` §0a's own run-start pass already resolved) — `prdRootContainerFromFlags` rejects a container without a licence flag. **No licence available:** skip the record (leave `prd_root_container` as-is; the gate→verdict seam below still resolves the target from live reads) rather than fail; this skip is **born-verifiable, not silent** — emit exactly one line, `plot: prd_root_container record skipped — no creative-licence resolved yet`, to both the plot Ignition log (`.faff/runs/<runDir>/plot-decompose.log.md`) and stderr, so a reviewer can tell "deliberately skipped" from "wrote nothing by mistake."
  - **`not-l4`** — the standalone case (a bare `/faff-plot --autonomous`, no inherited L4 handoff): this **selects** the standalone self-mint path but **mints nothing yet** — the L4 self-mint is **deferred until the `run-start` assert below returns non-refuse**, so a refused standalone ignition leaves no orphaned run-dir. The mint mechanics are unchanged; only their sequencing moves after the guard (performed in the closing bullet).
- **Assert via `faff run-start`** — `faff run-start --signals { target_resolved, outward: <sig.outward>, prd_present, prd_ambiguous, prd_admissible, coverage_measurable, coverage_covered }` (each sibling signal from its own producer; this ticket supplies only `outward` — run-start owns the `{verdict, reason}` taxonomy and the refusal ladder, unchanged and re-derived nowhere else). **The refuse verdict (any reason, including self-directed) → REFUSE ignition: zero tracker/structure writes, outcome `needs-human`, surface for `/faff-wtf`, STOP — never park-and-retry** (a self-directed target is a policy boundary, not a transient condition a retry could clear; canonical semantics: `faff contract run-trigger --describe`). A standalone pass that refuses has **not yet self-minted** (the mint is deferred to the closing bullet), so its zero-write guarantee holds by construction; a nested pass that refuses touches no ledger — the **shared** `runDir` is left untouched (no mint, no close; §0a owns its lifecycle).
- Only on a **non-refuse** verdict does the pass proceed. For the standalone (`not-l4`) case it **now** performs the deferred self-mint — the lights-out preflight (the same one `faff lights-out` runs, reused not reimplemented), capturing `target_resolved` + the resolved target — and sets `runDir := ` the freshly-minted dir; the nested-inherited case already has `runDir := $FAFF_RUN_DIR`. The pass then descends to the §gate→verdict seam below, using `runDir` (nested-inherited or standalone-minted) as the ledger `prd_root_container` records onto.

### The gate→verdict seam (the core seam)

For each interactive per-level gate, build **op** `{kind, level:"L4", provenance, parent_confirmed, contained_under_accepted_prd}` and pipe `{op, verdict}` to **`faff contract l4-topology-envelope`**. Act only on its **CLI-validated disposition**, never a harness-computed one. This Pattern-B validator re-derives expected disposition through `l4TopologyDecision` from `op`; the harness re-implements **none** of the table. Write only on validated `admit`.

| Interactive gate | Op (`kind` / key fields) | Disposition | Autonomous action |
|---|---|---|---|
| Container under the accepted root | `container-create`, faff-authored, `contained_under_accepted_prd=true` | **admit** | create idempotently, stamp `initiated: autonomous`, log; descend |
| Container outside the accepted root | `container-create`, `contained_under_accepted_prd=false` | **propose-only** | create nothing; surface; HALT descent; park |
| Epic under a confirmed project | `epic-create`, faff-authored, `parent_confirmed=true` | **admit** | create idempotently, stamp, `intake-record --initiated autonomous`, log |
| Epic under an unconfirmed parent | `epic-create`, `parent_confirmed=false` | **propose-only** | surface; HALT descent; park |
| Reparent/convert/rehome of a loop node | `reparent`\|`convert`\|`rehome`, faff-authored | **admit** | do idempotently (reversible), stamp, log |
| Any op on human-curated structure | any kind, `provenance=human-curated` | **propose-only** | never restructure; surface + park |
| Cancel/delete | `cancel`\|`delete` | **reject** | never taken — a reject halts + logs a refusal |
| Step-5b project DoD | *(not an envelope op — see below)* | n/a | author a `Proposed` PRDR; never admit |

- **Anti-pattern:** re-checking reversibility/containment in the harness before calling the contract — the contract *is* that check.
- **Fail-safe:** a contract fail-loud (malformed op / disposition mismatch) is treated as a **park**, never an implicit admit. Absence of a clean `admit` is never a write.

### Honest op construction (write-time, not agent-asserted)

The three admit-gating booleans are **derived from live reads at construction time**, never hard-coded and never carried from a cached read (a literal `true` at the op-build site is the anti-pattern this rule forbids):

- **`contained_under_accepted_prd`** *is* the verdict of `faff contain <node> --parent <resolved-parent> --ancestry <live-ancestry> --record <run-id> --phase plot`, where `<live-ancestry>` is read fresh from the tracker (the node's parent chain up to the run ledger's `prd_root_container`): `contained` (exit 0) → `true`; `outward` (exit 3) → `false`. The boolean is the *recorded* contain verdict — so the audit trail exists by construction.
- **`parent_confirmed`** is `true` **only** for a parent created/confirmed earlier in *this* pass (the pass's created-set) or the admitted root itself — never inferred for a pre-existing node.
- **`provenance`** is `faff-authored` **only** for a node this pass created (or a prior loop node carrying `initiated: autonomous`); anything else is `human-curated`. **When in doubt → `human-curated`** (fail-safe to propose-only).

**Write-time containment gate.** Immediately precede every autonomous container/epic create with its recorded `faff contain --record … --phase plot` containment-check. Without a matching recorded `contained` verdict, `faff audit` flags an integrity violation by recomputing/comparing recorded ancestry: a detective, mechanically verifiable check. Falsified live ancestry remains the separate custody/write-authority residual, out of scope here.

### Decompose-only HALT

Two triggers stop descent while the pass **finishes forward** on its siblings (never a rollback — that would itself be a destructive write):

1. **Branch not concretely derivable** — park `plot-halt: branch needs discovery`; continue siblings; create nothing. (The interactive stop rule, turned into a HALT-and-park — new-scope conjuring stays human-owned.)
2. **Would need a new root (outward)** — the `faff contain … --record … --phase plot` above returned `outward`: create nothing, record `containment: outward-new-root`, surface for `/faff-jot`, park.

### Logging, reversibility, parking

- **Logging** — every gate answer writes one durable `.faff/` log entry `{op, disposition, reason, outcome}` (outcome ∈ created / proposed-only / refused / skipped-idempotent), per the gateway `.faff/logging` rule.
- **Reversibility (structural)** — every created node is stamped `initiated: autonomous` (the marker a human greps to undo the pass, one query); the envelope `reject`s `cancel`/`delete`, so the harness *cannot* take an irreversible answer. Idempotent create reuses the single-homed MCP-write seam (`faff-jot` → **Idempotent create + link authoring**) — re-query before retry; create only the gap on re-slice.
- **Parking** — any `propose-only` / `reject` / fail-loud parks via the shared **Park protocol** (gateway); the pass finishes forward and surfaces the park set for `/faff-wtf`.

### Step 5b — author the Proposed PRDR

Request `prdr-author` once for each created project. It writes the loop's `Proposed` PRDR. Interactive L3 surfaces it for human acceptance. Autonomous L4 continues to Step 5c.

### Step 5c — admit or park the loop-PRDR

Use the L4 run ledger (standalone or inherited). Adjudicate every proposed record, even when arbitration is unscored or coverage is already satisfied. Step 4 settled container creation. There is no parallel admission path for its DoD.

1. Run the gateway's **Upper-gate (YAGNI) two-phase arbitration**. Use the validated `faff prdr yagni` result for the upper verdict. Read its `admit` field even when the independent review overturned the proposal.
2. Run `faff prdr admit --actor loop --supersedes-provenance none --upper '<json>'`, passing the lower coverage verdict via `--lower` when applicable. Read `disposition` from stdout. Exit 0 alone permits no write.
3. On `admit`, run `faff prdr accept <n> --actor loop --admit-verdict '<full verdict JSON>'` to land the record, then push the printed `prdr/…` branch and open its PR.
4. On refusal, keep the record `Proposed` and follow the **Park protocol**. Cite the actual reason: a failed trace, missing/rejected proposal or other upper rejection (`yagni-reject`), a rejecting upper verdict that upheld an overturn (`yagni-overturned`), an inconclusive skeptic (`phase2-inconclusive`), or a non-admitting admission verdict after the upper passed (`admit-refused`). A malformed or nonconformant gate result parks with the command or contract error.

Finish the pass and surface parks for `/faff-wtf`. No PRDR is silently dropped or deferred.

### Integration smoke (acceptance)

Ignite one `--autonomous` pass over a two-node brief (child container `C` under an admitted root PRD `R`, one epic `E` under `C`) and assert: `container-create` for `C` → admit → `C` created + stamped `initiated: autonomous`; `epic-create` for `E` (`parent_confirmed=true`) → admit → `E` created + stamped; exactly one `Proposed` PRDR authored for `C`'s project tier (Step 5b), then **Step 5c admits-and-lands it** (yagni survived + admit → `faff prdr accept --actor loop` → `Accepted`) **or parks it with the refusing phase's reason** — never left silently unadmitted; one log entry per gate; zero cancel/delete ops; `faff audit` clean (no `containment_mismatches`, no unrecorded creates). The mechanical legs (yagni arbitration, admit verdict, accept landing, the park-on-refusal branch) are covered by `test/prdr-loop-admit.test.mjs`; the real end-to-end loop-authored admit is a human-supervised holdout-shaped criterion (out of scope here, per the eval-coverage decomposition).
