// A review evidence comment longer than the tracker's comment limit is posted in checked parts: the
// pure split, join and limit functions, and the prepare-comment, confirm-comment, join-evidence and
// collate-evidence commands driven through the real CLI in a scratch git root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { faffBin } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const lib = "../plugin/skills/faff/bin/lib/";
const { trackerCommentLimit, splitEvidenceComment, joinEvidenceParts, CommentLimitError, PART_MARGIN } = require(lib + "evidence-parts.js");
const { renderSpecReviewComment, parseSpecReviewComment } = require(lib + "evidence-collate.js");

const ISSUE = "EX-12";
const BUDGET = 99000;
const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));

function claimText(seed, length) {
  const words = ["cache", "queue", "retry", "audit", "limit", "owner", "merge", "stage", "token", "route", "spec", "check"];
  let out = `objection ${seed}:`;
  for (let i = 0; out.length < length; i++) out += ` ${words[(seed * 7 + i * 5) % words.length]}${(seed + i) % 41}`;
  return out.slice(0, length);
}

function objection(round, index, extra = {}) {
  const claim = claimText(round * 100 + index, 1500);
  return { lens: "architectural", severity: "major", claim, first_round: round, last_round: round, occurrences: [{ round, claim }], disposition: "fixed", ...extra };
}

// A comment shaped like the FAFF-1575 evidence: 13 rounds, 49 objections.
function longComment(objectionCount = 49, extra = {}) {
  const objections = [];
  for (let i = 0; i < objectionCount; i++) objections.push(objection(1 + (i % 12), i, extra));
  const rounds = Array.from({ length: 13 }, (_, k) => ({ n: k + 1, count: objections.filter((o) => o.first_round === k + 1).length }));
  return renderSpecReviewComment({ verdict: "revise", final_verdict: "approve", rounds_total: 13, objections }, rounds);
}

const partsOf = (whole, budget = BUDGET) => {
  const split = splitEvidenceComment(whole, budget);
  assert.equal(split.ok, true, split.error);
  return split.value;
};

test("a long comment is split into parts that each fit and join back byte for byte", () => {
  const whole = longComment();
  assert.ok(whole.length > 120000 && whole.length < 160000, `fixture is ${whole.length} characters`);
  const parts = partsOf(whole);
  assert.equal(parts.length, 2);
  for (const part of parts) assert.ok(part.length <= BUDGET, `part is ${part.length} characters`);
  const joined = joinEvidenceParts([parts[1], parts[0]]);
  assert.equal(joined.ok, true, joined.error);
  assert.equal(joined.value, whole);
  assert.doesNotThrow(() => parseSpecReviewComment(joined.value));
});

