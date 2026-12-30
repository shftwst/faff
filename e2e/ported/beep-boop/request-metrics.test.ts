import assert from "node:assert/strict";
import test from "node:test";
import { request_metrics } from "./request-metrics.ts";
import type { Response } from "./request-metrics.ts";
import { markers } from "./response-timeline.ts";

type Obj = Record<string, any>;

function row(second: number, parent: string | null = null, ...calls: Obj[]): Response {
  return { at: `2026-01-01T00:00:${String(second).padStart(2, "0")}Z`, parent, tools: Object.fromEntries(calls.map((c) => [c.id, c])) };
}

test("split and missing windows", () => {
  const dispatch = { id: "d", name: "Agent" };
  const verify = { id: "v", name: "Bash", ...markers("Bash", "timeout 590 faff graft verify-build --issue KIT-2") };
  const check = { id: "c", name: "Bash", ...markers("Bash", '"$faff" run checkpoint --phase wave') };
  const rows = [row(0), row(2, null, dispatch), row(3, "d", verify), row(4, "d"), row(5, null, check), row(6)];
  const events = [{ ts: rows[1]!.at, type: "prep-start" }];
  const m = request_metrics(rows, events, [1], new Set(["KIT-2", "KIT-3"]));
  assert.equal(m.all_responses_per_shipped_issue, 3);
  assert.deepEqual(m.parent_responses, { by_wave: { 1: 2 }, outside_or_unattributed: 2 });
  const g = m.graft_verification_to_return;
  assert.deepEqual(g.by_issue, { "KIT-2": [2] });
  assert.deepEqual(g.shipped_without_window, ["KIT-3"]);
  assert.equal(g.mean_per_covered_shipped_issue, 2);
  const partial = request_metrics(rows, events, [1, 2], new Set());
  assert.equal(partial.all_responses_per_shipped_issue, null);
  assert.equal(partial.parent_responses.by_wave, null);
});

test("skip ambiguous chain and log mentions", () => {
  assert.deepEqual(markers("Bash", 'echo "faff graft verify-build --issue KIT-1"'), {});
  const dispatch = { id: "d", name: "Agent" };
  const rows = [row(1, null, dispatch)];
  for (const i of [1, 2]) {
    rows.push(row(i + 1, "d", { id: String(i), name: "Bash", ...markers("Bash", `faff graft verify-build --issue KIT-${i}`) }));
  }
  const g = request_metrics(rows, [], [], new Set()).graft_verification_to_return;
  assert.equal(g.ambiguous_worker_contexts, 1);
  assert.deepEqual(g.by_issue, {});
});
