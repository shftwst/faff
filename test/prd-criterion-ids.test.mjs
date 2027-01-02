// The criterion ids in a requirements document, through `faff prd validate`, `faff prd mint-ids`,
// `faff prd criteria` and the scaffold. The reader and the minting are in prd-criteria.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { PRD_SURFACE, prdStrictCheck, prdTemplate, prdValidate } from "../plugin/skills/faff/bin/lib/prd.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const run = (args) => spawnSync(process.execPath, [BIN, "prd", ...args], { cwd: REPO, encoding: "utf8" });

const prd = (status, section, extra = "") =>
  `# PRD — Demo\n\n- **Container:** Demo\n- **Status:** ${status}\n- **Date:** 2027-01-01\n- **Mode:** authored\n${extra}\n## Acceptance criteria\n\n${section}\n\n## Open questions\n\nNone.\n`;
const TWO = "- Given a code never issued, When GET /{code}, Then the status is 404\n- The redirect MUST be < 200 ms";

function tmpRoot(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-prd-ids-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "docs", "prd");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return { root, dir, file: (name) => join(dir, name) };
}

test("scenario: a Draft PRD with two criteria and no ids is refused by validate without --strict", (t) => {
  const { root } = tmpRoot(t, { "demo.md": prd("Draft", TWO) });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /demo\.md: criterion 1: no \[ac-N\] id/);
  assert.match(r.stdout, /demo\.md: criterion 2: no \[ac-N\] id/);
});

test("scenario: mint-ids writes [ac-1] and [ac-2], changes no other line, and validate then passes", (t) => {
  const text = prd("Draft", TWO);
  const { root, file } = tmpRoot(t, { "demo.md": text });
  const r = run(["mint-ids", "demo", "--root", root]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "minted 2 id(s) in demo.md");
  const after = readFileSync(file("demo.md"), "utf8");
  const changed = after.split("\n").filter((line, i) => line !== text.split("\n")[i]);
  assert.deepEqual(changed, ["- [ac-1] Given a code never issued, When GET /{code}, Then the status is 404", "- [ac-2] The redirect MUST be < 200 ms"]);
  assert.equal(after.split("\n").length, text.split("\n").length);
  assert.equal(run(["validate", "--root", root]).status, 0);
});

test("scenario: ids [ac-1], [ac-3] and one without: the first mint writes [ac-4], the second changes nothing", (t) => {
  const text = prd("Draft", "- [ac-1] The a MUST be b\n- [ac-3] The c MUST be d\n- The e MUST be f");
  const { root, file } = tmpRoot(t, { "demo.md": text });
  const first = run(["mint-ids", "demo", "--root", root]);
  assert.equal(first.status, 0);
  assert.match(readFileSync(file("demo.md"), "utf8"), /- \[ac-4\] The e MUST be f/);
  const written = readFileSync(file("demo.md"), "utf8");
  const second = run(["mint-ids", "demo", "--root", root]);
  assert.equal(second.status, 0);
  assert.equal(second.stdout.trim(), "minted 0 id(s) in demo.md");
  assert.equal(readFileSync(file("demo.md"), "utf8"), written);
});

test("scenario: a Frozen PRD with [AC-2] is refused by validate, and mint-ids exits 1 and leaves the file unchanged", (t) => {
  const text = prd("Frozen", "- [AC-2] The page MUST load in < 2 seconds");
  const { root, file } = tmpRoot(t, { "demo.md": text });
  const v = run(["validate", "--root", root]);
  assert.equal(v.status, 1);
  assert.match(v.stdout, /criterion 1: id is not a lowercase \[ac-N\]/);
  const m = run(["mint-ids", "demo", "--root", root]);
  assert.equal(m.status, 1);
  assert.match(m.stdout, /criterion 1: id is not a lowercase \[ac-N\]/);
  assert.equal(readFileSync(file("demo.md"), "utf8"), text);
});

