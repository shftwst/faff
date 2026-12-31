// The journey runner on in-memory ports: what makes a journey held, broken or not run, how a
// known-fault mark changes what is reported, and what a step's program is started with.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  arrange,
  arrangeKeeping,
  capturing,
  contains,
  equals,
  exits,
  faff,
  fileAbsent,
  fileJson,
  filePresent,
  git,
  journey,
  look,
  makeUnreadable,
  output,
  printed,
  prints,
  setJson,
  setModifiedTime,
  stdout,
  trackerCallKeeping,
  waitingOn,
  withEnv,
  withFault,
  withStdin,
  writeFile,
} from "../../domain/journey/build.ts";
import type { Journey, KnownFault } from "../../domain/journey/journey.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeNotRun, type JourneyReport } from "../ports/inbound/run-journeys.ts";
import type { Command } from "../ports/outbound/process.ts";
import { JourneyWorld, exit } from "./testing/journey-world.ts";

const FOLDER = "/journeys/sample";

const sample = (steps: Journey["steps"], fixture: Journey["fixture"] = "empty-repository"): Journey => journey({ name: "sample", proves: "a sample", forks: [], fixture, steps });

const MARK: KnownFault = { ticket: "FAFF-1", fault: "the second step answers 3", step: "second" };

const isFaff = (command: Command, ...words: readonly string[]): boolean => command.args[0] === "/plugin/skills/faff/bin/faff" && words.every((word, index) => command.args[index + 1] === word);

const only = (reports: readonly JourneyReport[]): JourneyReport => {
  assert.equal(reports.length, 1);
  return reports[0] ?? assert.fail("no report");
};

const notRunBecause = (report: JourneyReport): string => (report.outcome.kind === "not-run" ? describeNotRun(report.outcome.reason) : assert.fail(`the journey was ${report.outcome.kind}, not not-run`));

// --- held ------------------------------------------------------------------------------------------------

test("a journey whose every expectation is met is held, and its folder is removed", async () => {
  const world = new JourneyWorld([sample([faff("first", ["version", "--json"], [exits("it answers", 0), prints("it names itself", "name", equals("faff"))])])], {
    answer: (command) => (isFaff(command, "version") ? exit(0, '{"name":"faff"}\n') : exit(0)),
  });

  const report = await world.run();

  assert.equal(report.verdict, "passed");
  assert.deepEqual(only(report.journeys).outcome, { kind: "held" });
  assert.equal(only(report.journeys).status, "held");
  assert.deepEqual(world.site.closed, [FOLDER]);
  assert.deepEqual(world.said, ["held: sample"]);
});

test("faff is started with node on the plugin under test, in the repository, with an environment built from nothing", async () => {
  const world = new JourneyWorld([sample([withStdin(withEnv(faff("first", ["heartbeat", "{runs}/r1"], []), { FAFF_RUN_DIR: "", FAFF_SESSION_ID: "{folder}" }), "in {repo}")])]);

  await world.run();

  const [command] = world.started;
  assert.ok(command);
  assert.equal(command.program, "/bin/node");
  assert.deepEqual(command.args, ["/plugin/skills/faff/bin/faff", "heartbeat", `${FOLDER}/repo/.faff/runs/r1`]);
  assert.deepEqual(command.cwd, Maybe.some(`${FOLDER}/repo`));
  assert.deepEqual(command.stdin, Maybe.some(`in ${FOLDER}/repo`));
  const env = command.env.unwrapOr({});
  assert.equal(env["PATH"], `${FOLDER}/bin:/usr/bin:/bin`);
  assert.equal(env["HOME"], `${FOLDER}/home`);
  assert.equal(env["GIT_CONFIG_GLOBAL"], "/dev/null");
  assert.equal(env["FAFF_RUN_DIR"], "");
  assert.equal(env["FAFF_SESSION_ID"], FOLDER);
  assert.equal(env["QUAL_ARM"], FOLDER);
  assert.equal(Object.keys(env).some((name) => name.startsWith("CLAUDE_")), false);
});

test("an empty repository is made with git, and the Timer Kit fixture by the fixture builder with the faff under test", async () => {
  const empty = new JourneyWorld([sample([])]);
  await empty.run();
  assert.deepEqual(
    empty.processes.started.map((command) => [command.program, ...command.args.slice(0, 2)]),
    [
      ["git", "init", "--quiet"],
      ["git", "commit", "--quiet"],
    ],
  );
  assert.deepEqual(empty.fixtures, []);

  const kit = new JourneyWorld([sample([], "timer-kit")]);
  await kit.run();
  assert.deepEqual(kit.processes.started, []);
  assert.equal(kit.fixtures[0]?.runFolder, FOLDER);
  assert.equal(kit.fixtures[0]?.programs.faff, "/plugin/skills/faff/bin/faff");
});

