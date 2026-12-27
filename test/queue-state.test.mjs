// FAFF-556 — git-only queue-state via stable item-keys.
//
// Integration smoke over the real CLI seam: `faff queue-state new-key` mints a
// stable gitkey, and `faff queue-state derive` diffs the union of emitted
// item-keys (intake markers + spec-store filenames) against a run-ledger's
// outcomes by exact match. The pure classifier, mint-format and collector cases
// call the module directly; the CLI tests prove the real filesystem wiring
// (glob + marker regex + ledger read) end-to-end.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  GITKEY_RE,
  collectIntakeKeys,
  collectItemKeys,
  deriveQueueState,
  mintKey,
  readOutcomes,
} from "../plugin/skills/faff/bin/lib/queue-state.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const faffBin = path.join(repoRoot, "plugin", "skills", "faff", "bin", "faff");

function faff(args) {
  const env = { ...process.env, FAFF_RUN_DIR: "" };
  const r = spawnSync("node", [faffBin, ...args], { cwd: repoRoot, encoding: "utf8", env });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status };
}

function mkRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-queue-state-test-"));
  fs.mkdirSync(path.join(root, ".faff", "intake"), { recursive: true });
  fs.mkdirSync(path.join(root, ".faff", "specs"), { recursive: true });
  return root;
}

const TERM = ["shipped", "pr-open", "parked", "errored", "routed-out", "unreached-budget"];
const derive = (itemKeys, outcomes) => deriveQueueState({ itemKeys, outcomes, terminalStates: TERM });
const mintOnFixedDay = () => mintKey(new Date("2026-07-19T00:00:00Z"));

const KEY = "gk-20260719-abc123";
const SPEC_KEY = "gk-20260719-def456";
const ROADMAP = `- [ ] Build the auth module <!-- gitkey:${KEY} -->\n`;
const ROADMAP_REWORDED = `- [ ] Build the login + auth module (revised) <!-- gitkey:${KEY} -->\n`;

