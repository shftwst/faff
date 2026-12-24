# Prepare the faff-lab gallery

The gallery compares work produced from a single prompt with work from
the automated factory on the same brief. Use [the product requirements](PRD.md)
as the source for the site. The [setup script](../scaffold-faff-lab.sh)
copies that document into the gallery repository. Preserve the original.

## Start a trial

1. Follow [the project setup guide](../README.md#how-to-run) using
   `scaffold-faff-lab.sh`. The gallery is a long-lived project. Keep its
   checkout separate from the five disposable cases.
2. Review the generated `.faff/config.yaml`, spending limits and review
   services. Check the [preview requirements](../../../docs/guide/unattended.md#lights-out-preview)
   before starting a run.
3. Follow the generated runbook with the copied requirements document.
   Keep the scoring instructions with the operator.

## Check both decisions

| Question | Evidence to inspect |
|---|---|
| Can the factory evaluate the product requirements? | The `prd` skill reads the document and produces a `prd-readiness` result. `faff contract prd-readiness` must accept the result and its verdict must be `admissible`. |
| Who agreed on the completion criteria? | The product requirements decision record names the source of the decision. Read the result of `faff prdr admit`, including any conditions on admission. |

`faff prd new` creates a fresh template in the configured requirements
directory. For an existing file, follow [the admission procedure](../authoring-and-admitting-a-prd.md).

## Connect a tracker later

The first trial uses Git only. Before moving to a tracker, agree on the
team and project, review the [tracker decision](../../../records/adr/0070-faff-lab-tracker-vs-git-only.md)
and configure [the project](../../../docs/guide/setup.md). Check the
human-controlled automation label before making any work eligible.
