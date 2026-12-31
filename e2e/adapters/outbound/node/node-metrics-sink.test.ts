import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { NodeMetricsSink } from "./node-metrics-sink.ts";
import { NodeSuiteFiles } from "./node-suite-files.ts";

const scratch = (t: { after: (cleanup: () => void) => void }): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-metrics-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test("the gauges file replaces the one before it whole, is readable by every user, and leaves nothing else in the folder", async (t) => {
  const folder = scratch(t);
  const file = path.join(folder, "faff-e2e.prom");
  writeFileSync(file, "old\n");
  const before = process.umask(0o077);
  t.after(() => void process.umask(before));
  const published = await new NodeMetricsSink().publish(file, "faff_e2e_written_timestamp_seconds 1\n");
  assert.equal(published.unwrapOr(() => ""), file);
  assert.equal(readFileSync(file, "utf8"), "faff_e2e_written_timestamp_seconds 1\n");
  assert.equal(statSync(file).mode & 0o777, 0o644);
  // A collector reads every *.prom file, so the file written beside it must not be left, and must not end in .prom while it is there.
  assert.deepEqual(readdirSync(folder), ["faff-e2e.prom"]);
});

test("a folder that is not there is an error and is not made, and the suite's own files stay readable by their owner alone", async (t) => {
  const folder = scratch(t);
  const missing = path.join(folder, "no-such-folder", "faff-e2e.prom");
  const refused = await new NodeMetricsSink().publish(missing, "x 1\n");
  assert.deepEqual(refused.match({ ok: () => ["ok", ""], err: (error) => [error.kind, error.path] }), ["unwritable", missing]);
  assert.deepEqual(readdirSync(folder), []);
  const own = path.join(folder, "summary.json");
  await new NodeSuiteFiles().writeText(own, "{}\n");
  assert.equal(statSync(own).mode & 0o777, 0o600);
});
