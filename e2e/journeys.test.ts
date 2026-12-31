// The journeys command run as a program: the real runner, real git, the real faff of this checkout,
// and, for the journey that must break, a stand-in faff that does nothing.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const RUN_TS = path.join(path.dirname(fileURLToPath(import.meta.url)), "run.ts");

const HELD = "mint-guard-refuses-beside-a-live-run";
const KNOWN_BROKEN = "scheduled-mint-after-a-dead-run";

const scratch = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-journeys-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

/** Each run keeps its journeys' folders under a temporary folder of its own, so the test can see they are removed. */
const journeys = (work: string, ...args: readonly string[]) => spawnSync(process.execPath, [RUN_TS, "journeys", ...args], { encoding: "utf8", env: { ...process.env, TMPDIR: work } });

const statuses = (stdout: string): Readonly<Record<string, string>> =>
  Object.fromEntries((JSON.parse(stdout) as { journeys: readonly { name: string; status: string }[] }).journeys.map((each) => [each.name, each.status]));

test("a journey faff holds to and one that waits on a known fault: exit 0, and no folder is left behind", (t) => {
  const work = scratch(t);

  const ended = journeys(work, "--only", HELD, "--only", KNOWN_BROKEN, "--json");

  assert.equal(ended.status, 0, ended.stderr);
  assert.deepEqual(statuses(ended.stdout), { [HELD]: "held", [KNOWN_BROKEN]: "known-broken" });
  assert.equal(JSON.parse(ended.stdout).verdict, "passed");
  assert.deepEqual(readdirSync(path.join(work, "faff-journeys")), []);
});

test("against a faff that does nothing the same journey is broken at its first step: exit 1", (t) => {
  const work = scratch(t);
  const plugin = path.join(work, "plugin");
  mkdirSync(path.join(plugin, "skills/faff/bin"), { recursive: true });
  writeFileSync(path.join(plugin, "skills/faff/bin/faff"), "process.exit(0);\n");

  const ended = journeys(work, "--only", HELD, "--plugin", plugin, "--json");

  assert.equal(ended.status, 1, ended.stderr);
  const [report] = JSON.parse(ended.stdout).journeys;
  assert.equal(report.status, "broken");
  assert.equal(report.broke_at, "mint the scheduled run run-20261220-010000-l3-cron");
  assert.deepEqual(report.failures.map((failure: { claim: string }) => failure.claim), ["the run has a ledger"]);
});

test("--list names every journey, and a name that is not one exits 2", (t) => {
  const work = scratch(t);

  const listed = journeys(work, "--list");
  assert.equal(listed.status, 0);
  assert.match(listed.stdout, new RegExp(`^${HELD}: `, "m"));
  assert.match(listed.stdout, new RegExp(`^${KNOWN_BROKEN} \\(waits on an unfiled fault `, "m"));

  const unknown = journeys(work, "--only", "no-such-journey");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /^no journey is named no-such-journey\. The journeys are: /);
});
