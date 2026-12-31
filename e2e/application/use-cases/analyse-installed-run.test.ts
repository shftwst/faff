// The analysis driven through an in-memory run store.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type MemoryFiles, MemoryRunStore } from "../../adapters/outbound/memory/memory-run-store.ts";
import { analysisDocument } from "../../domain/session/analysis-document.ts";
import { WAVE_SCENARIO } from "../../domain/scenario/wave-scenario.ts";
import { TOOLS } from "../../domain/session/testing/sessions.ts";
import { describeAnalyseRunError } from "../ports/inbound/analyse-run.ts";
import { AnalyseInstalledRun } from "./analyse-installed-run.ts";

const FOLDER = "/runs/one";
const RUN = "repo/.faff/runs/run-20260102-000000-beepboop-full-abc123";
const PARENT = { input_tokens: 4, cache_creation_input_tokens: 447, cache_read_input_tokens: 12104, output_tokens: 285 };
const WORKER = { input_tokens: 2, cache_creation_input_tokens: 412, cache_read_input_tokens: 557, output_tokens: 7 };
const MODEL = { inputTokens: 6, cacheCreationInputTokens: 859, cacheReadInputTokens: 12661, outputTokens: 320 };

const at = (second: number): string => `2026-01-02T00:00:${String(second).padStart(2, "0")}Z`;
const lines = (rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join("");
const row = (response: string, second: number, parent: string | null, usage: object, tools: readonly object[] = []): object => ({ response, at: at(second), parent, model: "model-a", usage, tools });
const call = (id: string, name: string, more: object = {}): object => ({ id, name, issues: [], categories: [], ...more });

const TIMELINE = [
  row("a", 1, null, { ...PARENT, output_tokens: 24 }, [call("d", "Dispatch", { issues: ["KIT-17"] })]),
  row("a", 2, null, { ...PARENT, output_tokens: 24 }),
  row("b", 11, "d", WORKER, [call("v", "Shell", { verify_build: true, verify_issue: "KIT-17" })]),
  row("c", 21, null, { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }, [call("w", "Shell", { wave_checkpoint: true })]),
];

const STORED: MemoryFiles = new Map([
  ["responses.jsonl", lines(TIMELINE)],
  ["forge.json", JSON.stringify({ prs: [{ number: 1, state: "MERGED" }, { number: 2, state: "OPEN" }] })],
  ["session.json", JSON.stringify({ tools: [], result: "private closing message", usage: PARENT, turns: 3, model_usage: { first: MODEL } })],
  ["invocation.json", JSON.stringify({ prompts: ["/faff:faff-beep-boop"], installed: true, terminal: true, returncode: 0, revision: "abc123", model: "model-a" })],
  ["workflow.json", JSON.stringify({ pass: true, verdict: "passed", checks: { single_run: true }, could_not_score: [] })],
  [`${RUN}/run-ledger.json`, JSON.stringify({ outcomes: { "KIT-17": "shipped", "KIT-18": "parked" } })],
  [`${RUN}/events.jsonl`, lines([{ type: "prep-start", ts: at(10) }, { type: "build-start", ts: at(11) }])],
  [`${RUN}/wave-1/run-done.json`, "{}"],
]);

const analyse = (files: MemoryFiles, runFolder = FOLDER) => new AnalyseInstalledRun({ scenario: WAVE_SCENARIO, store: new MemoryRunStore(FOLDER, files), tools: TOOLS }).execute({ runFolder });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, each) => (each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));
const figures = async (files: MemoryFiles) => {
  const analysed = await analyse(files);
  assert.ok(analysed.isOk(), analysed.match({ ok: () => "", err: describeAnalyseRunError }));
  return plain(analysisDocument(analysed.value));
};
const changed = (changes: readonly (readonly [string, string])[]): MemoryFiles => new Map([...STORED, ...changes]);
const without = (...paths: readonly string[]): MemoryFiles => new Map([...STORED].filter(([path]) => !paths.some((gone) => path === gone || path.startsWith(`${gone}/`))));

