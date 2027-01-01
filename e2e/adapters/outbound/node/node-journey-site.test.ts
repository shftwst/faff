import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { NodeJourneySite } from "./node-journey-site.ts";

const base = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-site-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return path.join(folder, "journeys");
};

const opened = async (site: NodeJourneySite, journey: string): Promise<string> => (await site.open(journey)).unwrapOr((error) => assert.fail(JSON.stringify(error)));

test("each run of a journey gets a fresh folder of its own, with a home and a temporary folder, and close removes it", async (t) => {
  const site = new NodeJourneySite(base(t));

  const first = await opened(site, "mint-guard");
  const second = await opened(site, "mint-guard");

  assert.notEqual(first, second);
  assert.match(path.basename(first), /^mint-guard-/);
  assert.equal(statSync(path.join(first, "home")).isDirectory(), true);
  assert.equal(statSync(path.join(first, "tmp")).isDirectory(), true);
  assert.equal((await site.close(first)).isOk(), true);
  assert.equal(existsSync(first), false);
  assert.equal(existsSync(second), true);
});

test("a path is absent, a folder, or a file with its text", async (t) => {
  const site = new NodeJourneySite(base(t));
  const folder = await opened(site, "entries");
  await site.writeText(path.join(folder, "repo/.faff/runs/r1/run-ledger.json"), '{"a":1}');

  const entry = async (relative: string) => (await site.entry(path.join(folder, relative))).unwrapOr((error) => assert.fail(JSON.stringify(error)));
  assert.deepEqual(await entry("repo/.faff/runs/r1/run-ledger.json"), { kind: "file", text: '{"a":1}' });
  assert.deepEqual(await entry("repo/.faff/runs/r1"), { kind: "folder" });
  assert.deepEqual(await entry("repo/.faff/runs/r2/run-ledger.json"), { kind: "absent" });
  assert.deepEqual(await entry("repo/.faff/runs/r1/run-ledger.json/inside"), { kind: "absent" });
});

test("a file can be removed, replaced with a folder, and given an older time", async (t) => {
  const site = new NodeJourneySite(base(t));
  const folder = await opened(site, "writes");
  const file = path.join(folder, "heartbeat");
  await site.writeText(file, "now\n");

  await site.setModifiedTime(file, Date.parse("2026-12-20T01:00:00.000Z"));
  assert.equal(statSync(file).mtime.toISOString(), "2026-12-20T01:00:00.000Z");

  await site.replaceWithFolder(file);
  assert.equal(statSync(file).isDirectory(), true);

  await site.remove(file);
  assert.equal(existsSync(file), false);
  assert.equal((await site.remove(file)).isOk(), true);
});

test("an unreadable file cannot be read by this user, or the site says it could not make it so", async (t) => {
  const site = new NodeJourneySite(base(t));
  const folder = await opened(site, "unreadable");
  const file = path.join(folder, "run-ledger.json");
  writeFileSync(file, "{}");

  const made = await site.makeUnreadable(file);

  if (process.getuid?.() === 0) {
    assert.deepEqual(made.isErr() && made.error, { kind: "still-readable", path: file });
    return;
  }
  assert.equal(made.isOk(), true);
  assert.throws(() => readFileSync(file));
  const entry = await site.entry(file);
  assert.equal(entry.isErr() && entry.error.kind, "unreadable");
  assert.equal((await site.close(folder)).isOk(), true);
});
