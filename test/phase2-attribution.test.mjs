import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { attributionPath, buildAttribution, writeAttribution } = require("../plugin/skills/faff/bin/lib/phase2-attribution.js");

const hash = "a".repeat(64);
const winner = { provider: "openai", model: "gpt-x", chain_index: 1, host_source: "config" };
const sandbox = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "faff-phase2-attribution-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("attributionPath puts the record under the run directory and refuses a hash that is not 64 lowercase hex", () => {
  assert.equal(attributionPath("/run", hash), "/run/phase2-attribution/" + hash + ".json");
  for (const bad of ["", "abc", "A".repeat(64), "a".repeat(63), "a".repeat(65), "../" + "a".repeat(61), "g".repeat(64)]) {
    assert.throws(() => attributionPath("/run", bad), /64 lowercase hex/);
  }
});

test("buildAttribution returns exactly the record fields", () => {
  const record = buildAttribution(hash, winner, new Date("2026-12-30T12:00:00.000Z"));
  assert.deepEqual(Object.keys(record), ["schema_version", "faff_version", "status", "diff_sha256", "provider", "model", "chain_index", "host_source", "completed_at"]);
  assert.equal(record.schema_version, 1);
  assert.equal(record.status, "completed");
  assert.equal(record.diff_sha256, hash);
  assert.deepEqual([record.provider, record.model, record.chain_index, record.host_source], ["openai", "gpt-x", 1, "config"]);
  assert.equal(record.completed_at, "2026-12-30T12:00:00.000Z");
  assert.match(record.faff_version, /^(unknown|\d+\.\d+\.\d+.*)$/);
});

test("buildAttribution records a missing provider or host source as unknown and takes nothing else from the report", () => {
  const record = buildAttribution(hash, { model: "m", chain_index: 0, host: "http://10.0.0.5:8000", reply: "text" }, new Date());
  assert.equal(record.provider, "unknown");
  assert.equal(record.host_source, "unknown");
  assert.equal(JSON.stringify(record).includes("10.0.0.5"), false);
  assert.equal(JSON.stringify(record).includes("text"), false);
  const blank = buildAttribution(hash, { ...winner, provider: "  ", host_source: "" }, new Date());
  assert.deepEqual([blank.provider, blank.host_source], ["unknown", "unknown"]);
});

test("buildAttribution refuses a report with no model, a bad chain index or a bad hash", () => {
  for (const bad of [null, "text", [], {}, { ...winner, model: "" }, { ...winner, model: 3 }, { ...winner, chain_index: -1 }, { ...winner, chain_index: 1.5 }, { ...winner, chain_index: "0" }]) {
    assert.throws(() => buildAttribution(hash, bad, new Date()), /malformed/);
  }
  assert.throws(() => buildAttribution("short", winner, new Date()), /64 lowercase hex/);
});

test("writeAttribution creates a private folder and file, and a later write replaces the record", (t) => {
  const run = sandbox(t);
  writeAttribution(run, buildAttribution(hash, winner, new Date("2026-12-30T12:00:00Z")));
  const folder = join(run, "phase2-attribution");
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(folder), [hash + ".json"]);
  assert.equal(statSync(attributionPath(run, hash)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(attributionPath(run, hash), "utf8")).chain_index, 1);
  writeAttribution(run, buildAttribution(hash, { ...winner, model: "other", chain_index: 0 }, new Date("2026-12-30T13:00:00Z")));
  assert.deepEqual(readdirSync(folder), [hash + ".json"]);
  const saved = JSON.parse(readFileSync(attributionPath(run, hash), "utf8"));
  assert.deepEqual([saved.model, saved.chain_index, saved.completed_at], ["other", 0, "2026-12-30T13:00:00.000Z"]);
});

test("writeAttribution writes into a folder another writer has already created", (t) => {
  const run = sandbox(t);
  mkdirSync(join(run, "phase2-attribution"), { mode: 0o700 });
  writeAttribution(run, buildAttribution(hash, winner, new Date("2026-12-30T12:00:00Z")));
  assert.deepEqual(readdirSync(join(run, "phase2-attribution")), [hash + ".json"]);
  assert.equal(JSON.parse(readFileSync(attributionPath(run, hash), "utf8")).model, "gpt-x");
});

test("writeAttribution refuses a folder that is a symlink or a plain file and writes nothing through either", (t) => {
  const run = sandbox(t);
  const elsewhere = join(run, "elsewhere");
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(run, "phase2-attribution"));
  assert.throws(() => writeAttribution(run, buildAttribution(hash, winner, new Date())), /not a real directory/);
  assert.deepEqual(readdirSync(elsewhere), []);
  const other = sandbox(t);
  writeFileSync(join(other, "phase2-attribution"), "file");
  assert.throws(() => writeAttribution(other, buildAttribution(hash, winner, new Date())), /not a real directory/);
  assert.equal(readFileSync(join(other, "phase2-attribution"), "utf8"), "file");
});

test("writeAttribution refuses a target name that is not a regular file and leaves no temporary file", (t) => {
  const run = sandbox(t);
  mkdirSync(join(run, "phase2-attribution", hash + ".json"), { recursive: true });
  assert.throws(() => writeAttribution(run, buildAttribution(hash, winner, new Date())), /not a regular file/);
  assert.deepEqual(readdirSync(join(run, "phase2-attribution")), [hash + ".json"]);
});

test("writeAttribution fails when the run directory does not exist", (t) => {
  const run = sandbox(t);
  assert.throws(() => writeAttribution(join(run, "absent"), buildAttribution(hash, winner, new Date())));
  assert.deepEqual(readdirSync(run), []);
});