function mkTmp(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-queue-state-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

function mkRepoFor(t) {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function mkRunDir(t, name, ledgerText) {
  const runDir = path.join(mkTmp(t), name);
  fs.mkdirSync(runDir, { recursive: true });
  if (ledgerText !== undefined) fs.writeFileSync(path.join(runDir, "run-ledger.json"), ledgerText, "utf8");
  return runDir;
}

// A pasted `<!-- gitkey:shipped -->` must never exact-match a ledger outcome string, and a
// stray README.md must never inflate the set.
function seedNoisyRepo(root) {
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"), ROADMAP_REWORDED, "utf8");
  fs.writeFileSync(path.join(root, ".faff", "specs", `${SPEC_KEY}.md`), "# spec\n", "utf8");
  fs.writeFileSync(path.join(root, ".faff", "intake", "injected.md"), "- [ ] x <!-- gitkey:shipped -->\n", "utf8");
  fs.writeFileSync(path.join(root, ".faff", "specs", "README.md"), "# not a gitkey\n", "utf8");
}

test("mint: matches gk-<YYYYMMDD>-<6 base36> shape", () => {
  assert.ok(GITKEY_RE.test(mintOnFixedDay()));
});

test("mint: embeds the UTC date segment", () => {
  assert.ok(mintOnFixedDay().startsWith("gk-20260719-"));
});

test("mint: two successive calls differ", () => {
  const k1 = mintOnFixedDay();
  const k2 = mintOnFixedDay();
  assert.notEqual(k1, k2);
});

test("mint: filesystem-safe (usable verbatim as a .md filename)", () => {
  const k1 = mintOnFixedDay();
  assert.match(k1, /^[a-z0-9-]+$/);
  assert.ok(!k1.includes("/"));
});

test("drained: every item terminal, >=1 shipped -> queue_empty true", () => {
  const r = derive(["a", "b"], { a: "shipped", b: "parked" });
  assert.equal(r.queue_empty, true);
  assert.equal(r.all_parked, false);
  assert.equal(r.reason, "drained");
});

test("all-parked: every item terminal, all parked -> all_parked true, queue_empty false", () => {
  const r = derive(["a", "b"], { a: "parked", b: "parked" });
  assert.equal(r.queue_empty, false);
  assert.equal(r.all_parked, true);
  assert.equal(r.reason, "all-parked");
});

test("mixed-terminal: one non-parked terminal among several -> drained", () => {
  const r = derive(["a", "b", "c"], { a: "shipped", b: "parked", c: "errored" });
  assert.equal(r.queue_empty, true);
  assert.equal(r.reason, "drained");
});

test("one-pending: an item absent from outcomes -> queue_empty false, named in items_pending", () => {
  const r = derive(["a", "b"], { a: "shipped" });
  assert.equal(r.queue_empty, false);
  assert.equal(r.all_parked, false);
  assert.ok(r.items_pending.includes("b"));
  assert.equal(r.reason, "work-remaining");
});

test("one-pending: an item present with a NON-terminal value -> still pending (fail-safe)", () => {
  const r = derive(["a"], { a: "in-progress" });
  assert.equal(r.queue_empty, false);
  assert.ok(r.items_pending.includes("a"));
});

test("empty-set: zero item-keys -> queue_empty false, reason no-item-keys", () => {
  const r = derive([], {});
  assert.equal(r.queue_empty, false);
  assert.equal(r.all_parked, false);
  assert.equal(r.reason, "no-item-keys");
  assert.equal(r.items_total, 0);
});

test("de-dupes the item-key set by exact string", () => {
  const r = derive(["a", "a", "b"], { a: "shipped", b: "shipped" });
  assert.equal(r.items_total, 2);
});

test("items_terminal counts only terminal items", () => {
  const r = derive(["a", "b"], { a: "shipped" });
  assert.equal(r.items_terminal, 1);
});

test("missing ledger -> not malformed, empty outcomes (valid, not-drained state)", (t) => {
  const missing = readOutcomes(mkRunDir(t, "run-missing"));
  assert.equal(missing.malformed, false);
  assert.equal(Object.keys(missing.outcomes).length, 0);
});

test("no run dir at all -> not malformed, empty outcomes", () => {
  assert.equal(readOutcomes(null).malformed, false);
});

test("present-but-unparseable ledger -> malformed (loud, never silent)", (t) => {
  const corrupt = readOutcomes(mkRunDir(t, "run-corrupt", "{ not: valid json"));
  assert.equal(corrupt.malformed, true);
});

test("readable ledger -> outcomes surfaced verbatim", (t) => {
  const good = readOutcomes(mkRunDir(t, "run-good", JSON.stringify({ outcomes: { a: "shipped" } })));
  assert.equal(good.malformed, false);
  assert.equal(good.outcomes.a, "shipped");
});

test("intake marker collected", (t) => {
  const root = mkRepoFor(t);
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"), ROADMAP, "utf8");
  assert.ok(collectItemKeys(root).includes(KEY));
});

test("rewording the visible line leaves the resolved key set unchanged", (t) => {
  const root = mkRepoFor(t);
  const roadmap = path.join(root, ".faff", "intake", "roadmap.md");
  fs.writeFileSync(roadmap, ROADMAP, "utf8");
  const before = collectItemKeys(root);
  // reword the visible text; marker (and its trailing position) is untouched
  fs.writeFileSync(roadmap, ROADMAP_REWORDED, "utf8");
  const after = collectItemKeys(root);
  assert.ok(after.length === before.length);
  assert.ok(after.includes(KEY));
});

test("spec-store key is the filename stem", (t) => {
  const root = mkRepoFor(t);
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"), ROADMAP_REWORDED, "utf8");
  fs.writeFileSync(path.join(root, ".faff", "specs", `${SPEC_KEY}.md`), "# spec\n", "utf8");
  assert.ok(collectItemKeys(root).includes(SPEC_KEY));
});

// GITKEY_RE has no `g` flag, so `.test()` keeps no lastIndex between candidates; only
// GITKEY_MARKER_RE is global, and its exec() loop owns that state.
test("all 3 gitkey markers in one file are collected (no cross-candidate lastIndex leak)", (t) => {
  const multiRoot = path.join(mkTmp(t), "repo-multi");
  fs.mkdirSync(path.join(multiRoot, ".faff", "intake"), { recursive: true });
  const k1 = "gk-20260719-111111", k2 = "gk-20260719-222222", k3 = "gk-20260719-333333";
  fs.writeFileSync(path.join(multiRoot, ".faff", "intake", "roadmap.md"),
    `- [ ] epic one <!-- gitkey:${k1} -->\n- [ ] epic two <!-- gitkey:${k2} -->\n- [ ] epic three <!-- gitkey:${k3} -->\n`, "utf8");
  const multi = collectIntakeKeys(multiRoot);
  assert.equal(multi.length, 3);
  assert.ok(multi.includes(k1));
  assert.ok(multi.includes(k2));
  assert.ok(multi.includes(k3));
});

test("a malformed intake marker value is rejected", (t) => {
  const root = mkRepoFor(t);
  seedNoisyRepo(root);
  assert.ok(!collectItemKeys(root).includes("shipped"));
});

test("a non-gitkey-shaped spec filename is rejected", (t) => {
  const root = mkRepoFor(t);
  seedNoisyRepo(root);
  assert.ok(!collectItemKeys(root).includes("README"));
});

test("only the two genuine gitkeys survive the noise", (t) => {
  const root = mkRepoFor(t);
  seedNoisyRepo(root);
  const withNoise = collectItemKeys(root);
  assert.equal(withNoise.length, 2);
  assert.ok(withNoise.includes(KEY));
  assert.ok(withNoise.includes(SPEC_KEY));
});

test("purity: module never requires an http/https/network module", () => {
  const src = fs.readFileSync(path.join(repoRoot, "plugin", "skills", "faff", "bin", "lib", "queue-state.js"), "utf8");
  assert.doesNotMatch(src, /require\(["'](?:http|https|net)["']\)/);
});

test("new-key: emits a gk-<YYYYMMDD>-<6xbase36> key, two calls differ", () => {
  const a = faff(["queue-state", "new-key"]);
  const b = faff(["queue-state", "new-key"]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  const k1 = a.stdout.trim();
  const k2 = b.stdout.trim();
  assert.match(k1, /^gk-\d{8}-[0-9a-z]{6}$/);
  assert.notEqual(k1, k2);
});

test("new-key --count emits a batch of distinct valid keys", () => {
  const r = faff(["queue-state", "new-key", "--count", "12"]);
  assert.equal(r.code, 0, r.stderr);
  const keys = r.stdout.trimEnd().split("\n");
  assert.equal(keys.length, 12);
  assert.equal(new Set(keys).size, 12);
  for (const key of keys) assert.match(key, /^gk-\d{8}-[0-9a-z]{6}$/);
});

test("new-key rejects malformed batch sizes without partial output", () => {
  for (const count of ["0", "-1", "2.5", "10001", "1e2"]) {
    const r = faff(["queue-state", "new-key", "--count", count]);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
  }
  assert.equal(faff(["queue-state", "derive", "--count", "2"]).code, 2);
});

test("derive: intake marker + spec filename, all shipped -> queue_empty true (AC 1)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"),
    "- [ ] Build the auth module <!-- gitkey:gk-20260719-aaaaaa -->\n", "utf8");
  fs.writeFileSync(path.join(root, ".faff", "specs", "gk-20260719-bbbbbb.md"), "# spec\n", "utf8");
  const runDir = path.join(root, ".faff", "runs", "run-1");
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({
    outcomes: { "gk-20260719-aaaaaa": "shipped", "gk-20260719-bbbbbb": "pr-open" },
  }), "utf8");

  const r = faff(["queue-state", "derive", "--root", root, "--run-dir", runDir]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.queue_empty, true);
  assert.equal(payload.all_parked, false);
  assert.equal(payload.items_total, 2);
  assert.equal(payload.reason, "drained");
});

test("derive: a roadmap file with THREE epic lines collects all three gitkeys, not just the first", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"),
    "- [ ] epic one <!-- gitkey:gk-20260719-111111 -->\n" +
    "- [ ] epic two <!-- gitkey:gk-20260719-222222 -->\n" +
    "- [ ] epic three <!-- gitkey:gk-20260719-333333 -->\n", "utf8");

  const r = faff(["queue-state", "derive", "--root", root]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.items_total, 3);
  assert.deepEqual(payload.items_pending.sort(), ["gk-20260719-111111", "gk-20260719-222222", "gk-20260719-333333"]);
});

