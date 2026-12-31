// Journeys through the run ledger's outcome writer, and the one place the unattended-run skill
// tells an agent to use it in a way it refuses.

import { ABSENT, contains, equals, exactly, exits, faff, field, fileJson, fileLines, filePresent, fileText, journey, lacks, look, setJson, stderr, waitingOn } from "../build.ts";
import type { Journey, RunStep } from "../journey.ts";

const RUN = "run-20261226-010000-l3-cron";
const RUN_FOLDER = `{runs}/${RUN}`;
const LEDGER = `${RUN_FOLDER}/run-ledger.json`;
const EVENTS = `${RUN_FOLDER}/events.jsonl`;
const SKILL = "{plugin}/skills/faff-beep-boop/SKILL.md";

const mint: RunStep = faff("a scheduled run is minted", ["run-ledger", "init-self-drain", "--id", RUN, "--root", "{repo}"], [exits("the run is minted", 0), filePresent("the run has a ledger", LEDGER)]);

const recordOutcome = (name: string, issue: string, outcome: string, expect: RunStep["expect"]): RunStep =>
  faff(name, ["run-ledger", "record-outcome", "--run-dir", RUN_FOLDER, "--issue", issue, "--outcome", outcome, "--root", "{repo}"], expect);

/** What the skill's step 4 asks for when a resolve attempt fails before final admission: Parked in the ledger, for an issue the run has not admitted. */
const parkedBeforeAdmission: RunStep = recordOutcome("an agent records an issue as parked before the run admitted it", "KIT-19", "parked", [
  exits("the ledger refuses an outcome for an issue it never admitted", 2),
  stderr("the refusal says the issue is not admitted", contains("is not in run")),
  fileJson("the ledger holds no outcome for the issue", LEDGER, "outcomes.KIT-19", ABSENT),
]);

const outcomesNeedAdmission: Journey = journey({
  name: "ledger-takes-an-outcome-only-for-an-admitted-issue",
  proves: "The run ledger refuses an outcome for an issue the run never admitted and writes nothing, and takes the same outcome once the issue is admitted, closing the run when it was the last one open.",
  forks: ["run-over-run-and-overlap.ambient-ledger-write-wrong-run"],
  fixture: "empty-repository",
  steps: [
    mint,
    parkedBeforeAdmission,
    setJson("the run admits the issue", LEDGER, "admitted", ["KIT-19"]),
    recordOutcome("the outcome is recorded again", "KIT-19", "parked", [
      exits("the outcome is recorded for an admitted issue", 0),
      fileJson("the ledger holds the outcome", LEDGER, "outcomes.KIT-19", equals("parked")),
      fileJson("the run is done once its only admitted issue has an outcome", LEDGER, "owner.status", equals("done")),
      fileLines("no issue-outcome event is written for an issue that did not ship", EVENTS, [field("type", equals("issue-outcome"))], exactly(0)),
    ]),
  ],
});

const skillAsksForRefusedWrite: Journey = waitingOn(
  {
    ticket: "FAFF-1572",
    fault: "the unattended-run skill tells the agent to record an issue as Parked in the ledger when a resolve attempt fails before final admission, which `faff run-ledger` refuses for an issue the run has not admitted",
    step: "the skill's instructions for a failed resolve attempt are read",
  },
  {
    name: "unattended-run-skill-asks-for-no-ledger-write-the-ledger-refuses",
    proves: "The unattended-run skill does not tell an agent to record an outcome that the run ledger refuses: an issue parked before final admission.",
    forks: [],
    fixture: "empty-repository",
    steps: [
      mint,
      parkedBeforeAdmission,
      look("the skill's instructions for a failed resolve attempt are read", [
        fileText("the routing step does not say the ledger records Parked for an issue that was never admitted", SKILL, lacks("ledger and summary both record Parked")),
        fileText("the ledger table does not file a failed resolve attempt as parked", SKILL, lacks("A failed `needs-decision-first` resolve-attempt is `parked`")),
        fileText("the skill still forbids an outcome for an unadmitted issue", SKILL, contains("Never write an outcome for an unadmitted issue")),
      ]),
    ],
  },
);

export const RUN_LEDGER: readonly Journey[] = [outcomesNeedAdmission, skillAsksForRefusedWrite];
