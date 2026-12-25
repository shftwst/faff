import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
const base = {
  confidence: "concrete", mandate: "ISS-1", parent: "ISS-2", ancestry: [{ id: "ISS-2", parentId: "ISS-1" }],
  appetite: "high", opinionated: false, relationship: "blocked-by", relationship_target: "ISS-1",
};
function invoke(cwd, facts, ...args) {
  return spawnSync(process.execPath, [cli, "discovered-scope-plan", "--facts", "-", ...args], {
    cwd, input: JSON.stringify(facts), encoding: "utf8",
  });
}
function result(cwd, facts, ...args) {
  const reply = invoke(cwd, facts, ...args);
  assert.equal(reply.status, 0, reply.stderr);
  assert.equal(reply.stderr, "");
  return JSON.parse(reply.stdout);
}
function repo(t, config = "{}") {
  const root = mkdtempSync(join(tmpdir(), "faff-scope-plan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const init = spawnSync("git", ["init", "-q", root], { encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  writeFileSync(join(root, ".faffrc.yaml"), config);
  return root;
}

test("plans a contained Backlog item, keeping placement and link target separate", t => {
  const root = repo(t);
  const plan = result(root, base);
  assert.deepEqual(plan, {
    action: "may-file", containment: "contained", reason: "appetite-allows",
    proposal: {
      mandate: "ISS-1", parent: "ISS-2", relationship: "blocked-by", relationship_target: "ISS-1",
      status: "Backlog", omit_automation_label: true, intake: { via: "jot", initiated: "autonomous" },
    },
  });
  for (const relationship of ["blocker", "peer", "parent"]) {
    assert.equal(result(root, { ...base, relationship }).proposal.relationship, relationship);
  }
});

test("contained creates never inherit approval from a parent or a proposed label", t => {
  const root = repo(t);
  for (const relationship of ["blocked-by", "blocker", "peer", "parent"]) {
    const { proposal } = result(root, {
      ...base, relationship, parent: base.mandate, ancestry: [],
      labels: ["faff-automate"], omit_automation_label: false,
    });
    assert.equal(proposal.parent, base.mandate);
    assert.equal(proposal.omit_automation_label, true);
    assert.ok(!("labels" in proposal));
  }
});

test("keeps vague, restrained and genuinely-outward items surface-only", t => {
  const root = repo(t);
  assert.deepEqual(result(root, { confidence: "vague" }), { action: "surface", containment: null, reason: "vague" });
  for (const appetite of ["low", "medium"]) {
    assert.equal(result(root, { ...base, appetite }).reason, "appetite-withholds");
  }
  assert.equal(result(root, { ...base, appetite: "medium", opinionated: true }).action, "may-file");
  const outward = { ...base, parent: "OTHER-2", ancestry: [{ id: "OTHER-2", parentId: "OTHER-3" }, { id: "OTHER-3", parentId: "OTHER-2" }], appetite: "full" };
  const rejected = result(root, outward);
  assert.equal(rejected.containment, "outward-new-root");
  assert.equal(rejected.action, "surface");
  assert.equal(rejected.proposal, undefined);
  assert.equal(result(root, { ...base, prior_containment: "outward-new-root" }).action, "surface");
});

test("reuses the local contain and self-intake receipts without claiming a tracker write", t => {
  const root = repo(t, "tracking:\n  team_key: CORE\n  repo: example/product\ncontainment:\n  self_hosting_intake: true\n");
  const runDir = join(root, ".faff", "runs", "test-plan");
  const ledger = '{"run_id":"test-plan","admitted":[],"outcomes":{},"discovered_scope_filed":0}';
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run-ledger.json"), ledger);
  const facts = { ...base, parent: null, ancestry: [], target: { team: "CORE", repo: null } };
  const planned = result(root, facts, "--record", "test-plan", "--phase", "tidy");
  assert.equal(planned.containment, "outward-self-intake");
  assert.equal(planned.proposal.omit_automation_label, true);
  assert.equal(planned.proposal.destination, "self-intake");
  assert.equal(planned.proposal.parent, undefined);
  assert.equal(planned.proposal.issue_id, undefined);
  assert.equal(readFileSync(join(runDir, "run-ledger.json"), "utf8"), ledger);
  const events = readFileSync(join(runDir, "events.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.map(e => e.type), ["containment-check", "self-intake-check"]);
  assert.deepEqual(events.map(e => e.phase), ["tidy", "tidy"]);
  assert.equal(events[0].data.ancestry_raw, "[]");
  assert.equal(JSON.parse(events[1].data.target_raw).team, "CORE");
  const validate = spawnSync(process.execPath, [cli, "events", "validate", "--file", join(runDir, "events.jsonl")], { cwd: root, encoding: "utf8" });
  assert.equal(validate.status, 0, validate.stderr);
  assert.equal(invoke(root, facts, "--record", "nonexistent").status, 2);
});

test("structural facts must be usable before a plan is emitted", t => {
  const root = repo(t);
  for (const [overrides, diagnostic] of [
    [{ ancestry: "unparsed" }, /ancestry must be an array/],
    [{ ancestry: [{ id: "ISS-2", type: "unknown" }] }, /--ancestry/],
    [{ appetite: "whatever" }, /appetite must be low\|medium\|high\|full/],
    [{ relationship_target: null }, /relationship_target must be an ID/],
    [{ mandate: { id: "ISS-1" } }, /mandate must be an issue or container ID string/],
    [{ mandate: "--selftest" }, /mandate must/], [{ parent: "--selftest" }, /parent must/],
    [{ opinionated: "false" }, /opinionated must be a boolean/],
    [{ relationship: "related" }, /relationship must be/],
    [{ prior_containment: "unknown" }, /prior_containment must be/],
    [{ target: "CORE" }, /target must be a/],
  ]) {
    const reply = invoke(root, { ...base, ...overrides });
    assert.equal(reply.status, 2);
    assert.match(reply.stderr, diagnostic);
    assert.equal(reply.stdout, "");
  }
});


test("reads ancestry from a local facts file without changing that file", t => {
  const root = repo(t);
  const file = join(root, "scope facts.json");
  const input = JSON.stringify(base) + "\n";
  writeFileSync(file, input);
  const reply = spawnSync(process.execPath, [cli, "discovered-scope-plan", "--facts", file], { cwd: root, encoding: "utf8" });
  assert.equal(reply.status, 0, reply.stderr);
  assert.equal(JSON.parse(reply.stdout).action, "may-file");
  assert.equal(readFileSync(file, "utf8"), input);
});

test("help gives a usable filing example without a tracker or input", t => {
  const root = repo(t);
  const reply = spawnSync(process.execPath, [cli, "discovered-scope-plan", "--help"], { cwd: root, encoding: "utf8" });
  assert.equal(reply.status, 0, reply.stderr);
  const example = JSON.parse(reply.stdout.trimEnd().split("\n").at(-1));
  const planned = result(root, example);
  assert.equal(planned.containment, "contained");
  assert.equal(planned.proposal.parent, "B");
});

test("only direct placement and new roots can omit ancestry, including audited plans", t => {
  const root = repo(t);
  const dir = join(root, ".faff", "runs", "base-cases");
  mkdirSync(dir, { recursive: true });
  const { ancestry, ...facts } = base;
  const direct = { ...facts, parent: facts.mandate };
  assert.equal(result(root, direct, "--record", "base-cases").containment, "contained");
  assert.equal(result(root, { ...facts, parent: null }, "--record", "base-cases").action, "surface");
  const refused = invoke(root, facts, "--record", "base-cases");
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--ancestry.*required/);
  assert.equal(invoke(root, { ...direct, ancestry: "invalid" }).status, 2);
  const checks = readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n")
    .map(JSON.parse).filter(event => event.type === "containment-check");
  assert.deepEqual(checks.map(e => [e.data.verdict, e.data.ancestry_raw]), [["contained", null], ["outward", null]]);
});

test("filing uses the captured tier and returns a write-once comment template on a may-file plan", t => {
  const root = repo(t);
  for (const [tier, label, number] of [["high","High",2], ["medium","Medium",3], ["low","Low",4]]) {
    const {proposal} = result(root, {...base, priority:tier});
    assert.equal(proposal.priority, number);
    assert.deepEqual(proposal.priority_comment_template.split("\n"), [
      "*Agent-written via <filing skill>.*", "", `**Priority: ${label}**`, "",
      "- **Found:** <what the pass found>", "- **Rule:** <matched condition>",
      "- **Changes it:** <what would move this to another tier>",
    ]);
  }
  assert.deepEqual(result(root, {...base, priority:"absent"}), result(root, base));
  assert.equal(result(root, {...base, appetite:"low", priority:"high"}).proposal, undefined);
  assert.equal(invoke(root, {...base, priority:"urgent"}).status, 2);
});

test("a Tidy containment check needs a confirmed filing in the run before unlabelled prep", t => {
  const root = repo(t);
  const id = "run-tidy-1";
  const run = join(root, ".faff", "runs", id);
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, "run-ledger.json"), JSON.stringify({ run_id: id, level: "L3" }));
  function call(args, body) {
    const out = spawnSync(process.execPath, [cli, ...args], {
      cwd: root, encoding: "utf8", input: body && JSON.stringify(body),
      env: { ...process.env, FAFF_RUN_DIR: run },
    });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  }
  const append = body => call(["events", "append", "--run", id], body);
  const issue = "ISS-3";
  const plan = () => JSON.parse(call(["next", "prep-queue", "--plan"], {
    complete: true, issues: [issue, "ISS-4"].map(id => ({
      id, status: "backlog", spec: "none", labels: [], blocked: false, open_blockers: [],
    })),
  })).prep;
  append({ phase: "run", type: "run-start", data: {} });
  call(["run", "wave-mode", "--run-dir", run, "--converge"]);
  const { action, containment } = result(root, base, "--record", id, "--phase", "tidy");
  assert.equal(action, "may-file");
  assert.deepEqual(plan(), []);
  call(["intake-record", issue, "--via", "jot", "--initiated", "autonomous", "--created-in-run", run, "--containment", containment, "--creation-source", "chain-gap"]);
  assert.deepEqual(plan(), [issue]);
  call(["run", "wave-mode", "--run-dir", run, "--no-converge"]);
  assert.deepEqual(plan(), []);
});
