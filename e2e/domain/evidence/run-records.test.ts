// The records faff writes: the ledger, the event log, and the per-ticket and per-wave files.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiscoveredScope } from "./discovered-scope.ts";
import { parseEventLog } from "./events.ts";
import { parseLedger } from "./ledger.ts";
import { errorOf, json, valueOf } from "./testing/parse-results.ts";
import { parsePrepMarker } from "./spec-records.ts";
import { parseHumanOnlyRecord, parseMergeRecord } from "./ticket-records.ts";
import { latestWaveFolder, parseWaveRecord } from "./wave-record.ts";


test("a finished ledger is read, and an unfinished one parses with its gaps as Nothing", () => {
  const done = parseLedger("run-ledger.json", json({ run_id: "run-1", admitted: ["KIT-17"], outcomes: { "KIT-17": "shipped" }, discovered_scope_filed: 1, stop_reason: "converged/both-dry", owner: { status: "done", faff_version: "0.47.1" } }));
  const summary = done.map((ledger) => [ledger.runId.unwrapOr(""), ledger.admitted.unwrapOr([]), [...ledger.outcomes.unwrapOr(new Map())], ledger.discoveredScopeFiled.unwrapOr(0), ledger.stopReason.unwrapOr(""), ledger.ownerStatus.unwrapOr(""), ledger.faffVersion.unwrapOr("")]);
  assert.deepEqual(valueOf(summary), ["run-1", ["KIT-17"], [["KIT-17", "shipped"]], 1, "converged/both-dry", "done", "0.47.1"]);
  const fresh = parseLedger("run-ledger.json", json({ run_id: "run-1" }));
  assert.deepEqual(valueOf(fresh.map((ledger) => [ledger.admitted.isNothing(), ledger.outcomes.isNothing(), ledger.stopReason.isNothing(), ledger.ownerStatus.isNothing(), ledger.faffVersion.isNothing()])), [true, true, true, true, true]);
  const empty = parseLedger("run-ledger.json", json({ admitted: [], outcomes: {} }));
  assert.deepEqual(valueOf(empty.map((ledger) => [ledger.admitted.map((admitted) => admitted.length).unwrapOr(-1), ledger.outcomes.map((outcomes) => outcomes.size).unwrapOr(-1)])), [0, 0]);
});

test("a malformed ledger gives a not-json or a wrong-type error", () => {
  assert.deepEqual(errorOf(parseLedger("run-ledger.json", "{")), { kind: "not-json", source: "run-ledger.json" });
  assert.deepEqual(errorOf(parseLedger("run-ledger.json", json({ admitted: "KIT-17" }))), { kind: "wrong-type", source: "run-ledger.json", field: "admitted", expected: "a list of text" });
  assert.deepEqual(errorOf(parseLedger("run-ledger.json", json({ outcomes: { "KIT-17": 1 } }))), { kind: "wrong-type", source: "run-ledger.json", field: "outcomes", expected: "an object of text values" });
});

const ROW = { run_id: "run-1", type: "prep-done", issue: "KIT-17", ts: "2026-11-01T00:00:02Z", data: { outcome: "promoted" } };

test("an event log keeps each row with its line number", () => {
  const log = parseEventLog("events.jsonl", `${json({ ...ROW, type: "run-start", issue: undefined, data: undefined })}\n\n${json(ROW)}\n`);
  assert.deepEqual(log.unreadable, []);
  assert.deepEqual(log.events.map((event) => [event.line, event.type, event.issue.unwrapOr("none"), event.outcome.unwrapOr("none"), event.runId.unwrapOr("")]), [
    [1, "run-start", "none", "none", "run-1"],
    [3, "prep-done", "KIT-17", "promoted", "run-1"],
  ]);
});

test("one malformed row does not discard the others, and each bad row is named with its error", () => {
  const rows = [json(ROW), "{truncated", json({ ...ROW, type: undefined }), json({ ...ROW, ts: "unknown" }), json({ ...ROW, issue: "KIT-18" })];
  const log = parseEventLog("events.jsonl", rows.join("\n"));
  assert.deepEqual(log.events.map((event) => [event.line, event.issue.unwrapOr("")]), [
    [1, "KIT-17"],
    [5, "KIT-18"],
  ]);
  assert.deepEqual(log.unreadable.map((row) => [row.line, row.error.kind, row.error.source]), [
    [2, "not-json", "events.jsonl line 2"],
    [3, "missing-field", "events.jsonl line 3"],
    [4, "wrong-type", "events.jsonl line 4"],
  ]);
});

test("a line separator inside a JSON string does not end a row", () => {
  const log = parseEventLog("events.jsonl", json({ ...ROW, data: { outcome: "pro\u2028moted" } }));
  assert.equal(log.events.length, 1);
});

