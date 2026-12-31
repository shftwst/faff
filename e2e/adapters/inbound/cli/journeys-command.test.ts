import assert from "node:assert/strict";
import { test } from "node:test";
import type { JourneyReport, JourneysReport, RunJourneys, RunJourneysRequest } from "../../../application/ports/inbound/run-journeys.ts";
import { exits, faff, journey, waitingOn } from "../../../domain/journey/build.ts";
import type { Journey } from "../../../domain/journey/journey.ts";
import { Result } from "../../../kernel/result.ts";
import { JOURNEYS_USAGE, JourneysCommand, type JourneysSettings } from "./journeys-command.ts";

const SETTINGS: JourneysSettings = { plugin: "/checkout/plugin", programs: { node: "/bin/node", tracker: "/e2e/fake-tracker.ts", forge: "/e2e/fake-gh.ts" }, hostPath: "/usr/bin", jobs: 4 };

const parts = (name: string) => ({ name, proves: `${name} is proved`, forks: ["area.fork"], fixture: "empty-repository" as const, steps: [faff("ask", ["x"], [exits("it answers", 0)])] });
const PLAIN = journey(parts("plain"));
const MARKED: Journey = waitingOn({ ticket: "FAFF-1493", fault: "the shortcut writes a record", step: "ask" }, parts("marked"));

const held = (of: Journey, status: JourneyReport["status"] = "held"): JourneyReport => ({ journey: of, outcome: { kind: "held" }, status, durationMs: 120, folder: "/tmp/j/x" });
const broken = (of: Journey, status: JourneyReport["status"] = "broken", step = "ask"): JourneyReport => ({
  journey: of,
  outcome: { kind: "broken", step, failures: [{ step, claim: "it answers", seen: "the exit code was expected to be 0; it exited with 3" }] },
  status,
  durationMs: 80,
  folder: "/tmp/j/y",
});
const notRun = (of: Journey): JourneyReport => ({ journey: of, outcome: { kind: "not-run", reason: { kind: "fault-not-reached", step: "ask" } }, status: "not-run", durationMs: 5, folder: "" });

const answering = (report: JourneysReport, asked: RunJourneysRequest[] = []): RunJourneys => ({
  select: () => Result.ok(report.journeys.map((each) => each.journey)),
  execute: async (request) => {
    asked.push(request);
    return Result.ok(report);
  },
});

const run = (report: JourneysReport, args: readonly string[] = [], asked: RunJourneysRequest[] = []) => new JourneysCommand(answering(report, asked), SETTINGS).run(args);

test("every journey held or known-broken: exit 0, one line a journey, and the fault a known-broken one waits on", async () => {
  const output = await run({ verdict: "passed", journeys: [held(PLAIN), broken(MARKED, "known-broken")], durationMs: 1234 });

  assert.equal(output.exitCode, 0);
  assert.equal(
    output.stdout,
    [
      "held          plain (120 ms)",
      "known-broken  marked (80 ms)",
      "    waits on FAFF-1493: the shortcut writes a record",
      '    at step "ask": it answers',
      "      seen: the exit code was expected to be 0; it exited with 3",
      "2 journeys in 1.2 s: 1 held, 1 known-broken",
      "Verdict: passed",
      "",
    ].join("\n"),
  );
});

test("a broken journey: exit 1, with the step, the claim and what was seen", async () => {
  const output = await run({ verdict: "broken", journeys: [broken(PLAIN)], durationMs: 80 });

  assert.equal(output.exitCode, 1);
  assert.match(output.stdout, /^broken        plain \(80 ms\)\n    at step "ask": it answers\n      seen: the exit code was expected to be 0; it exited with 3\n/);
  assert.match(output.stdout, /Verdict: broken\n$/);
});

test("a marked journey that holds: exit 1, with the line that asks for the mark to be removed", async () => {
  const output = await run({ verdict: "broken", journeys: [held(MARKED, "now-holds")], durationMs: 80 });

  assert.equal(output.exitCode, 1);
  assert.match(output.stdout, /^now-holds     marked \(120 ms\)\n    this journey is marked as waiting on FAFF-1493 and now holds: remove the mark \(marked\)\n/);
});

test("a marked journey that breaks somewhere else says it is not the fault the ticket describes", async () => {
  const output = await run({ verdict: "broken", journeys: [broken(MARKED, "broken", "mint")], durationMs: 80 });

  assert.equal(output.exitCode, 1);
  assert.match(output.stdout, /    this is not the fault FAFF-1493 describes, which is expected at step "ask"\n    at step "mint": it answers\n/);
});

