import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runBuiltinLanding } from "../plugin/skills/faff/bin/lib/builtin-landing.js";
import { runCli } from "./helpers/run-cli.mjs";

const issue = "KIT-17";
const sha = "a".repeat(40);
const ok = (body) => ({ status: 0, stdout: JSON.stringify(body), stderr: "" });
const confirmed = { verdict: "merge-ok", merged: true, blockers: [], head_sha: sha, post_merge_state: "MERGED" };

function fixture(t, target = ["--pr", "17"]) {
  const dir = mkdtempSync(path.join(tmpdir(), "faff-builtin-landing-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const unit = path.join(dir, issue);
  mkdirSync(unit);
  return { args: ["--execute", "--issue", issue, "--run-dir", dir, "--level", "L3", ...target], unit };
}

function simulate(fix, overrides = {}, live = { replay: false, head: "feature/KIT-17" }) {
  const calls = [];
  function run(args, input) {
    const verb = args[0] === "merge" || args[1] === "delivery-receipt" ? args.slice(0, 2).join(" ") : args[0];
    calls.push({ verb, args });
    if (overrides[verb]) return overrides[verb];
    switch (verb) {
      case "pr": return ok({ status: "clear", branch: live.head });
      case "merge authorize": return ok({ governed: true, written: true, effects: [] });
      case "merge-gate":
        writeFileSync(path.join(fix.unit, "merge-record.json"), JSON.stringify({
          pr: args.includes("--local") ? 0 : 17, merged: true, head_sha: sha,
          merged_at: "2026-01-01T00:00:00.000Z", integrity: "peer-asserted",
        }));
        return ok(confirmed);
      case "merge observe": return ok({ governed: true, written: true, effects: [] });
      case "merge-gate delivery-receipt": {
        const { code, stdout, stderr } = runCli(args, { input });
        return { status: code, stdout, stderr };
      }
      default: assert.fail("Unexpected landing subprocess " + args.join(" "));
    }
  }
  const result = runBuiltinLanding(fix.args, run, () => live);
  return { calls, result };
}

function value(args, flag) {
  const i = args.indexOf(flag);
  assert.ok(i >= 0, "missing " + flag);
  return args[i + 1];
}

for (const [name, target] of [
  ["PR", ["--pr", "17"]],
  ["local", ["--local", "--base", "main", "--branch", "feature"]],
]) {
  test(name + " landing authorizes and observes the same target and passes custody to the gate", (t) => {
    const fix = fixture(t, target);
    const custody = path.join(fix.unit, "custody-verdict.json");
    const digest = "d".repeat(64);
    fix.args.push("--custody-verdict", custody, "--custody-verdict-sha256", digest);
    const { calls, result } = simulate(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"outcome":"shipped"/);
    const probes = calls.filter(c => c.verb === "pr");
    assert.equal(probes.length, name === "PR" ? 1 : 0);
    if (name === "PR") assert.deepEqual(calls[0].args, ["pr", "preflight", "--branch", "feature/KIT-17"]);
    const entry = calls.filter(c => c.verb !== "merge-gate delivery-receipt" && c.verb !== "pr");
    assert.deepEqual(entry.map(c => c.verb), ["merge authorize", "merge-gate", "merge observe"]);
    for (const { args } of entry) {
      assert.equal(value(args, "--issue"), issue);
      assert.equal(value(args, "--run-dir"), path.dirname(fix.unit));
      if (name === "PR") assert.equal(value(args, "--pr"), "17");
      else {
        assert.ok(args.includes("--local"));
        assert.equal(value(args, "--base"), "main");
        assert.equal(value(args, "--branch"), "feature");
        assert.ok(!args.includes("--delete-branch"));
      }
    }
    const gate = entry[1].args;
    assert.ok(gate.includes("--execute"));
    assert.equal(value(gate, "--level"), "L3");
    assert.equal(value(gate, "--custody-verdict"), custody);
    assert.equal(value(gate, "--custody-verdict-sha256"), digest);
    if (name === "PR") {
      assert.ok(entry[0].args.includes("--delete-branch"));
      assert.ok(entry[2].args.includes("--delete-branch"));
    }
  });
}

for (const status of [1, 2]) {
  test("authorization exit " + status + " stops before the merge", (t) => {
    const { calls, result } = simulate(fixture(t), {
      "merge authorize": { status, stdout: "", stderr: "grant unavailable" },
    });
    assert.equal(result.status, status);
    assert.deepEqual(calls.map(c => c.verb), ["pr", "merge authorize"]);
    assert.doesNotMatch(result.stdout, /"outcome":"shipped"/);
  });
}

for (const [name, gate] of [
  ["refuses", { status: 1, stdout: JSON.stringify({ verdict: "refuse", merged: false, blockers: ["CI red"] }), stderr: "" }],
  ["returns malformed evidence", { status: 0, stdout: "{", stderr: "" }],
  ["only previews", ok({ ...confirmed, merged: false })],
]) {
  test("a gate that " + name + " cannot trigger observation or a shipped outcome", (t) => {
    const { calls, result } = simulate(fixture(t), { "merge-gate": gate });
    assert.ok(calls.some(c => c.verb === "merge-gate"));
    assert.ok(!calls.some(c => c.verb === "merge observe"));
    assert.doesNotMatch(result.stdout, /"outcome":"shipped"/);
  });
}

test("observation failure does not yield a shipped outcome", t => {
  const { result } = simulate(fixture(t), {
    "merge observe": { status: 2, stdout: "", stderr: "ledger unavailable" },
  });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /"outcome":"shipped"/);
});

test("requires explicit execution before invoking any command", t => {
  const fix = fixture(t);
  fix.args = fix.args.filter(arg => arg !== "--execute");
  const { result, calls } = simulate(fix);
  assert.equal(result.status, 2);
  assert.deepEqual(calls, []);
});

test("a confirmed preflight block returns the remedy without authorization, merge or observation", t => {
  const cause = "not-ready:precondition:push — denied; remedy: grant branch access";
  const { calls, result } = simulate(fixture(t), { pr: { ...ok({ status: "blocked", cause }), status: 1 } });
  assert.deepEqual(calls.map(c => c.verb), ["pr"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^pr preflight exit: 1/);
  assert.deepEqual(JSON.parse(result.stdout.split("\n")[3]), { outcome: "not-ready", reason: cause, corroborated: false });
});

test("indeterminate push access leaves the merge decision to the normal interlock", t => {
  const { result, calls } = simulate(fixture(t), { pr: ok({ status: "indeterminate" }) });
  assert.equal(result.status, 0);
  assert.deepEqual(calls.map(c => c.verb),
    ["pr", "merge authorize", "merge-gate", "merge observe", "merge-gate delivery-receipt"]);
});

test("a PR preflight error or inconsistent answer cannot authorize a merge", t => {
  for (const pr of [{ status: 2, stdout: "", stderr: "bad branch" }, { status: 0, stdout: "{", stderr: "" },
    ok(null), ok({ status: "clear" }), ok({ status: "clear", branch: "other" }),
    ok({ status: "indeterminate", branch: "other" }), ok({ status: "git-only" }), ok({ status: "blocked" }), { ...ok({ status: "clear" }), status: 1 }]) {
    const { result, calls } = simulate(fixture(t), { pr });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /preflight/);
    assert.deepEqual(calls.map(c => c.verb), ["pr"]);
    assert.equal(result.stdout, "");
  }
  const missing = simulate(fixture(t), {}, { replay: false, head: null });
  assert.equal(missing.result.status, 2);
  assert.deepEqual(missing.calls, []);
});

test("a verified previous merge needs only observation and its receipt", t => {
  const f = fixture(t);
  writeFileSync(path.join(f.unit, "merge-record.json"), JSON.stringify({ pr: 17, merged: true, head_sha: sha }));
  const { calls, result } = simulate(f, {}, { replay: true, head: "deleted" });
  assert.equal(result.status, 0);
  assert.deepEqual(calls.map(c => c.verb), ["merge observe", "merge-gate delivery-receipt"]);
});

for (const target of [["--pr","17"], ["--local","--base","main","--branch","feature"]]) {
  test("require-shipped permits closeout only after a corroborated " + target[0] + " receipt", t => {
    const old = simulate(fixture(t, target));
    const fix = fixture(t, [...target, "--require-shipped"]);
    const {calls, result} = simulate(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result, old.result);
    assert.deepEqual(calls.map(c => c.verb), old.calls.map(c => c.verb));
    assert.ok(calls.every(c => !c.args.includes("--require-shipped")));
    assert.match(result.stdout, /"outcome":"shipped"/);
  });
}

test("require-shipped keeps the full refusal for diagnosis and stops an && chain", t => {
  const failure = {status:1, stdout:JSON.stringify({verdict:"refuse",merged:false,blockers:["CI red"]}), stderr:"check failed"};
  const old = simulate(fixture(t), {"merge-gate":failure});
  const fix = fixture(t, ["--pr","17","--require-shipped"]);
  const {calls,result} = simulate(fix, {"merge-gate":failure});
  assert.equal(old.result.status, 0);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, old.result.stdout);
  assert.equal(result.stderr, old.result.stderr);
  assert.match(result.stdout, /"outcome":"failed"/);
  assert.ok(!calls.some(c => c.verb === "merge observe"));
});

