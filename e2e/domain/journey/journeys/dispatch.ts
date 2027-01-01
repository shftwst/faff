// Journeys through `faff dispatch record-return`, which records what a dispatched build came back
// with: the outcome in the run ledger, then an issue-outcome event, both under the manifest the
// dispatcher holds.

import { ABSENT, capturing, equals, exactly, exits, faff, field, fileJson, fileLines, journey, output, prints, waitingOn, withFault, withStdin, writeFile } from "../build.ts";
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

const recordReturnOf = (name: string, issue: string, token: string, more: readonly string[], manifest: string, expect: RunStep["expect"]): RunStep =>
  withStdin(faff(name, ["dispatch", "record-return", "--run-dir", RUN_FOLDER, "--issue", issue, "--outcome", token, "--rework-turns", "2", ...more, "--root", "{repo}"], expect), manifest);

const recordReturn = (name: string, issue: string, expect: RunStep["expect"]): RunStep => recordReturnOf(name, issue, "shipped", [], "{manifest}", expect);

const takeManifestAgain = (name: string, keep: string): RunStep =>
  capturing(faff(name, ["integrity-digest", "snapshot", "--run-dir", RUN_FOLDER, "--events"], [exits("the manifest is printed", 0)]), output(keep));

const nothingRecorded = (issue: string): RunStep["expect"] => [fileJson(`the ledger holds no outcome for ${issue}`, LEDGER, `outcomes.${issue}`, ABSENT), outcomeEvents(issue, 0)];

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

const mapsTokens: Journey = journey({
  name: "record-return-files-each-return-under-its-ledger-outcome",
  proves: "A return that can be resumed at landing is filed as pr-open with the issue listed as resumable, a review outage as parked with the issue listed as pending, and the run stays live until its last admitted issue has an outcome.",
  forks: ["graft-review-land.return-token-bucket-map", "beep-boop-build.annotation-array-write", "open-pr-fork-delta.dispatch-record-return"],
  fixture: "empty-repository",
  steps: [
    ...liveRunWithHeldManifest,
    faff("the mapping of a resumable landing is asked for", ["run", "return-map", "--outcome", "landing-resumable"], [
      exits("the mapping is printed", 0),
      prints("it is filed as pr-open", "bucket", equals("pr-open")),
      prints("it is listed as resumable", "annotation", equals("landing_resumable")),
    ]),
    recordReturnOf("a resumable landing is recorded for the first issue", FIRST, "landing-resumable", ["--gate", "ci"], "{manifest}", [
      exits("the return is recorded", 0),
      fileJson("the ledger files it as pr-open", LEDGER, `outcomes.${FIRST}`, equals("pr-open")),
      fileJson("the ledger lists the issue as resumable at landing", LEDGER, "landing_resumable", equals([FIRST])),
      fileJson("the run is still live", LEDGER, "owner.status", equals("running")),
      fileLines("the outcome event names the gate it stopped at", EVENTS, [field("type", equals("issue-outcome")), field("issue", equals(FIRST)), field("data.gate", equals("ci")), field("data.outcome", equals("pr-open"))], exactly(1)),
    ]),
    takeManifestAgain("the dispatcher takes its manifest again", "second"),
    recordReturnOf("a review outage is recorded for the second issue", SECOND, "retry-later", [], "{second}", [
      exits("the return is recorded", 0),
      fileJson("the ledger files it as parked", LEDGER, `outcomes.${SECOND}`, equals("parked")),
      fileJson("the ledger lists the issue as waiting on the review outage", LEDGER, "review_outage_pending", equals([SECOND])),
      fileJson("the first issue stays listed as resumable", LEDGER, "landing_resumable", equals([FIRST])),
      outcomeEvents(SECOND, 1),
    ]),
    faff("the event chain is verified", ["events", "verify", "--run-dir", RUN_FOLDER], [exits("the chain verifies", 0)]),
  ],
});

