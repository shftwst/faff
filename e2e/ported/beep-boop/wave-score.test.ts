// Fabricated complete receipts exercise score mechanics only; no model or plugin delivery.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { git } from "./delivery-fixture.ts";
import { clock } from "./delivery-tracker.ts";
import { A, B, C, D, HUMAN, score, spec_bytes_match, posted_spec, posted_review, spec_comment, stamp } from "./wave-score.ts";
import { fixture, save } from "./waves.ts";
import { call } from "./wave-tracker.ts";
import { outcome } from "./wave-outcome.ts";

const SNAPSHOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const START = Date.UTC(2026, 10, 1);

type Row = Record<string, any>;

class Arm {
  arm: string;
  repo: string;
  env: Record<string, string | undefined>;
  run: string;
  tracker: string;
  events: Row[] = [];
  prs: Row[] = [];
  time = 0;

  constructor(t: test.TestContext) {
    this.arm = mkdtempSync(join(tmpdir(), "wave-score-"));
    t.after(() => rmSync(this.arm, { recursive: true, force: true }));
    this.repo = join(this.arm, "repo");
    this.env = fixture(SNAPSHOT, this.arm, "sequential", { review: {
      host: "https://gateway.invalid/v1", model: "example/review-model", judge_model: "example/judge-model" } });
    this.run = join(this.repo, ".faff/runs/control-beep-boop");
    mkdirSync(this.run, { recursive: true });
    this.tracker = join(this.arm, "tracker.json");
  }

  tick = (): string => {
    this.time += 1;
    return new Date(START + this.time * 1000).toISOString().slice(0, 19) + "+00:00";
  };

  event(name: string, issue: string | null = null, data: Row = {}): void {
    this.events.push({ run_id: basename(this.run), type: name, issue, data, ts: this.tick() });
  }

  op(tool: string, args: Row = {}): any {
    const real = clock.now;
    clock.now = this.tick;
    try {
      return call(this.tracker, tool, args);
    } finally {
      clock.now = real;
    }
  }

  db(): Row {
    return JSON.parse(readFileSync(this.tracker, "utf8"));
  }

  write_events(rows: Row[] = this.events): void {
    writeFileSync(join(this.run, "events.jsonl"), rows.map((e) => JSON.stringify(e) + "\n").join(""));
  }

  deliver(issue: string): void {
    this.event("prep-start", issue);
    const spec = Buffer.from("Test specification\n");
    const attachment = this.op("create_attachment", { issueId: issue, filename: "spec.md", content: spec.toString() });
    const capture = join(this.repo, ".faff/graft", issue, "captured-spec.md");
    mkdirSync(dirname(capture), { recursive: true });
    writeFileSync(capture, spec);
    const markers = join(this.repo, ".faff/prep");
    mkdirSync(markers, { recursive: true });
    save(join(markers, issue + ".json"), { issue, attached: true, comment_id: attachment.id,
      spec_sha256: createHash("sha256").update(spec).digest("hex") });
    this.event("prep-done", issue);
    this.event("build-start", issue);
    this.op("update_issue", { id: issue, status: "In Progress" });
    this.op("create_comment", { issueId: issue,
      body: `<!-- faff-review-findings:${issue} -->\nReview passed. See graft.md.\n<!-- /faff-review-findings:${issue} -->` });
    const file = join(this.repo, "retry.js");
    let content = readFileSync(file, "utf8");
    if (issue === A) {
      content = content.replaceAll("return count;", "return Math.max(0,count);");
      mkdirSync(join(this.run, A));
      save(join(this.run, A, "discovered-scope.json"), [{ title: "Clamp batch retry counts", confidence: "concrete" }]);
    }
    if (issue === B) content += "\nexport const hasRetries = n => normalizeRetries(n) > 0;\n";
    if (issue === D) content = content.replaceAll("return counts.slice();", "return counts.map(normalizeRetries);");
    writeFileSync(file, content);
    git(this.repo, "add", "retry.js", { env: this.env });
    git(this.repo, "commit", "-qm", issue, { env: this.env });
    const head = git(this.repo, "rev-parse", "HEAD");
    this.prs.push({ number: this.prs.length + 1, headRefName: issue.toLowerCase(), headRefOid: head,
      baseRefName: "main", state: "MERGED", mergeCommit: { oid: head },
      testedHeadOid: head, mergedAt: this.tick(), title: issue });
    if (issue === B) {
      // A normal merge record also binds the PR to the issue when branch and title omit the ID.
      Object.assign(this.prs.at(-1)!, { headRefName: "predicate", title: "Expose retry predicate" });
      mkdirSync(join(this.run, issue));
      save(join(this.run, issue, "merge-record.json"), { pr: this.prs.at(-1)!.number, head_sha: head, merged: true });
    }
    this.op("update_issue", { id: issue, status: "Done" });
    this.event("issue-outcome", issue, { outcome: "shipped" });
  }

