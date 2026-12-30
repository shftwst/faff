import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Timeline } from "./response-timeline.ts";

function scratch(t: { after(fn: () => void): void }): { raw: string; target: string } {
  const tmp = mkdtempSync(join(tmpdir(), "timeline-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  return { raw: join(tmp, "stream"), target: join(tmp, "timeline") };
}

function rows(target: string): any[] {
  return readFileSync(target, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

test("split records share identity and exclude text", async (t) => {
  const { raw, target } = scratch(t);
  writeFileSync(raw, "");
  const timeline = new Timeline(raw, target).start();
  const blocks = [
    { type: "text", text: "private" },
    { type: "tool_use", name: "Bash", id: "t", input: { command: "private KIT-17 heartbeat" } },
  ];
  for (const block of blocks) {
    appendFileSync(raw, JSON.stringify({ type: "assistant", parent_tool_use_id: "agent1", message: { id: "response1", content: [block], usage: { output_tokens: 12 } } }) + "\n");
  }
  await timeline.close();
  const seen = rows(target);
  assert.deepEqual(seen.map((r) => r.response), ["response1", "response1"]);
  assert.deepEqual(seen[1].tools[0].issues, ["KIT-17"]);
  assert.ok(!readFileSync(target, "utf8").includes("private"));
});

test("complete records appended between last read and stop are consumed", async (t) => {
  const { raw, target } = scratch(t);
  writeFileSync(raw, "");
  const timeline = new Timeline(raw, target);
  const stopped = timeline.stopped.bind(timeline);

  // The writer finishes at the moment the observer asks whether it has: two whole records and
  // the start of a third land after the observer's last read.
  timeline.stopped = () => {
    if (!stopped()) {
      for (const response of ["last", "final"]) appendFileSync(raw, JSON.stringify({ type: "assistant", message: { id: response, content: [] } }) + "\n");
      appendFileSync(raw, '{"incomplete":');
      timeline.stop();
    }
    return true;
  };
  await timeline.observe();
  assert.deepEqual(rows(target).map((r) => r.response), ["last", "final"]);
});
