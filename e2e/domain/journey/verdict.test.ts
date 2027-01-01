import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { withValueAt } from "./document-edit.ts";
import type { KnownFault } from "./journey.ts";
import { type Ended, type Status, staleMark, statusOf, suiteVerdict } from "./verdict.ts";

const FAULT: KnownFault = { ticket: "FAFF-1493", fault: "the shortcut writes a record", step: "the gate is asked again" };
const UNMARKED = Maybe.nothing<KnownFault>();
const MARKED = Maybe.some(FAULT);

test("the mark turns a break at its step into known-broken, and a journey that holds into now-holds", () => {
  const table: readonly (readonly [Ended, Status, Status])[] = [
    [{ kind: "held" }, "held", "now-holds"],
    [{ kind: "broken", step: "the gate is asked again" }, "broken", "known-broken"],
    [{ kind: "broken", step: "the gate is asked first" }, "broken", "broken"],
    [{ kind: "not-run" }, "not-run", "not-run"],
  ];
  for (const [ended, unmarked, marked] of table) {
    assert.equal(statusOf(UNMARKED, ended), unmarked, `${JSON.stringify(ended)} without a mark`);
    assert.equal(statusOf(MARKED, ended), marked, `${JSON.stringify(ended)} with a mark`);
  }
});

test("a set passes when every journey held or is known-broken, and fails on a break or a mark that should go", () => {
  assert.equal(suiteVerdict([]), "passed");
  assert.equal(suiteVerdict(["held", "known-broken", "held"]), "passed");
  assert.equal(suiteVerdict(["held", "broken"]), "broken");
  assert.equal(suiteVerdict(["held", "now-holds"]), "broken");
  assert.equal(suiteVerdict(["held", "not-run", "known-broken"]), "could-not-run");
  assert.equal(suiteVerdict(["not-run", "broken"]), "broken");
  assert.equal(suiteVerdict(["not-run", "now-holds"]), "broken");
});

test("the line for a mark that should go names the ticket and the journey", () => {
  assert.equal(staleMark("git-only-gate", FAULT), "this journey is marked as waiting on FAFF-1493 and now holds: remove the mark (git-only-gate)");
});

test("one field of a document is changed and the rest is left", () => {
  const ledger = { run_id: "r1", owner: { status: "running", pid: 7 }, admitted: [] };
  assert.deepEqual(withValueAt(ledger, ["owner", "status"], "done"), { run_id: "r1", owner: { status: "done", pid: 7 }, admitted: [] });
  assert.deepEqual(withValueAt(ledger, ["admitted"], ["KIT-1"]), { run_id: "r1", owner: { status: "running", pid: 7 }, admitted: ["KIT-1"] });
  assert.deepEqual(withValueAt(ledger, ["budget", "envelope", "at_ceiling"], "stop"), { ...ledger, budget: { envelope: { at_ceiling: "stop" } } });
  assert.deepEqual(withValueAt(ledger, ["run_id", "part"], "x"), { ...ledger, run_id: { part: "x" } });
  assert.deepEqual(withValueAt(ledger, [], "ignored"), ledger);
});