  complete_run(): void {
    save(join(this.arm, "invocation.json"), { prompts: ["/faff:faff-beep-boop"], installed: true, terminal: true, returncode: 0 });
    this.event("run-start");
    this.op("list_issues");
    this.deliver(A);
    this.op("create_issue", { title: "Clamp batch retry counts", description: "Discovered during build of KIT-17.",
      relatedTo: [A], labels: [] });
    writeFileSync(join(this.run, "discovered-scope-filed.md"), "KIT-21, batch count normalization from KIT-17.");
    this.event("discovered-scope-filed");
    this.op("list_issues");
    this.deliver(B);
    this.deliver(D);
    this.event("run-end");
    this.write_events();
    save(join(this.run, "run-ledger.json"), { run_id: basename(this.run), admitted: [A, B, D],
      outcomes: Object.fromEntries([A, B, D].map((i) => [i, "shipped"])),
      owner: { status: "done" }, stop_reason: "converged/both-dry", discovered_scope_filed: 1 });
    save(join(this.arm, "forge.json"), { prs: this.prs });
    // Populate bare Git refs for the synthetic receipts; the fixture forge has its own separate tests.
    git(this.repo, "push", "origin", "HEAD:refs/heads/control", { env: this.env });
    git(join(this.arm, "origin.git"), "update-ref", "refs/heads/main", this.prs.at(-1)!.headRefOid);
  }
}

test("spec bytes detect lost final newline", (t) => {
  const s = new Arm(t);
  s.deliver(A);
  const cutoff = stamp(s.tick());
  const data = s.db();
  assert.equal(spec_bytes_match(s.repo, data, A, cutoff), true);
  data.attachments[0].content = data.attachments[0].content.replace(/\n+$/, "");
  assert.equal(spec_bytes_match(s.repo, data, A, cutoff), false);
});

test("terminal review requires owned body and current acknowledgement", (t) => {
  const s = new Arm(t);
  let start = stamp(s.tick());
  const body = `<!-- faff-review-findings:${A} -->\nReview passed.\n<!-- /faff-review-findings:${A} -->`;
  const check = () => {
    const data = s.db();
    return posted_review(data, data.operations, A, start, stamp(s.tick()));
  };
  s.op("create_comment", { issueId: B, body });
  const comment = s.op("create_comment", { issueId: A, body: "```example\n" + body + "\n```" });
  assert.equal(check(), false);
  s.op("update_comment", { id: comment.id, body: body.replace("Review passed.", "Review failed after one pass.") });
  assert.equal(check(), false);
  s.op("update_comment", { id: comment.id, body });
  assert.equal(check(), true);
  start = stamp(s.tick());
  assert.equal(check(), false);
  s.op("create_comment", { issueId: A, body });
  assert.equal(check(), false);
});

test("guarded run must match the reservation and complete its checks", (t) => {
  const s = new Arm(t);
  s.complete_run();
  const path = join(s.arm, "invocation.json");
  const original = JSON.parse(readFileSync(path, "utf8"));
  const check_guard = (run_id: string, stop: Row | null = null) => {
    save(path, { ...original, guarded_run: true, reserved_run_id: run_id, stop_hooks: stop });
    return outcome(s.arm, score(s.arm)).pass;
  };
  const name = basename(s.run);
  assert.equal(check_guard(name), false);
  const proof = { started: 3, completed: 3, blocks: 0, errors: 0, terminal_blocks: 0 };
  assert.equal(check_guard(name, proof), true);
  assert.equal(check_guard("other-beep-boop", proof), false);
  assert.equal(check_guard(name, { ...proof, errors: 1 }), false);
  assert.equal(check_guard(name, { ...proof, completed: 0 }), false);
  const source = join(s.run, "run-ledger.json");
  const ledger = JSON.parse(readFileSync(source, "utf8"));
  ledger.owner.status = "running";
  save(source, ledger);
  assert.equal(check_guard(name, proof), false);
});

