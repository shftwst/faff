import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptBaseDir } from "../plugin/skills/faff/bin/lib/budget.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { markerPath, resolveOwnerScope } = require("../plugin/skills/faff/bin/lib/inflightcheck.js");
const id = "run-20260101-000000-beepboop-full-abc123";

function fixture(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), "prep-transition-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "runs", id);
  mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  const ledger = { run_id: id, level: "L3", admitted: [], outcomes: {}, budget: { measure_root: root },
    owner: { status: "running", started_at: now, last_heartbeat: now }, ...extra };
  writeFileSync(join(dir, "run-ledger.json"), JSON.stringify(ledger));
  const env = { PATH: process.env.PATH, LANG: "C.UTF-8", HOME: root, FAFF_SESSION_ID: "ticket-run" };
  const command = (args, input, overrides) => runCli(args, { cwd: root, env: { ...env, ...overrides }, input });
  const append = (type) => command(["events", "append", "--root", root, "--run", id], JSON.stringify({ phase: "run", type }));
  const start = append("ledger-write");
  assert.equal(start.code, 0, start.stderr);
  assert.equal(append("run-start").code, 0);
  const begin = (issue, overrides) => command(["run", "prep-start", "--run-dir", dir, "--issue", issue], undefined, overrides);
  const end = (issue, phase = "prep", overrides, outcome = "promoted") => command(["run", "checkpoint", "--run-dir", dir, "--phase", phase,
    "--prep-done", issue, "--outcome", outcome, "--root", root, "--session-id", env.FAFF_SESSION_ID, "--json"], undefined, overrides);
  const path = join(dir, "events.jsonl");
  const events = () => readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const marker = issue => markerPath(root, resolveOwnerScope(env), "_prep-" + issue);
  return { root, dir, ledger, env, path, command, begin, end, events, marker, append };
}

function pass(r) {
  assert.equal(r.code, 0, r.stderr + r.stdout);
  return JSON.parse(r.stdout);
}

test("nested spec and review markers cannot overwrite or complete their parent prep", t => {
  const f = fixture(t);
  const issue = "KIT-17";
  const markers = (...args) => f.command(["inflightcheck", "--root", f.root, ...args]);
  const open = () => {
    const result = markers("--list", "--json");
    const keys = JSON.parse(result.stdout).open;
    assert.equal(result.code, keys.length ? 3 : 0);
    return keys;
  };
  pass(f.begin(issue));
  const owner = open();
  assert.equal(owner.length, 1);

  const spec = pass(f.command(["dispatch", "prepare-producer", "spec", "--open-marker", issue, "--root", f.root]));
  assert.equal(spec.open_marker, issue);
  assert.deepEqual(open(), [...owner, issue].sort());
  assert.equal(markers("--close", "--key", spec.open_marker).code, 0);
  assert.deepEqual(open(), owner);

  assert.equal(markers("--open", "--key", issue, "--describe", "spec-review").code, 0);
  const before = readFileSync(f.path);
  assert.equal(f.end(issue).code, 2);
  assert.deepEqual(readFileSync(f.path), before);
  assert.deepEqual(open(), [...owner, issue].sort());
  assert.equal(markers("--close", "--key", issue).code, 0);
  assert.deepEqual(open(), owner);
  assert.equal(pass(f.end(issue)).action, "continue");
  assert.deepEqual(open(), []);
  assert.deepEqual(f.events().filter(e => e.issue === issue).map(e => e.type), ["prep-start", "prep-done"]);
});

test("an occupied producer key stops a new prep and survives the refusal", t => {
  const f = fixture(t);
  const issue = "KIT-18";
  const key = markerPath(f.root, resolveOwnerScope(f.env), issue);
  assert.equal(f.command(["inflightcheck", "--open", "--root", f.root, "--key", issue, "--describe", "spec"]).code, 0);
  const before = readFileSync(key);
  assert.equal(f.begin(issue).code, 2);
  assert.deepEqual(readFileSync(key), before);
  assert.equal(f.events().some(e => e.issue === issue), false);
});