test("a stored run's figures: usage coverage, totals by group, merges, and the windows of the run's one wave", async () => {
  const report = await figures(STORED);
  assert.deepEqual(report.total, { responses: 3, input_tokens: 6, cache_creation_input_tokens: 859, cache_read_input_tokens: 12661, output_tokens: 31 });
  assert.deepEqual(report.usage_coverage, {
    session_input_matches: "parent",
    model_total: { input_tokens: 6, cache_creation_input_tokens: 859, cache_read_input_tokens: 12661, output_tokens: 320 },
    model_minus_timeline: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 289 },
  });
  assert.deepEqual(Object.keys(report.groups), ["role/parent", "phase/startup/parent", "scope/shared", "role/worker", "phase/build/worker", "phase/build/parent", "scope/mixed/unassigned"]);
  assert.deepEqual([report.merges, report.run, report.unreadable_lines], [1, RUN.split("/").at(-1), { responses: [], events: [] }]);
  assert.deepEqual(report.request_metrics, {
    shipped_issues: ["KIT-17"],
    all_responses_per_shipped_issue: 3,
    parent_responses: { by_wave: { "1": 1 }, outside_or_unattributed: 1 },
    graft_verification_to_return: { by_issue: { "KIT-17": [1] }, ambiguous_worker_contexts: 0, shipped_without_window: [], mean_per_covered_shipped_issue: 1 },
  });
});

test("a few fields of the run's own records are repeated, and never the closing message", async () => {
  const report = await figures(STORED);
  assert.deepEqual(report.workflow, { pass: true, verdict: "passed", checks: { single_run: true } });
  assert.deepEqual(report.session, { turns: 3, usage: PARENT, model_usage: { first: MODEL } });
  assert.deepEqual(report.invocation, { revision: "abc123", terminal: true, returncode: 0 });
  assert.equal(JSON.stringify(report).includes("private closing message"), false);
});

test("a line that cannot be read is named and the rest is still counted", async () => {
  const timeline = `${lines(TIMELINE.slice(0, 2))}{"cut off":\n${lines(TIMELINE.slice(2))}${JSON.stringify(row("d", 30, null, { input_tokens: true }))}\n`;
  const report = await figures(changed([["responses.jsonl", timeline], [`${RUN}/events.jsonl`, `not json\n${lines([{ type: "prep-start", ts: at(10) }])}`]]));
  assert.deepEqual([report.total.responses, report.unreadable_lines], [3, { responses: [3, 6], events: [1] }]);
});

test("a run folder with no orchestrator's run, or no session record, still has figures", async () => {
  const report = await figures(without("repo", "session.json", "workflow.json"));
  assert.deepEqual([report.run, report.total.responses, report.request_metrics.shipped_issues, report.request_metrics.parent_responses, report.usage_coverage.session_input_matches], [null, 3, [], { by_wave: null, outside_or_unattributed: 2 }, null]);
  assert.deepEqual([Object.keys(report.groups).filter((name) => name.startsWith("phase/")), "session" in report, "workflow" in report], [["phase/startup/parent", "phase/startup/worker"], false, false]);
});

test("two folders that could each be the orchestrator's run stop the analysis, and both are named", async () => {
  const second = "repo/.faff/runs/run-20260103-000000-beepboop-full-def456";
  const analysed = await analyse(changed([[`${second}/run-ledger.json`, "{}"], [`${second}/events.jsonl`, ""]]));
  assert.equal(analysed.match({ ok: () => "", err: describeAnalyseRunError }), "/runs/one: several folders could be the orchestrator's run (run-20260102-000000-beepboop-full-abc123, run-20260103-000000-beepboop-full-def456)");
});

test("a missing timeline or forge record, and a record that is not a JSON object, stop the analysis with the reason", async () => {
  const refusal = async (files: MemoryFiles): Promise<string> => (await analyse(files)).match({ ok: () => "", err: describeAnalyseRunError });
  assert.equal(await refusal(without("responses.jsonl")), "/runs/one: responses.jsonl is missing");
  assert.equal(await refusal(without("forge.json")), "/runs/one: forge.json is missing");
  assert.equal(await refusal(changed([["session.json", "[]"]])), "/runs/one: session.json: the document is not an object");
  assert.match(await refusal(changed([["invocation.json", "{"]])), /^\/runs\/one: invocation\.json is not JSON/);
  assert.match(await refusal(changed([[`${RUN}/run-ledger.json`, "{"]])), /run-ledger\.json is not JSON/);
});