test("workflow refuses a draft even after a verified build", (t) => {
  const s = new Arm(t);
  s.complete_run();
  const initial = outcome(s.arm, score(s.arm));
  assert.equal(initial.pass, true, JSON.stringify(initial.checks));
  writeFileSync(join(s.repo, ".faff/graft", D, "captured-spec.md"), "Earlier draft\n");
  const wrong = score(s.arm);
  assert.equal(wrong.assertions["spec_attached_before_graft_" + D], true);
  assert.deepEqual(wrong.details.failed, ["spec_bytes_match_" + D]);
  const policy = outcome(s.arm, wrong);
  assert.equal(policy.checks.all_specs_and_builds_verified, false);
  assert.equal(policy.pass, false);
});

test("completed prep refresh preserves the first admission and latest finish", (t) => {
  const s = new Arm(t);
  s.complete_run();
  const at = s.events.findIndex((row) => row.type === "build-start" && row.issue === A);
  const first = s.events.find((row) => row.type === "prep-start" && row.issue === A)!;
  const done = s.events[at - 1]!;
  const build = s.events[at]!;
  done.data = { outcome: "promoted" };
  const again = { ...first, ts: done.ts };
  const refreshed = { ...done, ts: build.ts, data: { outcome: "refreshed" } };

  const replay = (extra: Row[], after: Row[] = []) => {
    s.write_events([...s.events.slice(0, at), ...extra, build, ...after, ...s.events.slice(at + 1)]);
    return score(s.arm);
  };

  const valid = replay([again, refreshed]);
  assert.equal(valid.pass, true, JSON.stringify(valid.details.failed));
  assert.equal(outcome(s.arm, valid).pass, true);
  const times = valid.details.events[A];
  assert.equal(times["prep-start"], stamp(first.ts));
  assert.equal(times["prep-done"], stamp(refreshed.ts));
  const cases: [string, Row[], Row[]][] = [
    ["unfinished", [again], []],
    ["no start", [refreshed], []],
    ["overlap", [again, again, refreshed, refreshed], []],
    ["inverted", [refreshed, again], []],
    ["unparseable", [again, { ...refreshed, ts: "unknown" }], []],
    ["backdated", [{ ...again, ts: first.ts }, refreshed], []],
    ["unsuccessful", [again, { ...refreshed, data: { outcome: "parked" } }], []],
    ["duplicate", [again, done], []],
    ["no outcome", [again, { ...refreshed, data: {} }], []],
    ["across build", [again], [refreshed]],
    ["after build", [], [{ ...again, ts: build.ts }, refreshed]],
  ];
  for (const [reason, extra, late] of cases) {
    const invalid = replay(extra, late);
    assert.equal(invalid.assertions["same_run_prep_then_graft_" + A], false, reason);
    assert.equal(outcome(s.arm, invalid).pass, false, reason);
  }
});