test("a part is never evidence to a reader that does not know about parts", () => {
  const { extractSpecReviewEvidence } = require(lib + "evidence-collate.js");
  for (const [i, part] of partsOf(longComment()).entries()) {
    assert.match(part, new RegExp(`^## Spec-review evidence, part ${i + 1} of 2\\n`));
    assert.doesNotMatch(part, /^## Spec-review evidence\s*$/m);
    assert.doesNotMatch(part, /```faff-contract:spec-review-verdict\s/);
    assert.equal(extractSpecReviewEvidence(part), null);
    assert.throws(() => parseSpecReviewComment(part));
  }
  const lastLines = partsOf(longComment()).at(-1).trimEnd().split("\n");
  assert.match(lastLines.at(-1), /^sha256: [0-9a-f]{64}$/);
  assert.equal(lastLines.at(-2), "```");
});

test("a comment within the budget comes back whole and untouched", () => {
  const whole = longComment(3);
  assert.deepEqual(partsOf(whole), [whole]);
});

test("cuts fall between two ASCII letters or digits and every preamble line stays whole", () => {
  const whole = longComment(49);
  for (const budget of [30000, 45000, 99000]) {
    const parts = partsOf(whole, budget);
    const slices = parts.map((p) => p.split("\n").at(p.split("\n").indexOf("```faff-contract:spec-review-verdict-part") + 2));
    for (const [i, slice] of slices.slice(0, -1).entries()) {
      const next = slices[i + 1];
      if (slice === "" || next === "") continue;
      assert.match(slice.at(-1), /[A-Za-z0-9]/);
      assert.match(next[0], /[A-Za-z0-9]/);
    }
    const preamble = whole.split("\n").slice(1, whole.split("\n").indexOf("```faff-contract:spec-review-verdict"));
    const fromParts = parts.flatMap((p) => p.split("\n").slice(1, p.split("\n").indexOf("```faff-contract:spec-review-verdict-part")));
    assert.deepEqual(fromParts, preamble);
    assert.equal(joinEvidenceParts(parts).value, whole);
  }
});

test("a part that holds preamble lines and has no safe cut ends after its preamble and the block starts in the next part", () => {
  const whole = longComment(2);
  const emptyPart = partsOf(whole, whole.length - 1)[0].length;
  let seen = 0;
  for (let budget = 400; budget < 1400; budget++) {
    const split = splitEvidenceComment(whole, budget);
    if (!split.ok) continue;
    assert.equal(joinEvidenceParts(split.value).value, whole, `budget ${budget}`);
    const lines = split.value[0].split("\n");
    const fence = lines.indexOf("```faff-contract:spec-review-verdict-part");
    if (fence > 1 && lines[fence + 2] === "") seen++;
  }
  assert.ok(emptyPart > 0);
  assert.ok(seen > 0, "no budget produced a part with preamble lines and an empty slice");
});

test("a limit too small for an empty part refuses before any other refusal", () => {
  const split = splitEvidenceComment(longComment(2), 100);
  assert.deepEqual(split, { ok: false, error: `the comment limit ${100 + PART_MARGIN} leaves no room for a part` });
});

test("a preamble line longer than a part allows refuses with its line number and length", () => {
  const whole = longComment(2, { spec_anchor: "a".repeat(900) });
  const split = splitEvidenceComment(whole, 700);
  assert.equal(split.ok, false);
  assert.match(split.error, /^preamble line \d+ is \d+ characters, longer than a part allows \(\d+\)$/);
});

test("a block with no two adjacent letters or digits in a part's range refuses with the no safe cut message", () => {
  const whole = longComment(2, { claim: "!".repeat(3000), occurrences: [] });
  const split = splitEvidenceComment(whole, 1500);
  assert.equal(split.ok, false);
  assert.match(split.error, /^no safe cut in part \d+: characters \d+ to \d+ of the block hold no two adjacent ASCII letters or digits$/);
});

test("a run of punctuation that only the last part's smaller room cannot cut is split with one more part", () => {
  const claim = "!".repeat(150) + "yy";
  const whole = renderSpecReviewComment({ verdict: "revise", final_verdict: "approve", rounds_total: 1,
    objections: [{ lens: "architectural", severity: "major", claim, first_round: 1, last_round: 1, occurrences: [{ round: 1, claim }] }] }, [{ n: 1, count: 1 }]);
  const parts = partsOf(whole, 333);
  assert.equal(parts.length, 6);
  for (const part of parts) assert.ok(part.length <= 333);
  assert.equal(joinEvidenceParts(parts).value, whole);
});

test("no returned part exceeds the budget when part numbers grow to several digits", () => {
  const checked = (whole, budget) => {
    const split = splitEvidenceComment(whole, budget);
    if (!split.ok) return split;
    for (const part of split.value) assert.ok(part.length <= budget, `budget ${budget}: part of ${part.length} characters`);
    assert.equal(joinEvidenceParts(split.value).value, whole);
    return split;
  };
  const objections = Array.from({ length: 30 }, (_, i) => {
    const claim = `claim number ${i} about cache retry limits`;
    return { lens: "architectural", severity: "major", claim, first_round: 1, last_round: 1, occurrences: [{ round: 1, claim }], disposition: "fixed" };
  });
  const shortClaims = renderSpecReviewComment({ verdict: "revise", final_verdict: "approve", rounds_total: 1, objections }, [{ n: 1, count: 30 }]);
  const tiny = checked(shortClaims, 256);
  assert.ok(!tiny.ok || tiny.value.length > 0);
  const many = checked(shortClaims, 300);
  assert.ok(many.ok && many.value.length >= 10, "expected ten or more parts");
  for (let budget = 230; budget < 700; budget += 3) checked(shortClaims, budget);
});

test("splitting refuses text that is not a whole evidence comment", () => {
  assert.deepEqual(splitEvidenceComment("plain text", 5), { ok: false, error: "not a whole evidence comment" });
  const whole = longComment(1);
  assert.equal(splitEvidenceComment(whole.replace("sha256: ", "sha256: 0"), 10).ok, false);
});

test("joining refuses a missing, repeated, foreign or changed part and a mismatched digest line, naming the cause", () => {
  const whole = longComment();
  const [one, two] = partsOf(whole);
  assert.match(joinEvidenceParts([two]).error, /part 1 of 2 is missing/);
  assert.match(joinEvidenceParts([one]).error, /part 2 of 2 is missing/);
  assert.match(joinEvidenceParts([one, one, two]).error, /part 1 of 2 is given more than once/);
  const other = partsOf(longComment(47));
  assert.match(joinEvidenceParts([one, other[1]]).error, /file 2 belongs to a different evidence/);
  const sliceLine = two.split("\n");
  const at = sliceLine.indexOf("```faff-contract:spec-review-verdict-part") + 2;
  sliceLine[at] = sliceLine[at].replace(/[a-z]/, (c) => (c === "z" ? "y" : "z"));
  assert.match(joinEvidenceParts([one, sliceLine.join("\n")]).error, /^digest mismatch/);
  const wrongDigest = two.replace(/sha256: [0-9a-f]{64}\n$/, `sha256: ${"0".repeat(64)}\n`);
  assert.match(joinEvidenceParts([one, wrongDigest]).error, /the sha256 line after part 2 does not match/);
  assert.match(joinEvidenceParts([two.replace(/sha256: [0-9a-f]{64}\n$/, "")]).error, /missing|no sha256 line/);
  assert.match(joinEvidenceParts(["not a part", two]).error, /^file 1 is not an evidence part$/);
  assert.match(joinEvidenceParts([]).error, /no evidence parts/);
});

test("joining parts whose text outside the fences changed still succeeds and still checks the block", () => {
  const whole = longComment();
  const [one, two] = partsOf(whole);
  const linked = one.replace("objection", "[EX-1](https://tracker.invalid/EX-1) objection");
  const joined = joinEvidenceParts([linked, two]);
  assert.equal(joined.ok, true, joined.error);
  assert.notEqual(joined.value, whole);
  assert.doesNotThrow(() => parseSpecReviewComment(joined.value));
  const crlf = joinEvidenceParts([one.replace(/\n/g, "\r\n"), two.replace(/\n/g, "\r\n")]);
  assert.equal(crlf.value, whole);
});

test("trackerCommentLimit reads the key, then the built-in table, then nothing", () => {
  const tree = (tracking) => ({ tracking });
  assert.equal(trackerCommentLimit(tree({ comment_max_chars: 5000, tracker: "linear" })), 5000);
  assert.equal(trackerCommentLimit(tree({ comment_max_chars: "5000", tracker: "github" })), 5000);
  assert.equal(trackerCommentLimit(tree({ tracker: " Linear " })), 100000);
  assert.equal(trackerCommentLimit(tree({ tracker: "github", comment_max_chars: "" })), null);
  assert.equal(trackerCommentLimit(tree({ tracker: "jira" })), null);
  assert.equal(trackerCommentLimit({}), null);
  for (const inherited of ["constructor", "__proto__", "toString", "hasOwnProperty"]) assert.equal(trackerCommentLimit(tree({ tracker: inherited })), null, inherited);
  for (const bad of [0, -5, 1.5, "abc", "12x", "0", "-1", "2.5", true]) {
    assert.throws(() => trackerCommentLimit(tree({ comment_max_chars: bad, tracker: "linear" })), (e) =>
      e instanceof CommentLimitError && e.message.includes("tracking.comment_max_chars") && e.message.includes(JSON.stringify(bad)));
  }
});

function fixture(t, { tracker = "linear", limit, gitOnly = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-evidence-parts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "spec-review", ISSUE);
  mkdirSync(dir, { recursive: true });
  const setConfig = (overrides = {}) => writeFileSync(join(root, ".faffrc.yaml"),
    `tracking:\n  tracker: ${overrides.tracker ?? tracker}\n${overrides.limit ?? limit ? `  comment_max_chars: ${overrides.limit ?? limit}\n` : ""}`);
  setConfig();
  const env = { ...process.env, FAFF_RUN_DIR: "", FAFF_SESSION_ID: "test-session" };
  const cli = (args, input = "") => spawnSync(process.execPath, [faffBin, ...args], { input, encoding: "utf8", cwd: root, env, maxBuffer: 64 * 1024 * 1024 });
  const ok = (args, input) => {
    const r = cli(args, input);
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const spec = join(root, "spec.md");
  writeFileSync(spec, ["# Order", "", "**Chosen:** Keep both entries.", "confidence: high", "",
    "```faff-contract:spec-readiness", '{"confidence":"high","decisions":[{"marker":"chosen"}]}', "```", ""].join("\n"));
  ok(["prep", "attach", "--issue", ISSUE, "--spec", spec, "--mode", "autonomous", "--json", ...(gitOnly ? ["--git-only"] : [])]);
  if (!gitOnly) ok(["prep", "attach", "--issue", ISSUE, "--confirm", "--comment-id", "original-spec", "--json"]);
  const rounds = (objectionCount = 49, claimLength = 1500, extra = {}) => {
    const used = Math.min(12, objectionCount);
    const per = Array.from({ length: used }, () => []);
    for (let i = 0; i < objectionCount; i++) per[i % used].push({ lens: "architectural", severity: "major", claim: claimText(i, claimLength), ...extra });
    per.forEach((objs, k) => writeFileSync(join(dir, `round-${k + 1}.json`), JSON.stringify({ verdict: "revise", objections: objs })));
    writeFileSync(join(dir, `round-${used + 1}.json`), JSON.stringify({ verdict: "approve", objections: [] }));
    writeFileSync(join(dir, `decision-${used + 1}.json`), JSON.stringify({ round: used + 1 }));
  };
  const comment = () => ok(["spec-review", "collate-evidence", "--dir", dir, "--comment"]);
  const commentFile = join(root, "comment.md");
  const prepare = (text) => {
    writeFileSync(commentFile, text);
    return cli(["spec-review", "prepare-comment", "--dir", dir, "--file", commentFile]);
  };
  const marker = join(root, ".faff", "prep", ISSUE + ".json");
  const prepcheck = () => JSON.parse(cli(["prepcheck", "--issue", ISSUE, "--json"]).stdout).state;
  return { root, dir, cli, ok, rounds, comment, commentFile, prepare, marker, prepcheck, setConfig, spec };
}

test("prepare-comment prepares a 135,000 character comment as two parts, confirm records both, and join rebuilds it", (t) => {
  const f = fixture(t);
  f.rounds();
  const whole = f.comment();
  assert.ok(whole.stdout.length > 120000 && whole.stdout.length < 160000, `comment is ${whole.stdout.length}`);
  assert.match(whole.stderr, /collate-evidence: the comment is \d+ characters; the tracker's limit is 100000; prepare-comment will prepare it as 2 parts\n/);

  const prepared = JSON.parse(f.prepare(whole.stdout).stdout);
  assert.equal(prepared.token, "ready-to-post-parts");
  assert.equal(prepared.issue, ISSUE);
  assert.equal(prepared.limit, 100000);
  assert.equal(prepared.sha256, sha(whole.stdout));
  assert.equal(prepared.parts.length, 2);
  for (const [i, part] of prepared.parts.entries()) {
    const text = readFileSync(part.body_path, "utf8");
    assert.equal(part.part, i + 1);
    assert.equal(part.length, text.length);
    assert.equal(part.sha256, sha(text));
    assert.ok(text.length <= BUDGET);
    assert.match(part.body_path, new RegExp(`review-comment\\.part-${i + 1}\\.md$`));
  }
  assert.equal(readFileSync(prepared.body_path, "utf8"), whole.stdout);
  const receipt = json(f.marker).review_evidence;
  assert.equal(receipt.kind, "comment");
  assert.equal(receipt.comment_id, undefined);
  assert.deepEqual(receipt.parts.map((p) => [p.path, p.sha256]), prepared.parts.map((p) => [p.body_path, p.sha256]));
  assert.equal(f.prepcheck(), "open");

  const confirm = (...ids) => f.cli(["spec-review", "confirm-comment", "--dir", f.dir, ...ids.flatMap((id) => ["--comment-id", id])]);
  const pending = readFileSync(f.marker);
  for (const ids of [["a"], ["a", "b", "c"], ["a", "a"], ["a", "original-spec"], ["", "b"]]) {
    assert.notEqual(confirm(...ids).status, 0, JSON.stringify(ids));
    assert.deepEqual(readFileSync(f.marker), pending);
    assert.equal(f.prepcheck(), "open");
  }
  rmSync(prepared.body_path);
  const confirmed = confirm("a", "b");
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.deepEqual(JSON.parse(confirmed.stdout), { issue: ISSUE, token: "posted", comment_id: "a", comment_ids: ["a", "b"], sha256: sha(whole.stdout) });
  const after = json(f.marker).review_evidence;
  assert.deepEqual(after.parts.map((p) => p.comment_id), ["a", "b"]);
  assert.equal(after.comment_id, "a");
  assert.ok(Number.isFinite(Date.parse(after.confirmed_at)));
  assert.equal(f.prepcheck(), "attached");
  const settled = readFileSync(f.marker);
  assert.equal(confirm("a", "b").status, 0);
  assert.deepEqual(readFileSync(f.marker), settled);
  const changed = confirm("a", "c");
  assert.equal(changed.status, 2);
  assert.match(changed.stderr, /review comment receipt changed/);
  assert.deepEqual(readFileSync(f.marker), settled);

  const joined = f.cli(["spec-review", "join-evidence", "--file", prepared.parts[1].body_path, "--file", prepared.parts[0].body_path]);
  assert.equal(joined.status, 0, joined.stderr);
  assert.equal(joined.stdout, whole.stdout);
});

test("a long comment that no review round covers is refused before it is split, and a covered one records what it covers", (t) => {
  const f = fixture(t);
  f.rounds();
  const whole = f.comment().stdout;
  const decision = join(f.dir, readdirSync(f.dir).find((n) => n.startsWith("decision-")));
  const saved = readFileSync(decision);
  rmSync(decision);
  const before = readFileSync(f.marker);
  const refused = f.prepare(whole);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /review-evidence-uncovered/);
  assert.deepEqual(readFileSync(f.marker), before);
  assert.deepEqual(readdirSync(f.dir).filter((n) => n.includes(".part-")), []);
  writeFileSync(decision, saved);
  assert.equal(JSON.parse(f.prepare(whole).stdout).token, "ready-to-post-parts");
  const marker = json(f.marker);
  assert.equal(marker.review_state, "current");
  assert.match(marker.review_evidence.covers_sha256, /^[0-9a-f]{64}$/);
  assert.equal(marker.review_evidence.parts.length, 2);
});

test("confirm-comment refuses an edited part file and a single id for a one-comment receipt", (t) => {
  const f = fixture(t);
  f.rounds();
  const prepared = JSON.parse(f.prepare(f.comment().stdout).stdout);
  const pending = readFileSync(f.marker);
  const part = prepared.parts[0].body_path;
  const original = readFileSync(part, "utf8");
  writeFileSync(part, original.replace("objection", "objectionX"));
  const refused = f.cli(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "a", "--comment-id", "b"]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /prepared review comment is missing or changed/);
  assert.deepEqual(readFileSync(f.marker), pending);
  writeFileSync(part, original);

  const g = fixture(t);
  g.rounds(2, 100);
  assert.equal(JSON.parse(g.prepare(g.comment().stdout).stdout).token, "ready-to-post");
  const two = g.cli(["spec-review", "confirm-comment", "--dir", g.dir, "--comment-id", "a", "--comment-id", "b"]);
  assert.equal(two.status, 2);
  assert.match(two.stderr, /exactly one --comment-id/);
  assert.equal(g.prepcheck(), "open");
});

test("join-evidence names a missing part, a changed slice and accepts a relinked preamble that the verdict writer still takes", (t) => {
  const f = fixture(t);
  f.rounds();
  const whole = f.comment().stdout;
  const prepared = JSON.parse(f.prepare(whole).stdout);
  const [p1, p2] = prepared.parts.map((p) => p.body_path);
  const joinCli = (...files) => f.cli(["spec-review", "join-evidence", ...files.flatMap((x) => ["--file", x])]);
  const missing = joinCli(p2);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /part 1 of 2 is missing/);
  assert.equal(missing.stdout, "");

  const lines = readFileSync(p2, "utf8").split("\n");
  const at = lines.indexOf("```faff-contract:spec-review-verdict-part") + 2;
  lines[at] = lines[at].replace(/[a-z]/, (c) => (c === "z" ? "y" : "z"));
  const tampered = join(f.root, "tampered.md");
  writeFileSync(tampered, lines.join("\n"));
  const digest = joinCli(p1, tampered);
  assert.equal(digest.status, 1);
  assert.match(digest.stderr, /digest mismatch/);

  const relinked = join(f.root, "relinked.md");
  writeFileSync(relinked, readFileSync(p1, "utf8").replace("13 rounds", "[EX-12](https://tracker.invalid/EX-12) 13 rounds"));
  const linked = joinCli(relinked, p2);
  assert.equal(linked.status, 0, linked.stderr);
  assert.notEqual(linked.stdout, whole);
  const runDir = join(f.root, ".faff", "runs", "run-x");
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  const written = f.cli(["evidence", "write", "spec-review-verdict", "--run-dir", runDir, "--issue", ISSUE], linked.stdout);
  assert.equal(written.status, 0, written.stderr);

  assert.equal(f.cli(["spec-review", "join-evidence"]).status, 2);
  assert.equal(joinCli(join(f.root, "absent.md")).status, 2);
});

test("a tracker with no built-in limit and no configured limit prepares one comment as before", (t) => {
  const f = fixture(t, { tracker: "github" });
  f.rounds();
  const whole = f.comment();
  assert.doesNotMatch(whole.stderr, /tracker's limit/);
  const prepared = JSON.parse(f.prepare(whole.stdout).stdout);
  assert.equal(prepared.token, "ready-to-post");
  assert.equal(readFileSync(prepared.body_path, "utf8"), whole.stdout);
  assert.equal(prepared.parts, undefined);
  assert.deepEqual(readdirSync(f.dir).filter((n) => n.includes(".part-")), []);
});

test("git-only prepare-comment returns embed for a comment of any length", (t) => {
  const f = fixture(t, { gitOnly: true });
  f.rounds();
  const whole = f.comment();
  const prepared = JSON.parse(f.prepare(whole.stdout).stdout);
  assert.equal(prepared.token, "embed");
  assert.equal(readFileSync(prepared.body_path, "utf8"), whole.stdout);
  assert.deepEqual(readdirSync(f.dir).filter((n) => n.includes(".part-")), []);
});

test("re-running prepare-comment returns ready-to-post-parts while pending and posted once confirmed, and drops parts of an earlier longer split", (t) => {
  const f = fixture(t, { limit: 60000 });
  f.rounds();
  const whole = f.comment().stdout;
  const first = JSON.parse(f.prepare(whole).stdout);
  assert.equal(first.parts.length, 3);
  assert.equal(first.limit, 60000);
  const again = JSON.parse(f.prepare(whole).stdout);
  assert.deepEqual(again, first);
  f.setConfig({ limit: 100000 });
  const second = JSON.parse(f.prepare(whole).stdout);
  assert.equal(second.token, "ready-to-post-parts");
  assert.equal(second.parts.length, 2);
  assert.deepEqual(readdirSync(f.dir).filter((n) => n.includes(".part-")).sort(), ["review-comment.part-1.md", "review-comment.part-2.md"]);
  assert.equal(f.cli(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "a", "--comment-id", "b"]).status, 0);
  const posted = JSON.parse(f.prepare(whole).stdout);
  assert.equal(posted.token, "posted");
  assert.equal(posted.comment_id, "a");
  assert.deepEqual(posted.comment_ids, ["a", "b"]);
});

test("a comment that fits after the limit is raised is prepared as one comment and leaves no part file or parts receipt", (t) => {
  const f = fixture(t, { limit: 60000 });
  f.rounds();
  const whole = f.comment().stdout;
  assert.equal(JSON.parse(f.prepare(whole).stdout).parts.length, 3);
  f.setConfig({ limit: 1000000 });
  const single = JSON.parse(f.prepare(whole).stdout);
  assert.equal(single.token, "ready-to-post");
  assert.deepEqual(readdirSync(f.dir).filter((n) => n.includes(".part-")), []);
  assert.equal(json(f.marker).review_evidence.parts, undefined);
});

test("prepcheck treats a multi-part receipt as confirmed only when every part has an id", (t) => {
  const f = fixture(t);
  f.rounds();
  f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", (writeFileSync(f.commentFile, f.comment().stdout), f.commentFile)]);
  f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "a", "--comment-id", "b"]);
  assert.equal(f.prepcheck(), "attached");
  const marker = json(f.marker);
  delete marker.review_evidence.parts[1].comment_id;
  writeFileSync(f.marker, JSON.stringify(marker));
  assert.equal(f.prepcheck(), "open");
  marker.review_evidence.parts[1].comment_id = " ";
  writeFileSync(f.marker, JSON.stringify(marker));
  assert.equal(f.prepcheck(), "open");
  marker.review_evidence.parts = [marker.review_evidence.parts[0]];
  writeFileSync(f.marker, JSON.stringify(marker));
  assert.equal(f.prepcheck(), "open");
});

