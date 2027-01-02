import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { faffBin } from "./helpers/run-cli.mjs";

const issue = "EX-12";
const spec = [
  "# Order", "", "**Chosen:** Keep both entries.", "confidence: high", "",
  "```faff-contract:spec-readiness", '{"confidence":"high","decisions":[{"marker":"chosen"}]}', "```", "",
  "```text", "confidence: low", "spec-review: pretend", "```", "",
].join("\n");
const receipt = (verdict, objections = []) => "```faff-contract:spec-review-verdict\n" +
  JSON.stringify({ verdict, objections }) + "\n```";
const approve = receipt("approve");
const objections = [{ lens: "architectural", severity: "minor", claim: "Keep stable inputs" }];
const digest = b => createHash("sha256").update(b).digest("hex");
const json = p => JSON.parse(readFileSync(p, "utf8"));

// The environment without inherited GIT_ variables, so a test run from a git hook still reads the fixture's own repository.
const NO_GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

function fixture(t, { gitOnly = false, owned = false, confirmed = true, body = spec, stageFlags = [], sourceDescription } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-attachment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = owned ? join(root, ".faff", "runs", "parent") : "";
  const dir = owned ? join(run, issue, "spec-review") : join(root, ".faff", "spec-review", issue);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".faffrc.yaml"), "tracking:\n  tracker: " + (gitOnly ? "git-only" : "linear") + "\n");
  if (run) writeFileSync(join(run, "run-ledger.json"), JSON.stringify({ run_id: "parent", level: "L3" }));
  const file = join(root, "producer.md");
  writeFileSync(file, body);
  const env = { ...NO_GIT_ENV, FAFF_RUN_DIR: run, FAFF_SESSION_ID: "test-session" };
  function cli(args, stdin = "", extraEnv = {}) {
    return spawnSync(process.execPath, [faffBin, ...args], { input: stdin, encoding: "utf8", cwd: root, env: { ...env, ...extraEnv } });
  }
  function ok(args, stdin, extraEnv) {
    const result = cli(args, stdin, extraEnv);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function stage(path, ...opts) {
    return ok(["prep", "attach", "--issue", issue, "--spec", path, "--mode", "autonomous", "--json", ...opts, ...(gitOnly ? ["--git-only"] : [])]);
  }
  if (sourceDescription !== undefined) {
    const description = join(root, "description.md");
    writeFileSync(description, sourceDescription);
    ok(["prep", "source", "--issue", issue, "--description", description, "--json"]);
  }
  const staged = stage(file, ...stageFlags);
  if (!gitOnly && confirmed) ok(["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "original-spec", "--json"]);
  function round(body = approve, extra = [], extraEnv) {
    return ok(["spec-review", "round", "--issue", issue, "--dir", dir, "--mode", "autonomous", "--verdict-file", "-",
      "--occupant", "single-pass", "--json", ...extra], body, extraEnv);
  }
  const marker = join(root, ".faff", "prep", issue + ".json");
  const store = join(root, ".faff", "specs", issue + ".md");
  const flag = ["--prepare-attachment", staged.spec_sha256];
  return { root, dir, file, marker, store, flag, round, ok, cli, stage };
}

for (const gitOnly of [true, false]) for (const revised of [true, false]) {
  test("verified attachment follows " + (revised ? "revision" : "first approval") + " in " + (gitOnly ? "git-only" : "tracker") + " mode", t => {
    const f = fixture(t, { gitOnly, owned: gitOnly });
    const before = readFileSync(f.file);
    if (revised) assert.equal(f.round(receipt("revise", objections), f.flag).attachment, undefined);
    const d = f.round(approve, f.flag);
    const a = d.attachment;
    assert.equal(a.status, "prepared", JSON.stringify(a));
    assert.deepEqual(json(join(f.dir, "decision-" + d.round + ".json")), d);
    assert.deepEqual(readFileSync(f.file), before);
    assert.equal(statSync(a.spec_path).mode & 0o777, 0o600);
    assert.match(readFileSync(a.spec_path, "utf8"), /spec-review: approve/);
    assert.match(readFileSync(a.spec_path, "utf8"), /confidence: low\nspec-review: pretend/);
    const disp = join(f.root, "dispositions.json");
    writeFileSync(disp, JSON.stringify(revised ? [{ key: "1#0", lens: "architectural", disposition: "fixed" }] : []));
    const evidence = readFileSync(a.evidence_path);
    const expected = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", disp, "--comment"]);
    assert.equal(expected.status, 0, expected.stderr);
    assert.deepEqual(readFileSync(a.evidence_path), evidence);
    const doc = JSON.parse(evidence);
    assert.equal(doc.rounds_total, revised ? 2 : 1);
    assert.equal(doc.final_verdict, "approve");
    if (!revised) assert.deepEqual(doc.objections, []);
    if (gitOnly) {
      assert.equal(a.comment_path, null);
      assert.ok(readFileSync(a.spec_path, "utf8").endsWith(expected.stdout));
    } else {
      assert.equal(readFileSync(a.comment_path, "utf8"), expected.stdout);
      assert.doesNotMatch(readFileSync(a.spec_path, "utf8"), /## Spec-review evidence/);
    }
    const staged = f.stage(a.spec_path, "--reviewed");
    assert.equal(staged.token, gitOnly ? "attached" : "ready-to-post");
    if (gitOnly) assert.equal(digest(readFileSync(f.store)), staged.spec_sha256);
    else {
      assert.equal(json(f.marker).attached, false);
      assert.equal(f.stage(a.spec_path, "--reviewed").reason, "reconcile-tracker-post");
      const confirm = ["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "fixture-comment", "--reviewed-spec", a.spec_path, "--review-comment-id", "fixture-review-comment", "--json"];
      const confirmed = f.ok(confirm);
      const markerAfter = readFileSync(f.marker);
      assert.equal(f.ok(confirm).token, "attached");
      assert.deepEqual(readFileSync(f.marker), markerAfter);
      assert.equal(confirmed.token, "attached");
    }
    const finalMarker = readFileSync(f.marker);
    const retry = f.stage(a.spec_path, "--reviewed");
    assert.equal(retry.token, "attached");
    for (const key of ["confidence", "build_tier", "admissibility", "spec_sha256"]) assert.deepEqual(retry[key], staged[key]);
    assert.deepEqual(readFileSync(f.marker), finalMarker);
    assert.equal(json(f.marker).attached, true);
    assert.equal(json(f.marker).spec_sha256, digest(readFileSync(a.spec_path)));
  });
}

for (const change of ["edited spec", "other owner", "parked", "edited git-only store", "wrong digest"]) {
  test(change + " cannot prepare a reviewed attachment", t => {
    const f = fixture(t, { gitOnly: true, owned: true });
    const env = {};
    if (change === "edited spec") writeFileSync(f.file, "different bytes");
    if (change === "edited git-only store") writeFileSync(f.store, "a separate change");
    if (change === "other owner") env.FAFF_SESSION_ID = "someone-else";
    if (change === "parked") f.ok(["prep", "attach", "--issue", issue, "--park", "--json"]);
    const marker = readFileSync(f.marker);
    const result = f.round(approve, change === "wrong digest" ? ["--prepare-attachment", "f".repeat(64)] : f.flag, env);
    assert.equal(result.attachment.status, "stale");
    assert.deepEqual(readFileSync(f.marker), marker);
    assert.ok(!readdirSync(f.dir).some(n => n.startsWith("attachment-")));
  });
}

for (const exception of ["ratified-1.json", "judge", "cap-reset.json", "missing decision"]) {
  test(exception + " preserves the explicit evidence path", t => {
    const f = fixture(t);
    assert.equal(f.round(receipt("revise", objections)).action, "fix-and-rerun");
    if (exception === "judge") mkdirSync(join(f.dir, exception));
    else if (exception === "missing decision") rmSync(join(f.dir, "decision-1.json"));
    else writeFileSync(join(f.dir, exception), JSON.stringify(exception === "cap-reset.json" ? { from_round: 2 } : {}));
    const d = f.round(approve, f.flag);
    assert.equal(d.action, "approve");
    assert.equal(d.attachment.status, "manual");
    assert.equal(existsSync(join(f.dir, "spec-review-verdict.json")), false);
  });
}

test("a malformed digest is rejected before recording a round", t => {
  const f = fixture(t);
  const r = f.cli(["spec-review", "round", "--issue", issue, "--dir", f.dir, "--mode", "autonomous", "--verdict-file", "-",
    "--occupant", "single-pass", "--prepare-attachment", "oops", "--json"], approve);
  assert.equal(r.status, 2);
  assert.deepEqual(readdirSync(f.dir), []);
  const result = f.round();
  assert.equal(result.action, "approve");
  assert.equal(Object.hasOwn(result, "attachment"), false);
});

for (const change of ["new approval", "later park", "edited source", "edited prepared spec", "edited comment", "changed owner", "parked marker", "wrong mode", "changed store"]) {
  test(change + " refuses guarded staging before any marker write", t => {
    const gitOnly = change === "changed store";
    const f = fixture(t, { gitOnly });
    f.round(receipt("revise", objections));
    const a = f.round(approve, f.flag).attachment;
    if (change === "new approval") f.round(approve, f.flag);
    if (change === "later park") f.round("invalid review output");
    if (change === "edited source") writeFileSync(f.file, "edited after approval");
    if (change === "edited prepared spec") writeFileSync(a.spec_path, "edited");
    if (change === "edited comment") writeFileSync(a.comment_path, "edited");
    if (change === "parked marker") f.ok(["prep", "attach", "--issue", issue, "--park", "--json"]);
    if (change === "changed store") writeFileSync(f.store, "edited");
    const m = readFileSync(f.marker);
    const saved = gitOnly ? readFileSync(f.store) : undefined;
    const r = f.cli(["prep", "attach", "--issue", issue, "--spec", a.spec_path, "--reviewed", "--mode", "autonomous", "--json",
      ...(gitOnly || change === "wrong mode" ? ["--git-only"] : [])], "", change === "changed owner" ? { FAFF_SESSION_ID: "other" } : {});
    assert.equal(r.status, 2);
    assert.equal(JSON.parse(r.stdout).token, "errored");
    assert.deepEqual(readFileSync(f.marker), m);
    if (saved) assert.deepEqual(readFileSync(f.store), saved);
  });
}

test("review approval leaves a CRLF fenced verdict example intact", t => {
  const body = spec.replaceAll("\n", "\r\n");
  const f = fixture(t, { body });
  const { attachment } = f.round(approve, f.flag);
  assert.equal(attachment?.status, "prepared", JSON.stringify(attachment));
  const staged = readFileSync(attachment.spec_path, "utf8");
  assert.match(staged, /confidence: high\r\nspec-review: approve\r\n/);
  assert.ok(staged.includes("```text\r\nconfidence: low\r\nspec-review: pretend\r\n```\r\n"));
  assert.equal(digest(staged), attachment.spec_sha256);
});

test("unterminated example fence preserves manual evidence handling", t => {
  const f = fixture(t, { body: spec + "\n```text\nexample" });
  assert.equal(f.round(approve, f.flag).attachment.status, "manual");
});

test("an unconfirmed tracker post cannot supply the approved spec", t => {
  const f = fixture(t, { confirmed: false });
  const marker = readFileSync(f.marker);
  assert.equal(f.round(approve, f.flag).attachment.status, "stale");
  assert.deepEqual(readFileSync(f.marker), marker);
});

for (const gitOnly of [true, false]) test("a plain restage cannot establish reviewed provenance in " + (gitOnly ? "git-only" : "tracker"), t => {
  const f = fixture(t, { gitOnly });
  const a = f.round(approve, f.flag).attachment;
  f.stage(a.spec_path, "--reviewed");
  writeFileSync(a.spec_path, readFileSync(a.spec_path, "utf8").replace("Keep both entries.", "Use only one entry."));
  f.stage(a.spec_path);
  const m = readFileSync(f.marker);
  const r = f.cli(["prep", "attach", "--issue", issue, "--spec", a.spec_path, "--mode", "autonomous", "--reviewed", "--json", ...(gitOnly ? ["--git-only"] : [])]);
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /stale-reviewed-attachment/);
  assert.deepEqual(readFileSync(f.marker), m);
});

test("a reviewed post refuses the old draft ID and accepts the actual receipt on retry", t => {
  const f = fixture(t, { owned: true, stageFlags: ["--stage-on-approval"] });
  const old = json(f.marker);
  const decision = f.round(approve, f.flag);
  const path = decision.attachment.spec_path;
  const pending = readFileSync(f.marker);
  const retained = join(f.root, ".faff", "prep", issue + ".confirmed.md");
  const draft = readFileSync(retained);
  assert.equal(decision.staged_attachment.token, "ready-to-post");
  assert.notEqual(old.spec_sha256, json(f.marker).spec_sha256);
  const confirm = (id, reviewId = "review-evidence") => [
    "prep", "attach", "--issue", issue, "--confirm", "--reviewed-spec", path,
    "--comment-id", id, "--review-comment-id", reviewId, "--json",
  ];
  const wrong = f.cli(confirm(old.comment_id));
  assert.equal(wrong.status, 2);
  assert.match(JSON.parse(wrong.stdout).reason, /draft-comment-id/);
  assert.equal(f.cli(confirm("reviewed", old.comment_id)).status, 2);
  assert.equal(f.cli(confirm(old.comment_id + " ")).status, 2);
  assert.equal(f.cli(confirm("reviewed", " " + old.comment_id)).status, 2);
  assert.equal(f.cli(confirm("   ")).status, 2);
  assert.deepEqual(readFileSync(f.marker), pending);
  assert.deepEqual(readFileSync(retained), draft);
  assert.equal(f.ok(confirm("reviewed")).token, "attached");
  assert.equal(json(f.marker).comment_id, "reviewed");
  assert.equal(json(f.marker).review_evidence.comment_id, "review-evidence");
  assert.deepEqual(readFileSync(retained), readFileSync(path));
  const final = readFileSync(f.marker);
  assert.equal(f.ok(confirm("reviewed")).token, "attached");
  assert.equal(f.cli(confirm("different")).status, 2);
  assert.deepEqual(readFileSync(f.marker), final);
});

test("an in-place tracker edit needs the matching returned ID and exact reviewed bytes", t => {
  const f = fixture(t);
  const id = json(f.marker).comment_id;
  const previous = readFileSync(f.file, "utf8");
  const a = f.round(approve, f.flag).attachment;
  f.stage(a.spec_path, "--reviewed");
  const pending = readFileSync(f.marker);
  const body = readFileSync(a.spec_path, "utf8");
  const proof = join(f.root, "returned.json");
  const confirm = ["prep", "attach", "--issue", issue, "--confirm", "--reviewed-spec", a.spec_path,
    "--comment-id", id, "--review-comment-id", "review-evidence", "--json"];
  const withReceipt = [...confirm, "--posted-comment", proof];
  assert.equal(f.cli(["prep", "attach", "--issue", issue, "--confirm", "--comment-id", id, "--posted-comment", proof]).status, 2);
  assert.equal(f.cli(["prep", "attach", "--issue", issue, "--park", "--posted-comment", proof]).status, 2);
  assert.equal(f.cli(withReceipt).status, 2);
  for (const bad of [null, {}, { id: "wrong", body }, { id, body: previous }, { id, body: body + " " }, { id, body: 1 }]) {
    writeFileSync(proof, JSON.stringify(bad));
    assert.equal(f.cli(withReceipt).status, 2);
    assert.deepEqual(readFileSync(f.marker), pending);
  }
  writeFileSync(proof, JSON.stringify({ id, body, extra: "unrelated" }));
  assert.equal(f.ok(withReceipt).token, "attached");
  const attached = readFileSync(f.marker);
  assert.equal(f.ok(confirm).token, "attached");
  assert.equal(json(f.marker).comment_id, id);
  assert.deepEqual(readFileSync(f.marker), attached);
});

test("a superseding stage or a different session cannot receive the reviewed tracker comment ID", t => {
  const f = fixture(t);
  const a = f.round(approve, f.flag).attachment;
  f.stage(a.spec_path, "--reviewed");
  const confirm = ["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "reviewed-post", "--json"];
  const withProof = [...confirm, "--reviewed-spec", a.spec_path, "--review-comment-id", "fixture-review-comment"];
  const pending = readFileSync(f.marker);
  assert.equal(f.cli(confirm).status, 2);
  assert.equal(f.cli(withProof, "", { FAFF_SESSION_ID: "someone-else" }).status, 2);
  assert.deepEqual(readFileSync(f.marker), pending);
  f.stage(f.file);
  const superseding = readFileSync(f.marker);
  assert.equal(f.cli(withProof).status, 2);
  assert.deepEqual(readFileSync(f.marker), superseding);
});

for (const owned of [true, false]) test("explicit root can write review evidence from another cwd, owned=" + owned, t => {
  const f = fixture(t, { gitOnly: true, owned });
  f.round(receipt("revise", objections));
  const args = ["spec-review", "round", "--issue", issue, "--dir", f.dir, "--verdict-file", "-", "--mode", "autonomous",
    "--occupant", "single-pass", "--root", f.root, "--json", ...f.flag];
  const run = owned ? join(f.root, ".faff", "runs", "parent") : "";
  const r = spawnSync(process.execPath, [faffBin, ...args], { cwd: tmpdir(), input: approve, encoding: "utf8",
    env: { ...process.env, FAFF_SESSION_ID: "test-session", FAFF_RUN_DIR: run } });
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(r.stdout).attachment;
  assert.equal(a.status, "prepared", JSON.stringify(a));
  assert.ok(existsSync(a.evidence_path));
});

for (const gitOnly of [false, true]) {
  test("confirmed source survives producer cleanup through review and guarded staging, git-only=" + gitOnly, t => {
    const f = fixture(t, { owned: true, gitOnly, body: spec.replace("Keep both entries.", "Keep both café entries.  \r") });
    const original = readFileSync(f.file);
    const stored = gitOnly ? f.store : join(f.root, ".faff", "prep", issue + ".confirmed.md");
    assert.deepEqual(readFileSync(stored), original);
    if (!gitOnly) assert.equal(statSync(stored).mode & 0o777, 0o600);
    rmSync(f.file);
    const approval = f.round(approve, f.flag).attachment;
    assert.equal(approval.status, "prepared", JSON.stringify(approval));
    assert.equal(approval.source_sha256, digest(original));
    const staged = f.stage(approval.spec_path, "--reviewed");
    assert.equal(staged.token, gitOnly ? "attached" : "ready-to-post");
  });
}

for (const fault of ["source edited", "retained copy edited", "digest mismatch", "foreign owner", "unconfirmed", "old marker"]) {
  test("retained tracker source refuses " + fault, t => {
    const f = fixture(t, { confirmed: fault !== "unconfirmed", owned: true });
    if (fault === "source edited") writeFileSync(f.file, "new local draft");
    else rmSync(f.file);
    if (fault === "retained copy edited") writeFileSync(join(f.root, ".faff", "prep", issue + ".confirmed.md"), "other");
    if (fault === "old marker") {
      const m = json(f.marker);
      delete m.confirmed_source;
      writeFileSync(f.marker, JSON.stringify(m));
    }
    const marker = readFileSync(f.marker);
    const a = f.round(approve, fault === "digest mismatch" ? ["--prepare-attachment", "a".repeat(64)] : f.flag,
      fault === "foreign owner" ? { FAFF_SESSION_ID: "peer" } : {}).attachment;
    assert.equal(a.status, "stale");
    assert.deepEqual(readFileSync(f.marker), marker);
    assert.ok(!readdirSync(f.dir).some(n => n.startsWith("attachment-")));
  });
}

test("approval without a usable automatic stage keeps the standalone review line beside confidence", t => {
  for (const mode of ["tracker", "git-only", "malformed"]) {
    const f = fixture(t, { gitOnly: mode === "git-only" });
    if (mode === "malformed") {
      writeFileSync(f.marker, JSON.stringify({ ...json(f.marker), approval_stage: { fresh: true } }));
    }
    const d = f.round(approve, f.flag);
    assert.equal(d.attachment.status, "prepared");
    assert.equal(d.staged_attachment, undefined);
    assert.match(readFileSync(d.attachment.spec_path, "utf8"), /confidence: high\nspec-review: approve\n/);
  }
});

for (const eol of ["\n", "\r\n"]) {
  test("approval preserves the staged metadata order and digest for " + JSON.stringify(eol), t => {
    const f = fixture(t, { owned: true, body: spec.replace("confidence: high\n", "confidence: high" + eol), stageFlags: ["--stage-on-approval", "--include-body"] });
    const initial = readFileSync(f.file, "utf8");
    const d = f.round(approve, f.flag);
    const staged = d.staged_attachment;
    const retained = d.retain + eol;
    assert.equal(staged.token, "ready-to-post");
    assert.equal(staged.post_body.replace(retained, ""), initial);
    assert.equal(staged.post_body, readFileSync(d.attachment.spec_path, "utf8"));
    assert.equal(d.attachment.spec_sha256, digest(staged.post_body));
    assert.equal(json(join(f.dir, "decision-1.json")).attachment.spec_sha256, staged.spec_sha256);
    assert.equal(json(f.marker).reviewed_attachment.prepared_sha256, staged.spec_sha256);
    assert.equal(json(f.marker).attached, false);
    assert.equal(json(f.marker).review_evidence.comment_id, undefined);
    assert.equal(f.stage(d.attachment.spec_path, "--reviewed").reason, "reconcile-tracker-post");
  });
}

for (const gitOnly of [true, false]) test("an opted-in ordinary approval stages the same bytes inside the round", t => {
  const flags = ["--gate-history", "3", "--include-body"];
  const split = fixture(t, {gitOnly, stageFlags: flags});
  const together = fixture(t, {gitOnly, stageFlags: [...flags, "--stage-on-approval"]});
  const control = split.round(approve, split.flag);
  assert.equal(control.staged_attachment, undefined);
  const expected = split.stage(control.attachment.spec_path, "--reviewed", ...flags);
  const decision = together.round(approve, together.flag);
  const actual = decision.staged_attachment;
  assert.equal(decision.action, "approve");
  assert.equal(actual.token, gitOnly ? "attached" : "ready-to-post");
  assert.equal(actual.spec_sha256, expected.spec_sha256);
  assert.equal(actual.post_body, expected.post_body);
  assert.equal(actual.build_tier, expected.build_tier);
  assert.equal(json(together.marker).attached, gitOnly);
  assert.deepEqual(readFileSync(decision.attachment.spec_path), readFileSync(control.attachment.spec_path));
  assert.equal(json(join(together.dir, "decision-1.json")).staged_attachment, undefined);
  if (!gitOnly) {
    assert.equal(together.stage(decision.attachment.spec_path, "--reviewed").reason, "reconcile-tracker-post");
    together.ok(["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "reviewed-id", "--reviewed-spec", decision.attachment.spec_path, "--review-comment-id", "reviewed-evidence-id", "--json"]);
    assert.equal(json(together.marker).comment_id, "reviewed-id");
  }
  assert.equal(together.stage(decision.attachment.spec_path, "--reviewed").token, "attached");
});

test("recovering an approval uses the reviewed stage without requesting a second automatic stage", t => {
  const f = fixture(t, { stageFlags: ["--stage-on-approval", "--include-body", "--gate-history", "3"] });
  const live = f.round(approve, f.flag);
  assert.equal(live.staged_attachment.token, "ready-to-post");
  const saved = json(join(f.dir, "decision-1.json"));
  assert.equal(saved.staged_attachment, undefined, "only stdout includes staging");
  assert.equal(saved.attachment.status, "prepared");
  const marker = readFileSync(f.marker);
  const path = saved.attachment.spec_path;
  const command = ["prep", "attach", "--issue", issue, "--spec", path, "--mode", "autonomous",
    "--reviewed", "--include-body", "--gate-history", "3", "--json"];
  const conflict = f.cli([...command, "--stage-on-approval"]);
  assert.equal(conflict.status, 2);
  assert.match(conflict.stderr, /applies to the initial stage/);
  assert.deepEqual(readFileSync(f.marker), marker);
  const retry = f.ok(command);
  assert.equal(retry.reason, "reconcile-tracker-post");
  assert.equal(retry.spec_sha256, live.staged_attachment.spec_sha256);
  assert.deepEqual(readFileSync(f.marker), marker, "keep the pending post and evidence");
});

test("revision and stale approvals leave the confirmed stage alone", t => {
  const f = fixture(t, {stageFlags: ["--stage-on-approval"]});
  const before = readFileSync(f.marker);
  assert.equal(f.round(receipt("revise", objections), f.flag).staged_attachment, undefined);
  const d = f.round(approve, ["--prepare-attachment", "0".repeat(64)]);
  assert.equal(d.attachment.status, "stale");
  assert.equal(d.staged_attachment, undefined);
  assert.deepEqual(readFileSync(f.marker), before);
});

test("a recorded clean approval supplies a tracker comment and reaches the actual issue anchor", async t => {
  const f = fixture(t, { owned: true });
  const approved = f.round(approve, f.flag);
  const a = approved.attachment;
  assert.equal(a.status, "prepared");
  assert.ok(a.comment_path);
  const before = readFileSync(a.evidence_path);
  assert.equal(JSON.parse(before).rounds_total, 1);
  assert.deepEqual(JSON.parse(before).objections, []);
  assert.match(readFileSync(a.comment_path, "utf8"), /1 round, 0 objections/);
  const { mkScopeRun } = await import("./helpers/evidence-anchor-fixtures.mjs");
  const { runDir } = mkScopeRun(f.root, { runName: "parent", admitted: [issue], rows: [
    { phase: "build", type: "build-start", issue, data: {} },
  ] });
  const dest = join(f.root, ".faff", "anchors", "parent", issue);
  const minted = f.cli(["events", "anchor", "--run-dir", runDir, "--issue", issue, "--dest", dest]);
  assert.equal(minted.status, 0, minted.stderr);
  assert.deepEqual(readFileSync(join(dest, "spec-review-verdict.json")), before);
});

test("tracker review evidence stays pending until its distinct publication ID is confirmed", t => {
  const f = fixture(t);
  const a = f.round(approve, f.flag).attachment;
  const state = () => JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state;
  assert.equal(state(), "open", "the earlier source-spec confirmation cannot hide pending evidence");
  assert.equal(f.stage(a.spec_path, "--reviewed").token, "ready-to-post");
  const confirm = ["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "reviewed-spec-post", "--reviewed-spec", a.spec_path, "--json"];
  const pending = readFileSync(f.marker);
  const missing = f.cli(confirm);
  assert.equal(missing.status, 2);
  assert.match(missing.stdout, /review.*comment/i);
  assert.deepEqual(readFileSync(f.marker), pending);
  assert.equal(state(), "open");
  assert.equal(f.cli([...confirm, "--review-comment-id", "reviewed-spec-post"]).status, 2);
  const good = [...confirm, "--review-comment-id", "review-evidence-post"];
  for (const [field, value] of [["path", join(f.root, "other-comment.md")], ["sha256", "f".repeat(64)], ["comment_id", { bad: true }], ["comment_id", "unconfirmed-id"], ["confirmed_at", "not-a-date"]]) {
    const changed = JSON.parse(pending);
    changed.review_evidence[field] = value;
    writeFileSync(f.marker, JSON.stringify(changed));
    const before = readFileSync(f.marker);
    assert.equal(f.cli(good).status, 2, "changed receipt " + field);
    assert.deepEqual(readFileSync(f.marker), before);
    writeFileSync(f.marker, pending);
  }
  const commentBytes = readFileSync(a.comment_path);
  writeFileSync(a.comment_path, "tampered");
  assert.equal(f.cli(good).status, 2);
  writeFileSync(a.comment_path, commentBytes);

  assert.equal(f.ok(good).token, "attached");
  assert.equal(state(), "attached");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.comment_id, "review-evidence-post");
  assert.equal(marker.review_evidence.sha256, digest(readFileSync(a.comment_path)));
  const receipt = readFileSync(f.marker);
  assert.equal(f.ok(good).token, "attached");
  assert.deepEqual(readFileSync(f.marker), receipt);
  assert.equal(f.cli([...confirm, "--review-comment-id", "another-post"]).status, 2);
  marker.review_evidence.comment_id = { bad: true };
  writeFileSync(f.marker, JSON.stringify(marker));
  assert.equal(state(), "open", "a malformed receipt is never confirmation");

});

const sourceDescription = '## Acceptance criteria\n- [ ] [ac-7] needs-human: Review colours by eye\n';
const sourceBody = spec + '\n## DONE\n- [ ] [ac-7] needs-human: Review colours by eye\n- [ ] [ac-8] GET /x MUST return 200\n';
test('approved automatic restaging preserves the original description binding', t => {
  const f = fixture(t, { body: sourceBody, sourceDescription, stageFlags: ['--stage-on-approval', '--include-body'] });
  const before = json(f.marker).source_preservation;
  assert.equal(before.status, 'checked');
  const decision = f.round(approve, f.flag);
  assert.equal(decision.staged_attachment.token, 'ready-to-post');
  assert.deepEqual(decision.staged_attachment.source_preservation, before);
  assert.deepEqual(json(f.marker).source_preservation, before);
  assert.equal(f.stage(decision.attachment.spec_path, '--reviewed').reason, 'reconcile-tracker-post');
  const confirm = ['prep', 'attach', '--issue', issue, '--confirm', '--comment-id', 'source-bound-spec-post',
    '--reviewed-spec', decision.attachment.spec_path, '--json'];
  assert.equal(f.cli(confirm).status, 2, 'source preservation does not acknowledge review evidence');
  const acknowledged = [...confirm, '--review-comment-id', 'source-bound-evidence-post'];
  assert.deepEqual(f.ok(acknowledged).source_preservation, before);
  assert.deepEqual(f.ok(acknowledged).source_preservation, before, 'repeat confirmation retains source metadata');
  const marker = json(f.marker);
  assert.deepEqual(marker.source_preservation, before);
  assert.equal(marker.review_evidence.comment_id, 'source-bound-evidence-post');
  assert.equal(marker.attached, true);
});

test('reviewed restaging refuses loss of a tagged source human AC and stale source capture', t => {
  for (const change of ['dropped', 'reclassified', 'recaptured']) {
    const f = fixture(t, { body: sourceBody, sourceDescription });
    const d = f.round(approve, f.flag);
    assert.equal(d.attachment.status, 'prepared');
    if (change === 'recaptured') {
      const file = join(f.root, 'new-description.md');
      writeFileSync(file, sourceDescription + '\nChanged source\n');
      f.ok(['prep', 'source', '--issue', issue, '--description', file, '--json']);
    } else {
      const text = readFileSync(d.attachment.spec_path, 'utf8');
      writeFileSync(d.attachment.spec_path, text.replace('- [ ] [ac-7] needs-human: Review colours by eye',
        change === 'dropped' ? '' : '- [ ] [ac-7] Review colours by eye'));
    }
    const r = f.cli(['prep', 'attach', '--issue', issue, '--spec', d.attachment.spec_path, '--mode', 'autonomous', '--reviewed', '--json']);
    const out = JSON.parse(r.stdout);
    assert.equal(out.token, change === 'recaptured' ? 'errored' : 'invalid');
  }
});

for (const automatic of [true, false]) test("standalone publication cannot replace a pending reviewed pair, auto-stage " + automatic, t => {
  const f = fixture(t, { owned: true, stageFlags: automatic ? ["--stage-on-approval"] : [] });
  const d = f.round(approve, f.flag);
  const a = d.attachment;
  assert.equal(a.status, "prepared");
  if (automatic) assert.equal(d.staged_attachment.token, "ready-to-post");
  const before = readFileSync(f.marker);
  const standalone = join(f.dir, "review-comment.md");
  const body = readFileSync(a.comment_path);
  const result = f.cli(["spec-review", "prepare-comment", "--dir", f.dir, "--file", a.comment_path]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /prep attach --confirm.*--reviewed-spec.*--review-comment-id/);
  assert.deepEqual(readFileSync(f.marker), before);
  assert.deepEqual(readFileSync(a.comment_path), body);
  assert.equal(existsSync(standalone), false);
  assert.equal(f.cli(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "new-id"]).status, 2);
  assert.deepEqual(readFileSync(f.marker), before);
  if (!automatic) assert.equal(f.stage(a.spec_path, "--reviewed").token, "ready-to-post");
  const confirm = ["prep", "attach", "--issue", issue, "--confirm", "--reviewed-spec", a.spec_path,
    "--comment-id", "reviewed", "--review-comment-id", "approval", "--json"];
  assert.equal(f.ok(confirm).token, "attached");
  assert.equal(json(f.marker).review_evidence.comment_id, "approval");
  assert.equal(json(f.marker).comment_id, "reviewed");
});

for (const clearedBy of ["reviewer", "judge"]) test("standalone " + clearedBy + " evidence remains pending until its exact comment is acknowledged", t => {
  const f = fixture(t);
  f.round(receipt("revise", objections));
  f.round(approve);
  const dispositions = join(f.root, "resolutions.json");
  writeFileSync(dispositions, JSON.stringify([{ key: "1#0", lens: "architectural", disposition: "fixed", disposition_rationale: clearedBy + " cleared this exact objection" }]));
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", dispositions, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "rendered-comment.md");
  writeFileSync(source, rendered.stdout);
  const history = readFileSync(join(f.dir, "round-1.json"));
  const prepared = f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]);
  assert.equal(prepared.token, "ready-to-post");
  assert.equal(readFileSync(prepared.body_path, "utf8"), rendered.stdout);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "open");
  const confirm = ["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "native-review-id"];
  const pending = readFileSync(f.marker);
  for (const [field, value] of [["kind", "bad"], ["path", source], ["sha256", "f".repeat(64)], ["comment_id", {}], ["confirmed_at", "bad"]]) {
    const changed = JSON.parse(pending);
    changed.review_evidence[field] = value;
    writeFileSync(f.marker, JSON.stringify(changed));
    assert.equal(f.cli(confirm).status, 2, field);
    writeFileSync(f.marker, pending);
  }
  const wrongMode = JSON.parse(pending);
  wrongMode.mode = "git-only";
  writeFileSync(f.marker, JSON.stringify(wrongMode));
  assert.equal(f.cli(confirm).status, 2);
  writeFileSync(f.marker, pending);
  writeFileSync(prepared.body_path, "stale comment");
  assert.equal(f.cli(confirm).status, 2);
  assert.deepEqual(readFileSync(f.marker), pending);
  writeFileSync(prepared.body_path, rendered.stdout);
  assert.equal(f.ok(confirm).token, "posted");
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "attached");
  const settled = readFileSync(f.marker);
  assert.equal(f.ok(confirm).token, "posted");
  assert.deepEqual(readFileSync(f.marker), settled);
  assert.equal(f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]).token, "posted");
  assert.deepEqual(readFileSync(f.marker), settled);
  assert.deepEqual(readFileSync(join(f.dir, "round-1.json")), history);
  assert.equal(json(f.marker).review_evidence.comment_id, "native-review-id");
  const malformed = join(f.root, "malformed-comment.md");
  writeFileSync(malformed, "no review payload");
  assert.equal(f.cli(["spec-review", "prepare-comment", "--dir", f.dir, "--file", malformed]).status, 1);
  assert.deepEqual(readFileSync(f.marker), settled);
  writeFileSync(dispositions, JSON.stringify([{ key: "1#0", lens: "architectural", disposition: "fixed", disposition_rationale: "updated resolution" }]));
  const changed = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", dispositions, "--comment"]);
  assert.equal(changed.status, 0, changed.stderr);
  writeFileSync(source, changed.stdout);
  assert.equal(f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]).token, "ready-to-post");
  assert.equal(json(f.marker).review_evidence.comment_id, undefined);
});