test("one prep opens the existing marker and completes with a measured event before the regular checkpoint", t => {
  const f = fixture(t);
  pass(f.begin("KIT-17"));
  assert.equal(JSON.parse(readFileSync(f.marker("KIT-17"))).describe, "prep");
  const result = pass(f.end("KIT-17"));
  assert.equal(result.action, "continue");
  assert.equal(existsSync(f.marker("KIT-17")), false);
  const events = f.events();
  const phases = events.filter(x => x.issue === "KIT-17");
  assert.deepEqual(phases.map(x => [x.phase, x.type]), [["prep", "prep-start"], ["prep", "prep-done"]]);
  assert.equal(phases[0].data?.tokens_source, undefined);
  assert.equal(phases[1].data.outcome, "promoted");
  assert.equal(phases[1].data.tokens_source, "estimate");
  assert.equal(phases[1].data.tokens, null);
  const budget = events.filter(e => e.type === "budget-checkpoint");
  assert.equal(budget.length, 1);
  assert.ok(budget[0].seq > phases[1].seq);
  const verify = f.command(["events", "verify", "--run-dir", f.dir, "--json"]);
  assert.equal(verify.code, 0, verify.stderr + verify.stdout);
});

test("overlapping preps can complete out of order, while duplicate dispatch or completion is refused", t => {
  const f = fixture(t);
  pass(f.begin("KIT-17"));
  const prior = readFileSync(f.marker("KIT-17"));
  assert.equal(f.begin("KIT-17").code, 2);
  assert.deepEqual(readFileSync(f.marker("KIT-17")), prior);
  pass(f.begin("KIT-18"));
  pass(f.end("KIT-18"));
  assert.equal(f.end("KIT-18").code, 2);
  assert.ok(existsSync(f.marker("KIT-17")));
  pass(f.end("KIT-17"));
  pass(f.begin("KIT-17"));
  pass(f.end("KIT-17"));
  assert.deepEqual(f.events().filter(e => e.phase === "prep").map(e => [e.issue, e.type]), [
    ["KIT-17", "prep-start"], ["KIT-18", "prep-start"], ["KIT-18", "prep-done"],
    ["KIT-17", "prep-done"], ["KIT-17", "prep-start"], ["KIT-17", "prep-done"],
  ]);
});

test("wrong owner, wrong phase, missing start and unsafe ID do not emit a row or close another prep", t => {
  const f = fixture(t);
  const initial = f.events();
  assert.equal(f.begin("../outside").code, 2);
  assert.equal(f.end("KIT-17").code, 2);
  assert.equal(f.begin("KIT-17", { FAFF_RUN_DIR: f.root }).code, 2);
  assert.deepEqual(f.events(), initial);
  pass(f.begin("KIT-17"));
  const active = f.events();
  assert.equal(f.end("KIT-17", "wave").code, 2);
  assert.equal(f.end("KIT-17", "prep", { FAFF_SESSION_ID: "other" }).code, 2);
  assert.ok(existsSync(f.marker("KIT-17")));
  assert.deepEqual(f.events(), active);
});

test("a damaged log keeps the in-flight marker and a closed run cannot dispatch", t => {
  const f = fixture(t);
  pass(f.begin("KIT-17"));
  const chain = readFileSync(f.path, "utf8");
  writeFileSync(f.path, chain + '{"broken":');
  assert.equal(f.end("KIT-17").code, 2);
  assert.ok(existsSync(f.marker("KIT-17")));
  assert.equal(f.begin("KIT-18").code, 2);
  assert.equal(existsSync(f.marker("KIT-18")), false);
  writeFileSync(f.path, chain);
  pass(f.end("KIT-17"));
  assert.equal(f.append("run-end").code, 0);
  assert.equal(f.begin("KIT-19").code, 2);
  assert.equal(existsSync(f.marker("KIT-19")), false);
});

test("the summary can count the actual disposition of each prep, including re-prep", t => {
  const f = fixture(t);
  for (const outcome of ["promoted", "refreshed", "promoted-needs-review", "spec-review-held", "spec-review-pending"]) {
    pass(f.begin("KIT-17"));
    pass(f.end("KIT-17", "prep", {}, outcome));
  }
  const s = f.command(["run", "summary", "--run-dir", f.dir]);
  assert.equal(s.code, 0, s.stderr);
  const text = readFileSync(join(f.dir, "summary.md"), "utf8");
  assert.match(text, /^- Promoted: 1$/m);
  assert.match(text, /^- Awaiting reviewer availability: 1$/m);
  assert.match(text, /^- Review still running: 1$/m);
  assert.match(text, /^- Parked: 0$/m);
  assert.match(text, /^- Refreshed: 1$/m);
  assert.match(text, /^- Promoted \(needs review, medium confidence\): 1$/m);
});

