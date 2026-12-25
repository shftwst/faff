import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("../plugin/hooks/reconcile-comments.cjs", import.meta.url));
const cli = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
const body = "# QA-12\r\n> Spec: Friday\r\n" + "Keep the café open.  \r\n".repeat(70) + "spec-review: approve\n";

function fixture(t, text = body) {
  const cwd = mkdtempSync(join(tmpdir(), "faff-approved-copy-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const prep = join(cwd, ".faff", "prep"), run = join(cwd, ".faff", "runs", "this-run");
  const src = join(prep, "QA-12.confirmed.md"), dst = join(cwd, ".faff", "graft", "QA-12", "captured-spec.md");
  mkdirSync(prep, { recursive: true });
  mkdirSync(run, { recursive: true });
  const sha = createHash("sha256").update(text).digest("hex");
  const marker = { issue: "QA-12", mode: "tracker", attached: true, confirmed_source: true, spec_produced: true,
    spec_sha256: sha, reviewed_attachment: { staged_sha256: sha }, comment_id: "reviewed", owner: { run_dir: run } };
  const ledger = { run_id: "this-run", owner: { status: "running" }, budget: { measure_session_id: "current" } };
  const events = (...types) => {
    let last = ledger.run_id;
    const lines = types.map((type, seq) => {
      const prev = createHash("sha256").update(last).digest("hex");
      last = JSON.stringify({ schema: 2, prev, type, seq, run_id: ledger.run_id, issue: "QA-12", phase: "build" });
      return last;
    });
    writeFileSync(join(run, "events.jsonl"), lines.join("\n") + "\n");
  };
  const mark = m => writeFileSync(join(prep, "QA-12.json"), JSON.stringify(m));
  const state = l => writeFileSync(join(run, "run-ledger.json"), JSON.stringify(l));
  writeFileSync(src, text);
  mark(marker);
  state(ledger);
  events("build-start");
  const latest = { id: marker.comment_id, body: text };
  const inspect = (rows = [latest], extra = {}) => {
    const input = { cwd, session_id: "current", hook_event_name: "PostToolUse", tool_name: "mcp__existing__list_comments",
      tool_input: { issueId: marker.issue }, tool_response: [{ type: "text", text: JSON.stringify(rows) }], ...extra };
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(input), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
  };
  const receipt = () => {
    const hint = inspect().additionalContext;
    assert.match(hint || "", /faff spec capture --issue QA-12 --receipt [a-f0-9]{64}\b/);
    return hint.match(/--receipt ([a-f0-9]{64})/)[1];
  };
  const capture = (value, env = {}) => spawnSync(cli, ["spec", "capture", "--issue", "QA-12", "--receipt", value], {
    cwd, encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: run, ...env },
  });
  return { src, dst, cwd, run, mark, state, ledger, marker, latest, events, inspect, receipt, capture };
}

test("live approval offers a byte copy, leaves the complete page in view and cannot itself write", t => {
  const f = fixture(t);
  const hint = f.inspect({ hasNextPage: true, comments: [f.latest, { id: "note", body: "Stop delivery" }] });
  assert.equal(hint.updatedMCPToolOutput, undefined);
  assert.match(hint.additionalContext || "", /selected/i);
  assert.equal(existsSync(f.dst), false);
  const value = f.receipt();
  for (let n = 0; n < 2; n++) {
    const r = f.capture(value);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(f.dst, "utf8"), body);
    assert.equal(readFileSync(f.src, "utf8"), body);
    assert.doesNotMatch(r.stdout + r.stderr, /café/);
  }
});

test("unmatched pages, correction scans, old sessions and closed attempts get no copy hint", t => {
  const f = fixture(t);
  for (const rows of [[], [f.latest, f.latest], [{ ...f.latest, body: body.trimEnd() }], [{ id: "other", body }]]) {
    assert.equal(f.inspect(rows).additionalContext, undefined);
  }
  assert.equal(f.inspect([f.latest], { agent_type: "faff:check-corrections" }).additionalContext, undefined);
  assert.equal(f.inspect([f.latest], { session_id: "other" }).additionalContext, undefined);
  f.events("build-start", "issue-outcome");
  assert.equal(f.inspect().additionalContext, undefined);
});