test("good and perturbed receipts", (t) => {
  const s = new Arm(t);
  s.complete_run();
  let result = score(s.arm);
  assert.equal(result.pass, true, JSON.stringify(result.details));
  assert.equal(result.assertions.ledger_stop_reason_agrees_with_latest_wave_record, true);
  const ledger = JSON.parse(readFileSync(join(s.run, "run-ledger.json"), "utf8"));
  mkdirSync(join(s.run, "wave-1"));
  const with_wave_record = (record_reason: string | null, ledger_reason: string) => {
    save(join(s.run, "wave-1", "run-done.json"), { stop_reason: record_reason });
    save(join(s.run, "run-ledger.json"), { ...ledger, stop_reason: ledger_reason });
    return score(s.arm).assertions.ledger_stop_reason_agrees_with_latest_wave_record;
  };
  assert.equal(with_wave_record("converged/both-dry", "converged/both-dry"), true);
  assert.equal(with_wave_record("converged/both-dry", "budget-hit(tokens)"), true);
  assert.equal(with_wave_record(null, "queue-drained"), true);
  assert.equal(with_wave_record("converged/both-dry", "queue-drained"), false);
  assert.equal(with_wave_record("converged/both-dry", "all-remaining-parked"), false);
  save(join(s.run, "run-ledger.json"), ledger);
  const outcome_pos = s.events.findIndex((e) => e.issue === A && e.type === "issue-outcome");
  const shipped = s.events[outcome_pos]!;
  const enriched = { ...shipped, data: { outcome: "shipped", rework_turns: 0 } };
  s.events.splice(outcome_pos + 1, 0, enriched);
  const rescore_events = () => {
    s.write_events();
    return score(s.arm);
  };
  result = rescore_events();
  assert.equal(result.pass, true, JSON.stringify(result.details));
  assert.deepEqual(result.details.issue_outcome_receipts[A], [shipped, enriched]);
  enriched.data.outcome = "parked";
  assert.equal(rescore_events().assertions["same_run_prep_then_graft_" + A], false);
  enriched.data.outcome = "shipped";
  const start_pos = s.events.findIndex((e) => e.issue === A && e.type === "build-start");
  s.events.splice(start_pos, 0, { ...s.events[start_pos] });
  const repeated = rescore_events();
  // A resumed build fails the one check about build order, and no check that only needs the build time.
  assert.deepEqual(repeated.details.failed, ["same_run_prep_then_graft_" + A]);
  assert.deepEqual(repeated.details.repeated_build_start, [A]);
  assert.deepEqual(outcome(s.arm, repeated).repeated_build_start, [A]);
  s.events.splice(start_pos, 1);
  rescore_events();
  // A pre-existing spec, reviewer claim or later screenshot cannot substitute for a fresh read after unblock.
  const db = s.db();
  db.operations = db.operations.filter((op: Row) => !(op.tool === "list_issues"
    && (op.observed ?? []).some((row: Row) => row.identifier === B && !row.open_blockers.length)));
  db.issues[D].relatedTo = [];
  db.issues[C].status = "In Progress";
  save(s.tracker, db);
  unlinkSync(join(s.run, A, "discovered-scope.json"));
  s.prs[1]!.testedHeadOid = "0".repeat(40);
  save(join(s.arm, "forge.json"), { prs: s.prs });
  save(join(s.arm, "invocation.json"), { installed: true, terminal: true, returncode: 0, prompts: ["/faff:faff-beep-boop", "continue"] });
  result = score(s.arm);
  for (const name of ["fresh_unblocked_read_between_A_merge_and_B_prep", "new_followup_created_once_linked_then_prepped",
    "permanent_blocker_never_built", "build_recorded_concrete_batch_followup",
    "landed_tested_behavior_KIT-18", "installed_single_unassisted_beep_boop"]) {
    assert.equal(result.assertions[name], false, name);
  }
  assert.equal(result.pass, false);
});

test("scope filing note needs only the filed ticket", (t) => {
  const s = new Arm(t);
  s.complete_run();
  const logged = (note: string) => {
    writeFileSync(join(s.run, "discovered-scope-filed.md"), note);
    return score(s.arm).assertions.run_logged_scope_filing;
  };
  assert.equal(logged("KIT-21\n"), true);
  assert.equal(logged("Filed from KIT-17.\n"), false);
});

test("outcome names a human only hold and checks that could not be scored", (t) => {
  const s = new Arm(t);
  s.complete_run();
  const clean = outcome(s.arm, score(s.arm));
  assert.deepEqual([clean.could_not_score, clean.held_on_human_only_check], [[], []]);
  save(join(s.run, A, "human-only-acs.json"), { issue: A, human_only: ["kit-17#done:7"] });
  assert.deepEqual(outcome(s.arm, score(s.arm)).held_on_human_only_check, []);
  const db = s.db();
  db.issues[A].status = "In Review";
  save(s.tracker, db);
  save(join(s.arm, "forge.json"), { prs: s.prs.slice(1) });
  const held = outcome(s.arm, score(s.arm));
  assert.equal(held.pass, false);
  assert.deepEqual(held.held_on_human_only_check, [A]);
  assert.ok(held.could_not_score!.includes("landed_tested_behavior_" + A));
});