// --- broken ----------------------------------------------------------------------------------------------

test("an unmet expectation breaks the journey at that step, with the claim and what was seen, and no later step runs", async () => {
  const world = new JourneyWorld(
    [
      sample([
        faff("first", ["one"], [exits("the first step succeeds", 0)]),
        faff("second", ["two"], [exits("the second step is refused", 3), stdout("it says why", contains("refusing")), filePresent("it leaves a note", "{repo}/note")]),
        faff("third", ["three"], []),
      ]),
    ],
    { answer: (command) => (isFaff(command, "two") ? exit(0, "done\n", "all well\n") : exit(0)) },
  );

  const report = await world.run();

  const journeyReport = only(report.journeys);
  assert.equal(report.verdict, "broken");
  assert.equal(journeyReport.status, "broken");
  assert.deepEqual(journeyReport.outcome, {
    kind: "broken",
    step: "second",
    failures: [
      { step: "second", claim: "the second step is refused", seen: 'the exit code was expected to be 3; it exited with 0; standard error was "all well"' },
      { step: "second", claim: "it says why", seen: 'standard output was expected to contain "refusing" and was "done"' },
      { step: "second", claim: "it leaves a note", seen: `${FOLDER}/repo/note is absent` },
    ],
  });
  assert.equal(world.started.some((command) => isFaff(command, "three")), false);
});

test("a program that does not come to an end breaks the journey", async () => {
  const world = new JourneyWorld([sample([faff("first", ["hang"], [])])], {
    answer: (command) => (isFaff(command, "hang") ? Result.err({ kind: "timed-out", program: "node", afterMs: 60_000, stdout: "", stderr: "" }) : exit(0)),
  });

  const journeyReport = only((await world.run()).journeys);

  assert.deepEqual(journeyReport.outcome, { kind: "broken", step: "first", failures: [{ step: "first", claim: "the program runs to its end", seen: "node did not finish within 60000 ms" }] });
});

test("a program killed by a signal breaks the journey when no fault was put into the step", async () => {
  const world = new JourneyWorld([sample([faff("first", ["crash"], [])])], {
    answer: (command) => (isFaff(command, "crash") ? Result.err({ kind: "killed", program: "node", signal: "SIGSEGV" }) : exit(0)),
  });

  assert.equal(only((await world.run()).journeys).status, "broken");
});

// --- the known-fault mark ----------------------------------------------------------------------------------

const marked = (steps: Journey["steps"]): Journey => waitingOn(MARK, { name: "sample", proves: "a sample", forks: [], fixture: "empty-repository", steps });

const TWO_STEPS: Journey["steps"] = [faff("first", ["one"], [exits("the first step succeeds", 0)]), faff("second", ["two"], [exits("the second step succeeds", 0)])];

test("a marked journey that breaks at the marked step is known-broken, and the set passes", async () => {
  const world = new JourneyWorld([marked(TWO_STEPS)], { answer: (command) => (isFaff(command, "two") ? exit(3) : exit(0)) });

  const report = await world.run();

  assert.equal(only(report.journeys).status, "known-broken");
  assert.equal(only(report.journeys).outcome.kind, "broken");
  assert.equal(report.verdict, "passed");
});

test("a marked journey that starts to hold is reported as now-holds, and the set fails until the mark is removed", async () => {
  const world = new JourneyWorld([marked(TWO_STEPS)]);

  const report = await world.run();

  assert.deepEqual(only(report.journeys).outcome, { kind: "held" });
  assert.equal(only(report.journeys).status, "now-holds");
  assert.equal(report.verdict, "broken");
});

test("a marked journey that breaks at another step is broken: the mark covers one fault", async () => {
  const world = new JourneyWorld([marked(TWO_STEPS)], { answer: (command) => (isFaff(command, "one") ? exit(1) : exit(0)) });

  const report = await world.run();

  assert.equal(only(report.journeys).status, "broken");
  assert.equal(report.verdict, "broken");
});

// --- not run ---------------------------------------------------------------------------------------------