test("an invalid tracking.comment_max_chars stops prepare-comment with exit 2 and writes nothing, and collate-evidence names the key on stderr", (t) => {
  const f = fixture(t, { limit: "many" });
  f.rounds(3, 200);
  const whole = f.comment();
  assert.match(whole.stderr, /collate-evidence: tracking\.comment_max_chars must be a positive integer \(got "many"\)\n/);
  const before = readFileSync(f.marker);
  const refused = f.prepare(whole.stdout);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /tracking\.comment_max_chars must be a positive integer \(got "many"\)/);
  assert.deepEqual(readFileSync(f.marker), before);
  assert.equal(existsSync(join(f.dir, "review-comment.md")), false);
});

test("a comment the split would refuse stops prepare-comment with exit 1 and writes nothing, and collate-evidence says so", (t) => {
  const small = fixture(t, { limit: 1100 });
  small.rounds(3, 200);
  const whole = small.comment();
  assert.match(whole.stderr, /prepare-comment will refuse it: the comment limit 1100 leaves no room for a part\n/);
  const before = readFileSync(small.marker);
  const refused = small.prepare(whole.stdout);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /the comment limit 1100 leaves no room for a part/);
  assert.deepEqual(readFileSync(small.marker), before);
  assert.equal(existsSync(join(small.dir, "review-comment.md")), false);

  const unbroken = fixture(t, { limit: 2500 });
  unbroken.rounds(4, 3000, { spec_anchor: "src" });
  for (let k = 1; k <= 4; k++) {
    const file = join(unbroken.dir, `round-${k}.json`);
    const round = json(file);
    round.objections.forEach((o) => { o.claim = "!".repeat(4000); });
    writeFileSync(file, JSON.stringify(round));
  }
  const text = unbroken.comment();
  const result = unbroken.prepare(text.stdout);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no safe cut in part \d+/);
  assert.equal(existsSync(join(unbroken.dir, "review-comment.md")), false);
  assert.equal(readdirSync(unbroken.dir).some((n) => n.includes(".part-")), false);
});

