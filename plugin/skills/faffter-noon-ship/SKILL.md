---
name: faffter-noon-ship
description: "Default ship producer: merge a gate-cleared PR through the merge-gate interlock, with no-op deployment; return native delivery result and delivery-outcome."
user-invocable: false
judgement_seam: none
---

# faffter-noon-ship

Default `ship` producer for `/faff-graft` Step 10. Merge to the default branch only. No deployment or release. Replace this slot for a different merge method, branch retention or deployment.

## Before delivery

- Require graft's integrity floor (AC verified, CI green, review `pass` and any required holdout). Never waive or reopen it. Interactive work needs "merge now" confirmation. Automated work proceeds on green. Only the dispatcher may land a dispatched build.
- Graft supplies the gateway contract. Standalone, read sibling `faff/references/kernel.md` → **Delivery outcome (fixed)** in full first. Then batch `faff/references/build.md` (worktree) and `faff/references/l4.md` (mechanism) where supported. Request each file once, without ranges. Continue any clipped Read from its first unread line before delivery. The gateway governs all producers.
- For a PR, check the actual diff against token scope (`gh auth status` for `.github/workflows/*`) and repo/org Actions policy, including Actions-created PRs. On a confirmed block, stop before calling any land command. Report `not-ready:precondition:<kind> — <detail>; remedy: <remedy>` with kind `token-scope` or `actions-policy`. Emit one `faff-contract:delivery-outcome` fence with `{"outcome":"not-ready","reason":"<reported reason>","corroborated":false}`.
- Probes are read-only. Only the operator fixes permissions or settings and retries graft. Indeterminate probes allow an attempt. A failed attempt still needs its own result.

## Deliver from the feature checkout

Run `faff merge land-default --execute --pr <n> --issue <ID> --run-dir <dir> --level <level>`. For dispatched closeout add `--require-shipped` and chain the caller's `&& faff shipped-closeout` in that shell. Forward both supplied custody flags unchanged (`--custody-verdict <path> --custody-verdict-sha256 <sha>`).

- For a PR this includes `faff pr preflight` on the live head. A push or squash block returns `not-ready` before authorization. Do not repeat preflight. PRs use squash and remote branch deletion.
- Git-only replaces `--pr <n>` with `--local` plus any supplied `--base` and `--branch`. Local delivery runs fresh engineering gates.
- The command authorizes, executes through `faff merge-gate`, observes confirmed merges and formats the receipt. Never merge directly.

## Return to graft

- Return stdout verbatim, starting with `merge-gate exit:` or `pr preflight exit:` through the closing `faff-contract:delivery-outcome` fence, even on refusal. Keep the native JSON. No extra text or formatting.
- Keep stderr for diagnosis. If observation fails, stop immediately and report the stage and diagnostic for reconciliation. Never repeat the merge. Report other errors. Correct usage errors only.
- Only for a confirmed open-PR rejection with a corroborating precondition diagnosis, feed the saved gate JSON to `faff merge-gate delivery-receipt --merge-exit <status> --precondition <reason>`. Reformat only. Never repeat the merge.

Graft owns worktree cleanup, parsing and routing (`faff contract delivery-outcome --describe`). Unmappable results count as `failed`.