test("scenario: criteria --json lists the third criterion of link-shortener with its citation", (t) => {
  const section = "- [ac-1] The a MUST be b\n- [ac-2] The c MUST be d\n- [ac-3] Given a code never issued, When GET /{code}, Then the status is 404";
  const { root } = tmpRoot(t, { "link-shortener.md": prd("Draft", section) });
  const r = run(["criteria", "link-shortener", "--json", "--root", root]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.violations, []);
  assert.equal(out.file, "link-shortener.md");
  const third = out.criteria[2];
  assert.deepEqual({ k: third.k, id: third.id, citation: third.citation, kind: third.kind }, { k: 3, id: "ac-3", citation: "prd:link-shortener#ac-3", kind: "scenario" });
  assert.ok(third.text.startsWith("Given a code never issued"));
});

test("a PRD freshly created by prd new passes validate without --strict and shows [ac-1] and [ac-2]", (t) => {
  const { root, dir } = tmpRoot(t);
  const created = run(["new", "Fresh", "--date", "2027-01-01", "--root", root]);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(run(["validate", "--root", root]).status, 0);
  const body = readFileSync(join(dir, "fresh.md"), "utf8");
  assert.match(body, /^_- \[ac-1\] Given <a precondition>, When <the action runs>, Then <the observable outcome>_$/m);
  assert.match(body, /^_- \[ac-2\] The <metric> MUST be < <threshold>_$/m);
  assert.match(body, /faff prd mint-ids/);
  assert.match(body, /prd:<slug>#ac-N/);
});

test("prdTemplate keeps the examples as whole-line italics so a Draft stays valid", (t) => {
  const { dir } = tmpRoot(t, { "tmpl.md": prdTemplate({ container: "Tmpl", date: "2027-01-01", status: "Draft" }) });
  assert.deepEqual(prdValidate(dir), []);
});

test("validate reports id problems in a Draft, Active, Frozen and Stale PRD, with and without --strict", (t) => {
  for (const status of ["Draft", "Active", "Frozen", "Stale"]) {
    const { dir } = tmpRoot(t, { "demo.md": prd(status, "- The a MUST be b") });
    for (const strict of [false, true]) {
      assert.ok(prdValidate(dir, { strict }).includes("demo.md: criterion 1: no [ac-N] id"), `${status} strict=${strict}`);
    }
  }
});

test("validate refuses an italic line in an Active PRD and accepts it in a Draft", (t) => {
  const section = "- [ac-1] The a MUST be b\n_- [ac-2] The c MUST be d_";
  const active = tmpRoot(t, { "demo.md": prd("Active", section) });
  assert.ok(prdValidate(active.dir).some((p) => /^demo\.md: line \d+: italic text is not read as a criterion$/.test(p)));
  const draft = tmpRoot(t, { "demo.md": prd("Draft", section) });
  assert.deepEqual(prdValidate(draft.dir), []);
});

test("validate refuses a non-Draft PRD whose acceptance section has no criteria", (t) => {
  const { dir } = tmpRoot(t, { "demo.md": prd("Active", "") });
  assert.ok(prdValidate(dir).includes("demo.md: acceptance section has no criteria"));
});

test("validate skips a linked-mode PRD", (t) => {
  const linked = "# PRD — Linked\n\n- **Container:** Linked\n- **Status:** Active\n- **Date:** 2027-01-01\n- **Mode:** linked\n- **PRD:** https://example.test/prd/1\n";
  const { dir } = tmpRoot(t, { "linked.md": linked });
  assert.deepEqual(prdValidate(dir), []);
});

test("done: a Frozen PRD with two criteria and no ids is refused under --strict and names both", (t) => {
  const { root } = tmpRoot(t, { "demo.md": prd("Frozen", TWO) });
  const r = run(["validate", "--strict", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /criterion 1: no \[ac-N\] id/);
  assert.match(r.stdout, /criterion 2: no \[ac-N\] id/);
});

test("the strict form check quotes a prose criterion without its id", () => {
  const messages = prdStrictCheck(prd("Draft", "- [ac-7] the dashboard should look nice"));
  assert.equal(messages.length, 1);
  assert.match(messages[0], /: the dashboard should look nice$/);
  assert.doesNotMatch(messages[0], /ac-7/);
});

test("the strict form check numbers and reads criteria as the reader does, leaving a checkbox and id out of the quote", () => {
  const messages = prdStrictCheck(prd("Draft", "- [ ] [ac-1] loose words here\n- [ac-2] The a MUST be b"));
  assert.equal(messages.length, 1);
  assert.match(messages[0], /: loose words here$/);
});

test("mint-ids --json prints file, minted and violations", (t) => {
  const { root } = tmpRoot(t, { "demo.md": prd("Draft", TWO) });
  const r = run(["mint-ids", "demo", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { file: "demo.md", minted: [{ k: 1, id: "ac-1" }, { k: 2, id: "ac-2" }], violations: [] });
});

test("mint-ids --json on a refusal exits 1 with the violations and writes nothing", (t) => {
  const text = prd("Draft", "- [AC-1] The a MUST be b");
  const { root, file } = tmpRoot(t, { "demo.md": text });
  const r = run(["mint-ids", "demo", "--json", "--root", root]);
  assert.equal(r.status, 1);
  assert.deepEqual(JSON.parse(r.stdout), { file: "demo.md", minted: [], violations: ["criterion 1: id is not a lowercase [ac-N]"] });
  assert.equal(readFileSync(file("demo.md"), "utf8"), text);
});

test("mint-ids does not write a file that already has an id on every criterion", (t) => {
  const text = prd("Draft", "- [ac-1] The a MUST be b");
  const { root, file } = tmpRoot(t, { "demo.md": text });
  chmodSync(file("demo.md"), 0o444);
  const r = run(["mint-ids", "demo", "--root", root]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(file("demo.md"), "utf8"), text);
});

test("mint-ids exits 2 for a missing container, an unknown PRD and a linked-mode PRD", (t) => {
  const linked = "# PRD — Linked\n\n- **Container:** Linked\n- **Status:** Active\n- **Date:** 2027-01-01\n- **Mode:** linked\n- **PRD:** https://example.test/prd/1\n";
  const { root } = tmpRoot(t, { "linked.md": linked });
  assert.equal(run(["mint-ids", "--root", root]).status, 2);
  const ghost = run(["mint-ids", "ghost", "--root", root]);
  assert.equal(ghost.status, 2);
  assert.match(ghost.stderr, /no PRD found for ghost/);
  const link = run(["mint-ids", "linked", "--root", root]);
  assert.equal(link.status, 2);
  assert.match(link.stderr, /linked PRD has no criteria/);
});

test("criteria exits 2 without --json, with nothing on stdout", (t) => {
  const { root } = tmpRoot(t, { "demo.md": prd("Draft", TWO) });
  const r = run(["criteria", "demo", "--root", root]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /--json is required/);
});

test("criteria exits 2 for an unknown PRD, with nothing on stdout", (t) => {
  const { root } = tmpRoot(t);
  const r = run(["criteria", "ghost", "--json", "--root", root]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
});

test("criteria exits 1 with every criterion listed when a violation exists", (t) => {
  const { root } = tmpRoot(t, { "demo.md": prd("Draft", "- [ac-1] The a MUST be b\n- The c MUST be d") });
  const r = run(["criteria", "demo", "--json", "--root", root]);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.violations, ["criterion 2: no [ac-N] id"]);
  assert.deepEqual(out.criteria.map((c) => [c.k, c.id, c.citation]), [[1, "ac-1", "prd:demo#ac-1"], [2, null, null]]);
});

test("PRD_SURFACE lists mint-ids and criteria, with --json required for criteria only", () => {
  assert.deepEqual(PRD_SURFACE.subcommands["mint-ids"], { required_flags: [] });
  assert.deepEqual(PRD_SURFACE.subcommands.criteria, { required_flags: ["--json"] });
});

test("the prd list row of the CLI guide names both new verbs", () => {
  const row = readFileSync(join(REPO, "docs", "guide", "cli.md"), "utf8").split("\n").find((l) => l.startsWith("| `prd list`"));
  assert.match(row, /`mint-ids`/);
  assert.match(row, /`criteria --json`/);
});
