// The prepare, compare and history use cases, on in-memory adapters.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryGitHistory } from "../../adapters/outbound/decision-models/memory/memory-git-history.ts";
import { MemoryStudyFiles } from "../../adapters/outbound/decision-models/memory/memory-study-files.ts";
import { parseAnswerKey } from "../../domain/decision-models/answer-key.ts";
import type { ArmIdentity } from "../../domain/decision-models/arm.ts";
import { FILE, jsonText } from "../../domain/json/json-text.ts";
import type { Label } from "../../domain/decision-models/label.ts";
import { parseManifest } from "../../domain/decision-models/manifest.ts";
import { runRecordDocument } from "../../domain/decision-models/run-record.ts";
import { HASHES, caseRow, decision, errorOf, reviewCase, valueOf } from "../../domain/decision-models/testing/samples.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { describeVerifyHistoryError } from "../ports/inbound/verify-history.ts";
import { CompareTwoArms } from "./compare-arms.ts";
import { PreparePacketsFromCorpora } from "./prepare-packets.ts";
import { VerifyHistoryAgainstRepository } from "./verify-history.ts";

const CASES = [reviewCase("c1", "g1", "supported"), reviewCase("c2", "g1", "contradicted"), reviewCase("c3", "g2", "insufficient"), reviewCase("c4", "g3", "supported")];
const corpusText = (cases: readonly ReturnType<typeof reviewCase>[]): string => JSON.stringify(cases.map(caseRow));

const prepared = async (): Promise<MemoryStudyFiles> => {
  const files = new MemoryStudyFiles({ "data/controls.json": corpusText(CASES.slice(0, 2)), "data/history-cases.json": corpusText(CASES.slice(2)) });
  const done = await new PreparePacketsFromCorpora({ files, hashes: HASHES }).execute({ corpusPaths: ["data/controls.json", "data/history-cases.json"], outFolder: "runs/frozen", seed: "seed" });
  assert.deepEqual(valueOf(done), { cases: 4 });
  return files;
};

const textAt = (files: MemoryStudyFiles, path: string): string => valueOf(files.textAt(path).toResult(() => `${path} was not written`));

test("preparing writes packets.json and key.json into the new folder, bound to each other", async () => {
  const files = await prepared();
  const manifest = valueOf(parseManifest("packets.json", JSON.parse(textAt(files, "runs/frozen/packets.json")), HASHES));
  const key = valueOf(parseAnswerKey("key.json", JSON.parse(textAt(files, "runs/frozen/key.json"))));
  assert.deepEqual(key.rows.map((row) => [row.caseId, row.corpus]), [["c1", "controls"], ["c2", "controls"], ["c3", "history-cases"], ["c4", "history-cases"]]);
  assert.deepEqual([...manifest.packets.map((entry) => entry.id)].sort(), key.rows.map((row) => row.packetId).sort());
  assert.ok(textAt(files, "runs/frozen/packets.json").endsWith("}\n") && !textAt(files, "runs/frozen/packets.json").includes("why c1"));
});

test("preparing refuses a folder that exists, a missing or malformed case file, and cases that break a rule", async () => {
  const files = await prepared();
  const prepare = new PreparePacketsFromCorpora({ files, hashes: HASHES });
  const kindOf = async (corpusPaths: readonly string[], outFolder: string) => errorOf(await prepare.execute({ corpusPaths, outFolder, seed: "seed" })).kind;
  assert.equal(await kindOf(["data/controls.json", "data/history-cases.json"], "runs/frozen"), "study-file-failed");
  assert.equal(await kindOf(["data/none.json"], "runs/new"), "study-file-failed");
  assert.equal(await kindOf(["runs/frozen/key.json"], "runs/new"), "not-a-case-list");
  assert.equal(await kindOf(["data/controls.json"], "runs/new"), "too-few-groups");
  assert.equal(await kindOf(["data/controls.json", "data/controls.json"], "runs/new"), "duplicate-packet");
  assert.ok(files.textAt("runs/new/packets.json").isNothing());
});

