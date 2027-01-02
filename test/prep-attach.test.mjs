// FAFF-1406: `faff prep attach`. Runs the real CLI against mkdtempSync fixture repos: stage writes the
// attach-state marker before it can fail, stamps and tiers the spec, folds the readiness block, and either
// hands back a body to post or (git-only) closes the marker; confirm closes it only while the staged file
// still hashes to the staged digest; park records the disposition. The integration smoke ends in
// `faff spec commit` reporting `source_check: "match"` on the posted bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const CLI = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const fs = require("fs");
const prepAttach = require("../plugin/skills/faff/bin/lib/prep-attach.js");

const TOKENS = ["ready-to-post", "attached", "invalid", "needs-judgement", "parked", "errored"];
const sha = (b) => createHash("sha256").update(b).digest("hex");
const READY = "```faff-contract:spec-readiness\n{ \"confidence\": \"high\", \"decisions\": [ { \"marker\": \"chosen\" } ] }\n```";

function spec({ h1 = true, block = READY, confidence = "confidence: high", body = [] } = {}) {
  return [
    ...(h1 ? ["# EX: a fixture spec", ""] : []),
    "Preamble line.", "", "## Decisions", "", "**Chosen:** one thing.", "", ...body,
    "## Scenarios", "", "```", "Given a visible scenario", "When it runs", "Then it passes", "```", "",
    "```holdout", "Given a withheld scenario", "When it runs", "Then it passes", "```", "",
    "## 7. DONE", "", "- [ ] first item must hold", "",
    ...(confidence ? [confidence, ""] : []),
    ...(block ? [block, ""] : []),
  ].join("\n");
}

function fixture({ tracker = "linear", producer = "faffter-dark-nlspec", text = spec(), git = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-prep-attach-"));
  mkdirSync(join(root, ".faff"));
  writeFileSync(join(root, ".faff", "config.yaml"), `tracking:\n  tracker: ${tracker}\nslots:\n  spec: ${producer}\n`);
  if (git) {
    execFileSync("git", ["-C", root, "init", "-q"]);
    execFileSync("git", ["-C", root, "config", "user.email", "t@example.com"]);
    execFileSync("git", ["-C", root, "config", "user.name", "T"]);
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "a.txt"), "hi\n");
    writeFileSync(join(root, ".faff", ".gitignore"), "*\n!.gitignore\n");
    execFileSync("git", ["-C", root, "add", "-A"]);
    execFileSync("git", ["-C", root, "commit", "-qm", "init"]);
  }
  const specFile = join(root, "s.md");
  writeFileSync(specFile, text);
  return { root, specFile, marker: (issue = "EX-1") => join(root, ".faff", "prep", `${issue}.json`) };
}