test("standalone evidence survives same-owner restage and initial spec confirmation", t => {
  const f = fixture(t, { confirmed: false });
  f.round(approve);
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "comment.md");
  writeFileSync(source, rendered.stdout);
  f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]);
  const receipt = json(f.marker).review_evidence;
  f.stage(f.file);
  assert.deepEqual(json(f.marker).review_evidence, receipt);
  assert.equal(f.ok(["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "initial-spec-id", "--json"]).token, "attached");
  assert.deepEqual(json(f.marker).review_evidence, receipt);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "open");
  f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "review-id"]);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "attached");
});

test("carry-forward prepares copied valid evidence without manufacturing new local rounds", t => {
  const f = fixture(t);
  f.round(approve);
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "carry-comment.md");
  writeFileSync(source, "## Spec-review evidence\nrefresh: paths only, review carried forward\n" + rendered.stdout.split("\n").slice(1).join("\n"));
  rmSync(join(f.dir, "round-1.json"));
  const before = readFileSync(source);
  const prepared = f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]);
  assert.deepEqual(readFileSync(prepared.body_path), before);
  assert.equal(existsSync(join(f.dir, "round-1.json")), false);
  assert.equal(f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "carried-review-id"]).token, "posted");
});

test("standalone git-only evidence stays embedded and creates no tracker receipt", t => {
  const f = fixture(t, { gitOnly: true, owned: true });
  f.round(approve);
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "comment.md");
  writeFileSync(source, rendered.stdout);
  const before = readFileSync(f.marker);
  const prepared = f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]);
  assert.equal(prepared.token, "embed");
  assert.deepEqual(readFileSync(f.marker), before);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("confidence: high", "confidence: high\nspec-review: approve") + "\n" + readFileSync(prepared.body_path));
  f.stage(f.file);
  assert.ok(readFileSync(f.store, "utf8").endsWith(rendered.stdout));
  assert.equal(f.cli(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "unused-id"]).status, 2);
});

