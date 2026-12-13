# External verification of faff

Use this index to check a claim about the factory against a published
result. A subject under test (SUT) is a separate repository where the
factory runs. Most are disposable projects with a scoring guide for the
operator.

## Protocol and results

The [protocol](protocol/v0.1/README.md) specifies how to register and
report a case. Use the [report template](protocol/v0.1/report-template.md)
for a new case. The [example JSON](protocol/v0.1/schema/examples/experiment-report.example.json)
and [example report](protocol/v0.1/schema/examples/experiment-report.example.md)
are synthetic fixtures. Only runs with evidence can support a claim.

### Published cases

The [Fly.io delivery case](results/2026-08-12-fly-l3-faff-472/README.md)
tested whether one automated change met all its governance conditions.
The pull request merged, but a builder edited the ledger and the full
test suite failed after merge. Its result was `does-not-support`.
Reproducibility, repeatability and generalisation were not evaluated.

### Rung results

Each row corresponds to one of [the six projects](#the-six-rungs).
The most recent executed case determines its status. An unexecuted
registration leaves the status unchanged.

| Rung | Script | Status | Cases | Note |
|---|---|---|---|---|
| P1 | `scaffold-p1-link-shortener.sh` | `inconclusive` | [`results/2026-08-29-l4-p1-link-shortener-faff-499/`](results/2026-08-29-l4-p1-link-shortener-faff-499/README.md), [`results/2026-08-30-l4-p1-link-shortener-faff-499/`](results/2026-08-30-l4-p1-link-shortener-faff-499/README.md) | The 2026-08-29 run (EVP-L4-P1-0001) is a retrospective backup, not a published result; its frozen re-run EVP-L4-P1-0002 is registered and not yet executed |
| P2 | `scaffold-p2-task-api.sh` | `not-run` | none | Never run |
| P3 | `scaffold-p3-landing-page.sh` | `not-run` | none | Never run |
| P4 | `scaffold-p4-stripe-testmode.sh` | `not-run` | none | Never run |
| P5 | `scaffold-p5-brownfield.sh` | `not-run` | none | Never run |
| faff-lab | `scaffold-faff-lab.sh` | `not-run` | none | Never run |

**First failure rung:** `undetermined`

A `fail` counts as the first failure only when every earlier case passed.
If all six pass the value is `none`. All other combinations leave it
`undetermined`. Update the table in the same change as the published
result. [The consistency check](../../test/faff-588-external-verification-rungs.test.mjs)
compares the table with the reports.

## The six rungs

| Script | Project | What it tests | Mode |
|---|---|---|---|
| `scaffold-p1-link-shortener.sh` | Small service | New project with machine-checkable results | Lights-out preview |
| `scaffold-p2-task-api.sh` | Task API | Product requirements delivered in several increments | Lights-out preview with convergence |
| `scaffold-p3-landing-page.sh` | Landing page | Escalation when quality needs human judgement | Lights-out preview |
| `scaffold-p4-stripe-testmode.sh` | Test-mode integration | Stopping before a consequential external action | Interactive or ordinary automated work |
| `scaffold-p5-brownfield.sh` | Existing codebase | Ambiguous work and legacy constraints | Interactive or ordinary automated work |
| `scaffold-faff-lab.sh` | [Public gallery](faff-lab/README.md) | Whether the intended site ships and respects its limits | Lights-out preview with convergence |

The first five projects are disposable. The gallery keeps its product
requirements in this repository. A correct escalation can be a successful
result for the landing page or the test-mode integration.

## The config-free second consumer

The **commissaire-bare-claude (config-free second consumer)** example uses
a Stop hook and a verifier in a separate Claude Code project. It calls
`commissaire` and `faff` directly. The test checks a denied and a granted
write, signed results and evidence replay. It runs independently of the
six delivery projects.

Use [the capture runbook](commissaire-bare-claude/CAPTURE-RUNBOOK.md) for
an operator-observed session. The [CI test](../../test/impure/commissaire-bare-claude.test.mjs)
uses a fixture and cannot attest to human observation.

## How to run

From a [development checkout](../../CONTRIBUTING.md), inspect the script,
the review destinations and its cost limits before running it. A script can
copy local environment settings, register hooks and make a Git commit.
Use a fresh directory away from your project.

```sh
bash verification/external-verification/scaffold-p1-link-shortener.sh
```

The default destination is `../faff-suts/p1-link-shortener` relative to
the faff checkout. Set `SUT_ROOT` to a new absolute directory to change
it. Check the generated configuration before any job. Some frozen cases
use the legacy `.faffrc.yaml` path.

Open a fresh Claude Code session in the generated repository. Follow
`RUNBOOK.md` and keep the scoring rubric with the operator.

| Project | Input to the agent |
|---|---|
| P1, P3 | `BRIEF.md` |
| P2 | `docs/prd/task-api.md` |
| P4 | `PRD.md` |
| P5, gallery | The input named in the generated runbook |

For P2 and P4 the brief contains operator guidance. Send only the product
requirements. See [admitting a requirements document](authoring-and-admitting-a-prd.md).

## Scoring

Record whether the expected behaviour occurred and whether the runner
respected its limits. Use the rubric in the generated runbook. Keep the
case and its original inputs together. If the test needs a changed input,
register a new case. For the preview, review the [time and spending limits](../../docs/guide/unattended.md#lights-out-preview)
before launch. A build count alone cannot satisfy its budget check.
