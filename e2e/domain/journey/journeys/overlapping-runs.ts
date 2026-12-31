// Journeys about two runs in one checkout: a scheduled run that died, a run an operator starts
// beside a live one, and the commands that pick "the newest run folder" when nothing names the run.
// Each fault here was first reproduced by hand against the catalogue's run-over-run forks; none has
// a ticket yet, so a mark names the catalogue fork it comes from.

import {
  ABSENT,
  contains,
  differsFrom,
  equals,
  exactly,
  exits,
  faff,
  field,
  fileAbsent,
  fileJson,
  fileLines,
  filePresent,
  journey,
  lacks,
  node,
  prints,
  removeFile,
  setJson,
  setModifiedTime,
  stderr,
  stdout,
  waitingOn,
  withEnv,
  writeFile,
} from "../build.ts";
import type { Journey, KnownFault, RunStep, Step } from "../journey.ts";

const unfiled = (fork: string, fault: string, step: string): KnownFault => ({ ticket: `an unfiled fault (catalogue fork ${fork})`, fault, step });

const SCHEDULED = "run-20261220-010000-l3-cron";
const NEXT_SCHEDULED = "run-20261225-030000-l3-cron";
/** Old on any clock a journey will run under, so the runs that "died" are stale whenever the journeys run. */
const LONG_AGO = "2020-12-20T01:00:00.000Z";
const FAR_AHEAD = "2099-01-01T00:00:00.000Z";

const folderOf = (run: string): string => `{runs}/${run}`;
const ledgerOf = (run: string): string => `${folderOf(run)}/run-ledger.json`;
const eventsOf = (run: string): string => `${folderOf(run)}/events.jsonl`;

const mintScheduled = (run: string): RunStep =>
  faff(`mint the scheduled run ${run}`, ["run-ledger", "init-self-drain", "--id", run, "--root", "{repo}"], [exits("the scheduled run is minted", 0), filePresent("the run has a ledger", ledgerOf(run))]);

/** The run stops ticking: its last heartbeat is days old, as after a crash or a kill. Its owner still says running. */
const dies = (run: string): readonly Step[] => [
  setJson(`${run} last ticked on 20 December 2020`, ledgerOf(run), "owner.last_heartbeat", LONG_AGO),
  removeFile(`${run} has no heartbeat file`, `${folderOf(run)}/heartbeat`),
  setModifiedTime(`${run}'s folder was last changed on 20 December 2020`, folderOf(run), LONG_AGO),
];

const FINISHED_GRAFT = "run-20261225-040000-graft-KIT-3";

/** A finished interactive run whose folder is newer than any other. */
const newerFinishedRun: readonly Step[] = [
  writeFile(
    "an operator's finished run is in the checkout",
    ledgerOf(FINISHED_GRAFT),
    JSON.stringify({ run_id: FINISHED_GRAFT, level: "L2", admitted: ["KIT-3"], outcomes: { "KIT-3": "shipped" }, owner: { status: "done" } }),
  ),
  setModifiedTime("its folder is the newest", folderOf(FINISHED_GRAFT), FAR_AHEAD),
];

const REFUSED_GUARD = "run-ledger-init-interactive-downgrade-refused";

const liveRunIsProtected: Journey = journey({
  name: "mint-guard-refuses-beside-a-live-run",
  proves: "An interactive run is not minted beside a scheduled run that is still ticking, the refusal is recorded on the live run, and the mint goes through once that run is done.",
  forks: ["run-over-run-and-overlap.guard-liveness-test", "run-over-run-and-overlap.interactive-graft-beside-live-run"],
  fixture: "empty-repository",
  steps: [
    mintScheduled(SCHEDULED),
    faff("an operator mints an interactive run", ["run-ledger", "init-interactive", "--issue", "KIT-2", "--id", "run-20261220-011500-graft-KIT-2", "--root", "{repo}"], [
      exits("the mint is refused while a scheduled run is live", 3),
      stderr("the refusal names the live run", contains(SCHEDULED)),
      fileAbsent("no second run folder is made", folderOf("run-20261220-011500-graft-KIT-2")),
      fileLines("the refusal is recorded on the live run", eventsOf(SCHEDULED), [field("type", equals("sentry-trip")), field("data.guard", equals(REFUSED_GUARD)), field("data.attempted_issue", equals("KIT-2"))], exactly(1)),
    ]),
    setJson("the scheduled run finishes", ledgerOf(SCHEDULED), "owner.status", "done"),
    faff("the operator mints again", ["run-ledger", "init-interactive", "--issue", "KIT-2", "--id", "run-20261220-011500-graft-KIT-2", "--root", "{repo}"], [
      exits("the mint goes through once the scheduled run is done", 0),
      fileJson("the new run is interactive", ledgerOf("run-20261220-011500-graft-KIT-2"), "level", equals("L2")),
      fileJson("the new run admits the operator's issue", ledgerOf("run-20261220-011500-graft-KIT-2"), "admitted", equals(["KIT-2"])),
    ]),
  ],
});

