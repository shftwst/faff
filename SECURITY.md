# Report a vulnerability in faff

Use the repository's **Security** tab and choose **Report a vulnerability**.
Keep the issue private while the maintainer assesses it. Avoid posting
sensitive details in a public pull request.

Include the affected version, what you expected faff to prevent, what
happened and the impact. Remove credentials, private keys and customer data
from any example. A run directory can contain signing keys.

## What to report

- A change that bypassed a required check or used permission intended
  for another action.
- A problem with the integrity of a run record, including `events.jsonl`
  or `declared-effects.jsonl`.
- Unintended code execution or credential exposure in the CLI or skills.

[Commissaire](docs/concept/execution-and-governance.md) checks specific
actions. The [published evidence](docs/concept/evidence.md) describes the
limits of those checks.

## Supported versions and response

Only the latest release is supported. Fixes go to `main` and the next
release. The sole maintainer aims to acknowledge reports within seven days
on a best-effort basis and will ask you to coordinate disclosure until a
fix is available. There is no bug bounty programme.