/** A finished run file for the prepared study: every case answered with the label `answerFor` gives. */
const runText = (files: MemoryStudyFiles, model: string, answerFor: (expected: Label) => Label): string => {
  const key = valueOf(parseAnswerKey("key.json", JSON.parse(textAt(files, "runs/frozen/key.json"))));
  const manifest = valueOf(parseManifest("packets.json", JSON.parse(textAt(files, "runs/frozen/packets.json")), HASHES));
  const arm: ArmIdentity = { schema: 2, suite: key.suite, provider: "external", model, adapter: "adapter", adapterRevision: Maybe.nothing(), keyDigest: manifest.keyDigest };
  return jsonText(
    runRecordDocument({
      arm,
      results: key.rows.map((row) => ({ packetId: row.packetId, decision: decision(answerFor(row.expected), { model, confidence: 0.95, usage: [{ name: "requests", value: 1 }] }) })),
      attempts: key.rows.map((row) => ({ packetId: row.packetId, status: "ok", error: Maybe.nothing(), elapsedMs: Maybe.some(1) })),
    }),
    FILE,
  );
};

test("comparing reads the key and two run files and reports each arm", async () => {
  const files = await prepared();
  const stored = new MemoryStudyFiles({
    "key.json": textAt(files, "runs/frozen/key.json"),
    "right.json": runText(files, "always-right", (expected) => expected),
    "clears.json": runText(files, "always-clears", () => "supported"),
  });
  const compare = new CompareTwoArms({ files: stored, hashes: HASHES });
  const comparison = valueOf(await compare.execute({ keyPath: "key.json", aPath: "right.json", bPath: "clears.json", threshold: 0.9, split: "all" }));
  const totals = comparison.splits.flatMap((report) => report.panels.filter((panel) => panel.name === "all"));
  assert.deepEqual(totals.reduce((sum, panel) => sum + panel.a.cases, 0), 4);
  assert.deepEqual(totals.reduce((sum, panel) => sum + panel.a.correct, 0), 4);
  assert.deepEqual(totals.reduce((sum, panel) => sum + panel.b.falseClearances, 0), 2);
  assert.deepEqual([comparison.a.model, comparison.b.model], ["always-right", "always-clears"]);
  assert.deepEqual(comparison.splits.flatMap((report) => report.disagreementIds).sort(), ["c2", "c3"]);

  const kindOf = async (request: Partial<Parameters<CompareTwoArms["execute"]>[0]>) => errorOf(await compare.execute({ keyPath: "key.json", aPath: "right.json", bPath: "clears.json", threshold: 0.9, split: "all", ...request })).kind;
  assert.equal(await kindOf({ aPath: "missing.json" }), "study-file-failed");
  assert.equal(await kindOf({ aPath: "key.json" }), "run-record-malformed");
  assert.equal(await kindOf({ keyPath: "right.json" }), "answer-key-malformed");
  assert.equal(await kindOf({ threshold: 2 }), "threshold-out-of-range");
});

const COMMIT = "c".repeat(40);
const BLOB_A = "a".repeat(40);
const HISTORY_FILES = {
  "data/history-cases.json": JSON.stringify([
    { id: "h1", evidence: [{ id: "E1", text: "src/a.txt\nline two" }, { id: "E2", text: "src/a.txt\nline one\nline two" }] },
    { id: "h2", evidence: [{ id: "E1", text: "src/a.txt\nline three" }] },
  ]),
  "data/history-sources.json": JSON.stringify({
    h1: { commit: COMMIT, excerpts: [{ path: "src/a.txt", first: 2, last: 2, blob: BLOB_A }, { path: "src/a.txt", first: 1, last: 2, blob: BLOB_A }] },
    h2: { commit: COMMIT, excerpts: [{ path: "src/a.txt", first: 3, last: 3, blob: BLOB_A }] },
  }),
};
const HISTORY = { objects: { [COMMIT]: "commit", [BLOB_A]: "blob" }, paths: { [`${COMMIT}:src/a.txt`]: BLOB_A }, blobs: { [BLOB_A]: "line one\nline two\nline three\n" } };