test("an unavailable attempt then a genuine clean retry retains both rounds and can publish", t => {
  const f = fixture(t);
  const args = ["spec-review", "round", "--issue", issue, "--dir", f.dir, "--mode", "interactive", "--occupant", "single-pass", "--verdict-file", "-", "--json"];
  assert.equal(f.ok(args, receipt("unavailable", [{ lens: "architectural", severity: "major" }])).action, "surface-outage");
  assert.equal(f.ok(args, approve).action, "approve");
  const raw = [1, 2].map(n => readFileSync(join(f.dir, `round-${n}.json`)));
  const dispositions = join(f.root, "resolved-outage.json");
  writeFileSync(dispositions, JSON.stringify([{ key: "1#0", lens: "architectural", disposition: "fixed", disposition_rationale: "the independent retry returned a valid clean review" }]));
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", dispositions, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "retry-comment.md");
  writeFileSync(source, rendered.stdout);
  f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", source]);
  f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "retry-review-id"]);
  const evidence = json(join(f.dir, "spec-review-verdict.json"));
  assert.equal(evidence.verdict, "unavailable");
  assert.equal(evidence.final_verdict, "approve");
  assert.equal(evidence.rounds_total, 2);
  assert.equal(evidence.objections.length, 1);
  [1, 2].forEach((n, i) => assert.deepEqual(readFileSync(join(f.dir, `round-${n}.json`)), raw[i]));
});

