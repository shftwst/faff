// Each kind of check against evidence that meets it and evidence that does not.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ABSENT, PRESENT, atLeast, contains, differsFrom, equals, exactly, exits, field, fileAbsent, fileJson, fileLines, filePresent, fileText, itemsWhere, lacks, matches, prints, stderr, stdout, textThat } from "./build.ts";
import type { Expectation } from "./journey.ts";
import { type Entry, type Judgement, NOTHING_RAN, type StepObservation, capturedFrom, filesNamedBy, judge, valueAt } from "./judgement.ts";

const MET: Judgement = { kind: "met" };

const ran = (code: number, out = "", err = ""): StepObservation => ({ ending: { kind: "exited", code }, stdout: out, stderr: err });

const file = (text: string): Entry => ({ kind: "file", text });

const judged = (expectation: Expectation, observation: StepObservation, entries: Readonly<Record<string, Entry>> = {}): Judgement => judge(expectation, observation, new Map(Object.entries(entries)));

const seen = (judgement: Judgement): string => (judgement.kind === "unmet" ? judgement.seen : assert.fail("the expectation was met"));

test("an exit code is met by any of the codes named, and an unmet one shows the code and standard error", () => {
  assert.deepEqual(judged(exits("x", 1, 2), ran(2)), MET);
  assert.equal(seen(judged(exits("x", 1, 2), ran(0, "", "boom\n"))), 'the exit code was expected to be 1 or 2; it exited with 0; standard error was "boom"');
  assert.equal(seen(judged(exits("x", 0), { ending: { kind: "stopped-at-fault" }, stdout: "", stderr: "" })), "the exit code was expected to be 0; it was stopped at the injected fault before it could exit");
});

test("output is tested as text on the stream named", () => {
  assert.deepEqual(judged(stdout("x", contains("merged")), ran(0, "PR merged\n")), MET);
  assert.deepEqual(judged(stderr("x", matches("^faff \\S+: refusing")), ran(3, "", "faff run-ledger: refusing\n")), MET);
  assert.deepEqual(judged(stdout("x", lacks("KIT-7")), ran(0, "KIT-1\n")), MET);
  assert.equal(seen(judged(stdout("x", contains("merged")), ran(0, "", "PR merged"))), 'standard output was expected to contain "merged" and was nothing');
  assert.equal(seen(judged(stdout("x", lacks("KIT-7")), ran(0, "audited KIT-7 today"))), 'standard output was expected not to contain "KIT-7" and holds it here: "audited KIT-7 today"');
  assert.equal(seen(judged(stdout("x", matches("(")), ran(0, "text"))), 'the journey\'s pattern "(" is not a regular expression');
});

test("a long output is shown by its end", () => {
  const long = `${"a".repeat(2000)} the end`;
  const shown = seen(judged(stdout("x", contains("zzz")), ran(0, long)));
  assert.ok(shown.endsWith('the end"'));
  assert.ok(shown.length < 800);
});