test("changed proofs and retried attempts cannot capture an earlier receipt", t => {
  const f = fixture(t), receipt = f.receipt();
  const refuse = (value = receipt, env) => {
    const r = f.capture(value, env);
    assert.notEqual(r.status, 0);
    assert.equal(existsSync(f.dst), false);
  };
  refuse("a".repeat(64));
  refuse(receipt, { FAFF_RUN_DIR: join(f.cwd, "elsewhere") });
  f.mark({ ...f.marker, comment_id: "different" });
  refuse();
  f.mark(f.marker);
  f.state({ ...f.ledger, owner: { status: "closed" } });
  refuse();
  f.state(f.ledger);
  f.events("build-start", "issue-outcome", "build-start");
  refuse();
  const next = f.receipt();
  writeFileSync(f.src, body.trimEnd());
  refuse(next);
});

test("an existing different capture or redirected destination is never overwritten", t => {
  const f = fixture(t), receipt = f.receipt();
  const dir = join(f.cwd, ".faff", "graft", "QA-12");
  mkdirSync(dir, { recursive: true });
  writeFileSync(f.dst, "another attempt");
  assert.notEqual(f.capture(receipt).status, 0);
  assert.equal(readFileSync(f.dst, "utf8"), "another attempt");
  rmSync(f.dst);
  symlinkSync(f.src, f.dst);
  assert.notEqual(f.capture(receipt).status, 0);
  rmSync(dir, { recursive: true });
  symlinkSync(f.run, dir, "dir");
  assert.notEqual(f.capture(receipt).status, 0);
  assert.equal(existsSync(join(f.run, "captured-spec.md")), false);
});

test("approval can precede readiness but must stand alone outside fences", t => {
  const before = body.split("spec-review:")[0];
  const text = body + '\n```faff-contract:spec-readiness\n{"confidence":"high"}\n```\n';
  const f = fixture(t, text);
  assert.equal(f.capture(f.receipt()).status, 0);
  assert.equal(readFileSync(f.dst, "utf8"), text);
  for (const extra of ["~~~\nspec-review: approve\n~~~\n", "spec-review: reject-approach\n",
      "spec-review: approve\nspec-review: approve\n"]) {
    assert.equal(fixture(t, before + extra).inspect().additionalContext, undefined);
  }
});

test("compacting a proven earlier draft keeps the approved text and the exact-copy hint together", t => {
  const f = fixture(t);
  const approved = { ...f.latest, issueId: "QA-12", author: { id: "agent" }, createdAt: "2026-01-01T01:00:00Z" };
  const draft = { ...approved, id: "draft", createdAt: "2026-01-01T00:00:00Z", body: body.replace("spec-review: approve\n", "") };
  const hold = { id: "hold", body: "Stop delivery" };
  const hint = f.inspect({ comments: [draft, hold, approved], hasNextPage: true });
  assert.match(hint.additionalContext || "", /comment 3 .*after checking all pages/);
  const page = JSON.parse(hint.updatedMCPToolOutput[0].text);
  assert.equal(page.hasNextPage, true);
  assert.deepEqual(page.comments.slice(1), [hold, approved]);
  assert.match(page.comments[0].body, /^\[Earlier draft/);
  assert.equal(existsSync(f.dst), false);
});

test("a closed run, broken event tail or changed source path suppresses the hint and an old receipt", t => {
  const f = fixture(t), receipt = f.receipt();
  const file = join(f.run, "events.jsonl");
  const first = readFileSync(file, "utf8");
  const unavailable = () => {
    assert.equal(f.inspect().additionalContext, undefined);
    assert.equal(f.capture(receipt).status, 2);
    assert.equal(existsSync(f.dst), false);
  };
  for (const tail of ['{"seq":1,"type":"run-end"}\n', '{"seq":2,"type":"unknown"}\n', '{"seq":1', 'null\n']) {
    writeFileSync(file, first + tail);
    unavailable();
  }
  f.events("build-start", "run-end");
  unavailable();
  f.events("build-start", "sentry-checkpoint");
  writeFileSync(file, readFileSync(file, "utf8").replace('"seq":0', '"seq":9'));
  unavailable();
  writeFileSync(file, first);
  f.mark({ ...f.marker, owner: { run_dir: f.run + "/." } });
  unavailable();
  f.mark(f.marker);
  const other = join(f.cwd, "other.md");
  writeFileSync(other, body);
  rmSync(f.src);
  symlinkSync(other, f.src);
  unavailable();
});
