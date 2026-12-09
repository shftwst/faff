import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {runCli} from "./helpers/run-cli.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function fixture(t, status = 0) {
  const root = mkdtempSync(join(tmpdir(), "postmerge-receipt-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const git = (...args) => execFileSync("git", args, {cwd: root, encoding: "utf8"}).trim();
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  const count = join(root, "count");
  writeFileSync(join(root, "package.json"), JSON.stringify({scripts: {test: "node check.cjs"}}));
  writeFileSync(join(root, "check.cjs"), `require('node:fs').appendFileSync(${JSON.stringify(count)},'ran\\n'); process.exit(${status});`);
  git("add", "package.json", "check.cjs");
  git("commit", "-qm", "fixture");
  const run = join(root, "run"), unit = join(run, "KIT-1"), file = join(unit, "post-merge-verification.json"), sha = git("rev-parse", "HEAD");
  mkdirSync(unit, {recursive: true});
  writeFileSync(join(unit, "merge-record.json"), JSON.stringify({merged: true, pr: 1, head_sha: sha}));
  const call = (command, args = [], env = process.env) => runCli([command, "--issue", "KIT-1", "--pr", "1", "--run-dir", run, ...args], {cwd: root, env});
  return {root, run, unit, file, count, call};
}

for (const status of [0, 1]) test(`opt-in receipt hashes exact saved bytes once and retains verdict exit ${status}`, t => {
  const fx = fixture(t, status);
  const result = fx.call("post-merge-check", ["--json", "--receipt"]);
  assert.equal(result.code, status, result.stderr);
  const receipt = JSON.parse(result.stdout), bytes = readFileSync(fx.file);
  assert.equal(receipt.persisted, true);
  assert.equal(receipt.verification_receipt_sha256, hash(bytes));
  assert.equal(bytes.at(-1), 10, "the digest includes the saved final newline");
  assert.deepEqual(receipt.verification, JSON.parse(bytes));
  assert.equal(receipt.verification.verdict, status ? "verified-fail" : "verified-ok");
  assert.equal(readFileSync(fx.count, "utf8"), "ran\n", "the receipt does not rerun UNIT");
});

test("ordinary JSON and plain output retain their shape and exit semantics", t => {
  const fx = fixture(t);
  const result = fx.call("post-merge-check", ["--json"]);
  assert.equal(result.code, 0, result.stderr);
  const record = JSON.parse(result.stdout);
  assert.deepEqual(record, JSON.parse(readFileSync(fx.file, "utf8")));
  assert.equal(record.verdict, "verified-ok");
  assert.equal(Object.hasOwn(record, "persisted"), false);
  assert.equal(Object.hasOwn(record, "verification"), false);
  assert.match(fx.call("post-merge-check").stdout, /^post-merge-check KIT-1: verdict=verified-ok/);
});

test("ordinary JSON retains failure exit 1 and its record shape when persistence also fails", t => {
  const fx = fixture(t, 1);
  mkdirSync(fx.file);
  const result = fx.call("post-merge-check", ["--json"]);
  assert.equal(result.code, 1, result.stderr);
  const record = JSON.parse(result.stdout);
  assert.equal(record.verdict, "verified-fail");
  assert.equal(Object.hasOwn(record, "persisted"), false);
  assert.equal(Object.hasOwn(record, "verification"), false);
  assert.match(result.stderr, /could not write post-merge-verification.json/);
});

test("unverified receipt retains exit 3 and fail-loud retains exit 2 without a receipt", t => {
  const fx = fixture(t);
  writeFileSync(join(fx.unit, "merge-record.json"), JSON.stringify({merged: true, pr: 1, head_sha: "f".repeat(40)}));
  const unverified = fx.call("post-merge-check", ["--receipt"]);
  assert.equal(unverified.code, 3, unverified.stderr);
  assert.equal(JSON.parse(unverified.stdout).verification.verdict, "unverified");
  assert.equal(JSON.parse(unverified.stdout).verification_receipt_sha256, hash(readFileSync(fx.file)));
  const legacy = fx.call("post-merge-check", ["--json"]);
  assert.equal(legacy.code, 3, legacy.stderr);
  assert.equal(JSON.parse(legacy.stdout).verdict, "unverified");
  assert.equal(Object.hasOwn(JSON.parse(legacy.stdout), "verification"), false);
  rmSync(join(fx.unit, "merge-record.json"));
  const missing = fx.call("post-merge-check", ["--receipt"]);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, "");
});

for (const command of ["post-merge-check", "shipped-closeout"]) {
  test(`${command} surfaces actual write failure independently of a successful check`, t => {
    const fx = fixture(t);
    mkdirSync(fx.file);
    const result = fx.call(command, command === "post-merge-check" ? ["--json", "--receipt"] : []);
    assert.equal(result.code, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.verification.verdict, "verified-ok");
    assert.equal(receipt[command === "post-merge-check" ? "persisted" : "verification_persisted"], false);
    assert.equal(receipt.verification_receipt_sha256, null);
    assert.match(result.stderr, /could not write post-merge-verification.json/);
    assert.equal(readFileSync(fx.count, "utf8"), "ran\n");
  });

  test(`${command} never issues an old file's digest after a failed write`, t => {
    const fx = fixture(t), prior = '{"verdict":"verified-fail","basis":"old observation"}\n';
    writeFileSync(fx.file, prior);
    const hook = join(fx.root, "deny-write.cjs");
    writeFileSync(hook, `const fs=require('node:fs'), original=fs.writeFileSync; fs.writeFileSync=function(file,...args){if(String(file)===process.env.RECEIPT_DENIED_FILE){const e=new Error('fixture write denied');e.code='EACCES';throw e;}return original.call(this,file,...args)};`);
    const result = fx.call(command, command === "post-merge-check" ? ["--receipt"] : [], {...process.env, NODE_OPTIONS: `--require=${hook}`, RECEIPT_DENIED_FILE: fx.file});
    assert.equal(result.code, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.verification.verdict, "verified-ok");
    assert.equal(receipt.verification_receipt_sha256, null);
    assert.equal(receipt[command === "post-merge-check" ? "persisted" : "verification_persisted"], false);
    assert.equal(readFileSync(fx.file, "utf8"), prior);
  });
}

test("dispatcher digest and persistence bind saved bytes and permit held-receipt replay without UNIT", t => {
  const fx = fixture(t);
  const result = fx.call("shipped-closeout");
  assert.equal(result.code, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.verification_persisted, true);
  assert.equal(receipt.verification_receipt_sha256, hash(readFileSync(fx.file)));
  const again = fx.call("shipped-closeout", ["--verified-receipt-sha256", receipt.verification_receipt_sha256]);
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(JSON.parse(again.stdout), receipt);
  assert.equal(readFileSync(fx.count, "utf8"), "ran\n");
});