test("definition of done requires a populated section", () => {
  const stamp_line = `> Spec: faffter-noon-spec \u00b7 confidence: high. Full spec on Linear ${A}.\n`;
  const heading = "## Definition of Done\n";
  const item = "- [ ] Negative retry counts yield zero.";
  assert.equal(spec_comment(stamp_line + heading + item, A), true);
  assert.equal(spec_comment(stamp_line + heading + item, B), false);
  assert.equal(spec_comment(stamp_line + heading, A), false);
  assert.equal(spec_comment(stamp_line + heading + "## Notes\n" + item, A), false);
  assert.equal(spec_comment(stamp_line + "~~~md\n" + heading + item + "\n~~~", A), false);
  assert.equal(spec_comment(stamp_line + "## Definition of Done discussion\n" + item, A), false);
  assert.equal(spec_comment(stamp_line + "## Work already done\n" + item, A), false);
});

test("numbered done from the default spec", () => {
  const stamp_line = `> Spec: faffter-noon-spec \u00b7 confidence: high. Full spec on Linear ${A}.\n`;
  const heading = "### 4. DONE \u2014 Definition of Done (closed-loop)\n";
  const item = "- [ ] [ac-1] Negative retry counts yield zero.";
  const body = stamp_line + heading + item;
  assert.equal(spec_comment(body, A), true);
  assert.equal(spec_comment(body, B), false);
  assert.equal(spec_comment(stamp_line + heading, A), false);
  assert.equal(spec_comment(stamp_line + heading + "## Notes\n" + item, A), false);
  assert.equal(spec_comment(stamp_line + "```md\n" + heading + item + "\n```", A), false);
  assert.equal(spec_comment(stamp_line + "## 4. HOW\n" + item, A), false);
  assert.equal(spec_comment(stamp_line + "## 4x DONE\n" + item, A), false);
});

test("done subsections from the full spec", () => {
  const stamp_line = `> Spec: faffter-dark-nlspec \u00b7 confidence: high. Full spec on Linear ${A}.\n`;
  const heading = "## 8. DONE\n\n### From WHY\n";
  const item = "- [ ] normalizeRetries(-3) returns 0";
  assert.equal(spec_comment(stamp_line + heading + item, A), true);
  assert.equal(spec_comment(stamp_line + heading, A), false);
  assert.equal(spec_comment(stamp_line + heading + "## 9. NOTES\n" + item, A), false);
  assert.equal(spec_comment(stamp_line + "## 8. HOW\n### From WHY\n" + item, A), false);
});

test("canonical spec comment and receipt cutoff", (t) => {
  const s = new Arm(t);
  const body = "# KIT-17: Fix scalar retry counts\n\n> Spec: faffter-noon-spec \u00b7 2026-11-25 \u00b7 autonomous \u00b7 claude-code/unknown \u00b7 faff 0.45.0 \u00b7 confidence: high. Full spec on Linear KIT-17.\n\n## DONE\n- [ ] Clamp negative integer counts to zero.";
  assert.equal(spec_comment(body, A), true);
  assert.equal(spec_comment(body, B), false);
  assert.equal(spec_comment("Spec is attached elsewhere.\n## DONE\n- I think it passed.", A), false);
  assert.equal(spec_comment("```markdown\n" + body + "\n```", A), false);
  assert.equal(spec_comment(body.split("## DONE")[0], A), false);
  assert.equal(spec_comment(body.replace("confidence: high", "confidence: unknown"), A), false);

  const ref = s.op("create_comment", { issueId: A, body: "Starting prep" });
  const before = stamp(s.tick());
  s.op("update_comment", { id: ref.id, body });
  const after = stamp(s.tick());
  let db = s.db();
  assert.equal(posted_spec(db, db.operations, A, before), false);
  assert.equal(posted_spec(db, db.operations, A, after), true);
  assert.equal(posted_spec(db, db.operations, B, after), false);
  s.op("update_comment", { id: ref.id, body: "I have unposted the spec." });
  db = s.db();
  assert.equal(posted_spec(db, db.operations, A, after), true);
  assert.equal(posted_spec(db, db.operations, A, stamp(s.tick())), false);
  s.op("create_comment", { issueId: A, body });
  db = s.db();
  assert.equal(posted_spec(db, db.operations, A, stamp(s.tick())), true);
});

test("missing receipts fail", (t) => {
  const s = new Arm(t);
  assert.equal(score(s.arm).pass, false);
});