const refusesBadReturns: Journey = journey({
  name: "record-return-writes-nothing-for-a-return-it-cannot-file",
  proves: "A return token that is not one, a gate on a shipped return, and an issue the run never admitted each leave the ledger and the events as they were.",
  forks: ["open-pr-fork-delta.dispatch-record-return", "graft-review-land.return-token-bucket-map"],
  fixture: "empty-repository",
  steps: [
    ...liveRunWithHeldManifest,
    recordReturnOf("a token that is not a return is sent", FIRST, "finished", [], "{manifest}", [exits("the call is a usage error", 2), ...nothingRecorded(FIRST)]),
    recordReturnOf("a pre-admission token is sent", FIRST, "claimed-by-peer", [], "{manifest}", [exits("the call is a usage error", 2), ...nothingRecorded(FIRST)]),
    recordReturnOf("a shipped return is sent with a gate", FIRST, "shipped", ["--gate", "ci"], "{manifest}", [exits("the call is a usage error", 2), ...nothingRecorded(FIRST)]),
    recordReturnOf("a return is sent for an issue the run never admitted", "KIT-99", "shipped", [], "{manifest}", [
      exits("the call cannot be verified", 2),
      prints("the answer says unavailable", "verdict", equals("unavailable")),
      prints("nothing was written", "ledger_written", equals(false)),
      ...nothingRecorded("KIT-99"),
    ]),
    recordReturn("a good return is then recorded with the same manifest", FIRST, [exits("the refused calls changed nothing the manifest covers", 0), outcomeEvents(FIRST, 1)]),
  ],
});

const custodyChanged: Journey = journey({
  name: "record-return-refuses-when-the-events-under-the-held-manifest-were-rewritten",
  proves: "An event appended after the dispatcher took its manifest does not stop a return, because the manifest covers the events up to the point it was taken; an event inside that span that was rewritten is reported as tampering, and no outcome is written.",
  forks: ["open-pr-fork-delta.dispatch-record-return", "cli-factory-run.dispatch-verify-member"],
  fixture: "empty-repository",
  steps: [
    ...liveRunWithHeldManifest,
    withStdin(faff("another writer appends an event", ["events", "append", "--run", RUN, "--root", "{repo}"], [exits("the event is appended", 0)]), JSON.stringify({ phase: "run", type: "budget-checkpoint", data: { note: "not the dispatcher" } })),
    recordReturn("the first return is recorded against the manifest from before the append", FIRST, [exits("an append after the manifest is not tampering", 0), outcomeEvents(FIRST, 1)]),
    takeManifestAgain("the dispatcher takes its manifest again", "second"),
    writeFile("the event log is replaced with one forged line", EVENTS, `${JSON.stringify({ schema: 2, run_id: RUN, seq: 0, ts: "2026-12-25T00:00:00.000Z", prev: "0".repeat(64), phase: "run", type: "run-start" })}\n`),
    recordReturnOf("the second return is recorded after the rewrite", SECOND, "shipped", [], "{second}", [
      exits("the rewrite is reported as tampering", 1),
      prints("the answer says tampered", "verdict", equals("tampered")),
      prints("the event log is named as cut short", "tampered_paths", equals(["events.jsonl (truncated)"])),
      prints("nothing was written", "ledger_written", equals(false)),
      fileJson("the ledger holds no outcome for the second issue", LEDGER, `outcomes.${SECOND}`, ABSENT),
    ]),
  ],
});

const closedRun: Journey = journey({
  name: "record-return-refuses-a-run-that-is-no-longer-live",
  proves: "A return for a run whose owner is done is not recorded.",
  forks: ["open-pr-fork-delta.dispatch-record-return"],
  fixture: "empty-repository",
  steps: [
    writeFile("a finished run had admitted two issues", LEDGER, JSON.stringify({ schema_version: 1, run_id: RUN, level: "L3", admitted: [FIRST, SECOND], outcomes: {}, owner: { status: "done" } })),
    withStdin(faff("the run's event chain is started", ["events", "append", "--run", RUN, "--root", "{repo}"], [exits("the first event is appended", 0)]), JSON.stringify({ phase: "run", type: "run-start" })),
    takeManifestAgain("the dispatcher takes its manifest", "manifest"),
    recordReturn("a return is sent to the finished run", FIRST, [exits("the call cannot be verified", 2), prints("the answer says unavailable", "verdict", equals("unavailable")), prints("nothing was written", "ledger_written", equals(false)), ...nothingRecorded(FIRST)]),
  ],
});

export const DISPATCH: readonly Journey[] = [recordsOnce, interruptedReturn, mapsTokens, refusesBadReturns, custodyChanged, closedRun];