test("a merge record and a human-only record are read, and malformed ones give errors", () => {
  const merged = parseMergeRecord("merge-record.json", json({ pr: 2, head_sha: "abc", merged: true }));
  assert.deepEqual(valueOf(merged.map((record) => [record.merged.unwrapOr(false), record.pullRequest.unwrapOr(0), record.headSha.unwrapOr("")])), [true, 2, "abc"]);
  assert.equal(valueOf(parseMergeRecord("merge-record.json", "{}").map((record) => record.merged.isNothing())), true);
  assert.deepEqual(errorOf(parseMergeRecord("merge-record.json", "")), { kind: "not-json", source: "merge-record.json" });
  assert.deepEqual(errorOf(parseMergeRecord("merge-record.json", json({ pr: "2" }))), { kind: "wrong-type", source: "merge-record.json", field: "pr", expected: "a whole number" });
  assert.equal(valueOf(parseHumanOnlyRecord("human-only-acs.json", json({ human_only: ["kit-17#done:7"] })).map((record) => record.heldChecks)), 1);
  assert.equal(valueOf(parseHumanOnlyRecord("human-only-acs.json", "{}").map((record) => record.heldChecks)), 0);
  assert.deepEqual(errorOf(parseHumanOnlyRecord("human-only-acs.json", json({ human_only: true }))), { kind: "wrong-type", source: "human-only-acs.json", field: "human_only", expected: "a list" });
});

test("discovered scope is read from a bare list, or from an object's items or entries", () => {
  const entry = { title: "Clamp batch", description: "bulk", confidence: "concrete" };
  for (const document of [[entry], { items: [entry] }, { entries: [entry] }]) {
    const scope = parseDiscoveredScope("discovered-scope.json", json(document));
    assert.deepEqual(valueOf(scope.map((entries) => entries.map((each) => [each.title, each.confidence.unwrapOr("")]))), [["Clamp batch", "concrete"]]);
  }
  assert.deepEqual(valueOf(parseDiscoveredScope("discovered-scope.json", "{}")), []);
});

test("malformed discovered scope gives one error per kind", () => {
  assert.deepEqual(errorOf(parseDiscoveredScope("discovered-scope.json", "[")), { kind: "not-json", source: "discovered-scope.json" });
  assert.deepEqual(errorOf(parseDiscoveredScope("discovered-scope.json", '"none"')), { kind: "wrong-type", source: "discovered-scope.json", field: "the document", expected: "an object" });
  assert.deepEqual(errorOf(parseDiscoveredScope("discovered-scope.json", '{"items":["x"]}')), { kind: "wrong-type", source: "discovered-scope.json", field: "items[0]", expected: "an object" });
});

test("a prep marker is read, and a malformed one gives errors", () => {
  const marker = parsePrepMarker("KIT-17.json", json({ issue: "KIT-17", attached: true, spec_sha256: "abc", comment_id: "c1" }));
  assert.deepEqual(valueOf(marker.map((found) => [found.issue.unwrapOr(""), found.attached.unwrapOr(false), found.specSha256.unwrapOr(""), found.commentId.unwrapOr("")])), ["KIT-17", true, "abc", "c1"]);
  assert.equal(valueOf(parsePrepMarker("KIT-17.json", "{}").map((found) => found.attached.isNothing())), true);
  assert.deepEqual(errorOf(parsePrepMarker("KIT-17.json", "x")), { kind: "not-json", source: "KIT-17.json" });
  assert.deepEqual(errorOf(parsePrepMarker("KIT-17.json", json({ attached: "yes" }))), { kind: "wrong-type", source: "KIT-17.json", field: "attached", expected: "true or false" });
});

test("the latest wave is the one with the highest number, and its record gives the stop reason", () => {
  assert.equal(latestWaveFolder(["KIT-17", "wave-2", "wave-10", "wave-1", "wave-x"]).unwrapOr("none"), "wave-10");
  assert.equal(latestWaveFolder(["KIT-17"]).isNothing(), true);
  const record = parseWaveRecord("wave-2/run-done.json", "wave-2", json({ stop_reason: "converged/both-dry" }));
  assert.deepEqual(valueOf(record.map((found) => [found.wave, found.stopReason.unwrapOr("")])), ["wave-2", "converged/both-dry"]);
  assert.deepEqual(errorOf(parseWaveRecord("wave-2/run-done.json", "wave-2", json({ stop_reason: 3 }))), { kind: "wrong-type", source: "wave-2/run-done.json", field: "stop_reason", expected: "text" });
  assert.deepEqual(errorOf(parseWaveRecord("wave-2/run-done.json", "wave-2", "")), { kind: "not-json", source: "wave-2/run-done.json" });
});