function cli(root, args, env = {}) {
  const r = spawnSync("node", [CLI, ...args], { cwd: root, encoding: "utf8", env: { ...process.env, FAFF_SESSION_ID: "", FAFF_RUN_DIR: "", ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) };
}
const stage = (f, extra = [], issue = "EX-1") => cli(f.root, ["prep", "attach", "--issue", issue, "--spec", f.specFile, "--mode", "interactive", "--root", f.root, "--json", ...extra]);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const prepcheckState = (f, issue = "EX-1") => JSON.parse(cli(f.root, ["prepcheck", "--issue", issue, "--json"]).stdout).state;

test("stage: ready-to-post, marker open with spec_sha256 and body_path, stamp and one tier line", () => {
  const f = fixture();
  const r = stage(f);
  assert.equal(r.status, 0, r.stderr);
  const out = r.json();
  assert.equal(out.token, "ready-to-post");
  assert.ok(TOKENS.includes(out.token));
  const bytes = readFileSync(f.specFile);
  const m = readJson(f.marker());
  assert.equal(m.attached, false);
  assert.equal(m.spec_produced, true);
  assert.equal(m.mode, "tracker");
  assert.equal(m.spec_sha256, sha(bytes));
  assert.equal(out.spec_sha256, sha(bytes));
  assert.equal(m.body_path, f.specFile);
  assert.equal(out.body_path, f.specFile);
  for (const k of ["owner", "harness", "model", "faff_version", "ts"]) assert.ok(m[k] !== undefined, k);
  assert.equal(typeof m.owner.pid, "number");
  assert.equal(m.owner.session_id, undefined);
  const lines = bytes.toString().split("\n");
  assert.match(lines[2], /^> Spec: faffter-dark-nlspec · \d{4}-\d{2}-\d{2} · interactive · [^ ]+\/[^ ]+ · faff [^ ]+ · confidence: high\. Full spec on Linear EX-1\.$/);
  assert.equal(lines.filter((l) => l.startsWith("build-tier:")).length, 1);
  assert.equal(prepcheckState(f), "open");
});

test("standalone prep attachment has no run ownership or prep-start boundary to charge a shared session", () => {
  const f = fixture();
  const env = { CLAUDE_CODE_SESSION_ID: "some-shared-conversation" };
  const args = ["prep", "attach", "--issue", "EX-1", "--root", f.root, "--json"];
  const staged = cli(f.root, [...args, "--spec", f.specFile, "--mode", "interactive"], env);
  assert.equal(staged.status, 0, staged.stderr);
  const confirmed = cli(f.root, [...args, "--confirm", "--comment-id", "comment-1"], env);
  assert.equal(confirmed.status, 0, confirmed.stderr);
  const marker = readJson(f.marker());
  assert.equal(marker.attached, true);
  assert.equal(marker.owner.run_dir, undefined);
  assert.equal(marker.started_at, undefined);
  assert.equal(existsSync(join(f.root, ".faff", "runs")), false);
});

test("standalone prep keeps only session activity between first stage and disposition", () => {
  const f = fixture();
  const env = {CLAUDE_CODE_SESSION_ID: "sid", CLAUDE_CONFIG_DIR: join(f.root, "claude")};
  const args = ["prep", "attach", "--issue", "EX-1", "--root", f.root, "--json"];
  const run = (extra, e = env) => cli(f.root, [...args, ...extra], e);
  const stageArgs = ["--spec", f.specFile, "--mode", "interactive"];
  assert.equal(run(stageArgs).json().token, "ready-to-post");
  const w = readJson(f.marker()).request_window;
  assert.equal(run(stageArgs).json().token, "ready-to-post");
  assert.deepEqual(readJson(f.marker()).request_window, w);
  const base = require("../plugin/skills/faff/bin/lib/budget.js").transcriptBaseDir(f.root, env);
  mkdirSync(base, {recursive:true});
  const response = (id, timestamp) => JSON.stringify({type:"assistant",sessionId:"sid",timestamp,message:{
    role:"assistant",id:"msg_"+id,model:"claude-opus",content:[{type:"text",text:"secret prose"}],
    usage:{input_tokens:42,output_tokens:10,cache_read_input_tokens:1,cache_creation_input_tokens:0}}});
  writeFileSync(join(base,"sid.jsonl"), [
    response("old",new Date(Date.parse(w.since)-1).toISOString()),
    response("during",new Date().toISOString()),
    response("after","2099-01-01T00:00:00Z")].join("\n"));
  assert.equal(run(["--confirm","--comment-id","1"]).json().token, "attached");
  const dir = join(f.root,".faff","prep","requests",w.id);
  const query = (...flags) => cli(f.root, ["economics","--by","requests","--run-dir",dir,...flags],env);
  assert.equal(query().json().requests, 1);
  assert.equal(query().json().records, undefined);
  assert.equal(query("--details").json().records.length, 1);
  assert.doesNotMatch(query("--details").stdout,/secret prose|msg_during/);
  const original = query().stdout;
  assert.equal(run(["--confirm","--comment-id","1"]).json().token,"attached");
  assert.equal(query().stdout, original);
  assert.equal(run(stageArgs).json().token,"ready-to-post");
  const next = readJson(f.marker()).request_window;
  assert.notEqual(next.id,w.id);
  assert.equal(run(["--park"], {...env, CLAUDE_CODE_SESSION_ID:"other"}).json().token,"parked");
  const other = readJson(join(dirname(dir), next.id,"prep-request-metrics.json"));
  assert.equal(other.requests,null);
  assert.equal(other.disposition,"parked");
  assert.equal(run(stageArgs,{...env,FAFF_RUN_DIR:"/managed"}).json().token,"ready-to-post");
  assert.equal(readJson(f.marker()).request_window,undefined);
});

function reviewedBlock(confidence, selfReview) {
  return ["```faff-contract:spec-readiness", JSON.stringify({ confidence, decisions: [{ marker: "chosen" }], self_review: selfReview }), "```"].join("\n");
}

test("readiness contract caps only high at one blocker or three majors", () => {
  const { computeSpecReadiness } = require("../plugin/skills/faff/bin/lib/contract-defs-review.js");
  for (const proposed of ["low", "medium", "high"]) {
    for (const [findings, cap] of [
      [[], false], [["minor", "minor", "minor"], false], [["major", "minor", "major"], false],
      [["major", "major", "major"], true], [["blocker"], true], [["minor", "blocker", "major"], true],
    ]) {
      const actual = computeSpecReadiness({ confidence: proposed, decisions: [], self_review: findings });
      assert.equal(actual.failLoud, null);
      assert.equal(actual.contractData.confidence, proposed === "high" && cap ? "medium" : proposed);
    }
  }
  for (const bad of [null, "major", {}, 0, ["Major"], [null], [{ severity: "major" }]]) {
    assert.ok(computeSpecReadiness({ confidence: "high", decisions: [], self_review: bad }).failLoud);
  }
});

test("the gateway readiness example stages verbatim for both bundled spec producers", () => {
  const kernel = readFileSync(join(REPO, "plugin/skills/faff/references/kernel.md"), "utf8");
  const section = kernel.split(/^### Spec readiness \(fixed\)/m)[1].split(/^### /m)[0];
  const examples = [...section.matchAll(/^```faff-contract:spec-readiness\n[\s\S]*?^```$/gm)];
  assert.equal(examples.length, 1);
  const block = examples[0][0];
  for (const producer of ["faffter-noon-spec", "faffter-dark-nlspec"]) {
    const f = fixture({ producer, text: spec({ block }) });
    const out = stage(f, ["--fresh", "--git-only"]).json();
    assert.deepEqual([out.token, out.confidence], ["attached", "high"]);
    assert.ok(readFileSync(f.specFile, "utf8").includes(block));
  }
});

test("a label above a generic JSON fence cannot supply fresh review evidence", () => {
  const block = reviewedBlock("high", []).replace("```faff-contract:spec-readiness", "faff-contract:spec-readiness\n```json");
  const f = fixture({ text: spec({ block }) });
  const out = stage(f, ["--fresh", "--git-only"]).json();
  assert.equal(out.token, "errored");
  assert.match(out.reason, /requires self_review/);
  assert.ok(!existsSync(join(f.root, ".faff", "specs", "EX-1.md")));
});

test("both bundled producers stage the same capped rating in every retained copy", () => {
  for (const producer of ["faffter-noon-spec", "faffter-dark-nlspec"]) {
    const block = reviewedBlock("high", ["major", "minor", "major", "major"]);
    const example = ["````markdown", "confidence: high", block, "````"].join("\n");
    const f = fixture({ producer, text: spec({ block, body: [example] }) });
    const out = stage(f, ["--fresh", "--git-only"]).json();
    assert.deepEqual([out.token, out.confidence], ["attached", "medium"]);
    const staged = readFileSync(f.specFile, "utf8");
    assert.ok(staged.includes(example));
    assert.match(staged, /· confidence: medium\./);
    assert.equal(prepAttach.stampConfidence(staged), "medium");
    const ready = JSON.parse(prepAttach.readinessBlocks(staged)[0]);
    assert.deepEqual([ready.confidence, ready.self_review], ["medium", ["major", "minor", "major", "major"]]);
    assert.equal(readFileSync(join(f.root, ".faff", "specs", "EX-1.md"), "utf8"), staged);
    assert.equal(stage(f, ["--fresh", "--git-only"]).json().spec_sha256, out.spec_sha256);
  }
});

test("CRLF examples cannot supply or override a fresh readiness block", t => {
  const block = reviewedBlock("high", ["major", "major", "major"]);
  const example = ["~~~~markdown", "confidence: low", "build-tier: example", block, "~~~~"].join("\n");
  for (const live of [true, false]) {
    const text = spec({ block: live ? block : null, body: [example] }).replaceAll("\n", "\r\n");
    const f = fixture({ text });
    t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
    const out = stage(f, ["--fresh"]).json();
    if (!live) {
      assert.equal(out.token, "errored");
      assert.match(out.reason, /requires self_review/);
      assert.equal(readFileSync(f.specFile, "utf8"), text);
      continue;
    }
    assert.deepEqual([out.token, out.confidence], ["ready-to-post", "medium"]);
    const staged = readFileSync(f.specFile, "utf8");
    assert.ok(staged.includes(example.replaceAll("\n", "\r\n")));
    assert.equal(prepAttach.readinessBlocks(staged).length, 1);
    assert.equal(sha(staged), out.spec_sha256);
    assert.equal(stage(f, ["--fresh"]).json().spec_sha256, out.spec_sha256);
  }
});

test("mixed endings keep an example fenced until its matching delimiter", () => {
  const lines = ["````markdown\r", "```", "confidence: low\r", "~~~~\r", "```` \r", "confidence: high"];
  assert.deepEqual(prepAttach.fenceMask(lines), [true, true, true, true, true, false]);
});

test("fresh bundled review requires evidence, while older, narrowed and custom specs retain their rating", () => {
  for (const producer of ["faffter-noon-spec", "faffter-dark-nlspec"]) {
    const f = fixture({ producer });
    const r = stage(f, ["--fresh"]);
    assert.equal(r.status, 2);
    assert.match(r.json().reason, /requires self_review/);
    assert.equal(existsSync(join(f.root, ".faff", "specs", "EX-1.md")), false);
    assert.equal(readJson(f.marker()).attached, false);
    assert.equal(stage(f).json().confidence, "high");
  }
  const custom = fixture({ producer: "custom:spec" });
  const out = stage(custom, ["--fresh"]).json();
  assert.deepEqual([out.token, out.confidence], ["ready-to-post", "high"]);
  const low = fixture({ text: spec({ confidence: "confidence: low", block: reviewedBlock("low", ["blocker"]) }) });
  assert.equal(stage(low, ["--fresh"]).json().confidence, "low");
});

test("missing, malformed, conflicting or overridden evidence cannot stage a fresh high rating", () => {
  for (const text of [
    spec({ block: null }), spec({ block: reviewedBlock("high", null) }),
    spec({ confidence: "confidence: low", block: reviewedBlock("high", []) }),
    spec({ body: ["confidence: low"], block: reviewedBlock("high", []) }),
  ]) {
    const f = fixture({ text });
    assert.equal(stage(f, ["--fresh"]).status, 2);
    assert.equal(readJson(f.marker()).attached, false);
  }
  const f = fixture({ text: spec({ block: reviewedBlock("high", ["blocker"]) }) });
  const file = join(f.root, "override.json");
  writeFileSync(file, JSON.stringify({ confidence: "high", decisions: [] }));
  assert.equal(stage(f, ["--fresh", "--extraction", file]).status, 2);
  assert.equal(readJson(f.marker()).attached, false);
});

test("stage: owner carries FAFF_SESSION_ID and FAFF_RUN_DIR when set", () => {
  const f = fixture();
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--spec", f.specFile, "--mode", "autonomous", "--root", f.root, "--json"], { FAFF_SESSION_ID: "sess", FAFF_RUN_DIR: "/rd" });
  assert.equal(r.status, 0, r.stderr);
  const m = readJson(f.marker());
  assert.equal(m.owner.session_id, "sess");
  assert.equal(m.owner.run_dir, "/rd");
  assert.match(readFileSync(f.specFile, "utf8"), /· autonomous ·/);
});

test("stage then confirm: attached with comment_id and attached_at; prepcheck reads attached", () => {
  const f = fixture();
  stage(f);
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c-123", "--root", f.root, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json().token, "attached");
  const m = readJson(f.marker());
  assert.equal(m.attached, true);
  assert.equal(m.comment_id, "c-123");
  assert.ok(m.attached_at);
  assert.ok(m.spec_sha256 && m.faff_version && m.harness && m.model && m.owner);
  assert.equal(prepcheckState(f), "attached");
});

test("stage twice: still one stamp and one build-tier line, marker reopened", () => {
  const f = fixture();
  stage(f);
  cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c1", "--root", f.root, "--json"]);
  const r = stage(f);
  assert.equal(r.json().token, "ready-to-post");
  const text = readFileSync(f.specFile, "utf8");
  assert.equal(text.split("\n").filter((l) => l.startsWith("> Spec:")).length, 1);
  assert.equal(text.split("\n").filter((l) => l.startsWith("build-tier:")).length, 1);
  assert.equal(readJson(f.marker()).attached, false);
});

test("stage: a fenced > Spec: example is never touched", () => {
  const f = fixture({ text: spec({ body: ["```", "> Spec: example only", "build-tier: complex", "```", ""] }) });
  stage(f);
  const text = readFileSync(f.specFile, "utf8");
  assert.ok(text.includes("```\n> Spec: example only\nbuild-tier: complex\n```"));
  assert.equal(text.split("\n").filter((l) => l.startsWith("> Spec: faffter")).length, 1);
});

test("stage: build-tier equals faff tier on the written file, across the spec_lines boundary", () => {
  // The fixture scores just under the complex cut near 320 lines; stage adds three lines (stamp, its
  // blank line, build-tier), so one of these sizes tiers differently before and after stage.
  const base = spec().split("\n").length;
  let crossed = false;
  for (let n = 316 - base; n <= 322 - base; n++) {
    const filler = Array.from({ length: n }, (_, i) => `filler ${i}`);
    const f = fixture({ text: spec({ body: [...filler, ""] }) });
    const before = cli(f.root, ["tier", f.specFile]).stdout.trim();
    const out = stage(f).json();
    const printed = cli(f.root, ["tier", f.specFile]).stdout.trim();
    assert.equal(out.build_tier, printed, `n=${n}`);
    assert.ok(readFileSync(f.specFile, "utf8").includes(`build-tier: ${printed}`));
    if (before !== printed) crossed = true;
  }
  assert.ok(crossed, "the range must include a size whose tier changes across stage");
});

test("stage: --gate-history feeds the tier exactly as faff tier --gate-history does", () => {
  const f = fixture();
  const out = stage(f, ["--gate-history", "3"]).json();
  assert.equal(out.build_tier, cli(f.root, ["tier", f.specFile, "--gate-history", "3"]).stdout.trim());
});

test("stage: no H1 is invalid no-h1 and still leaves an open marker", () => {
  const f = fixture({ text: spec({ h1: false }) });
  const r = stage(f);
  assert.equal(r.status, 0);
  assert.deepEqual([r.json().token, r.json().reason], ["invalid", "no-h1"]);
  assert.equal(readJson(f.marker()).attached, false);
  assert.equal(prepcheckState(f), "open");
});

test("stage: an unreadable spec is errored and writes no marker", () => {
  const f = fixture();
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--spec", join(f.root, "nope.md"), "--mode", "interactive", "--root", f.root, "--json"]);
  assert.equal(r.status, 2);
  assert.equal(r.json().token, "errored");
  assert.equal(existsSync(f.marker()), false);
});

test("stage: no readiness block is needs-judgement no-readiness-block; --extraction re-enters", () => {
  const f = fixture({ text: spec({ block: null }) });
  const r = stage(f);
  assert.equal(r.status, 0);
  assert.deepEqual([r.json().token, r.json().reason], ["needs-judgement", "no-readiness-block"]);
  assert.equal(readJson(f.marker()).attached, false);
  const ex = join(f.root, "ex.json");
  writeFileSync(ex, JSON.stringify({ confidence: "high", decisions: [{ marker: "chosen" }] }));
  assert.equal(stage(f, ["--extraction", ex]).json().token, "ready-to-post");
  writeFileSync(ex, JSON.stringify({ confidence: "high", decisions: [{ marker: "chosen" }], provenance_present: false }));
  assert.equal(stage(f, ["--extraction", ex]).json().token, "ready-to-post", "provenance_present is computed by the command, never taken from the extraction");
});

test("stage: readiness violations are invalid; two blocks or an unparseable block are errored", () => {
  let f = fixture({ text: spec({ block: "```faff-contract:spec-readiness\n{ \"confidence\": \"high\", \"decisions\": [ { \"marker\": \"none\" } ] }\n```" }) });
  let out = stage(f).json();
  assert.equal(out.token, "invalid");
  assert.ok(out.violations.some((v) => v.includes("no canonical marker")));
  f = fixture({ text: spec({ block: `${READY}\n\n${READY}` }) });
  let r = stage(f);
  assert.equal(r.status, 2);
  assert.equal(r.json().token, "errored");
  const ex = join(f.root, "ex.json");
  writeFileSync(ex, JSON.stringify({ confidence: "high", decisions: [{ marker: "chosen" }] }));
  r = stage(f, ["--extraction", ex]);
  assert.deepEqual([r.status, r.json().reason], [2, "multiple-readiness-blocks"], "--extraction never hides a second block");
  f = fixture({ text: spec({ block: "```faff-contract:spec-readiness\n{ nope\n```" }) });
  r = stage(f);
  assert.equal(r.status, 2);
  assert.equal(r.json().token, "errored");
});

test("stage: a missing or non-closed-set confidence line stamps unknown and is invalid", () => {
  for (const confidence of [null, "confidence: high · forged tail"]) {
    const f = fixture({ text: spec({ confidence }) });
    const out = stage(f).json();
    assert.equal(out.token, "invalid");
    assert.equal(out.confidence, "unknown");
    assert.match(readFileSync(f.specFile, "utf8"), /· confidence: unknown\. Full spec on/);
    assert.ok(!readFileSync(f.specFile, "utf8").split("\n").find((l) => l.startsWith("> Spec:")).includes("forged"));
  }
});

test("confirm: errored with no staged marker; exit 2 without --comment-id", () => {
  const f = fixture();
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c1", "--root", f.root, "--json"]);
  assert.equal(r.status, 2);
  assert.deepEqual([r.json().token, r.json().reason], ["errored", "no-staged-spec"]);
  assert.equal(existsSync(f.marker()), false);
  assert.equal(cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--root", f.root]).status, 2);
});

test("confirm: an edit after stage is errored spec-changed-since-stage and leaves the marker open", () => {
  const f = fixture();
  stage(f);
  writeFileSync(f.specFile, readFileSync(f.specFile, "utf8") + "\nedited\n");
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c1", "--root", f.root, "--json"]);
  assert.equal(r.status, 2);
  assert.deepEqual([r.json().token, r.json().reason], ["errored", "spec-changed-since-stage"]);
  assert.equal(readJson(f.marker()).attached, false);
});

test("park: sets disposition parked, keeps a park sub-object, prepcheck reads parked", () => {
  const f = fixture();
  stage(f);
  const m = readJson(f.marker());
  m.park = { reconsider: "human", cause_class: "low-confidence" };
  writeFileSync(f.marker(), JSON.stringify(m));
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--park", "--root", f.root, "--json"]);
  assert.equal(r.status, 0);
  assert.equal(r.json().token, "parked");
  const after = readJson(f.marker());
  assert.equal(after.disposition, "parked");
  assert.deepEqual(after.park, { reconsider: "human", cause_class: "low-confidence" });
  assert.equal(prepcheckState(f), "parked");
});

test("park: no marker is errored no-staged-spec and writes no marker", () => {
  const f = fixture();
  const r = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--park", "--root", f.root, "--json"]);
  assert.equal(r.status, 2);
  assert.deepEqual([r.json().token, r.json().reason], ["errored", "no-staged-spec"]);
  assert.equal(existsSync(f.marker()), false);
});

test("git-only: stage writes the store with the stamped bytes, no tracker tail, and closes the marker", () => {
  const f = fixture();
  const r = stage(f, ["--git-only"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json().token, "attached");
  const store = readFileSync(join(f.root, ".faff", "specs", "EX-1.md"));
  assert.ok(store.equals(readFileSync(f.specFile)));
  const stampLine = store.toString().split("\n")[2];
  assert.ok(stampLine.startsWith("> Spec: ") && stampLine.endsWith("confidence: high."));
  const m = readJson(f.marker());
  assert.equal(m.attached, true);
  assert.equal(m.mode, "git-only");
  assert.ok(m.attached_at);
});

test("git-only: a parked marker is needs-judgement git-only-marker-parked and left byte-identical", () => {
  const f = fixture();
  mkdirSync(join(f.root, ".faff", "prep"), { recursive: true });
  const before = JSON.stringify({ issue: "EX-1", spec_produced: true, attached: false, disposition: "parked", park: { reconsider: "machine" } });
  writeFileSync(f.marker(), before);
  const r = stage(f, ["--git-only"]);
  assert.equal(r.status, 0);
  assert.deepEqual([r.json().token, r.json().reason], ["needs-judgement", "git-only-marker-parked"]);
  assert.equal(readFileSync(f.marker(), "utf8"), before);
  assert.equal(existsSync(join(f.root, ".faff", "specs", "EX-1.md")), false);
});

test("tracker mode: a parked marker is replaced, since the label is the park record there", () => {
  const f = fixture();
  mkdirSync(join(f.root, ".faff", "prep"), { recursive: true });
  writeFileSync(f.marker(), JSON.stringify({ issue: "EX-1", spec_produced: true, attached: false, disposition: "parked" }));
  assert.equal(stage(f).json().token, "ready-to-post");
  assert.equal(readJson(f.marker()).disposition, undefined);
});

test("usage: unknown flag, missing value, two modes, mode-only flags, bad --issue all exit 2 and write nothing", () => {
  const f = fixture();
  const cases = [
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "interactive", "--bogus"],
    ["--issue", "EX-1", "--spec", f.specFile],
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "sometimes"],
    ["--spec", f.specFile, "--mode", "interactive"],
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "interactive", "--park"],
    ["--issue", "EX-1", "--confirm", "--comment-id", "c", "--park"],
    ["--issue", "EX-1", "--park", "--mode", "interactive"],
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "interactive", "--comment-id", "c"],
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "interactive", "--gate-history", "-1"],
    ["--issue", "EX-1", "--spec", f.specFile, "--mode", "interactive", "--gate-history", "1.5"],
    ["--issue", "../x", "--spec", f.specFile, "--mode", "interactive"],
    ["--issue", "EX-1/..", "--spec", f.specFile, "--mode", "interactive"],
    ["--issue", "EX-1"],
  ];
  for (const c of cases) {
    const r = cli(f.root, ["prep", "attach", ...c, "--root", f.root]);
    assert.equal(r.status, 2, c.join(" "));
  }
  assert.equal(cli(f.root, ["prep", "stage"]).status, 2);
  assert.equal(existsSync(join(f.root, ".faff", "prep")), false);
  assert.equal(readFileSync(f.specFile, "utf8"), spec());
});