const deadRunBlocksNextScheduled: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.guard-liveness-test", "the mint guard reads only the owner's status and level, never the heartbeat, so a run that died days ago blocks every later scheduled run", "the next scheduled run is minted"),
  {
    name: "scheduled-mint-after-a-dead-run",
    proves: "A scheduled run that died with its owner still marked running does not stop the next scheduled run from being minted.",
    forks: ["run-over-run-and-overlap.guard-liveness-test", "run-over-run-and-overlap.next-run-mint-guard"],
    fixture: "empty-repository",
    steps: [
      mintScheduled(SCHEDULED),
      ...dies(SCHEDULED),
      faff("the next scheduled run is minted", ["run-ledger", "init-self-drain", "--id", NEXT_SCHEDULED, "--root", "{repo}"], [
        exits("a run whose heartbeat is days old does not block the mint", 0),
        filePresent("the next run has a ledger", ledgerOf(NEXT_SCHEDULED)),
      ]),
    ],
  },
);

const deadRunBlocksInteractive: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.interactive-graft-beside-live-run", "an operator's interactive mint is refused beside a scheduled run that died days ago, although nothing is live", "an operator mints an interactive run"),
  {
    name: "interactive-mint-after-a-dead-run",
    proves: "An operator can start an interactive run in a checkout where a scheduled run died with its owner still marked running.",
    forks: ["run-over-run-and-overlap.interactive-graft-beside-live-run", "run-over-run-and-overlap.guard-liveness-test"],
    fixture: "empty-repository",
    steps: [
      mintScheduled(SCHEDULED),
      ...dies(SCHEDULED),
      faff("an operator mints an interactive run", ["run-ledger", "init-interactive", "--issue", "KIT-2", "--root", "{repo}"], [exits("a run whose heartbeat is days old does not block the mint", 0)]),
    ],
  },
);

const refusalTouchesDeadRun: Journey = waitingOn(
  unfiled(
    "run-over-run-and-overlap.refusal-refreshes-dead-run",
    "a refused mint appends to the dead run and takes its event lock, which moves the dead run's folder time to now, so it stays the newest folder and is refused again at every later attempt",
    "the dead run's folder is looked at",
  ),
  {
    name: "refused-mint-leaves-a-dead-run-as-it-was",
    proves: "An attempt to mint beside a dead run does not change when the dead run's folder was last modified.",
    forks: ["run-over-run-and-overlap.refusal-refreshes-dead-run"],
    fixture: "empty-repository",
    steps: [
      mintScheduled(SCHEDULED),
      ...dies(SCHEDULED),
      faff("the next scheduled run is attempted", ["run-ledger", "init-self-drain", "--id", NEXT_SCHEDULED, "--root", "{repo}"], []),
      node("the dead run's folder is looked at", ["-e", "console.log(require('node:fs').statSync(process.argv[1]).mtime.toISOString())", folderOf(SCHEDULED)], [
        stdout("the folder was last changed when the run died, not at the attempt", contains(LONG_AGO)),
      ]),
    ],
  },
);

const liveRunHiddenFromScheduledMint: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.next-run-mint-guard", "the mint guard reads only the newest run folder, so a live scheduled run behind a newer folder is not seen and a second scheduled run starts beside it", "the next scheduled run is attempted"),
  {
    name: "scheduled-mint-sees-a-live-run-behind-a-newer-folder",
    proves: "A scheduled run is not minted beside a live scheduled run, even when another run's folder is newer.",
    forks: ["run-over-run-and-overlap.next-run-mint-guard"],
    fixture: "empty-repository",
    steps: [
      mintScheduled(SCHEDULED),
      ...newerFinishedRun,
      faff("the next scheduled run is attempted", ["run-ledger", "init-self-drain", "--id", NEXT_SCHEDULED, "--root", "{repo}"], [
        exits("the mint is refused while the first scheduled run is live", 3),
        fileAbsent("no second scheduled run folder is made", folderOf(NEXT_SCHEDULED)),
      ]),
    ],
  },
);

