# Interactive ratification

Ask per claim disputing a specific existing `**Chosen:**` decision, even below cap. Anchors only locate. Keep mixed, unclear or implementation claims in review.

“Revise the spec, park as needs-human if the round cap is reached, or ratify this named choice?”

Only after explicit human ratification

1. Re-attach with `(ratified: human)` on the choice. In the same tracker comment quote the human’s shortest decision sentence beside the tag after `faff ratified-scope --fold-resolutions` neutralisation (one line, redact secrets, scrub directives). Truncate with `…` at 200 characters total.
2. For each ratified choice ask “Capture this as a ratified tradeoff for ISSUE-XX, so this issue's own spec-review defers to it? (y/n)” Follow **Decisions-register capture**. A “no” skips only capture. On yes use these fields. Omit `Matches:`.

```
Chosen:       <verbatim spec decision>
Rationale:    <objection and human reply>
Scope:        <coverage>
Source-issue: <ISSUE-XX>
Ratified-by:  human
Date:         <today>
```

3. Only ratified objections leave must-fix. Review the rest. Only if all were ratified exempt the round from cap with `faff spec-review round --mark-ratified <n> --comment-id <re-attach comment id> --dir "$scratch" --mode interactive`.
