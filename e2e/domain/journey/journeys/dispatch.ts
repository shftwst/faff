// Journeys through `faff dispatch record-return`, which records what a dispatched build came back
// with: the outcome in the run ledger, then an issue-outcome event, both under the manifest the
// dispatcher holds.

import { capturing, equals, exactly, exits, faff, field, fileJson, fileLines, journey, output, prints, waitingOn, withFault, withStdin, writeFile } from "../build.ts";
import type { Journey, RunStep, Step } from "../journey.ts";

const RUN = "run-20991231-000000-beepboop-full-test";
const RUN_FOLDER = `{runs}/${RUN}`;
const LEDGER = `${RUN_FOLDER}/run-ledger.json`;
const EVENTS = `${RUN_FOLDER}/events.jsonl`;
const FIRST = "KIT-17";
const SECOND = "KIT-18";

/** A live L3 run that has admitted two issues, with its event chain started, and the manifest a dispatcher holds over it. */
const liveRunWithHeldManifest: readonly Step[] = [
  writeFile("a live run has admitted two issues", LEDGER, JSON.stringify({ schema_version: 1, run_id: RUN, level: "L3", admitted: [FIRST, SECOND], outcomes: {}, owner: { status: "running" } })),
  withStdin(faff("the run's event chain is started", ["events", "append", "--run", RUN, "--root", "{repo}"], [exits("the first event is appended", 0)]), JSON.stringify({ phase: "run", type: "run-start" })),
  capturing(faff("the dispatcher takes its manifest", ["integrity-digest", "snapshot", "--run-dir", RUN_FOLDER, "--events"], [exits("the manifest is printed", 0)]), output("manifest")),
];

const recordReturn = (name: string, issue: string, expect: RunStep["expect"]): RunStep =>
  withStdin(faff(name, ["dispatch", "record-return", "--run-dir", RUN_FOLDER, "--issue", issue, "--outcome", "shipped", "--rework-turns", "2", "--root", "{repo}"], expect), "{manifest}");

const outcomeEvents = (issue: string, count: number) =>
  fileLines(`the run's events hold ${count} outcome event(s) for ${issue}`, EVENTS, [field("type", equals("issue-outcome")), field("issue", equals(issue))], exactly(count));

const recordsOnce: Journey = journey({
  name: "record-return-writes-the-outcome-and-its-event-once",
  proves: "Recording a shipped return writes the outcome to the ledger and one issue-outcome event, gives back a manifest that verifies, and a repeat of the same call with the first manifest is refused as a change to the run's custody, without a second event.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...liveRunWithHeldManifest,
    recordReturn("the return is recorded", FIRST, [
      exits("the return is recorded", 0),
      prints("the outcome is filed as shipped", "bucket", equals("shipped")),
      prints("the write is not a replay", "replayed", equals(false)),
      fileJson("the ledger holds the outcome", LEDGER, `outcomes.${FIRST}`, equals("shipped")),
      fileJson("the run is still live for its other issue", LEDGER, "owner.status", equals("running")),
      outcomeEvents(FIRST, 1),
      fileLines("the outcome event carries the rework count", EVENTS, [field("type", equals("issue-outcome")), field("data.rework_turns", equals(2))], exactly(1)),
    ]),
    faff("the event chain is verified", ["events", "verify", "--run-dir", RUN_FOLDER], [exits("the chain verifies", 0)]),
    recordReturn("the same return is sent again with the manifest from before the write", FIRST, [
      exits("a stale manifest is refused as tampering", 1),
      prints("the refusal names the ledger as changed", "tampered_paths", equals(["run-ledger.json"])),
      prints("nothing was written", "ledger_written", equals(false)),
      outcomeEvents(FIRST, 1),
    ]),
  ],
});

const interruptedReturn: Journey = waitingOn(
  {
    ticket: "FAFF-1571",
    fault: "`faff dispatch record-return` cannot be retried after it is interrupted between its ledger write and its issue-outcome event: the ledger already holds the outcome, so the held manifest no longer matches and every retry is refused",
    step: "the dispatcher retries the return",
  },
  {
    name: "record-return-can-be-retried-after-an-interruption",
    proves: "When record-return is killed after it wrote the outcome to the ledger and before it appended the issue-outcome event, the dispatcher's retry finishes the record: one outcome, one event, and a chain that verifies.",
    forks: [],
    fixture: "empty-repository",
    steps: [
      ...liveRunWithHeldManifest,
      withFault(
        recordReturn("the return is being recorded when the process is killed", FIRST, [
          fileJson("the ledger already holds the outcome", LEDGER, `outcomes.${FIRST}`, equals("shipped")),
          outcomeEvents(FIRST, 0),
        ]),
        { kind: "stop-at-write", pathEndsWith: "events.jsonl", occurrence: 2, when: "before" },
      ),
      recordReturn("the dispatcher retries the return", FIRST, [
        exits("the retry finishes the record", 0),
        fileJson("the ledger holds the outcome", LEDGER, `outcomes.${FIRST}`, equals("shipped")),
        outcomeEvents(FIRST, 1),
      ]),
      faff("the event chain is verified", ["events", "verify", "--run-dir", RUN_FOLDER], [exits("the chain verifies", 0)]),
    ],
  },
);

export const DISPATCH: readonly Journey[] = [recordsOnce, interruptedReturn];