test("derive: a key absent from outcomes -> queue_empty false, fail-safe (AC 2)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"),
    "- [ ] Item A <!-- gitkey:gk-20260719-cccccc -->\n- [ ] Item B <!-- gitkey:gk-20260719-dddddd -->\n", "utf8");
  const runDir = path.join(root, ".faff", "runs", "run-1");
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({
    outcomes: { "gk-20260719-cccccc": "shipped" }, // dddddd absent
  }), "utf8");

  const r = faff(["queue-state", "derive", "--root", root, "--run-dir", runDir]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.queue_empty, false);
  assert.equal(payload.all_parked, false);
  assert.deepEqual(payload.items_pending, ["gk-20260719-dddddd"]);
});

test("derive: every item parked -> all_parked true, queue_empty false (AC 3)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".faff", "specs", "gk-20260719-eeeeee.md"), "# spec\n", "utf8");
  const runDir = path.join(root, ".faff", "runs", "run-1");
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({
    outcomes: { "gk-20260719-eeeeee": "parked" },
  }), "utf8");

  const r = faff(["queue-state", "derive", "--root", root, "--run-dir", runDir]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.queue_empty, false);
  assert.equal(payload.all_parked, true);
  assert.equal(payload.reason, "all-parked");
});

test("derive: empty item set -> queue_empty false, reason no-item-keys (AC 4)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const r = faff(["queue-state", "derive", "--root", root]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.queue_empty, false);
  assert.equal(payload.all_parked, false);
  assert.equal(payload.reason, "no-item-keys");
  assert.equal(payload.items_total, 0);
});