test("a journey that could not be run and nothing broken: exit 3, with the reason", async () => {
  const output = await run({ verdict: "could-not-run", journeys: [held(PLAIN), notRun(MARKED)], durationMs: 80 });

  assert.equal(output.exitCode, 3);
  assert.match(output.stdout, /not-run       marked \(5 ms\)\n    could not be run: step "ask" never came to the point where its fault was to happen\n/);
  assert.match(output.stdout, /2 journeys in 0\.1 s: 1 held, 1 not-run\nVerdict: could-not-run\n$/);
});

test("--json prints the report as a document", async () => {
  const output = await run({ verdict: "broken", journeys: [held(PLAIN), broken(MARKED, "known-broken"), notRun(PLAIN)], durationMs: 300 }, ["--json"]);

  assert.equal(output.exitCode, 1);
  assert.deepEqual(JSON.parse(output.stdout), {
    verdict: "broken",
    duration_ms: 300,
    counts: { held: 1, "known-broken": 1, broken: 0, "now-holds": 0, "not-run": 1 },
    journeys: [
      { name: "plain", status: "held", proves: "plain is proved", forks: ["area.fork"], waits_on: null, duration_ms: 120, broke_at: "", failures: [], not_run_because: "", folder: "/tmp/j/x" },
      {
        name: "marked",
        status: "known-broken",
        proves: "marked is proved",
        forks: ["area.fork"],
        waits_on: { ticket: "FAFF-1493", fault: "the shortcut writes a record", step: "ask" },
        duration_ms: 80,
        broke_at: "ask",
        failures: [{ step: "ask", claim: "it answers", seen: "the exit code was expected to be 0; it exited with 3" }],
        not_run_because: "",
        folder: "/tmp/j/y",
      },
      {
        name: "plain",
        status: "not-run",
        proves: "plain is proved",
        forks: ["area.fork"],
        waits_on: null,
        duration_ms: 5,
        broke_at: "",
        failures: [],
        not_run_because: 'step "ask" never came to the point where its fault was to happen',
        folder: "",
      },
    ],
  });
});

test("the arguments become the request, with the settings where an argument is not given", async () => {
  const asked: RunJourneysRequest[] = [];
  await run({ verdict: "passed", journeys: [], durationMs: 0 }, [], asked);
  await run({ verdict: "passed", journeys: [], durationMs: 0 }, ["--only", "a", "--only", "b", "--plugin", "/snapshot/plugin", "--jobs", "2", "--keep"], asked);

  assert.deepEqual(asked, [
    { only: [], plugin: "/checkout/plugin", programs: SETTINGS.programs, hostPath: "/usr/bin", jobs: 4, keepFolders: false },
    { only: ["a", "b"], plugin: "/snapshot/plugin", programs: SETTINGS.programs, hostPath: "/usr/bin", jobs: 2, keepFolders: true },
  ]);
});

test("--keep names each journey's folder", async () => {
  const output = await run({ verdict: "passed", journeys: [held(PLAIN)], durationMs: 0 }, ["--keep"]);
  assert.match(output.stdout, /held          plain \(120 ms\)\n    folder: \/tmp\/j\/x\n/);
});

test("--list prints each journey with the ticket it waits on, and runs nothing", async () => {
  const asked: RunJourneysRequest[] = [];
  const output = await run({ verdict: "passed", journeys: [held(PLAIN), held(MARKED)], durationMs: 0 }, ["--list"], asked);

  assert.deepEqual(output, { exitCode: 0, stdout: "plain: plain is proved\nmarked (waits on FAFF-1493): marked is proved\n", stderr: "" });
  assert.deepEqual(asked, []);
});

test("wrong arguments, and a name that is not a journey, exit 2", async () => {
  const empty: JourneysReport = { verdict: "passed", journeys: [], durationMs: 0 };
  for (const args of [["--jobs", "0"], ["--jobs", "many"], ["--verbose"], ["extra"]]) {
    const output = await run(empty, args);
    assert.equal(output.exitCode, 2, args.join(" "));
    assert.ok(output.stderr.endsWith(JOURNEYS_USAGE), args.join(" "));
  }
  const unknown: RunJourneys = {
    select: () => Result.err({ kind: "unknown-journey", names: ["z"], known: ["plain", "marked"] }),
    execute: async () => Result.err({ kind: "unknown-journey", names: ["z"], known: ["plain", "marked"] }),
  };
  for (const args of [["--only", "z"], ["--only", "z", "--list"]]) {
    assert.deepEqual(await new JourneysCommand(unknown, SETTINGS).run(args), { exitCode: 2, stdout: "", stderr: "no journey is named z. The journeys are: plain, marked\n" });
  }
});

test("--help prints the usage and exits 0", async () => {
  assert.deepEqual(await run({ verdict: "passed", journeys: [], durationMs: 0 }, ["--help"]), { exitCode: 0, stdout: JOURNEYS_USAGE, stderr: "" });
});