test("a missing, changed or uncorroborated receipt cannot start closeout", t => {
  const fix = fixture(t, ["--pr","17","--require-shipped"]);
  const original = simulate(fixture(t)).result.stdout;
  for (const stdout of ["", original + original, original.replace(sha, "b".repeat(40)),
    original.replace('"shipped"','"failed"'), original.replace(',"corroborated":true',''),
    original.replace('true}', '"true"}'), original.replace('"corroborated":true', '"corroborated":false'),
    original.replace('"outcome":"shipped"', '"outcome":"failed","outcome":"shipped"'),
    original.replace('merge-gate exit: 0', 'merge-gate exit: 1'), original.trimEnd().slice(0,-2)]) {
    assert.notEqual(stdout, original);
    const {result} = simulate(fix, {"merge-gate delivery-receipt":{status:0, stdout, stderr:""}});
    assert.equal(result.status, 2);
    assert.match(result.stderr, /delivery receipt/);
  }
});

test("require-shipped stops on failed authorisation, observation or receipt generation", t => {
  for (const stage of ["merge authorize","merge observe","merge-gate delivery-receipt"]) {
    const fix = fixture(t, ["--pr","17","--require-shipped"]);
    const {result,calls} = simulate(fix, {[stage]:{status:2, stdout:"", stderr:"interrupted"}});
    assert.equal(result.status,2);
    assert.match(result.stderr, /interrupted/);
    assert.equal(calls.at(-1).verb,stage);
  }
});

test("a successful receipt from a different attempt cannot override a failed gate", t => {
  const stdout = simulate(fixture(t)).result.stdout;
  const fix = fixture(t, ["--pr", "17", "--require-shipped"]);
  const { calls, result } = simulate(fix, {
    "merge-gate": { status: 1, stdout: JSON.stringify({ verdict: "refuse", merged: false }), stderr: "refused" },
    "merge-gate delivery-receipt": { status: 0, stdout, stderr: "" },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /delivery receipt/);
  assert.ok(!calls.some(c => c.verb === "merge observe"));
});