test("a journey whose folder cannot be made is not run, and the set could not run", async () => {
  const world = new JourneyWorld([sample([faff("first", ["one"], [])])]);
  world.site.refuses.add("sample");

  const report = await world.run();

  assert.equal(only(report.journeys).status, "not-run");
  assert.equal(notRunBecause(only(report.journeys)), "its folder could not be made: /journeys/sample could not be made (the disk is full)");
  assert.equal(report.verdict, "could-not-run");
  assert.deepEqual(world.processes.started, []);
});

test("a fixture that cannot be built, and a repository git cannot make, leave the journey not run", async () => {
  const kit = new JourneyWorld([sample([], "timer-kit")], { fixtureFails: true });
  assert.equal(notRunBecause(only((await kit.run()).journeys)), "the fixture's repository could not be built: repo could not be written (the disk is full)");

  const empty = new JourneyWorld([sample([])], { answer: (command) => (command.program === "git" ? exit(128, "", "fatal: not a git repository\n") : exit(0)) });
  assert.equal(notRunBecause(only((await empty.run()).journeys)), "its repository could not be made: the program exited with 128: fatal: not a git repository");
});

test("a write to the world that fails leaves the journey not run, and faff is not started after it", async () => {
  const world = new JourneyWorld([sample([setJson("age the heartbeat", "{runs}/r1/run-ledger.json", "owner.last_heartbeat", "long ago"), faff("first", ["one"], [])])]);

  const journeyReport = only((await world.run()).journeys);

  assert.equal(notRunBecause(journeyReport), `step "age the heartbeat" could not change the world: ${FOLDER}/repo/.faff/runs/r1/run-ledger.json is not a JSON document`);
  assert.deepEqual(world.started, []);
});

test("each other kind of world step that fails is named with its reason", async () => {
  const cases: readonly (readonly [Journey["steps"][number], string])[] = [
    [arrange("commit", "git", ["commit"]), 'step "commit" could not change the world: the program exited with 1: nothing to commit'],
    [setModifiedTime("age the folder", "{runs}/r1", "last Tuesday"), 'step "age the folder" could not change the world: "last Tuesday" is not an instant'],
    [makeUnreadable("close the file", "{repo}/x"), `step "close the file" could not change the world: ${FOLDER}/repo/x can still be read with its permissions taken off, so this user cannot be shown an unreadable file`],
    [trackerCallKeeping("post a comment", "comment", "create_comment", { issueId: "KIT-1", body: "text" }), 'step "post a comment" could not change the world: Tracker not initialized'],
    [arrangeKeeping("note the tip", "tip", "git", ["rev-parse", "{branch}"]), 'step "note the tip" names {branch}, which nothing before it gave a value'],
  ];
  for (const [step, reason] of cases) {
    const world = new JourneyWorld([sample([step])], { answer: (command) => (command.program === "git" && command.args[0] === "commit" && command.args.length === 1 ? exit(1, "", "nothing to commit\n") : exit(0)) });
    assert.equal(notRunBecause(only((await world.run()).journeys)), reason);
  }
});

test("a program that cannot be started leaves the journey not run", async () => {
  const world = new JourneyWorld([sample([faff("first", ["one"], [exits("it succeeds", 0)])])], {
    answer: (command) => (isFaff(command, "one") ? Result.err({ kind: "program-not-found", program: "/bin/node" }) : exit(0)),
  });

  assert.equal(notRunBecause(only((await world.run()).journeys)), 'step "first" could not start its program: /bin/node is not installed');
});

test("a faff that broke one journey outranks a journey that could not be run", async () => {
  const broken = journey({ name: "breaks", proves: "x", forks: [], fixture: "empty-repository", steps: [faff("first", ["one"], [exits("it is refused", 3)])] });
  const world = new JourneyWorld([broken, sample([])]);
  world.site.refuses.add("sample");

  const report = await world.run();

  assert.deepEqual(report.journeys.map((each) => each.status), ["broken", "not-run"]);
  assert.equal(report.verdict, "broken");
});

// --- world steps, captures and looks --------------------------------------------------------------------