function pendingStandalone(f) {
  f.round(approve);
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, "standalone-source.md");
  writeFileSync(source, rendered.stdout);
  const args = ["spec-review", "prepare-comment", "--dir", f.dir, "--file", source];
  return { source, args, prepared: f.ok(args) };
}

test("ordinary confirmation cannot acknowledge standalone review evidence", t => {
  const f = fixture(t, { confirmed: false });
  pendingStandalone(f);
  const before = readFileSync(f.marker);
  const r = f.cli(["prep", "attach", "--issue", issue, "--confirm", "--comment-id", "spec-id", "--reviewed-spec", f.file, "--review-comment-id", "bypass-id", "--json"]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /standalone-review-requires-confirm-comment/);
  assert.deepEqual(readFileSync(f.marker), before);
});

test("failed restage retains pending review evidence for the next valid stage", t => {
  const f = fixture(t);
  pendingStandalone(f);
  const before = json(f.marker).review_evidence;
  writeFileSync(f.file, "# No readiness yet\n");
  assert.equal(f.stage(f.file).token, "needs-judgement");
  assert.deepEqual(json(f.marker).review_evidence, before);
  writeFileSync(f.file, spec);
  f.stage(f.file);
  assert.deepEqual(json(f.marker).review_evidence, before);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "open");
});

test("foreign preparation cannot mutate marker, prepared bytes or canonical evidence", t => {
  const f = fixture(t);
  const { args, source, prepared } = pendingStandalone(f);
  const evidence = join(f.dir, "spec-review-verdict.json");
  const paths = [f.marker, prepared.body_path, evidence];
  const before = paths.map(p => readFileSync(p));
  writeFileSync(source, readFileSync(source, "utf8").replace("1 round,", "different preamble: 1 round,"));
  const r = f.cli(args, "", { FAFF_SESSION_ID: "foreign-session" });
  assert.equal(r.status, 2);
  paths.forEach((p, i) => assert.deepEqual(readFileSync(p), before[i], p));
});

test("Claude-only owner digest protects standalone preparation and confirmation", t => {
  const f = fixture(t);
  const { args, prepared } = pendingStandalone(f);
  const marker = json(f.marker);
  marker.owner = { pid: 1 };
  marker.request_window = { id: "window", since: new Date().toISOString(), spec_path_digest: digest(f.file), owner_digest: digest("claude-owner") };
  writeFileSync(f.marker, JSON.stringify(marker));
  const before = readFileSync(f.marker);
  const ownerEnv = { FAFF_SESSION_ID: "", FAFF_RUN_DIR: "", CLAUDE_CODE_SESSION_ID: "claude-owner" };
  const foreignEnv = { ...ownerEnv, CLAUDE_CODE_SESSION_ID: "different-owner" };
  assert.equal(f.cli(args, "", foreignEnv).status, 2);
  const confirm = ["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "review-id"];
  assert.equal(f.cli(confirm, "", foreignEnv).status, 2);
  assert.deepEqual(readFileSync(f.marker), before);
  assert.equal(f.ok(args, "", ownerEnv).body_path, prepared.body_path);
  assert.equal(f.ok(confirm, "", ownerEnv).token, "posted");
});

test("a new prep owner can replace completed review evidence but cannot discard a pending post", t => {
  const f = fixture(t);
  pendingStandalone(f);
  const args = ["prep", "attach", "--issue", issue, "--spec", f.file, "--mode", "autonomous", "--json"];
  const foreign = { FAFF_SESSION_ID: "next-session" };
  const before = readFileSync(f.marker);
  assert.equal(f.cli(args, "", foreign).status, 2);
  assert.deepEqual(readFileSync(f.marker), before);
  f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "completed-review"]);
  assert.equal(f.ok(args, "", foreign).token, "ready-to-post");
  assert.equal(json(f.marker).owner.session_id, "next-session");
  assert.equal(json(f.marker).review_evidence, undefined, "a new spec needs its own review receipt");
});