test("a field of the JSON on standard output is found by its path", () => {
  const out = JSON.stringify({ verdict: "refuse", merged: false, blockers: ["ci red", "no review"], owner: { status: "running", pid: null }, calls: [{ op: ["pr", "list"] }, { op: ["pr", "create"], error: "HTTP 503" }] });
  const holds = (expectation: Expectation): void => assert.deepEqual(judged(expectation, ran(0, out)), MET, expectation.claim);
  holds(prints("text", "verdict", equals("refuse")));
  holds(prints("a boolean", "merged", equals(false)));
  holds(prints("a list", "blockers", equals(["ci red", "no review"])));
  holds(prints("a nested field", "owner.status", equals("running")));
  holds(prints("an item by its index", "blockers.1", equals("no review")));
  holds(prints("a field of an item", "calls.1.error", textThat(contains("503"))));
  holds(prints("a null is absent", "owner.pid", ABSENT));
  holds(prints("a missing field is absent", "note", ABSENT));
  holds(prints("a path through a missing field is absent", "landing.pr", ABSENT));
  holds(prints("present", "owner", PRESENT));
  holds(prints("differs when another value", "verdict", differsFrom("merge-ok")));
  holds(prints("differs when absent", "note", differsFrom("already merged")));
  holds(prints("items that pass every test", "calls", itemsWhere([field("op", equals(["pr", "create"])), field("error", PRESENT)], exactly(1))));
  holds(prints("items of a list of text", "blockers", itemsWhere([field("", textThat(contains("ci")))], atLeast(1))));
  holds(prints("no item", "calls", itemsWhere([field("error", textThat(contains("unknown shorthand flag")))], exactly(0))));

  assert.equal(seen(judged(prints("x", "verdict", equals("merge-ok")), ran(0, out))), 'in standard output, verdict is expected to be "merge-ok" and was "refuse"');
  assert.equal(seen(judged(prints("x", "note", PRESENT), ran(0, out))), "in standard output, note is expected to be present and was absent");
  assert.equal(seen(judged(prints("x", "verdict", differsFrom("refuse")), ran(0, out))), 'in standard output, verdict is expected not to be "refuse" and was "refuse"');
  assert.match(seen(judged(prints("x", "calls", itemsWhere([field("error", PRESENT)], exactly(2))), ran(0, out))), /^in standard output, calls is expected to hold exactly 2 item\(s\) where error is expected to be present and was \[/);
  assert.equal(seen(judged(prints("x", "verdict", itemsWhere([], exactly(0))), ran(0, out))).startsWith("in standard output, verdict is expected to hold exactly 0 item(s)"), true);
  assert.equal(seen(judged(prints("x", "verdict", equals("refuse")), ran(0, "refuse\n"))), 'standard output is not JSON: "refuse"');
});

test("two objects are equal whatever the order of their keys, and two lists only in the same order", () => {
  const out = JSON.stringify({ owner: { status: "running", pid: 7 }, admitted: ["KIT-1", "KIT-2"] });
  assert.deepEqual(judged(prints("x", "owner", equals({ pid: 7, status: "running" })), ran(0, out)), MET);
  assert.equal(judged(prints("x", "admitted", equals(["KIT-2", "KIT-1"])), ran(0, out)).kind, "unmet");
});

test("a file is absent, present, text or JSON", () => {
  const entries = { "/r/ledger.json": file('{"outcomes":{"KIT-1":"shipped"}}'), "/r/notes.md": file("# Notes\nParked\n"), "/r/runs": { kind: "folder" } as const };
  const holds = (expectation: Expectation): void => assert.deepEqual(judged(expectation, ran(0), entries), MET, expectation.claim);
  holds(fileAbsent("absent", "/r/merge-record.json"));
  holds(filePresent("a file is present", "/r/ledger.json"));
  holds(filePresent("a folder is present", "/r/runs"));
  holds(fileText("text", "/r/notes.md", contains("Parked")));
  holds(fileJson("json", "/r/ledger.json", "outcomes.KIT-1", equals("shipped")));

  assert.equal(seen(judged(fileAbsent("x", "/r/ledger.json"), ran(0), entries)), "/r/ledger.json was expected to be absent and is there");
  assert.equal(seen(judged(filePresent("x", "/r/merge-record.json"), ran(0), entries)), "/r/merge-record.json is absent");
  assert.equal(seen(judged(fileJson("x", "/r/merge-record.json", "pr", equals(1)), ran(0), entries)), "/r/merge-record.json is absent");
  assert.equal(seen(judged(fileText("x", "/r/runs", contains("a")), ran(0), entries)), "/r/runs is a folder, not a file");
  assert.equal(seen(judged(fileJson("x", "/r/notes.md", "a", PRESENT), ran(0), entries)), '/r/notes.md is not JSON: "# Notes\\nParked"');
  assert.equal(seen(judged(fileJson("x", "/r/ledger.json", "outcomes.KIT-1", equals("parked")), ran(0), entries)), 'in /r/ledger.json, outcomes.KIT-1 is expected to be "parked" and was "shipped"');
});

test("the lines of a file of JSON lines are counted by what they hold", () => {
  const events = ['{"type":"run-start"}', '{"type":"issue-outcome","issue":"KIT-1","data":{"outcome":"shipped"}}', '{"type":"issue-outcome","issue":"KIT-2","data":{"outcome":"parked"}}', ""].join("\n");
  const entries = { "/r/events.jsonl": file(events), "/r/torn.jsonl": file('{"type":"run-start"}\n{"type":"iss') };
  const outcomeOf = (issue: string) => [field("type", equals("issue-outcome")), field("issue", equals(issue))];
  assert.deepEqual(judged(fileLines("x", "/r/events.jsonl", outcomeOf("KIT-1"), exactly(1)), ran(0), entries), MET);
  assert.deepEqual(judged(fileLines("x", "/r/events.jsonl", [field("type", equals("issue-outcome"))], atLeast(2)), ran(0), entries), MET);
  assert.deepEqual(judged(fileLines("x", "/r/events.jsonl", outcomeOf("KIT-3"), exactly(0)), ran(0), entries), MET);
  assert.equal(
    seen(judged(fileLines("x", "/r/events.jsonl", outcomeOf("KIT-1"), exactly(2)), ran(0), entries)),
    '/r/events.jsonl was expected to hold exactly 2 line(s) where type is expected to be "issue-outcome" and issue is expected to be "KIT-1" and holds 1 of 3',
  );
  assert.equal(seen(judged(fileLines("x", "/r/torn.jsonl", [], atLeast(1)), ran(0), entries)), 'line 2 of /r/torn.jsonl is not JSON: "{\\"type\\":\\"iss"');
  assert.equal(seen(judged(fileLines("x", "/r/none.jsonl", [], exactly(0)), ran(0), entries)), "/r/none.jsonl is absent");
});

test("a step that ran no program has no exit code and no output, and its files are judged as any other's", () => {
  assert.equal(seen(judged(exits("x", 0), NOTHING_RAN)), "the exit code was expected to be 0; the step ran no program");
  assert.equal(seen(judged(stdout("x", lacks("anything")), NOTHING_RAN)), "the step ran no program, so there is no output to read");
  assert.equal(seen(judged(prints("x", "a", ABSENT), NOTHING_RAN)), "the step ran no program, so there is no output to read");
  assert.deepEqual(judged(fileAbsent("x", "/r/a"), NOTHING_RAN), MET);
});

test("the files a step's checks name are listed once each", () => {
  assert.deepEqual(filesNamedBy([exits("x", 0), fileAbsent("x", "/a"), fileJson("x", "/b", "c", PRESENT), filePresent("x", "/a")]), ["/a", "/b"]);
});

test("a capture takes a text or a number from the JSON printed, and nothing else", () => {
  const out = '{"spec_sha256":"abc","pr_number":4,"merged":true,"owner":{"id":"o1"}}';
  assert.deepEqual(capturedFrom(out, ["spec_sha256"]).unwrapOr("none"), "abc");
  assert.deepEqual(capturedFrom(out, ["pr_number"]).unwrapOr("none"), "4");
  assert.deepEqual(capturedFrom(out, ["owner", "id"]).unwrapOr("none"), "o1");
  assert.deepEqual(capturedFrom(out, ["merged"]).unwrapOr("none"), "none");
  assert.deepEqual(capturedFrom(out, ["owner"]).unwrapOr("none"), "none");
  assert.deepEqual(capturedFrom("not json", ["a"]).unwrapOr("none"), "none");
});

test("a path into a document stops at the first part that is not there", () => {
  assert.deepEqual(valueAt({ a: [{ b: 1 }] }, ["a", "0", "b"]).unwrapOr("none"), 1);
  assert.deepEqual(valueAt({ a: [{ b: 1 }] }, ["a", "1", "b"]).unwrapOr("none"), "none");
  assert.deepEqual(valueAt({ a: [{ b: 1 }] }, ["a", "b"]).unwrapOr("none"), "none");
  assert.deepEqual(valueAt("text", []).unwrapOr("none"), "text");
});
