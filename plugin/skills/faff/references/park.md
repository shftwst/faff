# Faff gateway reference — park lane

> Part of the faff gateway. Read on demand by the skills whose lane consumes it (see each skill's load-line). Cross-references of the form `gateway → **Section**` resolve against the kernel and all references pooled.

### Interactive park resolution (surface, don't settle)

Unattended: follow **Resolve-attempt before park**, then park unresolved decisions, gaps or cycles without prompting. Interactive prep/tidy may recommend. Only the human settles architecture, scope or taste and authors `**Chosen:**`.

Close factual errors or existing-rule violations only after checking the cited source, including subagent findings. Surface doubt.

### Park protocol (shared)

1. Commit WIP with a clear message on the issue's existing branch/worktree and draft its existing PR. Skip both on a pre-build park with neither.
2. Give `faff park prepare` `{issue_id,root_cause_class,timestamp,reconsider,cited_input?}` using the routing adaptor's class (failed `needs-decision-first`: `punt-not-closed`). Log the returned fact and full reasoning in the existing `.faff/logs/…` and, under a run, the issue park log. Reuse the same fact and timestamp through retries/rediscovery. A post-unpark park starts a new pair.
3. Give `faff park finalize` `{record,comment,label,park_records?,backstop?}` with fresh tracker MCP observations for **this transition**. Mark verified presence/absence `confirmed`/`missing`, uncertainty `unknown`. Git-only supplies `marker` instead of comment/label and confirms authorized local evidence.
   - Comment with cause, attempts and required human action. Give punts, gaps and cycles a one-line decision and owner, e.g. **Park reason:** unresolved Punt — `<topic>` (`decides: <owner>`). Put recovery detail in the run summary.
   - Apply the configured parked role via `faff label transition <issue> parked --present-label <each current state label>`, its descriptor write and governed label checks.
   - Confirm each MCP effect and rerun finalize. On `reconcile` reread the named effect before retrying. `already-recorded` ends this recovery; `backstop:true` leaves comment creation to the initiator.
4. On `record`, a worker returns its completed fact. Only the orchestrator folds it into ordered `park_records` and renders the run-end `faff-parks` fence, even empty.

**Interactive recovery offer.** Give the matching command: specs `/faff-prep <issue>`, builds `/faff-graft <issue>` (resume from an existing draft PR), structural gaps/cycles resolve then reroute via `/faff-tidy`. Include `/faff-wtf` → Parked work for later. Autonomous parks return without an offer.

### Reconsider classification and the park-versus-hold boundary (FAFF-992)

Keep the five `root_cause_class` values for repeat-park counting. Classify reconsideration separately at park time:

- Use the awaiting-spec-review hold for a transient a bounded retry can clear this turn. It creates no park record.
- Use `reconsider:"machine"` only when recovery needs an external edit to one proven config file. Pass `cited_input:{kind:"config-file",ref,keys?}` to `faff park prepare`, which fingerprints the repo-confined file or falls back to `human`. Carry the classification and citation in the git-only marker's `park` field.
- Scope, taste, architecture, unproven causes and legacy records stay `human`.

### The git-only Unpark contract (FAFF-993)

Git-only parks use `.faff/prep/<issue>.json` and, after admission, a `parked` ledger outcome. The shared `apply_git_only_unpark` protocol respects run ownership.

- **Own live run.** Lights-out resume handles re-entry. Only a machine park with elapsed time and a changed fingerprint from a readable, supported, repo-confined config file qualifies. Resolve symlinks before reading. Resume clears its locked ledger outcome first, then the marker. Failure to acquire the lock, a yielded ledger or a malformed ledger keeps the marker. Success logs `park-reconsidered` and writes `.faff/resume/<issue>/spec-review-hold.json` with `cause:"reconsider-input-changed"`. Prepcheck then reports `awaiting_spec_review:true` for the next review drain.
- **Interactive re-prep.** Require explicit human unpark or a human-authored `**Chosen:**` closing this cause. Warn if the confined config fingerprint is unchanged and honor the human's decision. Read `owner.run_dir`. A live or malformed prior run keeps the park. For an absent, rotated or terminal owner, clear the marker and log `park-reconsidered` with `via:"interactive-reprep"` in this prep log. Never write the prior run's ledger or events.