test("marker writes go through a temp file renamed into the marker's directory", () => {
  const f = fixture();
  const renames = [];
  const orig = fs.renameSync;
  fs.renameSync = (a, b) => { renames.push([a, b]); return orig(a, b); };
  try {
    const deps = prepAttach.defaultDeps(f.root);
    const res = prepAttach.stage({ issue: "EX-1", specPath: f.specFile, mode: "interactive", gitOnly: false, gateHistory: null, extractionPath: null, root: f.root }, deps);
    assert.equal(res.token, "ready-to-post");
    prepAttach.confirm({ issue: "EX-1", commentId: "c1", root: f.root }, deps);
    prepAttach.park({ issue: "EX-1", root: f.root }, deps);
  } finally { fs.renameSync = orig; }
  const markerWrites = renames.filter(([, b]) => b === f.marker());
  assert.ok(markerWrites.length >= 4, `expected stage (2), confirm and park renames, got ${markerWrites.length}`);
  for (const [a] of markerWrites) assert.equal(dirname(a), dirname(f.marker()));
  assert.deepEqual(readdirSync(dirname(f.marker())).filter((n) => n.endsWith(".tmp")), []);
});

test("smoke: stage, confirm, prepcheck, then faff spec commit records source_check match", () => {
  const f = fixture({ git: true, tracker: "linear" });
  assert.equal(stage(f).json().token, "ready-to-post");
  assert.equal(cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c1", "--root", f.root, "--json"]).json().token, "attached");
  assert.equal(prepcheckState(f), "attached");
  const captured = join(f.root, ".faff", "graft", "EX-1", "captured-spec.md");
  mkdirSync(dirname(captured), { recursive: true });
  writeFileSync(captured, readFileSync(f.specFile));
  const wt = join(dirname(f.root), `${f.root.split("/").pop()}-wt`);
  execFileSync("git", ["-C", f.root, "worktree", "add", "-q", wt, "-b", "feat"]);
  mkdirSync(join(wt, ".faff"), { recursive: true });
  writeFileSync(join(wt, ".faff", "config.yaml"), readFileSync(join(f.root, ".faff", "config.yaml")));
  const r = cli(f.root, ["spec", "commit", "--issue", "EX-1", "--title", "Fixture", "--spec", captured, "--worktree", wt, "--run-dir", join(f.root, "rd"), "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([r.json().token, r.json().source_check], ["committed", "match"]);
});

// --- FAFF-1443: the advisory admissibility result on every ready-to-post or attached spec ---

const BULLET = (n) => `- **Given** x, **when** y, **then** it exits ${n}.`;
const PLAIN = ["```", "Given a stageable spec", "When it is staged", "Then the verdict is admissible", "```"];
// A stageable spec: an H1, a confidence line, a readiness block and one concrete DONE item, so stage
// returns ready-to-post and R2a/R2b pass. `scenarios` is the Scenarios section body, or null for none.
function stageable({ scenarios = [BULLET(1), BULLET(1), BULLET(1)], done = ["- [ ] `faff x` exits 0"], confidence = "confidence: high" } = {}) {
  return [
    "# EX: a stageable spec", "", "## Decisions", "", "**Chosen:** one thing.", "",
    ...(scenarios ? ["## Scenarios", "", ...scenarios, ""] : []),
    "## 7. DONE", "", ...done, "",
    ...(confidence ? [confidence, ""] : []),
    READY, "",
  ].join("\n");
}
const admLines = (f) => readFileSync(f.specFile, "utf8").split("\n").filter((l) => l.startsWith("admissibility:"));
const KEYS = ["admissible", "reasons", "scenarios_prose"];
function assertShape(a) {
  assert.deepEqual(Object.keys(a).sort(), KEYS);
  assert.equal(typeof a.admissible, "boolean");
  assert.ok(Array.isArray(a.reasons) && a.reasons.every((r) => typeof r === "string"));
  assert.ok(Array.isArray(a.scenarios_prose) && a.scenarios_prose.every((r) => typeof r === "string"));
}

test("FAFF-1443 scenario 1: three bold bullets are refused, three prose ids, one refused line", () => {
  const f = fixture({ text: stageable() });
  const r = cli(f.root, ["prep", "attach", "--issue", "FAFF-9001", "--spec", f.specFile, "--mode", "interactive", "--root", f.root, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const out = r.json();
  assert.equal(out.token, "ready-to-post");
  assertShape(out.admissibility);
  assert.equal(out.admissibility.admissible, false);
  assert.ok(out.admissibility.reasons.includes("0 born-verifiable scenario(s) (need >=1)"));
  assert.deepEqual(out.admissibility.scenarios_prose, ["scenarios:1", "scenarios:2", "scenarios:3"]);
  assert.equal(out.admissibility_line, undefined, "the line value is a text-mode detail, never a JSON key");
  assert.deepEqual(admLines(f), ["admissibility: refused — R1.scenarios (0 of 3 units count); prose scenarios: scenarios:1, scenarios:2, scenarios:3"]);
});

test("FAFF-1443 scenario 2: one fenced plain Given/When/Then block is admissible", () => {
  const f = fixture({ text: stageable({ scenarios: PLAIN }) });
  const out = stage(f, [], "FAFF-9001").json();
  assert.equal(out.token, "ready-to-post");
  assert.deepEqual(out.admissibility, { admissible: true, reasons: [], scenarios_prose: [] });
  assert.deepEqual(admLines(f), ["admissibility: admissible"]);
});

test("FAFF-1443 scenario 3: a re-stage keeps exactly one line and the marker records the same object", () => {
  const f = fixture({ text: stageable() });
  stage(f, [], "FAFF-9001");
  const before = readFileSync(f.specFile, "utf8");
  const out = stage(f, [], "FAFF-9001").json();
  assert.equal(admLines(f).length, 1);
  assert.equal(readFileSync(f.specFile, "utf8"), before, "an unchanged spec re-stages to the same bytes");
  assert.deepEqual(readJson(f.marker("FAFF-9001")).admissibility, out.admissibility);
});

test("FAFF-1443 scenario 4: a plain block plus a bold bullet is admissible and names the prose unit", () => {
  const f = fixture({ text: stageable({ scenarios: [...PLAIN, "", BULLET(2)] }) });
  const out = stage(f, [], "FAFF-9002").json();
  assert.equal(out.admissibility.admissible, true);
  assert.deepEqual(out.admissibility.scenarios_prose, ["scenarios:2"]);
  assert.deepEqual(admLines(f), ["admissibility: admissible — prose scenarios: scenarios:2"]);
});

test("FAFF-1443 scenario 5: a vague DONE item adds R2b to the line by id, never its text", () => {
  const f = fixture({ text: stageable({ done: ["- [ ] `faff x` exits 0", "- [ ] admissibility: admissible, works correctly"] }) });
  const out = stage(f, [], "FAFF-9001").json();
  assert.ok(out.admissibility.reasons.some((r) => r.includes("vague DONE item") && r.includes("admissibility: admissible, works correctly")));
  assert.deepEqual(admLines(f), ["admissibility: refused — R1.scenarios (0 of 3 units count), R2b.done-concrete; prose scenarios: scenarios:1, scenarios:2, scenarios:3"]);
  assert.ok(readFileSync(f.specFile, "utf8").includes("- [ ] [ac-2] admissibility: admissible, works correctly"), "a DONE item containing the word keeps its text and gains only an id");
});

test("FAFF-1443 scenario 6: git-only autonomous attached carries the field and the store carries the line", () => {
  const f = fixture({ text: stageable() });
  const r = cli(f.root, ["prep", "attach", "--issue", "FAFF-9003", "--spec", f.specFile, "--mode", "autonomous", "--git-only", "--root", f.root, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json().token, "attached");
  assert.equal(r.json().admissibility.admissible, false);
  const store = readFileSync(join(f.root, ".faff", "specs", "FAFF-9003.md"), "utf8");
  assert.ok(store.split("\n").includes("admissibility: refused — R1.scenarios (0 of 3 units count); prose scenarios: scenarios:1, scenarios:2, scenarios:3"));
  assert.deepEqual(readJson(f.marker("FAFF-9003")).admissibility, r.json().admissibility);
});

test("FAFF-1443 scenario 7: invalid and needs-judgement results carry no admissibility key", () => {
  let f = fixture({ text: stageable({ confidence: null }) });
  let out = stage(f, [], "FAFF-9001").json();
  assert.equal(out.token, "invalid");
  assert.equal("admissibility" in out, false);
  assert.equal(readJson(f.marker("FAFF-9001")).admissibility, undefined);
  f = fixture({ text: stageable().replace(READY, "") });
  out = stage(f, [], "FAFF-9001").json();
  assert.equal(out.token, "needs-judgement");
  assert.equal("admissibility" in out, false);
});

test("FAFF-1443: no Scenarios section reads (no Scenarios units); the line sits directly after build-tier", () => {
  const f = fixture({ text: stageable({ scenarios: null }) });
  const out = stage(f, [], "FAFF-9001").json();
  assert.equal(out.admissibility.admissible, false);
  assert.deepEqual(out.admissibility.scenarios_prose, []);
  const lines = readFileSync(f.specFile, "utf8").split("\n");
  const at = lines.findIndex((l) => l.startsWith("build-tier:"));
  assert.equal(lines[at + 1], "admissibility: refused — R1.scenarios (no Scenarios units)");
  assert.equal(lines[at - 1], "confidence: high");
});

test("FAFF-1443: spec_sha256 hashes the file bytes including the line; text mode prints its value", () => {
  const f = fixture({ text: stageable() });
  const out = stage(f, [], "FAFF-9001").json();
  assert.equal(out.spec_sha256, sha(readFileSync(f.specFile)));
  const f2 = fixture({ text: stageable({ scenarios: PLAIN }) });
  const t = cli(f2.root, ["prep", "attach", "--issue", "FAFF-9001", "--spec", f2.specFile, "--mode", "interactive", "--root", f2.root]);
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /^prep attach FAFF-9001: ready-to-post \(post .+; admissibility: admissible\)\n$/);
});

test("FAFF-1443: an admissibility line inside a fence is content and stays; a stale one outside is replaced", () => {
  const f = fixture({ text: stageable({ scenarios: [...PLAIN, "", "```", "admissibility: admissible", "```"] }).replace("confidence: high", "confidence: high\nadmissibility: admissible") });
  stage(f, [], "FAFF-9001");
  const text = readFileSync(f.specFile, "utf8");
  assert.ok(text.includes("```\nadmissibility: admissible\n```"));
  assert.equal(admLines(f).length, 2, "the fenced example plus exactly one retained line");
});

test("FAFF-1443: a fault while classifying is admissible:false with the unknown line, and the token is unchanged", () => {
  const f = fixture({ text: stageable({ scenarios: PLAIN }) });
  const deps = { ...prepAttach.defaultDeps(f.root), admissibility: {
    verdict: (t) => require("../plugin/skills/faff/bin/lib/admissibility.js").admissibleVerdict(t, true),
    classify: () => { throw new Error("forced dodClassify failure"); },
    countScenarios: () => 0,
  } };
  const res = prepAttach.stage({ issue: "FAFF-9001", specPath: f.specFile, mode: "interactive", gitOnly: false, gateHistory: null, extractionPath: null, root: f.root }, deps);
  assert.equal(res.token, "ready-to-post");
  assertShape(res.admissibility);
  assert.equal(res.admissibility.admissible, false);
  assert.deepEqual(res.admissibility.scenarios_prose, []);
  assert.ok(res.admissibility.reasons[0].startsWith("admissibility check failed:"));
  assert.deepEqual(admLines(f), ["admissibility: unknown — check failed"]);
});

test("FAFF-1443: the key set and types hold on the success, refused and fault paths", () => {
  const ok = prepAttach.applyAdmissibility("build-tier: mechanical\n\n" + stageable({ scenarios: PLAIN }));
  const refused = prepAttach.applyAdmissibility("build-tier: mechanical\n\n" + stageable());
  const fault = prepAttach.applyAdmissibility("build-tier: mechanical\n", { verdict: () => null, classify: () => null, countScenarios: () => 0 });
  for (const a of [ok, refused, fault]) assertShape(a.admissibility);
  assert.deepEqual([ok.admissibility.admissible, refused.admissibility.admissible, fault.admissibility.admissible], [true, false, false]);
  assert.equal(fault.line, "unknown — check failed");
});

test("FAFF-1443: the line is capped at 300 characters", () => {
  const many = Array.from({ length: 60 }, (_, i) => BULLET(i));
  const a = prepAttach.applyAdmissibility("build-tier: mechanical\n\n" + stageable({ scenarios: many }));
  const line = a.text.split("\n").find((l) => l.startsWith("admissibility:"));
  assert.equal(line.length, 300);
  assert.ok(line.endsWith("…"));
});

test("FAFF-1443: FAFF-1431's committed spec stages refused with eight prose Scenarios units", () => {
  const f = fixture({ text: readFileSync(join(HERE, "fixtures", "prep-attach", "faff-1431-spec.md"), "utf8") });
  const ex = join(f.root, "ex.json");
  writeFileSync(ex, JSON.stringify({ confidence: "high", decisions: [{ marker: "chosen" }] }));
  const out = stage(f, ["--extraction", ex], "FAFF-1431").json();
  assert.equal(out.token, "ready-to-post");
  assert.equal(out.admissibility.admissible, false);
  assert.ok(out.admissibility.reasons.includes("0 born-verifiable scenario(s) (need >=1)"));
  assert.equal(out.admissibility.scenarios_prose.length, 8);
});

// `spec_lines` is a tier feature, so one extra line can move the tier at a size boundary; stage re-tiers over
// the final text so the recorded tier always matches the file (the boundary test above). This fixture sits far
// from any tier cut, so the comparison isolates what the line's content does to both verdicts: nothing.
test("FAFF-1443: away from a tier boundary, faff admissible and faff tier give the same result with and without the line", () => {
  const f = fixture({ text: stageable() });
  stage(f, [], "FAFF-9001");
  const withLine = readFileSync(f.specFile, "utf8");
  const without = join(f.root, "without.md");
  writeFileSync(without, withLine.split("\n").filter((l) => !l.startsWith("admissibility:")).join("\n"));
  const adm = (p) => { const j = JSON.parse(cli(f.root, ["admissible", "--lights-out", "--spec", p, "--json"]).stdout); return [j.admissible, j.reasons, j.checks]; };
  assert.deepEqual(adm(f.specFile), adm(without));
  assert.equal(cli(f.root, ["tier", f.specFile]).stdout, cli(f.root, ["tier", without]).stdout);
});

test("git-only refresh compares the independent original to the file actually restaged", t => {
  const f = fixture({ text:spec({body:["spec-review: approve"]}) });
  t.after(() => fs.rmSync(f.root,{recursive:true,force:true}));
  assert.equal(stage(f, ["--git-only"]).json().token, "attached");
  const stored = join(f.root,".faff","specs","EX-1.md");
  const before = join(f.root,"before.md");
  fs.copyFileSync(stored,before);
  const original = readFileSync(before,"utf8");
  const carry = () => cli(f.root, ["spec-review","carry-check","--before",before,"--after",f.specFile,"--root",f.root]);
  writeFileSync(f.specFile, original + "\n> Revised on 2026-11-27: paths refreshed\n");
  assert.equal(stage(f, ["--git-only"]).json().token, "attached");
  assert.equal(carry().status,0);
  writeFileSync(f.specFile,original.replace("one thing.","a different design."));
  assert.equal(stage(f, ["--git-only"]).json().token,"attached");
  assert.equal(readFileSync(stored,"utf8"),readFileSync(f.specFile,"utf8"));
  assert.equal(readFileSync(before,"utf8"),original);
  assert.equal(carry().json().reason,"content-changed");
});

test("tracker stage can return the exact stamped bytes without a separate file read", () => {
  const f = fixture({ text: spec({ body: ["Unicode: é and a literal backslash \\"] }) });
  assert.equal(stage(f).json().post_body, undefined);
  const out = stage(f, ["--include-body"]).json();
  assert.equal(out.token, "ready-to-post");
  assert.equal(out.post_body, readFileSync(out.body_path, "utf8"));
  assert.equal(sha(out.post_body), out.spec_sha256);
  assert.equal(stage(f, ["--include-body", "--git-only"]).json().post_body, undefined);
});

test("resolved self-review findings remain visible without capping the corrected draft", () => {
  const {computeSpecReadiness}=require("../plugin/skills/faff/bin/lib/contract-defs-review.js");
  const fixed={severity:"major",disposition:"fixed",disposition_rationale:"Added the missing acceptance case and checked its code path."};
  const refuted={severity:"blocker",disposition:"refuted",disposition_rationale:"Verified the existing API already supplies this field."};
  for (const confidence of ["high","medium","low"]) {
    const result=computeSpecReadiness({confidence,decisions:[],self_review:[fixed,fixed,fixed,refuted]});
    assert.equal(result.failLoud,null);
    assert.equal(result.contractData.confidence,confidence);
  }
  for (const unresolved of [["blocker"], Array(3).fill({severity:"major",disposition:"open"}), Array(3).fill({severity:"major",disposition:"accepted-risk"})]) {
    assert.equal(computeSpecReadiness({confidence:"high",decisions:[],self_review:[fixed,...unresolved]}).contractData.confidence,"medium");
  }
  for (const bad of [{...fixed,disposition_rationale:" "},{...fixed,disposition:"dismissed"},{severity:"major",disposition:"fixed"}]) {
    assert.ok(computeSpecReadiness({confidence:"high",decisions:[],self_review:[bad]}).failLoud);
  }
  for (const producer of ["faffter-noon-spec","faffter-dark-nlspec"]) {
    const findings=[fixed,fixed,fixed];
    const f=fixture({producer,text:spec({block:reviewedBlock("high",findings)})});
    const out=stage(f,["--fresh","--git-only"]).json();
    assert.deepEqual([out.token,out.confidence],["attached","high"]);
    const ready=JSON.parse(prepAttach.readinessBlocks(readFileSync(f.specFile,"utf8"))[0]);
    assert.deepEqual(ready.self_review,findings,"resolution history survives attachment");
  }
});

const SOURCE_DESCRIPTION = '## Acceptance criteria\n- [ ] [ac-7] needs-human: Review colours by eye\n- [ ] [ac-8] ordinary prose about a manual review\n';
function captureSource(f, description = SOURCE_DESCRIPTION, issue = 'EX-1') {
  const file = join(f.root, 'description.md');
  writeFileSync(file, description);
  return cli(f.root, ['prep', 'source', '--issue', issue, '--description', file, '--root', f.root, '--json']);
}
const sourceSpec = () => spec({ body: ['## DONE', '- [ ] [ac-7] needs-human: Review colours by eye', '- [ ] [ac-8] returns 200'] });

test('an encoded description preserves CRLF, quotes and trailing space in the same source binding', () => {
  const f = fixture({ text: sourceSpec() });
  const native = SOURCE_DESCRIPTION.replaceAll('\n', '\r\n') + 'café "preview" \\n  \r\n\r\n';
  const raw = captureSource(f, native).json();
  const file = join(f.root, 'encoded.json');
  writeFileSync(file, JSON.stringify(native) + '\n');
  const result = cli(f.root, ['prep', 'source', '--issue', 'EX-1', '--description-json', file, '--json']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.json(), raw);
  assert.equal(raw.source_sha256, sha(native));
  assert.equal(readJson(join(f.root, '.faff', 'prep', 'EX-1.source.json')).description, native);
  const attached = stage(f, ['--source-sha', raw.source_sha256]).json();
  assert.deepEqual(attached.source_preservation, { status: 'checked', source_sha256: raw.source_sha256, human_ac_ids: ['ac-7'] });
});

test('a bad encoded source cannot replace a prior capture or expose its contents', () => {
  const f = fixture({ text: sourceSpec() });
  const prior = captureSource(f).json();
  assert.equal(stage(f, ['--source-sha', prior.source_sha256]).json().token, 'ready-to-post');
  const snapshot = join(f.root, '.faff', 'prep', 'EX-1.source.json');
  const before = [snapshot, f.marker()].map(p => readFileSync(p));
  const file = join(f.root, 'encoded.json');
  const run = (...extra) => cli(f.root, ['prep', 'source', '--issue', 'EX-1', '--description-json', file, '--json', ...extra]);
  for (const bad of ['"private text', '["private text"]', '{"description":"private text"}', 'null', '"\\udfff"', Buffer.from([34, 255, 34])]) {
    writeFileSync(file, bad);
    const result = run();
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stdout + result.stderr, /private text/);
    assert.match(result.json().reason, /UTF-8|JSON string/);
  }
  writeFileSync(file, JSON.stringify('valid'));
  assert.equal(run('--description', file).status, 2);
  assert.deepEqual([snapshot, f.marker()].map(p => readFileSync(p)), before);
});

test('source capture explains the file argument without echoing tracker text or replacing prior evidence', () => {
  const f = fixture({ text: sourceSpec() });
  const prior = captureSource(f).json();
  assert.equal(stage(f, ['--source-sha', prior.source_sha256]).json().token, 'ready-to-post');
  const snapshot = join(f.root, '.faff', 'prep', 'EX-1.source.json');
  const before = [snapshot, f.marker()].map(p => readFileSync(p));
  const text = 'Private tracker description\n- [ ] [ac-7] needs-human: Check the colour';
  const failed = cli(f.root, ['prep', 'source', '--issue', 'EX-1', '--description', text, '--root', f.root, '--json']);
  assert.equal(failed.status, 2);
  assert.equal(failed.json().token, 'errored');
  assert.match(failed.json().reason, /^source-capture-failed: --description .*file path.*ENOENT/);
  assert.doesNotMatch(failed.stdout + failed.stderr, /Private tracker|Check the colour/);
  assert.deepEqual([snapshot, f.marker()].map(p => readFileSync(p)), before);
});

test('source capture binds exact native description bytes and explicit human AC IDs to the issue', () => {
  const f = fixture({ text: sourceSpec() });
  const capture = captureSource(f, SOURCE_DESCRIPTION + '\n');
  assert.equal(capture.status, 0, capture.stderr);
  const out = capture.json();
  assert.equal(out.source_sha256, sha(SOURCE_DESCRIPTION + '\n'));
  const stored = readJson(join(f.root, '.faff', 'prep', 'EX-1.source.json'));
  assert.equal(stored.description, SOURCE_DESCRIPTION + '\n');
  assert.equal(stored.issue, 'EX-1');
  const attached = stage(f, ['--source-sha', out.source_sha256]).json();
  assert.equal(attached.token, 'ready-to-post');
  assert.deepEqual(attached.source_preservation, { status: 'checked', source_sha256: out.source_sha256, human_ac_ids: ['ac-7'] });
  assert.deepEqual(readJson(f.marker()).source_preservation, attached.source_preservation);
});

for (const [name, replacement] of [['dropped', ''], ['reclassified', '- [ ] [ac-7] Review colours by eye'], ['empty reason', '- [ ] [ac-7] needs-human:   '], ['fenced', '```md\n- [ ] [ac-7] needs-human: Review colours by eye\n```']]) {
  test('source preservation refuses a ' + name + ' explicit human AC', () => {
    const f = fixture({ text: sourceSpec().replace('- [ ] [ac-7] needs-human: Review colours by eye', replacement) });
    const capture = captureSource(f);
    assert.equal(capture.status, 0, capture.stderr);
    const out = stage(f, ['--source-sha', capture.json().source_sha256]).json();
    assert.equal(out.token, 'invalid');
    assert.equal(out.reason, 'source-human-acs-not-preserved');
    assert.deepEqual(out.violations, ['ac-7']);
    assert.equal(readJson(f.marker()).attached, false);
  });
}

test('source binding rejects a stale digest, mismatched issue and modified snapshot', () => {
  for (const change of ['digest', 'issue', 'description', 'missing', 'malformed']) {
    const f = fixture({ text: sourceSpec() });
    const capture = captureSource(f);
    assert.equal(capture.status, 0, capture.stderr);
    const digest = capture.json().source_sha256;
    const file = join(f.root, '.faff', 'prep', 'EX-1.source.json');
    const snap = readJson(file);
    if (change === 'digest') snap.sha256 = '0'.repeat(64);
    if (change === 'issue') snap.issue = 'EX-2';
    if (change === 'description') snap.description += 'changed';
    if (change === 'missing') fs.unlinkSync(file);
    else writeFileSync(file, change === 'malformed' ? '{' : JSON.stringify(snap));
    const out = stage(f, ['--source-sha', digest]).json();
    assert.equal(out.token, 'errored', change);
    assert.match(out.reason, /^source-unavailable-or-stale/, change);
  }
});

test('source binding survives restages and confirmation refuses recaptured source', () => {
  const f = fixture({ text: sourceSpec() });
  assert.equal(captureSource(f).status, 0);
  const first = stage(f).json();
  assert.equal(first.source_preservation.status, 'checked');
  assert.deepEqual(stage(f).json().source_preservation, first.source_preservation);
  const confirmed = cli(f.root, ['prep', 'attach', '--issue', 'EX-1', '--confirm', '--comment-id', 'original', '--root', f.root, '--json']).json();
  assert.equal(confirmed.token, 'attached');
  assert.equal(readJson(f.marker()).attached, true);
  assert.equal(captureSource(f, SOURCE_DESCRIPTION + '\nChanged context\n').status, 0);
  assert.equal(readJson(f.marker()).attached, false);
  assert.equal(readJson(f.marker()).source_preservation.status, 'stale');
  const confirm = cli(f.root, ['prep', 'attach', '--issue', 'EX-1', '--confirm', '--comment-id', 'comment', '--root', f.root, '--json']).json();
  assert.equal(confirm.token, 'errored');
  assert.match(confirm.reason, /^source-unavailable-or-stale/);
  assert.equal(stage(f).json().token, 'errored');
});

test('legacy source absence is recorded as unavailable, never checked', () => {
  const f = fixture();
  const out = stage(f).json();
  assert.deepEqual(out.source_preservation, { status: 'unavailable', reason: 'not-captured' });
  assert.deepEqual(readJson(f.marker()).source_preservation, out.source_preservation);
});


test('source capture excludes fences, unmarked prose and unqualified human checkboxes', () => {
  const f = fixture();
  const description = '```md\n- [ ] [ac-1] needs-human: example\n```\n- [ ] [ac-2] ordinary manual review\n- [ ] needs-human: no explicit id\n- [ ] [ac-3] needs-human:    \n';
  const capture = captureSource(f, description);
  assert.equal(capture.status, 0, capture.stderr);
  assert.deepEqual(capture.json().human_ac_ids, []);
  assert.equal(stage(f).json().source_preservation.status, 'checked');
});

test('bound source cannot be downgraded by omitting the digest or removing the snapshot', () => {
  const f = fixture({ text: sourceSpec() });
  assert.equal(captureSource(f).status, 0);
  assert.equal(stage(f).json().source_preservation.status, 'checked');
  fs.unlinkSync(join(f.root, '.faff', 'prep', 'EX-1.source.json'));
  assert.equal(stage(f).json().token, 'errored');
  assert.equal(readJson(f.marker()).source_preservation.status, 'checked');
});


test('a CRLF ticket cannot lose a human criterion at attachment', () => {
  const f = fixture();
  const native = SOURCE_DESCRIPTION.replace(/\n/g, '\r\n');
  const captured = captureSource(f, native).json();
  const result = stage(f, ['--source-sha', captured.source_sha256]).json();
  assert.equal(result.token, 'invalid');
  assert.equal(result.reason, 'source-human-acs-not-preserved');
  assert.deepEqual(result.violations, ['ac-7']);
  assert.equal(readJson(f.marker()).attached, false);
});

test('source capture preserves CRLF and Unicode bytes and rejects invalid UTF-8', () => {
  const f = fixture({ text: sourceSpec() });
  const native = SOURCE_DESCRIPTION.replace(/\n/g, '\r\n') + 'Native café\r\n';
  const capture = captureSource(f, native);
  assert.equal(capture.status, 0, capture.stderr);
  assert.equal(capture.json().source_sha256, sha(Buffer.from(native)));
  assert.deepEqual(capture.json().human_ac_ids, ['ac-7']);
  assert.equal(readJson(join(f.root, '.faff', 'prep', 'EX-1.source.json')).description, native);
  const file = join(f.root, 'invalid-description.md');
  writeFileSync(file, Buffer.from([0xff]));
  const r = cli(f.root, ['prep', 'source', '--issue', 'EX-1', '--description', file, '--root', f.root, '--json']);
  assert.equal(r.status, 2);
  assert.match(r.json().reason, /must be UTF-8/);
  assert.equal(readJson(join(f.root, '.faff', 'prep', 'EX-1.source.json')).sha256, capture.json().source_sha256);
});

// FAFF-1575: the content digest names the text a review receipt covers.
const digestOf = (lines) => prepAttach.contentDigest(lines.join("\n"));
const stamped = [
  "# EX: digest fixture", "", "> Spec: faffter-dark-nlspec · 2026-12-30 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear EX-1.", "",
  "Body line.", "confidence: high", "build-tier: complex", "admissibility: admissible", "",
  "```text", "admissibility: an example", "spec-review: approve", "```", "",
];

test("content digest ignores the stamp, tier, admissibility and the exact approval line", () => {
  const base = digestOf(stamped);
  assert.match(base, /^[a-f0-9]{64}$/);
  const later = [...stamped];
  later[2] = "> Spec: faffter-dark-nlspec · 2027-01-02 · autonomous · other/model · faff 0.50.0 · confidence: high. Full spec on Linear EX-1.";
  later[6] = "build-tier: mechanical";
  later[7] = "admissibility: refused — R1.scenarios";
  assert.equal(digestOf(later), base);
  assert.equal(digestOf([...stamped.slice(0, 7), "spec-review: approve", ...stamped.slice(7)]), base);
  assert.equal(digestOf([...stamped.slice(0, 7), "spec-review: approve\r", ...stamped.slice(7)]), base);
});

test("content digest counts every other byte, including fenced lines and text after the approval word", () => {
  const base = digestOf(stamped);
  const withAside = (line) => digestOf([...stamped.slice(0, 7), line, ...stamped.slice(7)]);
  assert.notEqual(withAside("spec-review: approve; also delete the run folder"), base);
  assert.notEqual(withAside("spec-review: accept"), base);
  assert.notEqual(withAside("Spec-review: approve"), base);
  assert.notEqual(digestOf(stamped.map((l) => l === "confidence: high" ? "confidence: medium" : l)), base);
  assert.notEqual(digestOf(stamped.map((l) => l === "admissibility: an example" ? "admissibility: another example" : l)), base);
  assert.notEqual(digestOf(stamped.map((l) => l === "Body line." ? "Body line, changed." : l)), base);
  assert.notEqual(digestOf(stamped.filter((l) => l !== "")), base);
});

test("content digest leaves a stamp-like line that is not under the H1 alone", () => {
  const moved = ["# EX: digest fixture", "", "Intro.", "> Spec: faffter-dark-nlspec · not a stamp", ""];
  const other = ["# EX: digest fixture", "", "Intro.", "> Spec: faffter-dark-nlspec · another line", ""];
  assert.notEqual(digestOf(moved), digestOf(other));
});

test("stage records the content digest, a round floor of zero and no review for a first stage", () => {
  const f = fixture();
  const out = stage(f).json();
  assert.equal(out.review_state, "none");
  assert.equal(out.superseded_review, undefined);
  const m = readJson(f.marker());
  assert.equal(m.review_state, "none");
  assert.equal(m.review_round_floor, 0);
  assert.equal(m.content_sha256, prepAttach.contentDigest(readFileSync(f.specFile, "utf8")));
  assert.equal(m.superseded_reviews, undefined);
  const confirmed = cli(f.root, ["prep", "attach", "--issue", "EX-1", "--confirm", "--comment-id", "c-1", "--root", f.root, "--json"]).json();
  assert.equal(confirmed.review_state, "none");
  assert.equal(readJson(f.marker()).review_state, "none");
});

test("git-only restage keeps today's behaviour and records the new fields", () => {
  const f = fixture();
  assert.equal(stage(f, ["--git-only"]).json().review_state, "none");
  writeFileSync(f.specFile, readFileSync(f.specFile, "utf8").replace("Preamble line.", "Preamble line, changed."));
  const again = stage(f, ["--git-only"]).json();
  assert.equal(again.token, "attached");
  assert.equal(again.review_state, "none");
  const m = readJson(f.marker());
  assert.equal(m.content_sha256, prepAttach.contentDigest(readFileSync(f.specFile, "utf8")));
  assert.equal(m.review_round_floor, 0);
});

// --- FAFF-1623: staging writes an [ac-N] id on every DONE item that lacks one ---

const doneSpec = (items) => spec().replace("- [ ] first item must hold", items.join("\n"));
const doneLines = (text) => text.split("\n").filter((l) => /^- \[[ x]\] /.test(l));
const retainConfirmed = (f, items, issue = "EX-1") => {
  mkdirSync(join(f.root, ".faff", "prep"), { recursive: true });
  writeFileSync(join(f.root, ".faff", "prep", `${issue}.confirmed.md`), doneSpec(items));
};

test("FAFF-1623 scenario 1: unmarked DONE items are numbered above the highest authored id and the count is reported", () => {
  const f = fixture({ text: doneSpec(["- [ ] [ac-2] A", "- [ ] B", "- [ ] C"]) });
  const out = stage(f).json();
  assert.equal(out.token, "ready-to-post");
  assert.equal(out.ac_ids_minted, 2);
  assert.deepEqual(doneLines(readFileSync(f.specFile, "utf8")), ["- [ ] [ac-2] A", "- [ ] [ac-3] B", "- [ ] [ac-4] C"]);
  assert.equal(readJson(f.marker()).spec_sha256, sha(readFileSync(f.specFile)));
});

test("FAFF-1623 scenario 2: an item whose text is unchanged from the previous confirmed spec gets its old id back", () => {
  const f = fixture({ text: doneSpec(["- [ ] B", "- [ ] D"]) });
  retainConfirmed(f, ["- [ ] [ac-1] A", "- [ ] [ac-2] B"]);
  const out = stage(f).json();
  assert.equal(out.ac_ids_minted, 2);
  assert.deepEqual(doneLines(readFileSync(f.specFile, "utf8")), ["- [ ] [ac-2] B", "- [ ] [ac-3] D"]);
});

test("FAFF-1623: a re-stage of an already numbered spec mints nothing and keeps the bytes", () => {
  const f = fixture({ text: doneSpec(["- [ ] A", "- [ ] B"]) });
  assert.equal(stage(f).json().ac_ids_minted, 2);
  const before = readFileSync(f.specFile);
  const again = stage(f).json();
  assert.equal(again.ac_ids_minted, 0);
  assert.ok(readFileSync(f.specFile).equals(before));
});

test("FAFF-1623 scenario 3: two DONE items with the same text are refused as ac-ids and the spec file is unchanged", () => {
  const f = fixture({ text: doneSpec(["- [ ] Exits 0", "- [ ] Exits  0 "]) });
  const before = readFileSync(f.specFile);
  const r = stage(f);
  assert.equal(r.status, 0, r.stderr);
  const out = r.json();
  assert.equal(out.token, "invalid");
  assert.equal(out.reason, "ac-ids");
  assert.deepEqual(out.violations, ["DONE items 1 and 2: same criterion text"]);
  assert.ok(readFileSync(f.specFile).equals(before));
});

test("FAFF-1623 scenario 4: a near-miss id is refused as ac-ids and the spec file is unchanged", () => {
  const f = fixture({ text: doneSpec(["- [ ] A", "- [ ] [AC-3] B"]) });
  const before = readFileSync(f.specFile);
  const out = stage(f).json();
  assert.equal(out.token, "invalid");
  assert.equal(out.reason, "ac-ids");
  assert.deepEqual(out.violations, ["DONE item 2: id is not a lowercase [ac-N]"]);
  assert.ok(readFileSync(f.specFile).equals(before));
});

test("FAFF-1623: a staged [ac-N] needs-human item captured from the tracker keeps its id and passes source preservation", () => {
  const f = fixture({ text: spec({ body: ["## DONE", "- [ ] [ac-7] needs-human: Review colours by eye", "- [ ] returns 200"] }) });
  const capture = captureSource(f);
  const out = stage(f, ["--source-sha", capture.json().source_sha256]).json();
  assert.equal(out.token, "ready-to-post");
  assert.equal(out.ac_ids_minted, 1);
  assert.deepEqual(out.source_preservation.human_ac_ids, ["ac-7"]);
  assert.deepEqual(doneLines(readFileSync(f.specFile, "utf8")).slice(0, 2), ["- [ ] [ac-7] needs-human: Review colours by eye", "- [ ] [ac-8] returns 200"]);
});

test("FAFF-1623: a freshly minted id never satisfies source preservation", () => {
  const f = fixture({ text: spec({ body: ["## DONE", "- [ ] needs-human: a different check", "- [ ] returns 200"] }) });
  const capture = captureSource(f, "## Acceptance criteria\n- [ ] [ac-1] needs-human: Review colours by eye\n");
  const before = readFileSync(f.specFile);
  const out = stage(f, ["--source-sha", capture.json().source_sha256]).json();
  assert.equal(out.token, "invalid");
  assert.equal(out.reason, "source-human-acs-not-preserved");
  assert.ok(readFileSync(f.specFile).equals(before));
});