test("missing or invalid prep outcome cannot consume the pending start", t => {
  const f = fixture(t);
  pass(f.begin("KIT-17"));
  const active = f.events();
  const args = ["run", "checkpoint", "--phase", "prep", "--run-dir", f.dir, "--session-id", "ticket-run", "--json"];
  for (const suffix of [["--prep-done", "KIT-17"], ["--outcome", "refreshed"],
    ["--prep-done", "KIT-17", "--outcome", "shipped"]]) {
    assert.equal(f.command([...args, ...suffix]).code, 2);
    assert.deepEqual(f.events(), active);
    assert.ok(existsSync(f.marker("KIT-17")));
  }
});

test("completion accounts once for parent and child usage and returns an unbroken ledger receipt", t => {
  const f = fixture(t);
  const cfg = join(f.root, "cfg");
  const project = transcriptBaseDir(f.root, { CLAUDE_CONFIG_DIR: cfg });
  mkdirSync(project, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: cfg };
  const hash = () => createHash("sha256").update(readFileSync(join(f.dir, "run-ledger.json"))).digest("hex");
  const row = (input, sessionId = "ticket-run") => JSON.stringify({
    type: "assistant", sessionId, message: { usage: {
      input_tokens: input, output_tokens: 5, cache_read_input_tokens: 11, cache_creation_input_tokens: 7,
      cache_creation: { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 4 },
    } },
  }) + "\n";
  writeFileSync(join(project, "agent-other.jsonl"), row(137, "another-session"));
  for (const count of [1, 2]) {
    pass(f.begin("KIT-17", env));
    writeFileSync(join(project, "ticket-run.jsonl"), row(23).repeat(count));
    writeFileSync(join(project, "agent-prep.jsonl"), row(31).repeat(count));
    const before = hash();
    const result = pass(f.end("KIT-17", "prep", env));
    assert.deepEqual(result.ledger_write, { ledger_sha256_before: before, ledger_sha256_after: hash() });
    const done = f.events().filter(e => e.type === "prep-done");
    assert.equal(done.length, count);
    assert.equal(done.at(-1).data.tokens_source, "transcript");
    assert.deepEqual(done.at(-1).data.tokens, { input: 54, output: 10, cache_read: 22, cache_write_5m: 6, cache_write_1h: 8 });
    const charged = f.events().reduce((sum, e) => sum + (e.data?.tokens?.input ?? 0), 0);
    assert.equal(charged, 54 * count);
  }
  assert.equal(f.command(["events", "verify", "--run-dir", f.dir, "--json"]).code, 0);
});

test("competing starts and returns write a single pair with a single checkpoint", async t => {
  const f = fixture(t);
  const race = async args => {
    const once = () => new Promise(resolve => {
      execFile(process.execPath, [faffBin, "run", ...args, "--run-dir", f.dir],
        { cwd: f.root, env: f.env }, err => resolve(err ? err.code : 0));
    });
    assert.deepEqual((await Promise.all([once(), once()])).sort(), [0, 2]);
  };
  await race(["prep-start", "--issue", "KIT-17"]);
  await race(["checkpoint", "--phase", "prep", "--session-id", "ticket-run", "--json",
    "--prep-done", "KIT-17", "--outcome", "promoted"]);
  assert.deepEqual(f.events().filter(e => e.phase === "prep").map(e => e.type), ["prep-start", "prep-done"]);
  assert.equal(f.events().filter(e => e.type === "budget-checkpoint").length, 1);
  assert.equal(existsSync(f.marker("KIT-17")), false);
});

test("a stopped run can finish in-flight work, but cannot start more", t => {
  const f = fixture(t);
  const env = { FAFF_RUN_DIR: f.dir };
  pass(f.begin("KIT-17", env));
  writeFileSync(join(f.dir, "run-ledger.json"), JSON.stringify({ ...f.ledger, stop_reason: "budget" }));
  assert.equal(f.begin("KIT-18", env).code, 2);
  pass(f.end("KIT-17", "prep", env, "errored"));
  assert.equal(f.events().filter(e => e.type === "prep-done")[0].data.outcome, "errored");
});

test("an ambiguous pair or replaced marker prevents completion", t => {
  const f = fixture(t);
  pass(f.begin("KIT-17"));
  const path = f.marker("KIT-17");
  const original = readFileSync(path);
  const marker = JSON.parse(original);
  marker.owner.run_dir = "other";
  writeFileSync(path, JSON.stringify(marker));
  assert.equal(f.end("KIT-17").code, 2);
  writeFileSync(path, original);
  const row = { phase: "prep", type: "prep-start", issue: "KIT-17" };
  pass(f.command(["events", "append", "--root", f.root, "--run", id], JSON.stringify(row)));
  assert.equal(f.end("KIT-17").code, 2);
  assert.ok(existsSync(path));
  assert.equal(f.events().filter(e => e.type === "prep-done").length, 0);
});