const verify = (files: Readonly<Record<string, string>> = HISTORY_FILES, history = HISTORY) =>
  new VerifyHistoryAgainstRepository({ files: new MemoryStudyFiles(files), git: new MemoryGitHistory(history) }).execute({ dataFolder: "data", repository: "/checkout" });

const withSources = (change: (sources: Record<string, { commit: string; excerpts: Record<string, unknown>[] }>) => void): Readonly<Record<string, string>> => {
  const sources = JSON.parse(HISTORY_FILES["data/history-sources.json"]);
  change(sources);
  return { ...HISTORY_FILES, "data/history-sources.json": JSON.stringify(sources) };
};

test("history that matches is counted: excerpts, cases and distinct commits", async () => {
  assert.deepEqual(valueOf(await verify()), { cases: 2, excerpts: 3, commits: 1 });
});

test("each way the history can fail to match is its own error", async () => {
  const failing = async (files: Readonly<Record<string, string>>, history = HISTORY) => {
    const error = errorOf(await verify(files, history));
    return error.kind === "evidence-not-upheld" ? error.cause : assert.fail(`expected the evidence not to be upheld, and the check gave ${error.kind}`);
  };
  assert.deepEqual(await failing(withSources((sources) => (sources["h1"]!.commit = "c373de2"))), { kind: "commit-id-not-full", caseId: "h1" });
  assert.deepEqual(await failing(withSources((sources) => (sources["h1"]!.commit = BLOB_A))), { kind: "not-a-commit", caseId: "h1", commit: BLOB_A });
  assert.deepEqual(await failing(withSources((sources) => sources["h1"]!.excerpts.pop())), { kind: "evidence-count-differs", caseId: "h1" });
  assert.deepEqual(await failing(withSources((sources) => (sources["h2"]!.excerpts = []))), { kind: "evidence-count-differs", caseId: "h2" });
  assert.deepEqual(await failing(withSources((sources) => (sources["h1"]!.excerpts[1]!["blob"] = "d".repeat(40)))), { kind: "wrong-blob", caseId: "h1", evidence: 2, path: "src/a.txt" });
  assert.deepEqual(await failing(withSources((sources) => (sources["h2"]!.excerpts[0]!["last"] = 9))), { kind: "line-range-invalid", caseId: "h2", evidence: 1, path: "src/a.txt" });
  assert.deepEqual(await failing(HISTORY_FILES, { ...HISTORY, blobs: { [BLOB_A]: "line one\nline 2\nline three\n" } }), { kind: "evidence-differs", caseId: "h1", evidence: 1, path: "src/a.txt", first: 2, last: 2 });
  assert.deepEqual(await failing(withSources((sources) => delete sources["h2"])), { kind: "case-ids-do-not-match-sources" });
});

test("a commit the checkout does not hold is git's failure, reported with what git said", async () => {
  const error = errorOf(await verify(HISTORY_FILES, { ...HISTORY, objects: {} }));
  assert.deepEqual(error, { kind: "git-history-failed", cause: { kind: "git-failed", query: `cat-file -t ${COMMIT}`, stderr: `fatal: Not a valid object name ${COMMIT}` } });
  assert.equal(describeVerifyHistoryError(error), `Git could not resolve the source in the selected checkout.\nfatal: Not a valid object name ${COMMIT}`);
});

test("a data file that is missing, not JSON or names a field twice is refused before git is asked", async () => {
  const kindOf = async (files: Readonly<Record<string, string>>) => errorOf(await verify(files, { objects: {}, paths: {}, blobs: {} })).kind;
  assert.equal(await kindOf({ "data/history-cases.json": HISTORY_FILES["data/history-cases.json"] }), "study-file-failed");
  assert.equal(await kindOf({ ...HISTORY_FILES, "data/history-cases.json": "[" }), "study-file-not-json");
  const twice = HISTORY_FILES["data/history-sources.json"].replace('"commit":', `"commit":"${"e".repeat(40)}","commit":`);
  assert.deepEqual(errorOf(await verify({ ...HISTORY_FILES, "data/history-sources.json": twice })), { kind: "evidence-not-upheld", cause: { kind: "duplicate-field", source: "data/history-sources.json", field: "commit" } });
});