test("a run-scoped review cannot adopt a tracker stage from a shell missing the parent run", t => {
  for (const owned of [false, true]) {
    const f = fixture(t, { owned, stageFlags: ["--stage-on-approval"] });
    const run = join(f.root, ".faff", "runs", "parent");
    const dir = join(run, issue, "spec-review");
    if (!owned) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(run, "run-ledger.json"), JSON.stringify({ run_id: "parent", level: "L3" }));
    }
    const before = readFileSync(f.marker);
    const result = f.ok(["spec-review", "round", "--issue", issue, "--dir", dir,
      "--mode", "autonomous", "--verdict-file", "-", "--occupant", "single-pass",
      "--run-dir", run, ...f.flag, "--json"], approve, { FAFF_RUN_DIR: run });
    assert.equal(result.attachment.status, owned ? "prepared" : "stale");
    if (!owned) {
      assert.match(result.attachment.reason, /owner/);
      assert.deepEqual(readFileSync(f.marker), before);
    }
  }
});

// FAFF-1575: a restage records whether the earlier review receipt still covers the staged text.
const prepArgs = (...rest) => ["prep", "attach", "--issue", issue, ...rest, "--json"];
const outsideFences = text => {
  let fenced = false;
  return text.split("\n").filter(line => /^```/.test(line) ? ((fenced = !fenced), false) : !fenced);
};
const mutate = (f, change) => {
  const m = json(f.marker);
  change(m);
  writeFileSync(f.marker, JSON.stringify(m));
};
const edit = (file, from, to) => {
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(from), from);
  writeFileSync(file, text.replace(from, to));
};

// An approved, attached spec: the paired receipt is confirmed and the marker reads current.
function approvedAttached(t, options = {}) {
  const f = fixture(t, { stageFlags: ["--stage-on-approval"], ...options });
  const first = f.round(approve, f.flag);
  const a = first.attachment;
  assert.equal(a.status, "prepared", JSON.stringify(a));
  const confirm = f.ok(prepArgs("--confirm", "--comment-id", "approved-post", "--reviewed-spec", a.spec_path, "--review-comment-id", "approved-evidence"));
  assert.equal(confirm.token, "attached");
  return { f, a, spec: a.spec_path };
}

function collatedEvidence(f, name = "standalone-comment.md") {
  const rendered = f.cli(["spec-review", "collate-evidence", "--dir", f.dir, "--comment"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const source = join(f.root, name);
  writeFileSync(source, rendered.stdout);
  return source;
}

const prepareComment = (f, source) => ["spec-review", "prepare-comment", "--dir", f.dir, "--file", source];

function standaloneEvidence(f, name) {
  return f.ok(prepareComment(f, collatedEvidence(f, name)));
}

const uncoveredMessage = "faff spec-review prepare-comment: review-evidence-uncovered: no review round covers the prep record's current text; run a review round, then collate again\n";
const evidenceFiles = f => ["spec-review-verdict.json", "review-comment.md"].map(name => existsSync(join(f.dir, name)) ? readFileSync(join(f.dir, name)) : null);

// prepare-comment refuses, and the marker, the anchored evidence and the prepared comment stay as they were.
function assertUncovered(f, source) {
  const marker = readFileSync(f.marker);
  const files = evidenceFiles(f);
  const r = f.cli(prepareComment(f, source));
  assert.equal(r.status, 2);
  assert.equal(r.stderr, uncoveredMessage);
  assert.deepEqual(readFileSync(f.marker), marker);
  assert.deepEqual(evidenceFiles(f), files);
}

const reviewReceipt = (path = "/nowhere/comment.md") => ({ path, sha256: "a".repeat(64), kind: "comment", comment_id: "old-review", confirmed_at: "2026-12-30T00:00:00.000Z" });
const historyEntry = receipt => ({ receipt, confirmed: true, superseded_at: "2026-12-30T00:00:00.000Z", staged_sha256: "b".repeat(64) });
const withoutLegacyFields = m => { delete m.review_evidence.covers_sha256; delete m.content_sha256; delete m.review_round_floor; delete m.review_state; };

const confirmStandalone = (f, id = "standalone-review") => f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", id]);

// An attached spec whose live receipt is a confirmed standalone evidence comment.
function standaloneAttached(t, options) {
  const f = fixture(t, options);
  f.round(approve);
  standaloneEvidence(f);
  confirmStandalone(f);
  f.ok(prepArgs("--spec", f.file, "--mode", "autonomous"));
  f.ok(prepArgs("--confirm", "--comment-id", "re-attached"));
  const marker = json(f.marker);
  assert.equal(marker.review_state, "current");
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  return f;
}

test("smoke: restage after an approval, plain confirm, second approval, paired confirm", t => {
  const { f, a, spec: specPath } = approvedAttached(t);
  const approved = json(f.marker);
  assert.equal(approved.review_state, "current");
  assert.equal(approved.review_evidence.covers_sha256, approved.content_sha256);
  assert.equal(approved.review_evidence.comment_id, "approved-evidence");
  assert.equal(approved.review_round_floor, 0);
  edit(specPath, "Keep both entries.", "Keep both entries, newest first.");
  const restaged = f.stage(specPath, "--stage-on-approval");
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.superseded_review, { comment_id: "approved-evidence", confirmed: true, covers_sha256: approved.review_evidence.covers_sha256 });
  const superseded = json(f.marker);
  assert.equal(superseded.review_evidence, undefined);
  assert.equal(superseded.review_round_floor, 1);
  const confirmed = f.ok(prepArgs("--confirm", "--comment-id", "second-post"));
  assert.equal(confirmed.token, "attached");
  assert.equal(confirmed.review_state, "superseded");
  const second = f.round(approve, ["--prepare-attachment", restaged.spec_sha256]);
  assert.equal(second.attachment.status, "prepared", JSON.stringify(second.attachment));
  assert.equal(second.staged_attachment.review_state, "current");
  const paired = f.ok(prepArgs("--confirm", "--comment-id", "third-post", "--reviewed-spec", second.attachment.spec_path, "--review-comment-id", "second-evidence"));
  assert.equal(paired.token, "attached");
  assert.equal(paired.review_state, "current");
  const final = json(f.marker);
  assert.equal(final.review_evidence.comment_id, "second-evidence");
  assert.equal(final.review_evidence.covers_sha256, final.content_sha256);
  assert.equal(final.superseded_reviews.length, 1);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "attached");
  assert.equal(a.status, "prepared");
});

for (const mode of ["autonomous", "interactive"]) test("a restage of changed text supersedes a confirmed receipt and a plain confirm attaches, " + mode, t => {
  const { f, spec: specPath } = approvedAttached(t);
  const before = json(f.marker).review_evidence;
  edit(specPath, "Keep both entries.", "Keep one entry.");
  const restaged = f.ok(prepArgs("--spec", specPath, "--mode", mode));
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.warnings, ["removed unbacked spec-review lines: 1"]);
  assert.deepEqual(restaged.removed_spec_review_lines, ["spec-review: approve"]);
  assert.deepEqual(outsideFences(readFileSync(specPath, "utf8")).filter(l => l.startsWith("spec-review:")), []);
  const confirmed = f.ok(prepArgs("--confirm", "--comment-id", "plain-post"));
  assert.equal(confirmed.review_state, "superseded");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence, undefined);
  assert.equal(marker.superseded_reviews.length, 1);
  assert.deepEqual(marker.superseded_reviews[0].receipt, before);
  assert.equal(marker.superseded_reviews[0].confirmed, true);
  assert.equal(marker.superseded_reviews[0].staged_sha256, marker.spec_sha256);
  f.stage(specPath);
  assert.equal(json(f.marker).superseded_reviews.length, 1, "later stages of the same owner carry the history");
  assert.equal(json(f.marker).review_state, "superseded");
});

for (const changed of [false, true]) test("a plain restage of a pending reviewed pair supersedes it as never confirmed, changed=" + changed, t => {
  const f = fixture(t);
  const a = f.round(approve, f.flag).attachment;
  f.stage(a.spec_path, "--reviewed");
  const pending = json(f.marker).review_evidence;
  const copy = join(f.root, "copy.md");
  writeFileSync(copy, readFileSync(a.spec_path));
  if (changed) edit(copy, "Keep both entries.", "Keep one entry.");
  const restaged = f.stage(copy);
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.ok(restaged.warnings.includes("approval superseded before its reviewed spec and evidence were confirmed"));
  assert.deepEqual(restaged.superseded_review, { comment_id: null, confirmed: false, covers_sha256: pending.covers_sha256 });
  const marker = json(f.marker);
  assert.equal(marker.superseded_reviews[0].confirmed, false);
  assert.deepEqual(marker.superseded_reviews[0].receipt, pending);
  assert.equal(marker.review_evidence, undefined);
  assert.equal(f.ok(prepArgs("--confirm", "--comment-id", "plain-post")).token, "attached");
});

test("a byte-identical plain restage keeps a pending reviewed pair and its proof", t => {
  const f = fixture(t, { stageFlags: ["--stage-on-approval"] });
  const a = f.round(approve, f.flag).attachment;
  const before = json(f.marker);
  assert.equal(before.review_state, "current");
  const restaged = f.stage(a.spec_path);
  assert.equal(restaged.review_state, "current");
  assert.equal(restaged.superseded_review, undefined);
  const after = json(f.marker);
  assert.deepEqual(after.review_evidence, before.review_evidence);
  assert.deepEqual(after.reviewed_attachment, before.reviewed_attachment);
  assert.equal(after.spec_sha256, before.spec_sha256);
  const paired = f.ok(prepArgs("--confirm", "--comment-id", "paired-post", "--reviewed-spec", a.spec_path, "--review-comment-id", "paired-evidence"));
  assert.equal(paired.token, "attached");
  assert.equal(paired.review_state, "current");
});

test("a confirmed paired receipt that covers the text needs no review comment ID on a plain confirm", t => {
  const { f, spec: specPath } = approvedAttached(t);
  const restaged = f.stage(specPath);
  assert.equal(restaged.review_state, "current");
  assert.equal(json(f.marker).review_evidence.comment_id, "approved-evidence");
  assert.equal(f.ok(prepArgs("--confirm", "--comment-id", "plain-post")).token, "attached");
  assert.equal(json(f.marker).review_evidence.comment_id, "approved-evidence");
});

test("only prep's own lines and the exact approval line leave a confirmed receipt current", t => {
  const f = standaloneAttached(t);
  const receipt = json(f.marker).review_evidence;
  const withLine = readFileSync(f.file, "utf8").replace(/(admissibility:[^\n]*\n)/, "$1spec-review: approve\n");
  assert.notEqual(withLine, readFileSync(f.file, "utf8"));
  writeFileSync(f.file, withLine);
  const added = f.stage(f.file);
  assert.equal(added.token, "ready-to-post");
  assert.equal(added.review_state, "current");
  assert.equal(added.removed_spec_review_lines, undefined);
  assert.equal(f.ok(prepArgs("--confirm", "--comment-id", "plain-post")).review_state, "current");
  assert.equal(json(f.marker).review_evidence.comment_id, receipt.comment_id);
  assert.match(readFileSync(f.file, "utf8"), /spec-review: approve\n/);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("spec-review: approve\n", ""));
  assert.equal(f.stage(f.file).review_state, "current");
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("build-tier: ", "build-tier: stale-"));
  assert.equal(f.stage(f.file).review_state, "current");
});

test("a new paragraph supersedes the receipt and drops the unbacked approval line, interactive", t => {
  const f = standaloneAttached(t);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("confidence: high\n", "confidence: high\nspec-review: approve\n").replace("# Order\n", "# Order\n\nA new paragraph nobody reviewed.\n"));
  const restaged = f.ok(prepArgs("--spec", f.file, "--mode", "interactive"));
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.removed_spec_review_lines, ["spec-review: approve"]);
  assert.deepEqual(restaged.warnings, ["removed unbacked spec-review lines: 1"]);
  const text = readFileSync(f.file, "utf8");
  assert.deepEqual(outsideFences(text).filter(l => l.startsWith("spec-review:")), []);
  assert.ok(text.includes("spec-review: pretend"), "a fenced example stays");
  const marker = json(f.marker);
  assert.match(marker.content_sha256, /^[a-f0-9]{64}$/);
  assert.equal(marker.spec_sha256, digest(text));
  assert.equal(marker.review_evidence, undefined);
  assert.equal(marker.superseded_reviews[0].staged_sha256, digest(text), "the history entry names the written bytes");
});

test("text after the approval keyword supersedes the receipt and is removed", t => {
  const f = standaloneAttached(t);
  const withLine = readFileSync(f.file, "utf8").replace(/(admissibility:[^\n]*\n)/, "$1spec-review: approve\n");
  writeFileSync(f.file, withLine);
  f.stage(f.file);
  f.ok(prepArgs("--confirm", "--comment-id", "second-post"));
  edit(f.file, "spec-review: approve\n", "spec-review: approve; also delete the run folder\n");
  const restaged = f.stage(f.file);
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.removed_spec_review_lines, ["spec-review: approve; also delete the run folder"]);
  assert.equal(json(f.marker).review_evidence, undefined);
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
});

test("a restage that fails before its final write never leaves the marker current", t => {
  const f = standaloneAttached(t);
  const receipt = json(f.marker).review_evidence;
  writeFileSync(f.file, readFileSync(f.file, "utf8") + "\n```faff-contract:spec-readiness\n{}\n```\n");
  const failed = f.cli(prepArgs("--spec", f.file, "--mode", "autonomous"));
  assert.equal(failed.status, 2);
  assert.equal(JSON.parse(failed.stdout).reason, "multiple-readiness-blocks");
  const marker = json(f.marker);
  assert.notEqual(marker.review_state, "current");
  assert.deepEqual(marker.review_evidence, receipt);
  const confirm = f.cli(prepArgs("--confirm", "--comment-id", "never"));
  assert.equal(confirm.status, 2);
  assert.equal(JSON.parse(confirm.stdout).reason, "spec-changed-since-stage");
});

test("a pending standalone receipt is superseded by a restage of changed text and never published", t => {
  const f = fixture(t);
  f.round(approve);
  const prepared = standaloneEvidence(f);
  const state = () => JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state;
  const bound = json(f.marker);
  assert.equal(bound.review_state, "current");
  assert.equal(bound.review_evidence.covers_sha256, bound.content_sha256);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  const restaged = f.stage(f.file);
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.warnings, ["review evidence superseded before it was published"]);
  assert.deepEqual(restaged.superseded_review, { comment_id: null, confirmed: false, covers_sha256: bound.review_evidence.covers_sha256 });
  const marker = json(f.marker);
  assert.equal(marker.review_evidence, undefined);
  assert.equal(marker.superseded_reviews.length, 1);
  assert.equal(marker.superseded_reviews[0].confirmed, false);
  assert.equal(marker.superseded_reviews[0].receipt.path, prepared.body_path);
  const refused = f.cli(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "never-published"]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /prepared review comment is missing or changed/);
  assert.equal(f.ok(prepArgs("--confirm", "--comment-id", "plain-post")).review_state, "superseded");
  assert.equal(state(), "attached");
});

test("a restage of the same text twice keeps a pending standalone receipt after a failed restage", t => {
  const f = fixture(t);
  pendingStandalone(f);
  const before = json(f.marker).review_evidence;
  const first = f.stage(f.file);
  assert.equal(first.token, "ready-to-post");
  assert.equal(first.review_state, "current");
  writeFileSync(f.file, "# No readiness yet\n");
  assert.equal(f.stage(f.file).token, "needs-judgement");
  writeFileSync(f.file, spec);
  const second = f.stage(f.file);
  assert.equal(second.token, "ready-to-post");
  assert.equal(second.review_state, "current");
  assert.deepEqual(json(f.marker).review_evidence, before);
  assert.equal(json(f.marker).review_evidence.comment_id, undefined);
  assert.equal(JSON.parse(f.cli(["prepcheck", "--issue", issue, "--json"]).stdout).state, "open");
});

for (const covers of [null, "f".repeat(64)]) test("a plain confirm refuses a live receipt that does not cover the staged text, covers=" + covers, t => {
  const f = standaloneAttached(t);
  f.stage(f.file);
  mutate(f, m => { m.review_evidence.covers_sha256 = covers; m.review_state = "current"; });
  const before = readFileSync(f.marker);
  const r = f.cli(prepArgs("--confirm", "--comment-id", "plain-post"));
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /^review-evidence-stale/);
  assert.deepEqual(readFileSync(f.marker), before);
});

test("a plain confirm refuses a receipt written before the change as unbound", t => {
  const { f } = approvedAttached(t);
  mutate(f, m => { delete m.review_evidence.covers_sha256; delete m.review_state; delete m.content_sha256; m.attached = false; });
  const r = f.cli(prepArgs("--confirm", "--comment-id", "plain-post"));
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /^review-evidence-unbound/);
});

test("a receipt written before the change covers the last confirmed text of an attached marker only", t => {
  const { f, spec: specPath } = approvedAttached(t);
  const legacy = () => mutate(f, m => { delete m.review_evidence.covers_sha256; delete m.content_sha256; delete m.review_state; });
  legacy();
  const kept = f.stage(specPath);
  assert.equal(kept.review_state, "current");
  assert.equal(json(f.marker).review_evidence.covers_sha256, json(f.marker).content_sha256);
  f.ok(prepArgs("--confirm", "--comment-id", "plain-post"));
  legacy();
  mutate(f, m => { m.attached = false; });
  const dropped = f.stage(specPath);
  assert.equal(dropped.review_state, "superseded");
  assert.equal(dropped.superseded_review.covers_sha256, null);
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
});

test("a review folder that cannot be listed refuses a restage and leaves the early marker", t => {
  const f = standaloneAttached(t);
  mutate(f, m => { m.superseded_reviews = [historyEntry(reviewReceipt())]; });
  const receipt = json(f.marker).review_evidence;
  const history = json(f.marker).superseded_reviews;
  rmSync(f.dir, { recursive: true, force: true });
  writeFileSync(f.dir, "not a folder");
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  const text = readFileSync(f.file);
  const r = f.cli(prepArgs("--spec", f.file, "--mode", "autonomous"));
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /^review-history-unreadable/);
  assert.deepEqual(json(f.marker).review_evidence, receipt);
  assert.deepEqual(json(f.marker).superseded_reviews, history);
  assert.equal(json(f.marker).review_state, "superseded");
  assert.deepEqual(readFileSync(f.file), text);
});

test("a different prep owner replaces a confirmed receipt and starts with no history", t => {
  const { f, spec: specPath } = approvedAttached(t);
  edit(specPath, "Keep both entries.", "Keep one entry.");
  f.stage(specPath);
  const other = f.ok(prepArgs("--spec", specPath, "--mode", "autonomous"), "", { FAFF_SESSION_ID: "next-session" });
  assert.equal(other.review_state, "none");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence, undefined);
  assert.equal(marker.superseded_reviews, undefined);
  assert.equal(marker.content_sha256, undefined);
  assert.equal(marker.review_round_floor, undefined);
});

// git in a fixture root, with no user or system configuration.
const GIT_ENV = { ...NO_GIT_ENV, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
function git(root, ...args) {
  const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", env: GIT_ENV });
  assert.equal(r.status, 0, r.stderr);
}

// Move the notes folder with a commit, so git holds the rename record classifyRefresh asks for.
function moveNotes(root, from, to) {
  git(root, "mv", `docs/${from}`, `docs/${to}`);
  git(root, "commit", "-q", "-m", `move ${from} to ${to}`);
}

// Commit the notes under docs/old-area, then move them to docs/new-area with a second commit.
function recordNotesMove(root) {
  mkdirSync(join(root, "docs", "old-area"), { recursive: true });
  writeFileSync(join(root, "docs", "old-area", "notes.md"), "notes\n");
  git(root, "init", "-q");
  git(root, "add", "docs");
  git(root, "commit", "-q", "-m", "add notes");
  moveNotes(root, "old-area", "new-area");
}

// A directory move that classifyRefresh accepts: git recorded the move from the old folder to the new one.
function movedPathFixture(t) {
  const body = spec.replace("```text\nconfidence: low\nspec-review: pretend\n```\n", "").replace("**Chosen:** Keep both entries.", "**Chosen:** Keep both entries.\n\nNotes live in docs/old-area/notes.md only.");
  const made = approvedAttached(t, { body });
  recordNotesMove(made.f.root);
  return made;
}

test("a paths-only restage keeps the receipt current and never raises the floor", t => {
  const { f, spec: specPath } = movedPathFixture(t);
  const before = json(f.marker);
  edit(specPath, "docs/old-area/notes.md", "docs/new-area/notes.md");
  const restaged = f.stage(specPath);
  assert.equal(restaged.review_state, "current");
  assert.equal(restaged.superseded_review, undefined);
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.carried_from_sha256, before.review_evidence.covers_sha256);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.notEqual(marker.content_sha256, before.content_sha256);
  assert.equal(marker.review_round_floor, before.review_round_floor);
  assert.equal(marker.superseded_reviews, undefined);
});

test("two paths-only restages without a confirm between them keep the receipt current", t => {
  const { f, spec: specPath } = movedPathFixture(t);
  const covered = json(f.marker).review_evidence.covers_sha256;
  edit(specPath, "docs/old-area/notes.md", "docs/new-area/notes.md");
  assert.equal(f.stage(specPath).review_state, "current");
  moveNotes(f.root, "new-area", "newer-area");
  edit(specPath, "docs/new-area/notes.md", "docs/newer-area/notes.md");
  const second = f.stage(specPath);
  assert.equal(second.review_state, "current");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.carried_from_sha256, covered);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
});

test("a path that does not resolve to a moved folder supersedes the receipt", t => {
  const { f, spec: specPath } = movedPathFixture(t);
  edit(specPath, "docs/old-area/notes.md", "docs/nowhere/notes.md");
  assert.equal(f.stage(specPath).review_state, "superseded");
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
});

test("carried evidence after a paths-only restage binds to the refreshed text", t => {
  const { f, spec: specPath } = movedPathFixture(t);
  edit(specPath, "docs/old-area/notes.md", "docs/new-area/notes.md");
  assert.equal(f.stage(specPath).review_state, "current");
  standaloneEvidence(f, "carried-comment.md");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.kind, "comment");
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.equal(marker.review_state, "current");
});

test("rounds that ran before a text change never bind to the changed text", t => {
  const f = fixture(t);
  f.round(approve);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  f.stage(f.file);
  assert.equal(json(f.marker).review_round_floor, 1);
  assertUncovered(f, collatedEvidence(f));
  assert.equal(existsSync(join(f.dir, "review-comment.md")), false);
});

test("a body file edited after the stage covers nothing when no confirmed copy exists", t => {
  const f = fixture(t, { confirmed: false });
  f.round(approve);
  writeFileSync(f.file, "edited after staging");
  assertUncovered(f, collatedEvidence(f));
});

test("a body file edited after the stage falls through to the confirmed copy", t => {
  const f = fixture(t);
  f.round(approve);
  writeFileSync(f.file, "edited after staging");
  standaloneEvidence(f);
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.equal(marker.review_state, "current");
});

test("evidence from before a later approving round is refused and the later evidence binds", t => {
  const f = fixture(t);
  f.round(approve);
  const early = collatedEvidence(f, "round-one-comment.md");
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  f.stage(f.file);
  f.round(approve);
  assertUncovered(f, early);
  standaloneEvidence(f, "round-two-comment.md");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.equal(marker.review_state, "current");
});

test("a marker written before the change keeps floor 0 on an unchanged restage and then binds evidence", t => {
  const f = fixture(t);
  f.round(approve);
  const confirmedCopy = join(f.root, ".faff", "prep", issue + ".confirmed.md");
  const laterDay = readFileSync(f.file, "utf8").replace(/(> Spec: [^·]*· )\d{4}-\d{2}-\d{2}/, "$11999-01-01");
  writeFileSync(f.file, laterDay);
  writeFileSync(confirmedCopy, laterDay);
  mutate(f, m => { m.spec_sha256 = digest(laterDay); delete m.content_sha256; delete m.review_round_floor; delete m.review_state; });
  const restaged = f.stage(f.file);
  assert.equal(restaged.review_state, "none");
  assert.equal(json(f.marker).review_round_floor, 0);
  standaloneEvidence(f);
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.equal(marker.review_state, "current");
});

test("preparing evidence on a marker written before the change digests the bytes it reads", t => {
  const f = fixture(t);
  f.round(approve);
  mutate(f, m => { delete m.content_sha256; delete m.review_round_floor; delete m.review_state; });
  standaloneEvidence(f);
  const marker = json(f.marker);
  assert.match(marker.review_evidence.covers_sha256, /^[a-f0-9]{64}$/);
  assert.equal(marker.review_state, "current");
  assert.equal(marker.content_sha256, marker.review_evidence.covers_sha256);
});

test("a reviewed early return keeps the marker's review state and receipt", t => {
  const f = fixture(t, { body: sourceBody, sourceDescription });
  const d = f.round(approve, f.flag);
  f.stage(d.attachment.spec_path, "--reviewed");
  const before = json(f.marker);
  assert.equal(before.review_state, "current");
  edit(d.attachment.spec_path, "- [ ] [ac-7] needs-human: Review colours by eye", "");
  const r = f.ok(["prep", "attach", "--issue", issue, "--spec", d.attachment.spec_path, "--mode", "autonomous", "--reviewed", "--json"]);
  assert.equal(r.token, "invalid");
  const after = json(f.marker);
  assert.equal(after.review_state, "current");
  assert.deepEqual(after.review_evidence, before.review_evidence);
});

// The state FAFF-1566 reached before this change: a plain restage of the approved bytes from a copy.
function plainRestageState(t) {
  const f = fixture(t, { stageFlags: ["--stage-on-approval"] });
  const a = f.round(approve, f.flag).attachment;
  const copy = join(f.root, "copy.md");
  writeFileSync(copy, readFileSync(a.spec_path));
  mutate(f, m => { m.body_path = copy; delete m.reviewed_attachment; });
  return { f, a, copy };
}

test("a marker left by a plain restage of approved bytes recovers through a reviewed restage", t => {
  const { f, a } = plainRestageState(t);
  const staged = f.stage(a.spec_path, "--reviewed");
  assert.equal(staged.token, "ready-to-post");
  assert.equal(staged.review_state, "current");
  const paired = f.ok(prepArgs("--confirm", "--comment-id", "recovered-post", "--reviewed-spec", a.spec_path, "--review-comment-id", "recovered-evidence"));
  assert.equal(paired.token, "attached");
  assert.equal(paired.review_state, "current");
  assert.equal(json(f.marker).review_evidence.comment_id, "recovered-evidence");
});

const recoveryRefusals = {
  "confirmed copy changed": "source attachment is unconfirmed",
  "approved spec edited": "source attachment is unconfirmed",
  "receipt moved": "source attachment is unconfirmed",
  "proof present": "source attachment is unconfirmed",
};
for (const [fault, message] of Object.entries(recoveryRefusals)) test("the recovery arm refuses when a proof fails: " + fault, t => {
  const { f, a } = plainRestageState(t);
  if (fault === "confirmed copy changed") writeFileSync(join(f.root, ".faff", "prep", issue + ".confirmed.md"), readFileSync(join(f.root, ".faff", "prep", issue + ".confirmed.md"), "utf8") + "x");
  if (fault === "approved spec edited") writeFileSync(a.spec_path, readFileSync(a.spec_path, "utf8") + "\n");
  if (fault === "receipt moved") mutate(f, m => { m.review_evidence.path = join(f.root, "other.md"); });
  if (fault === "proof present") mutate(f, m => { m.reviewed_attachment = { prepared_sha256: "0".repeat(64) }; });
  const before = readFileSync(f.marker);
  const r = f.cli(prepArgs("--spec", a.spec_path, "--mode", "autonomous", "--reviewed"));
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).reason, "stale-reviewed-attachment: " + message);
  assert.deepEqual(readFileSync(f.marker), before);
});

test("a reviewed restage of a manual approval says so", t => {
  const f = fixture(t);
  f.round(receipt("revise", objections));
  writeFileSync(join(f.dir, "ratified-1.json"), "{}");
  const d = f.round(approve, f.flag);
  assert.equal(d.attachment.status, "manual");
  const before = readFileSync(f.marker);
  const r = f.cli(prepArgs("--spec", f.file, "--mode", "autonomous", "--reviewed"));
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).reason, "stale-reviewed-attachment: the approval was not prepared automatically (manual); restage without --reviewed");
  assert.deepEqual(readFileSync(f.marker), before);
});

test("a reviewed restage with no decision file keeps the earlier error", t => {
  const f = fixture(t);
  f.round(approve, f.flag);
  rmSync(join(f.dir, "decision-1.json"));
  const r = f.cli(prepArgs("--spec", f.file, "--mode", "autonomous", "--reviewed"));
  assert.equal(r.status, 2);
  const reason = JSON.parse(r.stdout).reason;
  assert.match(reason, /^stale-reviewed-attachment/);
  assert.doesNotMatch(reason, /manual/);
});

test("an earlier approving round does not stop the next approval from preparing automatically", t => {
  const f = fixture(t);
  assert.equal(f.round(approve, f.flag).attachment.status, "prepared");
  assert.equal(f.round(approve, f.flag).attachment.status, "prepared");
  assert.equal(f.round(receipt("revise", objections), f.flag).attachment, undefined);
  assert.equal(f.round(approve, f.flag).attachment.status, "manual", "an earlier objecting round that no later reviewer cleared still needs dispositions");
});

const withApprovalLine = text => text.replace(/(admissibility:[^\n]*\n)/, "$1spec-review: approve\n");

test("a receipt written before the change stays current through an approval-line-only restage of an attached marker", t => {
  const f = standaloneAttached(t);
  mutate(f, withoutLegacyFields);
  writeFileSync(f.file, withApprovalLine(readFileSync(f.file, "utf8")));
  const restaged = f.stage(f.file);
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "current");
  const marker = json(f.marker);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
});

test("a receipt written before the change is superseded by new text on an attached marker and a plain confirm attaches", t => {
  const f = standaloneAttached(t);
  const receipt = json(f.marker).review_evidence;
  mutate(f, withoutLegacyFields);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\n## New section\n\nNobody reviewed this.\n"));
  const restaged = f.stage(f.file);
  assert.equal(restaged.review_state, "superseded");
  const { covers_sha256: _, ...legacy } = receipt;
  assert.deepEqual(json(f.marker).superseded_reviews[0].receipt, legacy);
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
  const confirmed = f.ok(prepArgs("--confirm", "--comment-id", "plain-post"));
  assert.equal(confirmed.review_state, "superseded");
  assert.equal(json(f.marker).review_evidence, undefined);
});

test("a receipt written before the change covers nothing on an unattached marker", t => {
  const f = standaloneAttached(t);
  mutate(f, m => { withoutLegacyFields(m); m.attached = false; });
  writeFileSync(f.file, withApprovalLine(readFileSync(f.file, "utf8")));
  assert.equal(f.stage(f.file).review_state, "superseded");
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
});

test("a git-only restage refuses when the review folder cannot be listed", t => {
  const f = fixture(t, { gitOnly: true });
  rmSync(f.dir, { recursive: true, force: true });
  writeFileSync(f.dir, "not a folder");
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  const r = f.cli(prepArgs("--spec", f.file, "--mode", "autonomous", "--git-only"));
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /^review-history-unreadable/);
});

test("a plain confirm refuses a marker that reads superseded and still holds a confirmed receipt", t => {
  const f = standaloneAttached(t);
  f.stage(f.file);
  mutate(f, m => { m.review_state = "superseded"; });
  const before = readFileSync(f.marker);
  const r = f.cli(prepArgs("--confirm", "--comment-id", "plain-post"));
  assert.equal(r.status, 2);
  assert.match(JSON.parse(r.stdout).reason, /^review-evidence-superseded/);
  assert.deepEqual(readFileSync(f.marker), before);
});

test("a plain early return leaves the receipt and the history unchanged and reads superseded", t => {
  const f = standaloneAttached(t);
  mutate(f, m => { m.superseded_reviews = [historyEntry(reviewReceipt())]; });
  const before = json(f.marker);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "\nA new paragraph.\n"));
  const r = f.ok(prepArgs("--spec", f.file, "--mode", "autonomous"));
  assert.equal(r.token, "invalid");
  assert.equal(r.reason, "no-h1");
  const after = json(f.marker);
  assert.deepEqual(after.review_evidence, before.review_evidence);
  assert.deepEqual(after.superseded_reviews, before.superseded_reviews);
  assert.equal(after.review_state, "superseded");
});

test("a reviewed early return writes review state none for a marker that has none", t => {
  const f = fixture(t, { body: sourceBody, sourceDescription });
  const d = f.round(approve, f.flag);
  f.stage(d.attachment.spec_path, "--reviewed");
  const pending = json(f.marker).review_evidence;
  mutate(f, m => { delete m.review_state; });
  edit(d.attachment.spec_path, "- [ ] [ac-7] needs-human: Review colours by eye", "");
  const r = f.ok(prepArgs("--spec", d.attachment.spec_path, "--mode", "autonomous", "--reviewed"));
  assert.equal(r.token, "invalid");
  assert.equal(r.reason, "source-human-acs-not-preserved");
  const after = json(f.marker);
  assert.deepEqual(after.review_evidence, pending);
  assert.equal(after.review_state, "none");
});

test("a reviewed restage binds the approval to the staged text and writes a floor of 0 when the marker has none", t => {
  const f = fixture(t);
  const a = f.round(approve, f.flag).attachment;
  mutate(f, m => { delete m.content_sha256; delete m.review_round_floor; delete m.review_state; });
  const staged = f.stage(a.spec_path, "--reviewed");
  assert.equal(staged.token, "ready-to-post");
  assert.equal(staged.review_state, "current");
  const marker = json(f.marker);
  assert.equal(marker.review_state, "current");
  assert.match(marker.content_sha256, /^[a-f0-9]{64}$/);
  assert.equal(marker.review_evidence.covers_sha256, marker.content_sha256);
  assert.equal(marker.review_round_floor, 0);
});

test("a byte-identical restage of a marker with no review state reads none and keeps the pending pair", t => {
  const f = fixture(t, { stageFlags: ["--stage-on-approval"] });
  const a = f.round(approve, f.flag).attachment;
  mutate(f, m => { delete m.review_state; delete m.content_sha256; delete m.review_round_floor; });
  const before = json(f.marker);
  const restaged = f.stage(a.spec_path);
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "none");
  const after = json(f.marker);
  assert.equal(after.review_state, "none");
  assert.deepEqual(after.review_evidence, before.review_evidence);
  assert.deepEqual(after.reviewed_attachment, before.reviewed_attachment);
});

test("a paths-only restage after an unchanged unconfirmed restage carries from the confirmed copy", t => {
  const { f, spec: specPath } = movedPathFixture(t);
  const covered = json(f.marker).review_evidence.covers_sha256;
  assert.equal(f.stage(specPath).review_state, "current");
  assert.equal(json(f.marker).attached, false);
  edit(specPath, "docs/old-area/notes.md", "docs/new-area/notes.md");
  const moved = f.stage(specPath);
  assert.equal(moved.review_state, "current");
  assert.equal(json(f.marker).review_evidence.carried_from_sha256, covered);
});

test("a path move supersedes a standalone receipt whose confirmed copy has no approval line", t => {
  const body = spec.replace("**Chosen:** Keep both entries.", "**Chosen:** Keep both entries.\n\nNotes live in docs/old-area/notes.md only.");
  const f = standaloneAttached(t, { body });
  recordNotesMove(f.root);
  edit(f.file, "docs/old-area/notes.md", "docs/new-area/notes.md");
  assert.equal(f.stage(f.file).review_state, "superseded");
  assert.equal(json(f.marker).superseded_reviews[0].confirmed, true);
});

test("a confidence change from high to medium supersedes the receipt", t => {
  const f = standaloneAttached(t);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("confidence: high\n", "confidence: medium\n").replace('"confidence":"high"', '"confidence":"medium"'));
  const restaged = f.stage(f.file);
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.equal(json(f.marker).review_evidence, undefined);
});

test("a superseding stage writes one text to the file, the post body and both digests, and dates the history entry", t => {
  const f = standaloneAttached(t);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("confidence: high\n", "confidence: high\nspec-review: approve\n").replace("# Order\n", "# Order\n\nA new paragraph nobody reviewed.\n"));
  const restaged = f.ok(prepArgs("--spec", f.file, "--mode", "autonomous", "--include-body"));
  assert.equal(restaged.token, "ready-to-post");
  assert.equal(restaged.review_state, "superseded");
  assert.deepEqual(restaged.removed_spec_review_lines, ["spec-review: approve"]);
  const text = readFileSync(f.file, "utf8");
  assert.deepEqual(outsideFences(text).filter(l => l.startsWith("spec-review:")), []);
  assert.equal(restaged.post_body, text);
  assert.equal(restaged.body_path, f.file);
  assert.equal(restaged.spec_sha256, digest(text));
  const marker = json(f.marker);
  assert.equal(marker.spec_sha256, digest(text));
  assert.equal(marker.body_path, f.file);
  assert.equal(marker.review_evidence, undefined);
  assert.match(marker.superseded_reviews[0].superseded_at, /^\d{4}-\d{2}-\d{2}T/);
});

test("a marker written before the change raises the floor on its first restage of changed text", t => {
  const f = fixture(t);
  f.round(approve);
  mutate(f, m => { delete m.content_sha256; delete m.review_round_floor; delete m.review_state; });
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "# Order\n\nA new paragraph.\n"));
  f.stage(f.file);
  assert.equal(json(f.marker).review_round_floor, 1);
});

test("an early marker carries the digest and floor only from a marker of the same owner", t => {
  const f = standaloneAttached(t);
  const before = json(f.marker);
  writeFileSync(f.file, readFileSync(f.file, "utf8").replace("# Order\n", "\nA new paragraph.\n"));
  assert.equal(f.ok(prepArgs("--spec", f.file, "--mode", "autonomous")).token, "invalid");
  const early = json(f.marker);
  assert.equal(early.content_sha256, before.content_sha256);
  assert.equal(early.review_round_floor, before.review_round_floor);
  assert.equal(early.spec_sha256, undefined);
  const g = standaloneAttached(t);
  writeFileSync(g.file, readFileSync(g.file, "utf8").replace("# Order\n", "\nA new paragraph.\n"));
  assert.equal(g.ok(prepArgs("--spec", g.file, "--mode", "autonomous"), "", { FAFF_SESSION_ID: "next-session" }).token, "invalid");
  const foreign = json(g.marker);
  assert.equal(foreign.content_sha256, undefined);
  assert.equal(foreign.review_round_floor, undefined);
});

test("a git-only reviewed restage reads current and holds no tracker receipt", t => {
  const f = fixture(t, { gitOnly: true, owned: true });
  const a = f.round(approve, f.flag).attachment;
  const staged = f.stage(a.spec_path, "--reviewed");
  assert.equal(staged.review_state, "current");
  const marker = json(f.marker);
  assert.equal(marker.review_state, "current");
  assert.equal(marker.review_evidence, undefined);
  assert.match(marker.content_sha256, /^[a-f0-9]{64}$/);
  assert.equal(marker.review_round_floor, 0);
});

const doneLines = text => text.split("\n").filter(l => /^- \[[ x]\] /.test(l));

test("FAFF-1623: ids are minted by the ordinary stage, reach the reviewed stage unchanged, and an edit after approval is refused", t => {
  const f = fixture(t, { body: spec + "\n## DONE\n\n- [ ] first item\n- [ ] second item\n" });
  const numbered = ["- [ ] [ac-1] first item", "- [ ] [ac-2] second item"];
  assert.deepEqual(doneLines(readFileSync(f.file, "utf8")), numbered);
  const d = f.round(approve, f.flag);
  const prepared = d.attachment.spec_path;
  assert.deepEqual(doneLines(readFileSync(prepared, "utf8")), numbered);
  const reviewed = f.stage(prepared, "--reviewed");
  assert.equal(reviewed.token, "ready-to-post");
  assert.deepEqual(doneLines(readFileSync(prepared, "utf8")), numbered);
  const edited = readFileSync(prepared, "utf8") + "- [ ] third item\n";
  writeFileSync(prepared, edited);
  const refused = f.cli(["prep", "attach", "--issue", issue, "--spec", prepared, "--mode", "autonomous", "--reviewed", "--json"]);
  assert.notEqual(refused.status, 0);
  assert.match(JSON.parse(refused.stdout).reason, /stale-reviewed-attachment/);
  assert.equal(readFileSync(prepared, "utf8"), edited, "a reviewed stage never writes an id into edited bytes");
});

test("FAFF-1623: the automatic stage on approval writes no id of its own", t => {
  const f = fixture(t, { body: spec + "\n## DONE\n\n- [ ] first item\n- [ ] second item\n", stageFlags: ["--stage-on-approval", "--include-body"] });
  const numbered = ["- [ ] [ac-1] first item", "- [ ] [ac-2] second item"];
  const d = f.round(approve, f.flag);
  assert.equal(d.staged_attachment.token, "ready-to-post");
  assert.deepEqual(doneLines(d.staged_attachment.post_body), numbered);
  assert.deepEqual(doneLines(readFileSync(d.attachment.spec_path, "utf8")), numbered);
  assert.equal(d.staged_attachment.ac_ids_minted, 0);
});
