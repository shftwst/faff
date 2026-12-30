import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import * as waves from "./waves.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const CLI = join(ROOT, "plugin/skills/faff/bin/faff");
// faff's defaults for unset slots since #1585, written out so a pin or a changed default fails here.
const DEFAULTS = {
  methodology: "faffter-dark-methodology-agile-delivery",
  spec: "faffter-dark-nlspec",
  spec_review: "faffter-dark-spec-review",
  review: "faffter-dark-adversarial-review",
};
const REVIEW = { host: "https://gateway.invalid/v1", model: "example/review-model", judge_model: "example/judge-model" };
const SETTINGS: Record<string, string> = {
  "prep.spec_review_turn_budget_secs": "540", "adversarial.timeout": "900", "adversarial.deadline": "3600",
  ...Object.fromEntries(["spec_review", "code_review", "spec_judge", "build_judge"].map((c) => [`adversarial.${c}.max_tokens`, "6000"])),
};
const KEY = "key-that-must-stay-out";

function chain(model: string, extra: Record<string, unknown> = {}) {
  return [{ provider: "openai", model, host: "https://gateway.invalid/v1", api_key_env: "LOCAL_API_KEY", first_byte_timeout: 300, ...extra }];
}

// The reviewer answers with reasoning off; the judge keeps the model's default.
const CHAINS = {
  spec_review: chain("example/review-model", { reasoning_off: true }), code_review: chain("example/review-model", { reasoning_off: true }),
  spec_judge: chain("example/judge-model"), build_judge: chain("example/judge-model"),
};

function faff(root: string, ...args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function temp_dir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "fixture-config-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Replace the whole process environment until the test ends. */
function with_environment(t: TestContext, environ: Record<string, string>): void {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, environ);
}

function printed(calls: { arguments: unknown[] }[]): string {
  return calls.map((c) => c.arguments.join(" ")).join("\n");
}

/** Build the real fixture with the key in the environment, then read back what it committed. */
function check_fixture(t: TestContext, mode: string, executor: string): string {
  const dest = temp_dir(t);
  const before = process.env.LOCAL_API_KEY;
  t.after(() => {
    if (before === undefined) delete process.env.LOCAL_API_KEY;
    else process.env.LOCAL_API_KEY = before;
  });
  process.env.LOCAL_API_KEY = KEY;
  waves.fixture(ROOT, dest, mode, { review: REVIEW });
  const repo = join(dest, "repo");
  const committed = git(repo, "show", "HEAD:.faff/config.yaml");
  assert.equal(committed, waves.config_text(mode, REVIEW));
  const slots = Object.fromEntries([...Object.keys(DEFAULTS), "concurrency"].map((slot) => [slot, faff(repo, "config", "get", "slots." + slot).trim()]));
  assert.deepEqual(slots, { ...DEFAULTS, concurrency: executor });
  assert.deepEqual(Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, faff(repo, "config", "get", key).trim()])), SETTINGS);
  const chains = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, JSON.parse(faff(repo, "adversarial-backends", "--consumer", c, "--json"))]));
  assert.deepEqual(chains, CHAINS);
  assert.notDeepEqual(chains.spec_judge, chains.spec_review);
  assert.ok(!committed.includes(KEY));
  assert.equal(spawnSync("git", ["-C", repo, "grep", "-q", "-F", KEY, "HEAD"]).status, 1);
  return committed;
}

test("sequential fixture commits the default skills on the sequential executor", (t) => {
  const committed = check_fixture(t, "sequential", "faffter-noon-concurrency-sequential");
  assert.ok(!committed.includes("concurrency_max"));
});

test("parallel fixture commits the default skills on the parallel executor", (t) => {
  const committed = check_fixture(t, "parallel", "faffter-dark-concurrency-parallel");
  assert.ok(committed.includes("\nconcurrency_max: 3\n"));
});

test("review backends take the gateway from the environment", () => {
  const environ = { LOCAL_BASE_URL: "https://gateway.invalid/", LOCAL_API_KEY: KEY };
  assert.deepEqual(waves.review_backends("example/review-model", "example/judge-model", environ), REVIEW);
});