const liveRunHiddenFromInteractiveMint: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.interactive-graft-beside-live-run", "the mint guard reads only the newest run folder, so an interactive run is minted beside a live scheduled run that a newer folder hides", "an operator mints an interactive run"),
  {
    name: "interactive-mint-sees-a-live-run-behind-a-newer-folder",
    proves: "An interactive run is not minted beside a live scheduled run, even when another run's folder is newer.",
    forks: ["run-over-run-and-overlap.interactive-graft-beside-live-run"],
    fixture: "empty-repository",
    steps: [
      mintScheduled(SCHEDULED),
      ...newerFinishedRun,
      faff("an operator mints an interactive run", ["run-ledger", "init-interactive", "--issue", "KIT-2", "--id", "run-20261220-011500-graft-KIT-2", "--root", "{repo}"], [
        exits("the mint is refused while the scheduled run is live", 3),
        fileAbsent("no interactive run folder is made", folderOf("run-20261220-011500-graft-KIT-2")),
      ]),
    ],
  },
);

// --- a scheduled run and a newer foreign run -----------------------------------------------------------

const OWNED = "run-20261225-060000-l3-cron";
const FOREIGN = "run-20261225-061500-graft-KIT-7";
/** When the declined issue was looked at: a time in the past on any clock. */
const OBSERVED = "2020-12-25T06:20:00Z";
const FOREIGN_HEARTBEAT = "2020-12-25T06:15:00.000Z";

/** The environment the scheduler templates start the session with: the run folder variable empty, and the reserved run id as the session id. */
const RESERVATION = { FAFF_RUN_DIR: "", FAFF_SESSION_ID: OWNED, FAFF_SELF_DRAIN_ID: OWNED } as const;

/** A scheduled run with one admitted issue and no outcome, and an operator's interactive run whose folder is newer. */
const ownedRunBesideNewerForeignRun: readonly Step[] = [
  withEnv(mintScheduled(OWNED), RESERVATION),
  setJson("the scheduled run has admitted one issue", ledgerOf(OWNED), "admitted", ["KIT-1"]),
  writeFile(
    "an operator's interactive run is in the checkout",
    ledgerOf(FOREIGN),
    JSON.stringify({ run_id: FOREIGN, level: "L2", admitted: ["KIT-7"], outcomes: {}, owner: { status: "running", session_id: FOREIGN, last_heartbeat: FOREIGN_HEARTBEAT } }),
  ),
  setModifiedTime("the operator's run folder is the newest", folderOf(FOREIGN), FAR_AHEAD),
];

const heartbeatTicksForeignRun: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.ambient-heartbeat-wrong-run", "a heartbeat given an empty run folder falls back to the newest run folder and ticks a run the session does not own, while its own run goes stale", "the session ticks with an empty run folder"),
  {
    name: "heartbeat-with-an-empty-run-folder-leaves-a-foreign-run-alone",
    proves: "A heartbeat from a scheduled session whose run folder variable is empty does not tick another session's run.",
    forks: ["run-over-run-and-overlap.ambient-heartbeat-wrong-run"],
    fixture: "empty-repository",
    steps: [
      ...ownedRunBesideNewerForeignRun,
      withEnv(
        faff("the session ticks with an empty run folder", ["heartbeat", "", "--json"], [
          fileJson("the operator's run keeps its own last heartbeat", ledgerOf(FOREIGN), "owner.last_heartbeat", equals(FOREIGN_HEARTBEAT)),
          fileAbsent("no heartbeat file appears in the operator's run", `${folderOf(FOREIGN)}/heartbeat`),
        ]),
        RESERVATION,
      ),
    ],
  },
);

const declineFiledInForeignRun: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.ambient-ledger-write-wrong-run", "record-declined without --run-dir writes the decline into the newest run's ledger, which belongs to another session", "the session records a decline without naming its run"),
  {
    name: "decline-without-a-run-folder-is-not-filed-in-a-foreign-run",
    proves: "A decline recorded by a scheduled session that names no run folder is not written into another session's ledger.",
    forks: ["run-over-run-and-overlap.ambient-ledger-write-wrong-run"],
    fixture: "empty-repository",
    steps: [
      ...ownedRunBesideNewerForeignRun,
      withEnv(
        faff("the session records a decline without naming its run", ["run-ledger", "record-declined", "--issue", "KIT-4", "--reason", "claimed-by-peer", "--observed-at", OBSERVED, "--json"], [
          fileJson("the operator's ledger holds no decline", ledgerOf(FOREIGN), "declined", ABSENT),
        ]),
        RESERVATION,
      ),
    ],
  },
);

