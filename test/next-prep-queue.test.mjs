import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));

function cli(root, args, input) {
  const env = { ...process.env };
  for (const name of ["FAFF_RUN_DIR", "FAFF_SESSION_ID", "FAFF_DECISION_CORRELATION_ID", "FAFF_DECISION_ISSUE"]) delete env[name];
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: root, env, input: input === undefined ? undefined : JSON.stringify(input), encoding: "utf8",
  });
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-next-prep-queue-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
  writeFileSync(join(root, ".faffrc.yaml"), [
    "tracking:", "  label_prefix: mini", "  control_labels:",
    "    automate: green-light", "    parked: manual-hold", "",
  ].join("\n"));
  return root;
}

const issue = (id, fields = {}) => ({
  id, status: "backlog", spec: "none", labels: ["green-light"], blocked: false, ...fields,
});
const snapshot = (issues, fields = {}) => ({ complete: true, issues, ...fields });
const args = ["next", "prep-queue"];

test("prep-queue preserves scoped dispatch order and the real per-issue next/eligibility outcomes", (t) => {
  const root = fixture(t);
  const issues = [
    issue("RUN-3"),
    issue("RUN-8", { status: "todo" }),
    issue("RUN-9", { spec: "high", awaiting_spec_review: true }),
    issue("RUN-6", { spec: "medium", labels: ["green-light", "mini-awaiting-spec-review"] }),
    issue("RUN-20", { spec: "high", labels: ["green-light", "manual-hold"], awaiting_spec_review: true }),
    issue("RUN-4", { labels: ["faff-automate"] }),
    issue("RUN-7", { status: "todo", spec: "high" }),
    issue("RUN-5", { status: "cancelled" }),
    issue("RUN-1", { status: "done" }),
    issue("RUN-2", { status: "duplicate" }),
  ];
  const ids = [];
  for (const row of issues) {
    const eligible = cli(root, ["eligible", ...row.labels.flatMap((label) => ["--label", label])]);
    assert.equal(eligible.status, 0, eligible.stderr);
    const result = cli(root, [
      "next", "--status", row.status, "--spec", row.spec,
      ...(eligible.stdout.trim() === "true" ? [] : ["--not-eligible"]),
      ...(row.labels.includes("manual-hold") ? ["--parked"] : []),
      ...(row.awaiting_spec_review || row.labels.includes("mini-awaiting-spec-review") ? ["--awaiting-spec-review"] : []),
    ]);
    assert.equal(result.status, 0, result.stderr);
    if (JSON.parse(result.stdout).next === "prep") ids.push(row.id);
  }
  assert.deepEqual(ids, ["RUN-3", "RUN-8", "RUN-9", "RUN-6"]);
  const result = cli(root, [...args, "--root", root], snapshot([
    ...issues, issue("RUN-12", { blocked: true }), issue("RUN-13", { status: "in-progress" }),
  ]));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { prep: ids });
});

test("prep-queue agrees with Graft's real prep handoff on the same observed state", (t) => {
  const root = fixture(t);
  const issues = [issue("RUN-3"), issue("RUN-6", { labels: [] }), issue("RUN-7", { labels: ["green-light", "manual-hold"] })];
  const result = cli(root, args, snapshot(issues));
  assert.equal(result.status, 0, result.stderr);
  const got = JSON.parse(result.stdout).prep;
  for (const row of issues) {
    const admit = cli(root, ["graft", "admit", "--mode", "autonomous", "--facts", "-", "--root", root, "--json"], {
      issue: row.id, status: row.status, labels: row.labels,
      spec: { found: false, confidence: "none" }, externally_blocked: false,
      claimed_at: null, tracker: { mode: "tracker", configured: true, pinned: false, reachable: true },
    });
    assert.equal(admit.status, 0, admit.stderr);
    assert.equal(got.includes(row.id), JSON.parse(admit.stdout).disposition === "needs-prep");
  }
});

