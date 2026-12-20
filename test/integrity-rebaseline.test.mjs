// A writer may advance only the member whose new digest it reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const { buildManifest, diffAgainstManifest, rebaselineFold } =
  createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/integrity-digest.js");

const digest = text => createHash("sha256").update(text).digest("hex");
const ledger = "run-ledger.json";
const events = "events.jsonl";
const body = JSON.stringify({ status: "running" });
const note = JSON.stringify({ op: "park" });

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "faff-run-fold-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const save = (rel, text) => fs.writeFileSync(join(dir, rel), text);
  const snapshot = () => buildManifest(dir, null, true);
  const fold = (held, path = ledger, sha = digest(body)) => rebaselineFold(dir, held, path, sha, null, true);
  save(ledger, "{}");
  save(events, '{"seq":0}\n');
  return { dir, save, snapshot, fold, corrective: join(dir, "corrective") };
}

test("the baseline records exactly the evidence that was compared, including the event prefix", t => {
  const f = fixture(t);
  fs.mkdirSync(f.corrective);
  const rel = join("corrective", "note.json");
  f.save(rel, note);
  const before = f.snapshot();
  f.save(ledger, body);
  fs.appendFileSync(join(f.dir, events), '{"seq":1}\n');
  const compared = f.snapshot();
  const leaf = join(f.dir, rel);
  const open = fs.openSync;
  const reads = new Map();
  // Model a later change after the corrective evidence was already checked.
  const spy = t.mock.method(fs, "openSync", (path, ...rest) => {
    if (path === join(f.dir, events) && !reads.has(path)) fs.appendFileSync(leaf, " ");
    if ([leaf, join(f.dir, events), join(f.dir, ledger)].includes(path) && typeof rest[0] === "number") {
      reads.set(path, (reads.get(path) ?? 0) + 1);
    }
    return open(path, ...rest);
  });
  const next = f.fold(before);
  spy.mock.restore();
  assert.equal(next.ok, true, next.reason);
  assert.deepEqual(next.manifest, compared);
  assert.deepEqual(diffAgainstManifest(f.dir, next.manifest), [rel]);
  assert.deepEqual([...reads.values()], [1, 1, 1]);
});

test("an unreported empty corrective directory cannot enter the next baseline with a ledger write", t => {
  const f = fixture(t);
  const held = f.snapshot();
  fs.mkdirSync(f.corrective);
  f.save(ledger, body);
  const next = f.fold(held);
  assert.equal(next.code, 1);
  assert.match(next.reason, /corrective/);
  assert.equal(next.manifest, undefined);
});

test("replacing an empty corrective directory with a file is a change", t => {
  const f = fixture(t);
  fs.mkdirSync(f.corrective);
  const held = f.snapshot();
  fs.rmdirSync(f.corrective);
  f.save("corrective", "{}");
  assert.match(diffAgainstManifest(f.dir, held).join(), /corrective/);
  f.save(ledger, body);
  assert.equal(f.fold(held).code, 1);
});

test("a corrective path containing parentheses is compared as a path, including when two files change", t => {
  const f = fixture(t);
  const held = f.snapshot();
  fs.mkdirSync(f.corrective);
  const rel = join("corrective", "review.json");
  const extra = rel + " (second)";
  f.save(rel, note);
  f.save(extra, note);
  const joint = f.fold(held, rel, digest(note));
  assert.equal(joint.code, 1);
  assert.ok(joint.reason.includes(extra));
  fs.unlinkSync(join(f.dir, rel));
  assert.deepEqual(f.fold(held, extra, digest(note)).manifest, f.snapshot());
});

test("corrective leaf names that are also object properties are still ordinary files", t => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    const f = fixture(t);
    fs.mkdirSync(f.corrective);
    const held = f.snapshot();
    const rel = join("corrective", name);
    f.save(rel, note);
    const next = f.fold(held, rel, digest(note));
    assert.equal(next.ok, true, name);
    assert.equal(next.manifest.members.corrective.files[name].sha256, digest(note));
    assert.equal(f.fold(held, ledger, digest("{}")).code, 1);
  }
});

for (const issue of [null, "EX-46"]) {
  test("the CLI returns a canonical " + (issue ? "per-issue" : "run") + " manifest and refuses unrelated writes", t => {
    const f = fixture(t);
    const rel = issue ? join(issue, "ac-checklist.json") : ledger;
    if (issue) fs.mkdirSync(join(f.dir, issue));
    const held = buildManifest(f.dir, issue, true);
    // JSON object key order is immaterial to verification.
    held.members = Object.fromEntries(Object.entries(held.members).reverse());
    const cli = () => spawnSync(process.execPath, [fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url)),
      "integrity-digest", "rebaseline", "--run-dir", f.dir, "--manifest", "-", "--events",
      "--written-path", rel, "--reported-sha256", digest(body), ...(issue ? ["--issue", issue] : [])],
      { input: JSON.stringify(held), encoding: "utf8" });
    f.save(rel, body);
    const ok = cli();
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, JSON.stringify(buildManifest(f.dir, issue, true)) + "\n");
    f.save(events, '{"seq":9}\n');
    const bad = cli();
    assert.equal(bad.status, 1, bad.stderr);
    assert.equal(bad.stdout, "");
    assert.match(bad.stderr, /events\.jsonl/);
  });
}