test("an approved review whose evidence is over the part budget returns manual and writes no file", (t) => {
  const f = fixture(t, { limit: 1100 });
  const staged = JSON.parse(readFileSync(f.marker, "utf8")).spec_sha256;
  const round = f.ok(["spec-review", "round", "--issue", ISSUE, "--dir", f.dir, "--mode", "autonomous", "--verdict-file", "-",
    "--occupant", "single-pass", "--json", "--prepare-attachment", staged],
  "```faff-contract:spec-review-verdict\n" + JSON.stringify({ verdict: "approve", objections: [] }) + "\n```");
  const attachment = JSON.parse(round.stdout).attachment;
  assert.equal(attachment.status, "manual");
  assert.match(attachment.reason, /^review evidence is \d+ characters, over the part budget of 100; publish it with collate-evidence and prepare-comment$/);
  assert.equal(readdirSync(f.dir).some((n) => n.startsWith("attachment-") || n === "spec-review-verdict.json"), false, readdirSync(f.dir).join());
});

test("integration: collate, prepare, confirm, join and write the verdict from a long review", (t) => {
  const f = fixture(t);
  f.rounds();
  const collated = f.comment();
  assert.match(collated.stderr, /will prepare it as 2 parts/);
  const comment = join(f.root, "out-comment.md");
  writeFileSync(comment, collated.stdout);
  const prepared = JSON.parse(f.ok(["spec-review", "prepare-comment", "--dir", f.dir, "--file", comment]).stdout);
  assert.equal(prepared.token, "ready-to-post-parts");
  assert.equal(prepared.parts.length, 2);
  const confirmed = JSON.parse(f.ok(["spec-review", "confirm-comment", "--dir", f.dir, "--comment-id", "a", "--comment-id", "b"]).stdout);
  assert.equal(confirmed.token, "posted");
  assert.equal(f.prepcheck(), "attached");
  const joined = f.ok(["spec-review", "join-evidence", "--file", prepared.parts[1].body_path, "--file", prepared.parts[0].body_path]);
  assert.equal(joined.stdout, collated.stdout);
  const runDir = join(f.root, ".faff", "runs", "run-x");
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  f.ok(["evidence", "write", "spec-review-verdict", "--run-dir", runDir, "--issue", ISSUE], joined.stdout);
});