test("prep-queue fails closed on partial snapshots, malformed rows, and invalid options", (t) => {
  const root = fixture(t);
  const result = cli(root, args, snapshot([]));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { prep: [] });
  for (const input of [
    snapshot([], { complete: false }),
    snapshot([], { complete: undefined }),
    snapshot([issue("RUN-1"), issue("run-1")]),
    snapshot([issue("RUN-1", { blocked: undefined })]),
    snapshot([issue("RUN-1", { labels: [null] })]),
    snapshot([issue("RUN-1", { awaiting_spec_review: "no" })]),
    snapshot([issue("RUN-1", { spec: "unknown" })]),
  ]) {
    const failed = cli(root, args, input);
    assert.equal(failed.status, 2, failed.stderr);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, /faff next prep-queue/);
  }
  const invalid = cli(root, [...args, "--unknown"], snapshot([]));
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, "");
});

test("the normal prep queue uses the batch and retains its per-issue fallback", () => {
  const prompt = readFileSync(new URL("../plugin/skills/faff-beep-boop/SKILL.md", import.meta.url), "utf8");
  const queue = prompt.slice(prompt.indexOf("### 2. Prep queue build"), prompt.indexOf("### 3. Prep queue drain"));
  assert.match(queue, /faff next prep-queue/);
  assert.match(queue, /open blocker IDs.*\[\]` if none.*spec:"none".*missing or stale/);
  assert.match(queue, /issues:\[\{id,status,spec,labels,open_blockers,/);
  assert.match(queue, /Dispatch the returned `prep` IDs/);
  assert.match(queue, /On a batch error with complete observations.+per-issue transition/);
});

test("prep derives blocked from complete blocker lists without changing the plan", t => {
  const root = fixture(t);
  const rows = [
    issue("KIT-18", { open_blockers: ["KIT-17"] }), issue("KIT-17", { open_blockers: [] }),
    issue("KIT-19", { open_blockers: ["outside"] }), issue("KIT-20", { open_blockers: ["KIT-21"] }),
    issue("KIT-21", { open_blockers: ["KIT-20"] }), issue("KIT-22", { labels: [], open_blockers: [] }),
  ];
  const listed = rows.map(row => ({ ...row, blocked: undefined }));
  const explicit = rows.map(row => ({ ...row, blocked: row.open_blockers.length > 0 }));
  for (const flags of [args, [...args, "--plan"]]) {
    const result = cli(root, flags, snapshot(listed));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, cli(root, flags, snapshot(explicit)).stdout);
    const plan = JSON.parse(result.stdout);
    assert.deepEqual(plan.prep, ["KIT-18", "KIT-17"]);
    if (flags.includes("--plan")) assert.deepEqual(plan.wait_for, { "KIT-18": ["KIT-17"], "KIT-17": [] });
  }
});

test("only prep accepts a list alone and rejects conflicting or invalid blocker facts", t => {
  const root = fixture(t);
  for (const [blocked, open_blockers] of [
    [false, ["KIT-17"]], [true, []], [null, []], [undefined, null], [undefined, [1]], [undefined, "KIT-17"],
  ]) {
    const result = cli(root, [...args, "--plan"], snapshot([issue("KIT-18", { blocked, open_blockers })]));
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    if (typeof blocked === "boolean") assert.match(result.stderr, /blocked disagrees with open_blockers/);
  }
  const routes = cli(root, ["next", "routes"], snapshot([issue("KIT-18", { blocked: undefined, open_blockers: [] })]));
  assert.equal(routes.status, 2);
  assert.equal(routes.stdout, "");
});

test("wave prep includes reachable dependents and respects every external blocker", t => {
  const blocked = (id, ...ids) => issue(id, { blocked: true, open_blockers: ids });
  const result = cli(fixture(t), args, snapshot([
    blocked("KIT-18", "KIT-17"), blocked("KIT-19", "KIT-20"),
    issue("KIT-20", { labels: [] }), issue("KIT-17"),
    blocked("KIT-22", "KIT-18", "KIT-19"), blocked("KIT-23", "KIT-24"),
    blocked("KIT-24", "KIT-23"), blocked("KIT-25", "outside"),
    blocked("KIT-26", "KIT-18", "KIT-27"), issue("KIT-27", { status: "todo", spec: "high" }),
  ]));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).prep, ["KIT-18", "KIT-17", "KIT-26"]);
});

test("next routes agrees with the separate gates for every row, including external blockers", (t) => {
  const root = fixture(t);
  const rows = [
    issue("RUN-1", { status: "todo", spec: "high" }),
    issue("RUN-2", { spec: "high", blocked: true }),
    issue("RUN-3", { labels: ["green-light", "manual-hold"] }),
    issue("RUN-4", { labels: ["faff-automate"] }),
    issue("RUN-5", { status: "todo", spec: "high", labels: ["mini-awaiting-spec-review", "green-light"] }),
    issue("RUN-6", { status: "done" }),
    issue("RUN-7", { status: "duplicate" }),
    issue("RUN-8", { status: "custom" }),
  ];
  const expected = rows.map((r) => {
    const eligible = cli(root, ["eligible", "--issue", r.id, ...r.labels.flatMap(l => ["--label", l])]);
    assert.equal(eligible.status, 0, eligible.stderr);
    const single = cli(root, ["next", "--status", r.status, "--spec", r.spec,
      ...(eligible.stdout.trim() === "true" ? [] : ["--not-eligible"]),
      ...(r.labels.includes("manual-hold") ? ["--parked"] : []),
      ...(r.labels.includes("mini-awaiting-spec-review") ? ["--awaiting-spec-review"] : []),
      ...(r.blocked ? ["--blocked"] : []),
    ]);
    if (r.status === "custom") {
      assert.equal(single.status, 2);
      return { id: r.id, error: single.stderr.trim().replace("faff next: ", "") };
    }
    assert.equal(single.status, 0, single.stderr);
    return { id: r.id, next: JSON.parse(single.stdout).next };
  });
  const result = cli(root, ["next", "routes"], snapshot(rows));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).routes, expected);
});

test("next routes captures both consults per issue after validating the full batch", (t) => {
  const root = fixture(t);
  appendFileSync(join(root, ".faffrc.yaml"), "capture:\n  decision_kernel: on\nbundle_store: local\n");
  const runDir = join(root, ".faff", "runs", "run-routes");
  mkdirSync(runDir, { recursive: true });
  const args = ["next", "routes", "--run-dir", runDir];
  const rows = [issue("RUN-1"), issue("RUN-2", { labels: [] })];
  const file = join(runDir, "events.jsonl");
  for (const bad of [snapshot(rows, { complete: false }), snapshot([...rows, issue("run-1")]),
    snapshot([...rows, issue("RUN-3", { blocked: null })])]) {
    const failed = cli(root, args, bad);
    assert.equal(failed.status, 2);
    assert.equal(failed.stdout, "");
    assert.equal(existsSync(file), false);
  }
  const genesis = cli(root, ["events", "append", "--run", "run-routes"], { phase: "run", type: "run-start" });
  assert.equal(genesis.status, 0, genesis.stderr);
  const good = cli(root, args, snapshot(rows));
  assert.equal(good.status, 0, good.stderr);
  const events = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const bases = events.filter(e => e.type === "decision-capture");
  assert.deepEqual(bases.map(e => [e.issue, e.data.kernel]), [
    ["RUN-1", "eligible"], ["RUN-1", "next"], ["RUN-2", "eligible"], ["RUN-2", "next"],
  ]);
  assert.ok(bases.every(e => e.data.correlation_id));
  assert.equal(new Set(bases.map(e => e.data.correlation_id)).size, 4);
  const planned = [...args, "--wave"];
  const bad = cli(root, planned, snapshot([...rows, issue("RUN-3", { status: "mystery" })]));
  assert.equal(bad.status, 2);
  assert.equal(readFileSync(file, "utf8").trim().split("\n").length, events.length);
  const reentry = cli(root, planned, snapshot(rows));
  assert.equal(reentry.status, 0, reentry.stderr);
  const added = readFileSync(file, "utf8").trim().split("\n").slice(events.length)
    .map(line => JSON.parse(line)).filter(e => e.type === "decision-capture");
  assert.deepEqual(added.map(e => [e.issue, e.data.kernel]), bases.map(e => [e.issue, e.data.kernel]));
  assert.equal(new Set([...bases, ...added].map(e => e.data.correlation_id)).size, 8);
});

test("prep plan retains waits through specced issues and admits independent roots together", t => {
  const blocked = (id, blockers, facts = {}) => issue(id, { blocked: true, open_blockers: blockers, ...facts });
  const result = cli(fixture(t), [...args, "--plan"], snapshot([
    blocked("C", ["bridge"]), blocked("bridge", ["a"], { status: "todo", spec: "high" }),
    issue("A"), issue("B"), blocked("D", ["outside"]),
  ]));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    prep: ["C", "A", "B"], wait_for: { C: ["A"], A: [], B: [] },
  });
});

test("stack mode preps a labelled dependent on an open PR from outside this run", t => {
  const root=fixture(t);
  appendFileSync(join(root,".faffrc.yaml"),"graft:\n  dependency_wait: stack\n");
  const parent=seedDependency(root);
  const input=snapshot([issue("RUN-1",{blocked:true,open_blockers:["OLD-1"]})],{dependency_prs:[parent]});
  const out=cli(root,[...args,"--plan"],input);
  assert.equal(out.status,0,out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).prep,["RUN-1"]);
  assert.deepEqual(JSON.parse(out.stdout).stack_parents,{"RUN-1":[parent]});
  const listed = snapshot([issue("RUN-1", { blocked: undefined, open_blockers: ["OLD-1"] })], { dependency_prs: [parent] });
  assert.equal(cli(root, [...args, "--plan"], listed).stdout, out.stdout);
  const closed=cli(root,[...args,"--plan"],{...input,dependency_prs:[{...parent,state:"CLOSED"}]});
  assert.deepEqual(JSON.parse(closed.stdout).prep,[]);
  writeFileSync(join(root,".faffrc.yaml"),"graft:\n  dependency_wait: off\ntracking:\n  control_labels:\n    automate: green-light\n");
  assert.deepEqual(JSON.parse(cli(root,[...args,"--plan"],input).stdout).prep,[]);
});

test("stack planning does not admit drafts, ineligible dependents or unresolved sibling blockers", t => {
  const root=fixture(t);
  appendFileSync(join(root,".faffrc.yaml"),"graft:\n  dependency_wait: stack\n");
  const parent=seedDependency(root);
  for (const [row,parents] of [
    [issue("RUN-1",{blocked:true,open_blockers:["OLD-1"]}),[{...parent,draft:true}]],
    [issue("RUN-1",{blocked:true,open_blockers:["OLD-1"],labels:[]}),[parent]],
    [issue("RUN-1",{blocked:true,open_blockers:["OLD-1","OLD-2"]}),[parent]],
  ]) {
    const out=cli(root,[...args,"--plan"],snapshot([row],{dependency_prs:parents}));
    assert.equal(out.status,0,out.stderr);
    assert.deepEqual(JSON.parse(out.stdout).prep,[]);
  }
  for (const invalid of [{...parent,head_sha:"main"},{...parent,branch:"--help"},{...parent,pr:0}]) {
    assert.equal(cli(root,[...args,"--plan"],snapshot([],{dependency_prs:[invalid]})).status,2);
  }
});

function seedDependency(root) {
  for (const args of [["init", "-q"], ["remote", "add", "origin", root], ["config", "user.name", "Test"], ["config", "user.email", "test@example.invalid"],
    ["-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "parent"]]) {
    const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  const sha = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  return { issue: "OLD-1", state: "OPEN", draft: false, pr: 77, branch: "feature/OLD-1", head_sha: sha };
}

test("stack prep refuses unrelated external parent tips and missing local commits", t => {
  const root=fixture(t);
  appendFileSync(join(root,".faffrc.yaml"),"graft:\n  dependency_wait: stack\n");
  const parent=seedDependency(root);
  const git = (...args) => {
    const r=spawnSync("git",["-c","commit.gpgsign=false","-C",root,...args],{encoding:"utf8"});
    assert.equal(r.status,0,r.stderr); return r.stdout.trim();
  };
  git("checkout","-qb","left"); git("commit","--allow-empty","-qm","left");
  const left={...parent,head_sha:git("rev-parse","HEAD")};
  git("checkout","-qb","right",parent.head_sha); git("commit","--allow-empty","-qm","right");
  const right={...parent,issue:"OLD-2",pr:78,branch:"right",head_sha:git("rev-parse","HEAD")};
  const row=issue("RUN-1",{blocked:true,open_blockers:["OLD-1","OLD-2"]});
  assert.deepEqual(JSON.parse(cli(root,[...args,"--plan"],snapshot([row],{dependency_prs:[left,right]})).stdout).prep,[]);
  assert.deepEqual(waveResult(root, [row], [left, right]).held.blocked, ["RUN-1"]);
  assert.deepEqual(waveResult(root, [row], [parent, right]).stack_on, { "RUN-1": "OLD-2" });
  const missing={...left,head_sha:"a".repeat(40)};
  assert.deepEqual(JSON.parse(cli(root,[...args,"--plan"],snapshot([issue("RUN-1",{blocked:true,open_blockers:["OLD-1"]})],{dependency_prs:[missing]})).stdout).prep,[]);
});

test("an observed in-review parent supplies its open PR base without being prepped again", t => {
  const root=fixture(t);
  appendFileSync(join(root,".faffrc.yaml"),"graft:\n  dependency_wait: stack\n");
  const parent=seedDependency(root);
  const child=issue("RUN-1",{status:"todo",blocked:true,open_blockers:[parent.issue]});
  const reviewed=issue(parent.issue,{status:"in-review",spec:"high",labels:[]});
  const output=cli(root,[...args,"--plan"],snapshot([child,reviewed],{dependency_prs:[parent]}));
  assert.equal(output.status,0,output.stderr);
  assert.deepEqual(JSON.parse(output.stdout),{prep:["RUN-1"],wait_for:{"RUN-1":[]},
    stack_parents:{"RUN-1":[parent]},stack_bases:{"RUN-1":parent}});
  for (const observed of [
    {...reviewed,labels:["manual-hold"]}, {...reviewed,status:"cancelled"}, {...reviewed,status:"done"},
    {...reviewed,status:"duplicate"}, {...reviewed,status:"todo"}, {...reviewed,status:"backlog"},
  ]) {
    const denied=cli(root,[...args,"--plan"],snapshot([child,observed],{dependency_prs:[parent]}));
    assert.equal(denied.status,0,denied.stderr);
    assert.deepEqual(JSON.parse(denied.stdout).prep,[]);
  }
  const invalid=cli(root,[...args,"--plan"],snapshot([child,{...reviewed,status:"unknown"}],{dependency_prs:[parent]}));
  assert.equal(invalid.status,2); assert.equal(invalid.stdout,"");
});

const wave = ["next", "routes", "--wave"];
function waveResult(root, rows, parents = []) {
  const out = cli(root, wave, snapshot(rows, { dependency_prs: parents }));
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test("wave re-entry routes through a pinned open PR only when every direct parent qualifies", t => {
  const root = fixture(t);
  appendFileSync(join(root, ".faffrc.yaml"), "graft:\n  dependency_wait: stack\n");
  const parent = seedDependency(root);
  const blocked = { blocked: true, open_blockers: [parent.issue] };
  const rows = [
    issue("EX-1", blocked), issue("EX-2", { ...blocked, status: "todo", spec: "high" }),
    issue("EX-3", { ...blocked, labels: [] }), issue("EX-4", { ...blocked, labels: ["green-light", "manual-hold"] }),
    issue("EX-5", { ...blocked, open_blockers: [parent.issue, "OLD-2"] }),
    issue("EX-6", { ...blocked, spec: "medium" }), issue("EX-7", { blocked: true }),
    issue("EX-8", { ...blocked, status: "done" }), issue("EX-9"),
    issue("EX-10", { status: "todo", spec: "high" }),
    issue("EX-11", { ...blocked, status: "todo", spec: "high", awaiting_spec_review: true }),
  ];
  const result = waveResult(root, rows, [parent]);
  assert.deepEqual(result, {
    prep: ["EX-1", "EX-9", "EX-11"], graft: ["EX-2", "EX-10"],
    held: { "skip-ineligible": ["EX-3"], "needs-human": ["EX-4", "EX-6"],
      blocked: ["EX-5", "EX-7"], done: ["EX-8"] },
    stack_on: { "EX-1": parent.issue, "EX-2": parent.issue, "EX-11": parent.issue },
  });
  const ordinary = cli(root, ["next", "routes"], snapshot(rows.slice(0, 2), { dependency_prs: [parent] }));
  assert.deepEqual(JSON.parse(ordinary.stdout), { routes: [{ id: "EX-1", next: "prep" }, { id: "EX-2", next: "blocked" }] });
  for (const change of [{ draft: true }, { state: "CLOSED" }, { state: "MERGED" }, { head_sha: "f".repeat(40) }]) {
    assert.deepEqual(waveResult(root, rows.slice(0, 2), [{ ...parent, ...change }]),
      { prep: [], graft: [], held: { blocked: ["EX-1", "EX-2"] } });
  }
  assert.deepEqual(waveResult(root, [issue("EX-1"), issue("EX-2", { blocked: true, open_blockers: ["EX-1"] })]),
    { prep: ["EX-1"], graft: [], held: { blocked: ["EX-2"] } });
});

test("wave re-entry never overrides stack off or an observed parent and fails closed on unknown facts", t => {
  const root = fixture(t);
  const parent = seedDependency(root);
  const child = issue("EX-1", { blocked: true, open_blockers: [parent.issue] });
  assert.deepEqual(waveResult(root, [child], [parent]), { prep: [], graft: [], held: { blocked: ["EX-1"] } });
  appendFileSync(join(root, ".faffrc.yaml"), "graft:\n  dependency_wait: stack\n");
  const live = issue(parent.issue, { status: "in-review", spec: "high", labels: [] });
  assert.deepEqual(waveResult(root, [child, live], [parent]).prep, ["EX-1"]);
  for (const update of [{ labels: ["manual-hold"] }, { status: "cancelled" }, { status: "todo" }]) {
    assert.deepEqual(waveResult(root, [child, { ...live, ...update }], [parent]).held.blocked, ["EX-1"]);
  }
  for (const input of [snapshot([child, { ...live, status: "unknown" }]), snapshot([child], { complete: false }),
    snapshot([child], { dependency_prs: [parent, parent] })]) {
    const out = cli(root, wave, input);
    assert.equal(out.status, 2);
    assert.equal(out.stdout, "");
  }
  for (const cmd of [[...args, "--wave"], [...wave, "--plan"]]) {
    assert.equal(cli(root, cmd, snapshot([])).status, 2);
  }
});