test("derive: no run-ledger.json at all -> exit 0, queue_empty false (valid state, not an error) (AC 5)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".faff", "specs", "gk-20260719-ffffff.md"), "# spec\n", "utf8");
  const runDir = path.join(root, ".faff", "runs", "run-empty");
  fs.mkdirSync(runDir, { recursive: true }); // no run-ledger.json written

  const r = faff(["queue-state", "derive", "--root", root, "--run-dir", runDir]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.queue_empty, false);
});

test("derive: a present-but-unparseable ledger -> exit 2, loud (AC 5)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runDir = path.join(root, ".faff", "runs", "run-corrupt");
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), "{ this is not json", "utf8");

  const r = faff(["queue-state", "derive", "--root", root, "--run-dir", runDir]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unparseable/);
});

test("derive + new-key: a minted key round-trips through a spec-store filename (AC 6/7)", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const minted = faff(["queue-state", "new-key"]);
  const key = minted.stdout.trim();
  assert.match(key, /^gk-\d{8}-[0-9a-z]{6}$/);
  fs.writeFileSync(path.join(root, ".faff", "specs", `${key}.md`), "# spec\n", "utf8");

  const before = faff(["queue-state", "derive", "--root", root]);
  const beforePayload = JSON.parse(before.stdout);
  assert.equal(beforePayload.items_total, 1);
  assert.deepEqual(beforePayload.items_pending, [key]);

  // renaming the FILE to a DIFFERENT gitkey-shaped stem changes the key (store
  // B: the key IS the filename stem — no frontmatter, no content parse) — the
  // original key's item disappears and the new stem appears, proving the
  // store reads the filename verbatim rather than any persisted identity
  // inside the file.
  const key2 = "gk-20260719-zzz999";
  fs.renameSync(path.join(root, ".faff", "specs", `${key}.md`), path.join(root, ".faff", "specs", `${key2}.md`));
  const after = faff(["queue-state", "derive", "--root", root]);
  const afterPayload = JSON.parse(after.stdout);
  assert.equal(afterPayload.items_total, 1);
  assert.deepEqual(afterPayload.items_pending, [key2]);
  assert.equal(afterPayload.items_pending.includes(key), false);
});

test("derive: a non-gitkey-shaped file/marker is never trusted as an item-key", (t) => {
  const root = mkRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // a stray file in the spec store that predates gitkeys, or just isn't one
  fs.writeFileSync(path.join(root, ".faff", "specs", "README.md"), "# not a gitkey\n", "utf8");
  // a pasted/malformed marker value in the intake store — must never collide
  // with a ledger outcome string via exact-match (e.g. "shipped")
  fs.writeFileSync(path.join(root, ".faff", "intake", "roadmap.md"),
    "- [ ] some line <!-- gitkey:shipped -->\n", "utf8");

  const r = faff(["queue-state", "derive", "--root", root]);
  assert.equal(r.code, 0);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.items_total, 0);
  assert.equal(payload.reason, "no-item-keys");
});

test("unknown subverb -> exit 2 usage error", () => {
  const r = faff(["queue-state", "bogus"]);
  assert.equal(r.code, 2);
});