test("review backends name each missing setting and refuse one model for both", () => {
  const full = { LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: "k" };
  const cases: [string | undefined, string | undefined, Record<string, string>, string][] = [
    ["m", "j", { LOCAL_API_KEY: "k" }, "LOCAL_BASE_URL"],
    ["m", "j", { LOCAL_BASE_URL: "https://gateway.invalid" }, "LOCAL_API_KEY"],
    [undefined, "j", full, "--review-model"],
    ["", "j", full, "--review-model"],
    ["m", undefined, full, "--judge-model"],
    ["m", "m", full, "different model"],
  ];
  for (const [model, judge, environ, named] of cases) {
    assert.throws(() => waves.review_backends(model, judge, environ), (err: Error) => err.message.includes(named), `${named} ${model} ${judge}`);
  }
});

test("main stops before cloning without the backends", async (t) => {
  const output = join(temp_dir(t), "run");
  with_environment(t, {});
  const errors = t.mock.method(console, "error", () => {});
  const said = t.mock.method(console, "log", () => {});
  assert.equal(await waves.main(["sequential", "--output", output]), 2);
  // The driver names the run folder before its first git call, so silence here means it ran none.
  assert.equal(said.mock.callCount(), 0);
  assert.equal(existsSync(output), false);
  assert.match(printed(errors.mock.calls), /LOCAL_BASE_URL/);
});

test("main hands arm the backends with models from the environment", async (t) => {
  // The driver has no stand-in for the arm, so this runs a real arm against a small snapshot with no
  // `claude` on PATH. The arm stops at the plugin install, after it has written what main handed it.
  const tmp = temp_dir(t);
  const tools = join(tmp, "tools");
  mkdirSync(tools);
  for (const name of ["git", "jq", "sh"]) {
    const found = (process.env.PATH ?? "").split(delimiter).map((folder) => join(folder, name)).find((file) => existsSync(file));
    assert.ok(found, `${name} is needed on PATH`);
    symlinkSync(found, join(tools, name));
  }
  symlinkSync(process.execPath, join(tools, "node"));
  const snapshot = join(tmp, "snapshot");
  mkdirSync(snapshot);
  git(snapshot, "init", "-q");
  writeFileSync(join(snapshot, "note.txt"), "snapshot\n");
  git(snapshot, "add", "note.txt");
  git(snapshot, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "snapshot");
  with_environment(t, {
    LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY,
    LOCAL_MODEL: "env/review-model", LOCAL_JUDGE_MODEL: "env/judge-model", PATH: tools, TMPDIR: tmp,
  });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  const output = join(tmp, "run");
  assert.notEqual(await waves.main(["sequential", "--snapshot", snapshot, "--output", output]), 2);
  const receipt = JSON.parse(readFileSync(join(output, "invocation.json"), "utf8"));
  assert.equal(receipt.installed, false);
  assert.deepEqual([receipt.review_model, receipt.judge_model], ["env/review-model", "env/judge-model"]);
  const review = { host: "https://gateway.invalid/v1", model: "env/review-model", judge_model: "env/judge-model" };
  assert.equal(git(join(output, "repo"), "show", "HEAD:.faff/config.yaml"), waves.config_text("sequential", review));
});

test("scrub removes the key from files and leaves git objects", (t) => {
  const dest = temp_dir(t);
  // The driver counts a git folder it cannot list as holding the key, so these are real, empty
  // repositories. The Python fixture used bare folders, and wrote the key into repo/.git/config.
  mkdirSync(join(dest, "repo"));
  git(join(dest, "repo"), "init", "-q");
  execFileSync("git", ["init", "-q", "--bare", join(dest, "origin.git")]);
  for (const rel of ["tracker.json", "repo/.faff/runs/r/note.md", "repo/.git/note", "origin.git/objects/ab"]) {
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    writeFileSync(join(dest, rel), "before " + KEY + " after");
  }
  assert.deepEqual(waves.scrub(dest, [null, KEY]), [["repo/.faff/runs/r/note.md", "tracker.json"], false]);
  assert.equal(readFileSync(join(dest, "tracker.json"), "utf8"), "before [redacted] after");
  assert.ok(readFileSync(join(dest, "repo/.git/note"), "utf8").includes(KEY));
  assert.ok(readFileSync(join(dest, "origin.git/objects/ab"), "utf8").includes(KEY));
});

test("scrub reports a key in git history", (t) => {
  const dest = temp_dir(t);
  const repo = join(dest, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q");
  writeFileSync(join(repo, "leak.txt"), KEY);
  git(repo, "add", "leak.txt");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "leak");
  unlinkSync(join(repo, "leak.txt"));
  assert.deepEqual(waves.scrub(dest, [KEY]), [[], true]);
});
