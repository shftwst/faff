import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnalyseRun } from "../../../application/ports/inbound/analyse-run.ts";
import type { RunAnalysis } from "../../../domain/session/analysis-document.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { ANALYSE_USAGE, AnalyseCommand } from "./analyse-command.ts";

const NO_COUNTS = { responses: 0, input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };

const ANALYSIS: RunAnalysis = {
  usageCoverage: { sessionInputMatches: Maybe.nothing(), modelTotal: Maybe.nothing(), modelMinusTimeline: Maybe.nothing() },
  responses: { total: { ...NO_COUNTS, responses: 2 }, groups: new Map([["role/parent", { ...NO_COUNTS, responses: 2 }]]), adjacent: new Map() },
  records: new Map([["invocation", { revision: "abc123" }]]),
  merges: 1,
  requestMetrics: {
    shippedIssues: [],
    allResponsesPerShippedIssue: Maybe.nothing(),
    parentResponses: { byWave: Maybe.nothing(), outsideOrUnattributed: 2 },
    graft: { byIssue: new Map(), ambiguousWorkerContexts: 0 },
    shippedWithoutWindow: [],
    meanPerCoveredShippedIssue: Maybe.nothing(),
  },
  run: Maybe.nothing(),
  unreadable: { responses: [], events: [] },
};

/** Folders whose name starts with "bad" cannot be analysed. */
const analyser: AnalyseRun = {
  execute: async ({ runFolder }) => (runFolder.includes("bad") ? Result.err({ kind: "record-missing", runFolder, record: "responses.jsonl" }) : Result.ok(ANALYSIS)),
};

test("each folder's figures are printed under the folder's name", async () => {
  const output = await new AnalyseCommand(analyser).run(["/runs/first/", "/runs/second"]);
  assert.deepEqual([output.exitCode, output.stderr], [0, ""]);
  const report = JSON.parse(output.stdout);
  assert.deepEqual(Object.keys(report), ["first", "second"]);
  assert.deepEqual(report.first, {
    usage_coverage: { session_input_matches: null, model_total: null, model_minus_timeline: null },
    total: { ...NO_COUNTS, responses: 2 },
    groups: { "role/parent": { ...NO_COUNTS, responses: 2 } },
    adjacent: {},
    invocation: { revision: "abc123" },
    merges: 1,
    request_metrics: {
      shipped_issues: [],
      all_responses_per_shipped_issue: null,
      parent_responses: { by_wave: null, outside_or_unattributed: 2 },
      graft_verification_to_return: { by_issue: {}, ambiguous_worker_contexts: 0, shipped_without_window: [], mean_per_covered_shipped_issue: null },
    },
    run: null,
    unreadable_lines: { responses: [], events: [] },
  });
});

test("a folder that cannot be analysed is named on standard error, the others are still printed, and the exit code is 4", async () => {
  const output = await new AnalyseCommand(analyser).run(["/runs/first", "/runs/bad-one"]);
  assert.deepEqual([output.exitCode, output.stderr, Object.keys(JSON.parse(output.stdout))], [4, "/runs/bad-one: responses.jsonl is missing\n", ["first"]]);
});

test("no folder, or a flag, prints the usage and exits 2", async () => {
  for (const args of [[], ["--help"], ["/runs/first", "-v"]]) assert.deepEqual(await new AnalyseCommand(analyser).run(args), { exitCode: 2, stdout: "", stderr: ANALYSE_USAGE }, args.join(" "));
});