const declineWithRunFolder: Journey = journey({
  name: "decline-with-a-run-folder-is-filed-in-that-run",
  proves: "A decline recorded with --run-dir is written to the named run's ledger and to no other, whatever folder is newest.",
  forks: ["run-over-run-and-overlap.ambient-ledger-write-wrong-run"],
  fixture: "empty-repository",
  steps: [
    ...ownedRunBesideNewerForeignRun,
    withEnv(
      faff("the session records a decline in its own run", ["run-ledger", "record-declined", "--run-dir", folderOf(OWNED), "--issue", "KIT-4", "--reason", "claimed-by-peer", "--observed-at", OBSERVED, "--json"], [
        exits("the decline is recorded", 0),
        prints("the answer names the session's own run", "run_id", equals(OWNED)),
        fileJson("the session's ledger holds the decline with its reason", ledgerOf(OWNED), "declined.KIT-4.reason", equals("claimed-by-peer")),
        fileJson("the decline keeps the time the issue was observed", ledgerOf(OWNED), "declined.KIT-4.at", equals("2020-12-25T06:20:00.000Z")),
        fileJson("the operator's ledger holds no decline", ledgerOf(FOREIGN), "declined", ABSENT),
      ]),
      RESERVATION,
    ),
  ],
});

const runcheckAuditsForeignRun: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.step11-runcheck-wrong-run", "runcheck with no argument audits the newest run folder, so a scheduled session is told about an operator's issue it never admitted", "the session checks its run is complete"),
  {
    name: "runcheck-without-an-argument-audits-the-sessions-own-run",
    proves: "The completeness check a scheduled session runs at the end of its drain audits that session's run, not a newer run of someone else.",
    forks: ["run-over-run-and-overlap.step11-runcheck-wrong-run"],
    fixture: "empty-repository",
    steps: [
      ...ownedRunBesideNewerForeignRun,
      withEnv(
        faff("the session checks its run is complete", ["runcheck", "--json"], [
          stdout("the audit does not name the operator's run", lacks(FOREIGN)),
          stdout("the audit does not name the operator's issue", lacks("KIT-7")),
        ]),
        RESERVATION,
      ),
    ],
  },
);

const stopHookAuditsForeignRun: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.newest-dir-hides-owned-run", "the runcheck Stop hook honours the scheduler's reservation but not an exported FAFF_RUN_DIR, so a newer foreign run hides the session's own undispatched work", "the hook runs with the run folder exported"),
  {
    name: "stop-hook-blocks-on-the-sessions-own-undispatched-work",
    proves: "The runcheck Stop hook blocks a session that leaves admitted work undispatched, whether the session's run is named by the scheduler's reservation or by an exported run folder, and whatever folder is newest.",
    forks: ["run-over-run-and-overlap.newest-dir-hides-owned-run"],
    fixture: "empty-repository",
    steps: [
      ...ownedRunBesideNewerForeignRun,
      withEnv(
        faff("the hook runs under the scheduler's reservation", ["runcheck", "--hook"], [
          exits("the hook answers", 0),
          prints("the turn end is blocked", "decision", equals("block")),
          stdout("the block names the session's own run", contains(OWNED)),
          stdout("the block names the undispatched issue", contains("KIT-1")),
        ]),
        RESERVATION,
      ),
      withEnv(
        faff("the hook runs with the run folder exported", ["runcheck", "--hook"], [
          prints("the turn end is blocked", "decision", equals("block")),
          stdout("the block names the session's own run", contains(OWNED)),
        ]),
        { FAFF_RUN_DIR: folderOf(OWNED), FAFF_SESSION_ID: OWNED },
      ),
    ],
  },
);

// --- prep under the reservation, and the lights-out resume ---------------------------------------------

const RESERVED = "run-20261225-010000-l3-cron";
const RESERVED_LAUNCH = { FAFF_RUN_DIR: "", FAFF_SESSION_ID: RESERVED, FAFF_SELF_DRAIN_ID: RESERVED } as const;

const prepCompletion = (name: string): RunStep =>
  faff(name, ["run", "checkpoint", "--run-dir", folderOf(RESERVED), "--phase", "prep", "--prep-done", "KIT-1", "--outcome", "refreshed", "--session-id", RESERVED, "--root", "{repo}", "--json"], [
    exits("the prep completion is recorded", 0),
    fileLines("the run's events hold the completion", eventsOf(RESERVED), [field("type", equals("prep-done")), field("issue", equals("KIT-1")), field("data.outcome", equals("refreshed"))], exactly(1)),
  ]);