test("a world step changes the files of the site, and a later check reads the change", async () => {
  const ledger = "{runs}/r1/run-ledger.json";
  const world = new JourneyWorld([
    sample([
      writeFile("a run is in the checkout", ledger, JSON.stringify({ run_id: "r1", owner: { status: "running", pid: 7 }, admitted: [] })),
      setJson("the run finishes", ledger, "owner.status", "done"),
      setJson("the run admits an issue", ledger, "admitted", ["KIT-1"]),
      setModifiedTime("the folder is old", "{runs}/r1", "2026-12-20T01:00:00.000Z"),
      look("the ledger is read", [
        fileJson("the status changed", ledger, "owner.status", equals("done")),
        fileJson("the rest of the owner is as it was", ledger, "owner.pid", equals(7)),
        fileJson("the issue is admitted", ledger, "admitted", equals(["KIT-1"])),
        fileAbsent("no heartbeat file is there", "{runs}/r1/heartbeat"),
      ]),
    ]),
  ]);

  const journeyReport = only((await world.run()).journeys);

  assert.deepEqual(journeyReport.outcome, { kind: "held" });
  assert.equal(world.site.modified.get(`${FOLDER}/repo/.faff/runs/r1`), Date.parse("2026-12-20T01:00:00.000Z"));
});

test("a look that finds a file wrong breaks the journey, and a check of output in a look is never met", async () => {
  const world = new JourneyWorld([sample([look("read the skill", [fileAbsent("the note is gone", "{repo}/note"), exits("nothing ran", 0)])])]);
  world.site.entries.set(`${FOLDER}/repo/note`, { kind: "file", text: "still here" });

  const journeyReport = only((await world.run()).journeys);

  assert.deepEqual(journeyReport.outcome, {
    kind: "broken",
    step: "read the skill",
    failures: [
      { step: "read the skill", claim: "the note is gone", seen: `${FOLDER}/repo/note was expected to be absent and is there` },
      { step: "read the skill", claim: "nothing ran", seen: "the exit code was expected to be 0; the step ran no program" },
    ],
  });
});

test("what a step prints and what a world step learns can be named by later steps", async () => {
  const world = new JourneyWorld(
    [
      sample([
        arrangeKeeping("note the tip", "tip", "git", ["rev-parse", "HEAD"]),
        capturing(faff("stage", ["prep", "attach"], []), printed("digest", "spec.sha256"), printed("count", "lines")),
        capturing(faff("snapshot", ["integrity-digest", "snapshot"], []), output("manifest")),
        trackerCallKeeping("post a comment", "comment", "create_comment", { issueId: "KIT-1", body: "spec at {tip}" }),
        withStdin(faff("confirm", ["prep", "confirm", "--comment-id", "{comment}", "--sha", "{digest}", "--lines", "{count}"], []), "{manifest}"),
      ]),
    ],
    {
      answer: (command) => {
        if (command.program === "git" && command.args[0] === "rev-parse") return exit(0, "abc123\n");
        if (isFaff(command, "prep", "attach")) return exit(0, '{"spec":{"sha256":"d1g3st"},"lines":42}\n');
        if (isFaff(command, "integrity-digest")) return exit(0, '{"members":{}}\n');
        return exit(0);
      },
      tracker: () => Result.ok({ kind: "comment", comment: { id: "comment-9", issueId: "issue-1", createdAt: "2026-12-25T00:00:00.000000+00:00", body: "spec at abc123" } }),
    },
  );

  const journeyReport = only((await world.run()).journeys);

  assert.deepEqual(journeyReport.outcome, { kind: "held" });
  assert.deepEqual(world.trackerCalls, [{ tool: "create_comment", arguments: { issueId: "KIT-1", body: "spec at abc123" } }]);
  const confirm = world.started.find((command) => isFaff(command, "prep", "confirm"));
  assert.deepEqual(confirm?.args.slice(3), ["--comment-id", "comment-9", "--sha", "d1g3st", "--lines", "42"]);
  assert.deepEqual(confirm?.stdin, Maybe.some('{"members":{}}'));
});

test("a value later steps need that the step did not print leaves the journey not run", async () => {
  const world = new JourneyWorld([sample([capturing(faff("stage", ["prep", "attach"], []), printed("digest", "spec_sha256")), faff("confirm", ["{digest}"], [])])], {
    answer: () => exit(0, '{"token":"errored"}\n'),
  });

  assert.equal(notRunBecause(only((await world.run()).journeys)), 'step "stage" did not print the value later steps need as {digest}');
});

// --- faults ----------------------------------------------------------------------------------------------

const STOP = { kind: "stop-at-write", pathEndsWith: "events.jsonl", occurrence: 2, when: "before" } as const;

