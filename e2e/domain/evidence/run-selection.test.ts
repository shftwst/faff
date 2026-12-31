import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { WAVE_SCENARIO } from "../scenario/wave-scenario.ts";
import type { RunEvent } from "./events.ts";
import { describeGap } from "./gap.ts";
import type { Ledger } from "./ledger.ts";
import { type RunCandidate, selectOrchestratorRun } from "./run-selection.ts";

const LEDGER: Ledger = { runId: Maybe.nothing(), admitted: Maybe.some([]), outcomes: Maybe.some(new Map()), discoveredScopeFiled: Maybe.nothing(), stopReason: Maybe.nothing(), ownerStatus: Maybe.nothing(), faffVersion: Maybe.nothing() };
const logged = (type: string): RunEvent => ({ line: 1, runId: Maybe.nothing(), type, issue: Maybe.nothing(), at: 1, outcome: Maybe.nothing() });
const candidate = (name: string, admitted: readonly string[] = [], eventTypes: readonly string[] = []): RunCandidate => ({
  name,
  ledger: Result.ok({ ...LEDGER, admitted: Maybe.some(admitted) }),
  events: Result.ok({ events: eventTypes.map(logged), unreadable: [] }),
});
const selected = (candidates: readonly RunCandidate[]): string =>
  selectOrchestratorRun("repo/.faff/runs", candidates, WAVE_SCENARIO).match({ ok: (run) => run.name, err: describeGap });

test("the orchestrator's run is known by its name, its events or the tickets it admitted", () => {
  assert.equal(selected([candidate("run-1-BeepBoop-full")]), "run-1-BeepBoop-full");
  assert.equal(selected([candidate("run-1", [], ["issue-admitted"])]), "run-1");
  assert.equal(selected([candidate("run-1", ["KIT-17", "KIT-18"])]), "run-1");
});

test("a prep or build session's own run folder is passed over", () => {
  assert.equal(selected([candidate("run-1-prep", ["KIT-17"], ["prep-start"]), candidate("run-2-beepboop")]), "run-2-beepboop");
});

test("a candidate whose ledger or log cannot be read can still be chosen by its name", () => {
  const unreadable: RunCandidate = { name: "run-1-beepboop", ledger: Result.err({ kind: "file-missing", source: "run-ledger.json" }), events: Result.err({ kind: "file-missing", source: "events.jsonl" }) };
  assert.equal(selected([unreadable]), "run-1-beepboop");
});

test("no orchestrator run, or more than one, is a gap that says which", () => {
  assert.equal(selected([candidate("run-1-prep")]), "no folder under repo/.faff/runs is the orchestrator's run");
  assert.equal(selected([candidate("a-beep"), candidate("b-beep")]), "several folders could be the orchestrator's run: a-beep, b-beep");
});