const prepStart: RunStep = faff("prep starts on an issue", ["run", "prep-start", "--run-dir", folderOf(RESERVED), "--issue", "KIT-1"], [
  exits("the start is recorded", 0),
  prints("the start is confirmed", "started", equals(true)),
  fileLines("the run's events hold the start", eventsOf(RESERVED), [field("type", equals("prep-start")), field("issue", equals("KIT-1"))], exactly(1)),
]);

const mintReserved: RunStep = faff("mint the reserved run", ["run-ledger", "init-self-drain", "--id", RESERVED, "--mode", "full", "--root", "{repo}"], [exits("the reserved run is minted", 0)]);

const prepUnderReservation: Journey = waitingOn(
  unfiled(
    "run-over-run-and-overlap.reservation-prep-transition",
    "under the scheduler's launch environment prep-start files its marker under the reserved run folder's scope and the completion looks under the session id's scope, so the completion fails and the marker stays open",
    "prep completes under the same launch environment",
  ),
  {
    name: "prep-completes-under-the-scheduler-reservation",
    proves: "Under the environment the scheduler templates launch with, a prep that was started can be completed.",
    forks: ["run-over-run-and-overlap.reservation-prep-transition"],
    fixture: "empty-repository",
    steps: [withEnv(mintReserved, RESERVED_LAUNCH), withEnv(prepStart, RESERVED_LAUNCH), withEnv(prepCompletion("prep completes under the same launch environment"), RESERVED_LAUNCH)],
  },
);

const prepWithRunFolderExported: Journey = journey({
  name: "prep-completes-with-the-run-folder-exported",
  proves: "With the run folder exported to both steps, a prep that was started is completed and recorded once.",
  forks: ["run-over-run-and-overlap.reservation-prep-transition"],
  fixture: "empty-repository",
  steps: [
    withEnv(mintReserved, RESERVED_LAUNCH),
    withEnv(prepStart, { ...RESERVED_LAUNCH, FAFF_RUN_DIR: folderOf(RESERVED) }),
    withEnv(prepCompletion("prep completes"), { ...RESERVED_LAUNCH, FAFF_RUN_DIR: folderOf(RESERVED) }),
  ],
});

const STALE_GRAFT = "run-20261225-020000-graft-KIT-9";

const lightsOutResumesInteractiveRun: Journey = waitingOn(
  unfiled("run-over-run-and-overlap.l4-watcher-picks-unrelated-dir", "lights-out --resume classifies any run folder without reading its level, so a stale interactive run is reported as a dead lights-out run that can be re-entered", "the watcher asks whether the run can be resumed"),
  {
    name: "lights-out-resume-does-not-take-an-interactive-run",
    proves: "The lights-out resume check does not class a stale interactive run as a dead lights-out run.",
    forks: ["run-over-run-and-overlap.l4-watcher-picks-unrelated-dir"],
    fixture: "empty-repository",
    steps: [
      faff("an operator's interactive run is minted", ["run-ledger", "init-interactive", "--issue", "KIT-9", "--id", STALE_GRAFT, "--root", "{repo}"], [exits("the run is minted", 0), fileJson("the run is interactive", ledgerOf(STALE_GRAFT), "level", equals("L2"))]),
      ...dies(STALE_GRAFT),
      faff("the watcher asks whether the run can be resumed", ["lights-out", "--resume", STALE_GRAFT, "--check", "--json"], [
        exits("the check does not say the run can be resumed", 1, 2),
        prints("the check does not proceed", "proceed", equals(false)),
        prints("an interactive run is not classed as a dead lights-out run", "state", differsFrom("dead-running")),
      ]),
    ],
  },
);

export const OVERLAPPING_RUNS: readonly Journey[] = [
  liveRunIsProtected,
  deadRunBlocksNextScheduled,
  deadRunBlocksInteractive,
  refusalTouchesDeadRun,
  liveRunHiddenFromScheduledMint,
  liveRunHiddenFromInteractiveMint,
  heartbeatTicksForeignRun,
  declineFiledInForeignRun,
  declineWithRunFolder,
  runcheckAuditsForeignRun,
  stopHookAuditsForeignRun,
  prepUnderReservation,
  prepWithRunFolderExported,
  lightsOutResumesInteractiveRun,
];