test("a step stopped at its fault is judged by the files it left, and the fault's settings reach the program", async () => {
  const ledger = "{runs}/r1/run-ledger.json";
  const world = new JourneyWorld(
    [
      sample([
        withFault(faff("record", ["dispatch", "record-return"], [fileJson("the ledger holds the outcome", ledger, "outcomes.KIT-1", equals("shipped")), fileAbsent("no event was written", "{runs}/r1/events.jsonl")]), STOP),
        git("look", ["status"], [exits("the next step runs", 0)]),
      ]),
    ],
    {
      answer: (command, site) => {
        if (!isFaff(command, "dispatch")) return exit(0);
        site.entries.set(`${FOLDER}/repo/.faff/runs/r1/run-ledger.json`, { kind: "file", text: '{"outcomes":{"KIT-1":"shipped"}}' });
        return Result.err({ kind: "killed", program: "node", signal: "SIGKILL" });
      },
    },
  );

  const journeyReport = only((await world.run()).journeys);

  assert.deepEqual(journeyReport.outcome, { kind: "held" });
  assert.deepEqual(world.faults.armed, [{ folder: FOLDER, step: "step-1", injection: STOP, forge: `${FOLDER}/bin/gh` }]);
  assert.equal(world.started.find((command) => isFaff(command, "dispatch"))?.env.unwrapOr({})["FAULT"], "stop-at-write");
  assert.equal(world.started.some((command) => command.program === "git" && command.args[0] === "status"), true);
});

test("a step that expected an exit code and was stopped at its fault is broken on that expectation", async () => {
  const world = new JourneyWorld([sample([withFault(faff("record", ["dispatch"], [exits("it finishes", 0)]), STOP)])], {
    answer: (command) => (isFaff(command, "dispatch") ? Result.err({ kind: "killed", program: "node", signal: "SIGKILL" }) : exit(0)),
  });

  assert.deepEqual(only((await world.run()).journeys).outcome, {
    kind: "broken",
    step: "record",
    failures: [{ step: "record", claim: "it finishes", seen: "the exit code was expected to be 0; it was stopped at the injected fault before it could exit" }],
  });
});

test("a fault the step never reached leaves the journey not run, whatever the step's expectations would have said", async () => {
  const world = new JourneyWorld([sample([withFault(faff("record", ["dispatch"], [exits("it is refused", 3)]), STOP)])], { reached: () => false });

  const journeyReport = only((await world.run()).journeys);

  assert.equal(notRunBecause(journeyReport), 'step "record" never came to the point where its fault was to happen');
});

test("a program killed without reaching its fault is broken, not excused by the fault", async () => {
  const world = new JourneyWorld([sample([withFault(faff("record", ["dispatch"], []), STOP)])], {
    reached: () => false,
    answer: (command) => (isFaff(command, "dispatch") ? Result.err({ kind: "killed", program: "node", signal: "SIGKILL" }) : exit(0)),
  });

  assert.deepEqual(only((await world.run()).journeys).outcome, { kind: "broken", step: "record", failures: [{ step: "record", claim: "the program runs to its end", seen: "node was killed by SIGKILL" }] });
});

// --- the set ---------------------------------------------------------------------------------------------

const named = (name: string): Journey => journey({ name, proves: `${name} holds`, forks: [], fixture: "empty-repository", steps: [faff("first", [name], [])] });

test("the journeys are reported in the catalogue's order however many run at once", async () => {
  const world = new JourneyWorld([named("a"), named("b"), named("c"), named("d"), named("e")]);

  const report = await world.run({ jobs: 3 });

  assert.deepEqual(report.journeys.map((each) => each.journey.name), ["a", "b", "c", "d", "e"]);
  assert.equal(report.verdict, "passed");
});

test("only the journeys asked for are run, and a name that is not a journey is refused before any runs", async () => {
  const world = new JourneyWorld([named("a"), named("b"), named("c")]);

  assert.deepEqual((await world.run({ only: ["c", "a"] })).journeys.map((each) => each.journey.name), ["a", "c"]);

  const refused = await world.runner.execute({ only: ["b", "z"], plugin: "/plugin", programs: { node: "node", tracker: "t", forge: "f" }, hostPath: "/bin", jobs: 1, keepFolders: false });
  assert.deepEqual(refused, Result.err({ kind: "unknown-journey", names: ["z"], known: ["a", "b", "c"] }));
  assert.equal(world.started.filter((command) => isFaff(command, "b")).length, 0);
});

test("a kept folder is not removed and is named in the report", async () => {
  const world = new JourneyWorld([sample([])]);

  const report = await world.run({ keepFolders: true });

  assert.deepEqual(world.site.closed, []);
  assert.equal(only(report.journeys).folder, FOLDER);
});
