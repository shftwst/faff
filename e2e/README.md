# faff end-to-end harnesses

TypeScript harnesses that run faff as an operator would and score what it did. Node 22.18 or later runs the `.ts` files directly; there is no build step and no dependency.

The code is laid out to [ADR 0143](../records/adr/0143-typescript-is-written-as-a-functional-core-in-a-hexagonal-structure-with-result-.md): pure rules in the middle, input and output at the edges, and imports that point inward only. `architecture.test.ts` holds the code to it.

| Folder | Holds |
|---|---|
| `kernel/` | `Result`, `Maybe` and `Defect` |
| `domain/scenario/` | the seeded scenario as data: tickets, their roles, their behaviours |
| `domain/evidence/` | the types a check reads, and parsers from run records to those types |
| `domain/scoring/` | the checks and the rules they share |
| `application/ports/` | what the application offers (`ScoreRun`) and what it needs (run folder, git, behaviour probe, processes) |
| `application/use-cases/` | `ScoreInstalledRun`: gathers evidence through the ports, then scores it |
| `adapters/` | the `score` command, the Node implementations of the ports, and in-memory ones for tests |
| `run.ts` | the composition root |

Score the saved records of a finished installed run:

```
node e2e/run.ts score {sequential,parallel} <run folder>
```

The report is JSON. Each check is a gate or an observation, and has one of three outcomes: `passed`, `failed` (faff did not do what the scenario expects) or `unscorable` (the evidence needed is missing or malformed). Only gates decide the verdict. The exit code is 0 for passed, 1 for failed, 3 for unscorable, 2 for wrong arguments and 4 for a run folder that cannot be read.

`ported/` is the file-for-file translation of the Python harnesses under `test/beep-boop-e2e/`, `test/workflow-suite/` and `verification/decision-models/`, kept behaviour for behaviour as a working reference and type-checked under the looser `tsconfig.ported.json`. Each part is removed when it has been rebuilt in the layout above. The installed-run scorer (`ported/beep-boop/wave-score.ts`, `wave-outcome.ts`) is the first part rebuilt.

Type-check and run the tests (uses the compiler installed for the plugin):

```
(cd plugin/skills/faff && npm ci) && bash e2e/check.sh
```

TypeScript lives here and not under `test/`, where `test/no-typescript-under-test.test.mjs` refuses it.
