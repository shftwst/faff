// FAFF-1623: every acceptance criterion has a stable id from prep and a digest of its text in every record.
// The id writer (mintAcIds), the DONE parser exports it reads through, the merge floor's text reader, the
// pull request line, and one smoke test that follows a spec from staging to the merge floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const LIB = join(REPO, "plugin", "skills", "faff", "bin", "lib");
const CLI = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const { mintAcIds } = require(join(LIB, "ac-id-mint.js"));
const { readCriterionTextAgainstSpec } = require(join(LIB, "criterion-text-reader.js"));
const { doneChecklistLines, doneCriterionText, parseDoneChecklist, dodClassify } = require(join(LIB, "admissibility.js"));
const { extractDoneCriteria } = require(join(LIB, "delivery-scope.js"));
const { readAcComplete, readAcFloor } = require(join(LIB, "merge-gate-floor.js"));

const digest = (text) => createHash("sha256").update(text.trim().replace(/\s+/g, " "), "utf8").digest("hex");
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
const done = (...items) => `# EX: a spec\n\nIntro.\n\n## 7. DONE\n\n${items.map((i) => `- [ ] ${i}`).join("\n")}\n\n## 8. After\n\n- [ ] not a DONE item\n`;
const doneOf = (text) => parseDoneChecklist(text);

// --- mintAcIds ---

test("mintAcIds keeps authored ids, carries ids over by text digest, and numbers the rest above the highest id seen", () => {
  const spec = done("[ac-2] A", "B", "C");
  const r = mintAcIds(spec, null);
  assert.deepEqual(doneOf(r.text), ["[ac-2] A", "[ac-3] B", "[ac-4] C"]);
  assert.deepEqual(r.minted, [{ line: 8, id: "ac-3" }, { line: 9, id: "ac-4" }]);
  assert.deepEqual(r.violations, []);

  const previous = done("[ac-1] A", "[ac-5] B");
  const carried = mintAcIds(done("B", "D", "A"), previous);
  assert.deepEqual(doneOf(carried.text), ["[ac-5] B", "[ac-6] D", "[ac-1] A"]);

  const reworded = mintAcIds(done("B changed"), previous);
  assert.deepEqual(doneOf(reworded.text), ["[ac-6] B changed"], "a reworded item takes a new number and the old one stays unused");
});

test("mintAcIds does not carry an old id that an item of the new spec already holds", () => {
  const r = mintAcIds(done("[ac-1] X", "A"), done("[ac-1] A"));
  assert.deepEqual(doneOf(r.text), ["[ac-1] X", "[ac-2] A"]);
});

test("mintAcIds refuses a near-miss id, a duplicate authored id and repeated criterion text without quoting the text", () => {
  const near = mintAcIds(done("A", "[AC-3] secret words"), null);
  assert.deepEqual(near.violations, ["DONE item 2: id is not a lowercase [ac-N]"]);
  const dup = mintAcIds(done("[ac-1] A", "[ac-1] B"), null);
  assert.deepEqual(dup.violations, ["DONE items 1 and 2: duplicate id ac-1"]);
  const same = mintAcIds(done("Exits 0", "Exits  0 ", "other", "EXITS 0"), null);
  assert.deepEqual(same.violations, ["DONE items 1 and 2: same criterion text"]);
  for (const r of [near, dup, same]) {
    assert.equal(r.text, r === near ? done("A", "[AC-3] secret words") : r === dup ? done("[ac-1] A", "[ac-1] B") : done("Exits 0", "Exits  0 ", "other", "EXITS 0"));
    assert.deepEqual(r.minted, []);
    assert.doesNotMatch(r.violations.join("\n"), /secret|Exits/);
  }
  const human = mintAcIds(done("[ac-1] needs-human: same reason", "needs-human: same reason"), null);
  assert.deepEqual(human.violations, ["DONE items 1 and 2: same criterion text"], "the recorded text of a needs-human item is its reason");
});

test("mintAcIds changes only the inserted bytes, skips fences and other sections, and is idempotent", () => {
  const spec = [
    "# EX", "", "```", "## DONE", "- [ ] inside a fence", "```", "",
    "## 7. DONE", "", "- [ ] needs-human: check colours", "* [x] starred item", "```", "- [ ] fenced item", "```", "", "## 8. After", "", "- [ ] later", "",
  ].join("\r\n");
  const r = mintAcIds(spec, null);
  assert.equal(r.text, spec.replace("- [ ] needs-human:", "- [ ] [ac-1] needs-human:").replace("* [x] starred", "* [x] [ac-2] starred"));
  assert.equal(mintAcIds(r.text, null).text, r.text);
  assert.deepEqual(mintAcIds(r.text, null).minted, []);
  assert.equal(mintAcIds("# No DONE here\n", null).text, "# No DONE here\n");
});

test("minting never changes a recorded criterion text, and both DONE readers agree on ids and texts after it", () => {
  const spec = done("[ac-4] needs-human: look at it", "plain one", "[ac-9] last one");
  const minted = mintAcIds(spec, null).text;
  const texts = (t) => dodClassify(t, { issue: "EX-1" }).criteria.filter((c) => c.source === "done").map((c) => c.text);
  assert.deepEqual(texts(minted), texts(spec));
  const classified = dodClassify(minted, { issue: "EX-1" }).criteria.filter((c) => c.source === "done");
  assert.deepEqual(extractDoneCriteria(minted, "EX-1").map((c) => [c.ac_id, c.text]), classified.map((c) => [c.ac_id, c.text]));
  assert.deepEqual(classified.map((c) => c.ac_id), ["ex-1#ac-4", "ex-1#ac-10", "ex-1#ac-9"]);
});

test("mintAcIds numbers past an authored id too large for a double, and a second pass is clean", () => {
  const r = mintAcIds(done("[ac-99999999999999999999] A", "B", "C"), null);
  assert.deepEqual(doneOf(r.text), ["[ac-99999999999999999999] A", "[ac-100000000000000000000] B", "[ac-100000000000000000001] C"]);
  const again = mintAcIds(r.text, null);
  assert.deepEqual(again.violations, []);
  assert.equal(again.text, r.text);
});

test("mintAcIds refuses an empty DONE item and returns the text unchanged", () => {
  for (const blank of ["", "   "]) {
    const spec = done("A", blank, "B");
    const r = mintAcIds(spec, null);
    assert.deepEqual(r.violations, ["DONE item 2: empty item"]);
    assert.equal(r.text, spec);
    assert.deepEqual(r.minted, []);
  }
});

// --- the admissibility exports ---

function everySpec() {
  const dir = join(REPO, "records", "specs");
  return readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => [n, readFileSync(join(dir, n), "utf8")]);
}

test("parseDoneChecklist is the text of doneChecklistLines, and dodClassify records doneCriterionText, for every committed spec", () => {
  const specs = everySpec();
  assert.ok(specs.length > 100);
  for (const [name, text] of specs) {
    const lines = doneChecklistLines(text);
    assert.deepEqual(parseDoneChecklist(text), lines.map((l) => l.text), name);
    const source = text.split(/\r?\n/);
    for (const { index, text: item } of lines) assert.ok(source[index].includes(item), `${name}: line ${index + 1}`);
    const recorded = dodClassify(text, {}).criteria.filter((c) => c.source === "done").map((c) => c.text);
    assert.deepEqual(recorded, lines.map((l) => doneCriterionText(l.text)), name);
  }
});

test("doneCriterionText removes an authored id and reduces a needs-human item to its reason only", () => {
  assert.equal(doneCriterionText("[ac-3] exits 0"), "exits 0");
  assert.equal(doneCriterionText("[ac-3] needs-human: look"), "look");
  assert.equal(doneCriterionText("needs-human:   "), "needs-human:   ", "an empty reason is no marker");
  assert.equal(doneCriterionText("[AC-3] exits 0"), "[AC-3] exits 0");
});

// --- the committed anchors ---

function* anchoredChecklists(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* anchoredChecklists(path);
    else if (entry.name === "ac-checklist.json") yield path;
  }
}

test("every committed anchored checklist reads as before: the text reader adds no problem to any of them", (t) => {
  const root = join(REPO, ".faff", "anchors");
  if (!existsSync(root)) return;
  const gitUsable = spawnSync("git", ["-C", REPO, "rev-parse", "--verify", "HEAD"], { encoding: "utf8" }).status === 0;
  let checked = 0;
  for (const file of anchoredChecklists(root)) {
    const checklist = JSON.parse(readFileSync(file, "utf8"));
    const rows = Array.isArray(checklist.criteria) ? checklist.criteria : [];
    if (!rows.some((row) => row && row.text_sha256 !== undefined)) {
      assert.deepEqual(readCriterionTextAgainstSpec(dirname(file), checklist, ".", { cwd: "/nonexistent", headSha: "not-a-head" }), [], file);
    } else if (gitUsable) {
      assert.deepEqual(readCriterionTextAgainstSpec(dirname(file), checklist, "."), [], file);
    } else {
      t.diagnostic(`skipped ${file}: no usable git HEAD in the repository`);
      continue;
    }
    checked++;
  }
  assert.ok(checked > 0);
});

// --- the text reader and the floor, against a scratch repository ---

const SPEC9 = [
  "# EX-9: a spec", "", "## Scenarios", "", "```", "Given a withheld scenario", "When it runs", "Then it passes", "```", "",
  "## 7. DONE", "", "- [ ] [ac-1] first item", "- [ ] [ac-2] second  item", "- [ ] [ac-3] needs-human: third item by eye", "",
].join("\n");
const SCENARIO_TEXT = "Given a withheld scenario When it runs Then it passes";

function scratchRepo(files = { "docs/specs/2027-01-01-EX-9-thing-design.md": SPEC9 }) {
  const dir = mkdtempSync(join(tmpdir(), "faff-1623-repo-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "T");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "spec");
  return { dir, head: git(dir, "rev-parse", "HEAD") };
}

const row = (n, ac, extra = {}) => ({ ac_id: `ex-9#ac-${n}`, human_only: false, ac, text_sha256: digest(ac), verified: "passed", passed: true, verifications: [{ kind: "test", locator: "t.mjs::a" }], ...extra });
const rows = () => [row(1, "first item"), row(2, "second  item"), row(3, "third item by eye", { human_only: true })];
const checklistOf = (criteria, extra = {}) => ({ schema_version: 1, all_verified: true, criteria, ...extra });
const read = (repo, checklist, context = {}) => readCriterionTextAgainstSpec(join(repo.dir, "rd", "EX-9"), checklist, "EX-9", { cwd: repo.dir, headSha: repo.head, ...context });

test("the text reader returns an empty list without reading git when no row carries text_sha256", () => {
  const legacy = checklistOf(rows().map(({ text_sha256: _, ...rest }) => rest));
  const unreachable = { cwd: "/nonexistent-repo", headSha: "not-a-head" };
  assert.deepEqual(readCriterionTextAgainstSpec("/nonexistent/EX-9", legacy, "EX-9", unreachable), []);
  assert.deepEqual(readCriterionTextAgainstSpec("/nonexistent/EX-9", { schema_version: 1, all_verified: true }, "EX-9", unreachable), []);
  assert.deepEqual(readCriterionTextAgainstSpec("/nonexistent/EX-9", checklistOf([]), "EX-9", unreachable), []);
});

test("the text reader accepts every row of a checklist graded from the committed spec, declined-holdout row included", () => {
  const repo = scratchRepo();
  assert.deepEqual(read(repo, checklistOf(rows())), []);
  const withScenario = [...rows(), { ac_id: "ex-9#done:4", human_only: false, ac: SCENARIO_TEXT, text_sha256: digest(SCENARIO_TEXT), verified: "ok", passed: true, verifications: [{ kind: "test", locator: "t.mjs::a" }] }];
  assert.deepEqual(read(repo, checklistOf(withScenario)), []);
  assert.deepEqual(read(repo, checklistOf(withScenario), { headSha: undefined }), [], "HEAD is the default observed head");
});

test("the text reader returns each result in its table", () => {
  const repo = scratchRepo();
  const edit = (i, change) => rows().map((r, at) => (at === i ? { ...r, ...change } : r));
  const cases = [
    ["a row without text_sha256 among rows with it", edit(1, { text_sha256: undefined }), ["criteria: every criterion carries text_sha256, or none does"]],
    ["an excepted row without text_sha256", edit(1, { text_sha256: undefined, exception: { justification: "j", built_instead: "b", recorded_at: "2027-01-01T00:00:00Z" }, passed: false }), ["criteria: every criterion carries text_sha256, or none does"]],
    ["a digest that is not the digest of its ac", edit(0, { text_sha256: digest("other") }), ["criteria[0]: text_sha256 does not match the criterion text"]],
    ["a reworded row with its digest recomputed", edit(1, { ac: "second item reworded", text_sha256: digest("second item reworded") }), ["criteria[1]: criterion text differs from the committed spec"]],
    ["a row for an id the spec does not have", [...rows(), row(7, "invented")], ["criteria[3]: ac_id is not in the committed spec"]],
    ["a positional id that an authored id replaced", edit(1, { ac_id: "ex-9#done:2" }), ["criteria[1]: ac_id is not in the committed spec", "criteria: a DONE criterion of the committed spec has no row"]],
    ["a positional row past the DONE count whose text is not in the spec", [...rows(), { ...row(1, "made up"), ac_id: "ex-9#done:4" }], ["criteria[3]: criterion text is not in the committed spec"]],
    ["a DONE criterion with no row", rows().slice(0, 2), ["criteria: a DONE criterion of the committed spec has no row"]],
  ];
  for (const [name, criteria, expected] of cases) assert.deepEqual(read(repo, checklistOf(criteria)), expected, name);
  assert.deepEqual(read(repo, checklistOf(rows().slice(0, 2), { delivery_id: "layout" })), [], "a split delivery holds only its own criteria");
  assert.deepEqual(read(repo, checklistOf(rows()), { headSha: "not-a-head" }), ["invalid observed head"]);
  for (const message of cases.flatMap(([, , expected]) => expected)) assert.doesNotMatch(message, /first item|second|third|invented|made up/);
});

test("the text reader refuses a missing, ambiguous or unreadable committed spec and a spec changed after grading", () => {
  const repo = scratchRepo();
  const checklist = checklistOf(rows());
  assert.deepEqual(read(scratchRepo({ "docs/readme.md": "x" }), checklist), ["committed spec not found"]);
  assert.deepEqual(read(scratchRepo({ "docs/specs/2027-01-01-EX-9-one-design.md": SPEC9, "docs/specs/2027-01-02-EX-9-two-design.md": SPEC9 }), checklist), ["committed spec is ambiguous"]);
  const plain = mkdtempSync(join(tmpdir(), "faff-1623-plain-"));
  assert.deepEqual(readCriterionTextAgainstSpec(plain, checklist, "EX-9", { cwd: plain, headSha: "a".repeat(40) }), ["criterion text could not be verified"]);
  writeFileSync(join(repo.dir, "docs/specs/2027-01-01-EX-9-thing-design.md"), SPEC9.replace("first item", "first item, changed"));
  git(repo.dir, "commit", "-qam", "edit after grading");
  assert.deepEqual(read(repo, checklist, { headSha: "HEAD" }), ["criteria[0]: criterion text differs from the committed spec"]);
  assert.deepEqual(read(repo, checklist, { headSha: repo.head }), []);
});

test("the text reader refuses a positional scenario row whose text is empty", () => {
  const repo = scratchRepo();
  const empty = { ...row(1, ""), ac_id: "ex-9#done:4" };
  assert.deepEqual(read(repo, checklistOf([...rows(), empty])), ["criteria[3]: criterion text is not in the committed spec"]);
});

const CONFIG_FOR = (folder) => `tracking:\n  tracker: none\n  spec_docs_path: ${folder}\n`;
const SPEC_FILE = "2027-01-01-EX-9-thing-design.md";

test("the text reader takes the spec folder from the config committed at the head", () => {
  const checklist = checklistOf(rows());
  const custom = scratchRepo({ ".faff/config.yaml": CONFIG_FOR("specs/custom/ # where specs go"), [`specs/custom/${SPEC_FILE}`]: SPEC9, [`docs/specs/${SPEC_FILE}`]: "decoy" });
  assert.deepEqual(read(custom, checklist), []);
  const quoted = scratchRepo({ ".faff/config.yaml": CONFIG_FOR('"./specs/custom//"'), [`specs/custom/${SPEC_FILE}`]: SPEC9 });
  assert.deepEqual(read(quoted, checklist), []);
});

test("the text reader uses docs/specs when no folder is configured, or doc/specs when only doc/ exists", () => {
  const checklist = checklistOf(rows());
  assert.deepEqual(read(scratchRepo({ [`docs/specs/${SPEC_FILE}`]: SPEC9 }), checklist), []);
  assert.deepEqual(read(scratchRepo({ ".faff/config.yaml": "tracking:\n  tracker: none\n", [`docs/specs/${SPEC_FILE}`]: SPEC9 }), checklist), []);
  assert.deepEqual(read(scratchRepo({ [`doc/specs/${SPEC_FILE}`]: SPEC9, "doc/a.txt": "x" }), checklist), []);
  assert.deepEqual(read(scratchRepo({ [`records/specs/${SPEC_FILE}`]: SPEC9 }), checklist), ["committed spec not found"]);
});

test("the text reader counts only files under the spec folder", () => {
  const checklist = checklistOf(rows());
  const spike = scratchRepo({ [`docs/specs/${SPEC_FILE}`]: SPEC9, "records/spikes/2027-01-01-EX-9-log.md": "a log" });
  assert.deepEqual(read(spike, checklist), []);
  const two = scratchRepo({ [`docs/specs/${SPEC_FILE}`]: SPEC9, "docs/specs/2027-01-02-EX-9-other-design.md": SPEC9 });
  assert.deepEqual(read(two, checklist), ["committed spec is ambiguous"]);
  const outside = scratchRepo({ [`records/spikes/${SPEC_FILE}`]: SPEC9 });
  assert.deepEqual(read(outside, checklist), ["committed spec not found"]);
});

test("the text reader reads the config from the head and not from the working tree", () => {
  const checklist = checklistOf(rows());
  const repo = scratchRepo({ ".faff/config.yaml": CONFIG_FOR("specs/custom"), [`specs/custom/${SPEC_FILE}`]: SPEC9 });
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), CONFIG_FOR("elsewhere"));
  assert.deepEqual(read(repo, checklist), []);
  assert.deepEqual(read(repo, checklist, { headSha: "HEAD" }), [], "HEAD is the committed config too");
});

test("the text reader honours a config committed under the deprecated name and refuses a legacy name", () => {
  const checklist = checklistOf(rows());
  const deprecated = scratchRepo({ ".faffrc.yaml": CONFIG_FOR("specs/custom"), [`specs/custom/${SPEC_FILE}`]: SPEC9 });
  assert.deepEqual(read(deprecated, checklist), []);
  const legacy = scratchRepo({ ".faffrc.yml": CONFIG_FOR("specs/custom"), [`docs/specs/${SPEC_FILE}`]: SPEC9 });
  assert.deepEqual(read(legacy, checklist), ["criterion text could not be verified"], "selectNamed throws for a legacy name");
  const canonicalWins = scratchRepo({ ".faff/config.yaml": CONFIG_FOR("specs/custom"), ".faffrc.yaml": CONFIG_FOR("elsewhere"), [`specs/custom/${SPEC_FILE}`]: SPEC9 });
  assert.deepEqual(read(canonicalWins, checklist), []);
});

test("the text reader refuses an unusable spec folder in the committed config", () => {
  const checklist = checklistOf(rows());
  const bad = {
    absolute: CONFIG_FOR("/etc/specs"),
    parent: CONFIG_FOR("../specs"),
    inner_parent: CONFIG_FOR("specs/../other"),
    backslash: CONFIG_FOR('"specs\\\\custom"'),
    list: "tracking:\n  spec_docs_path:\n    - specs\n",
    mapping: "tracking:\n  spec_docs_path:\n    a: b\n",
    flow: CONFIG_FOR("{a: b}"),
  };
  for (const [name, config] of Object.entries(bad)) {
    const repo = scratchRepo({ ".faff/config.yaml": config, [`docs/specs/${SPEC_FILE}`]: SPEC9 });
    assert.deepEqual(read(repo, checklist), ["criterion text could not be verified"], name);
  }
});

function runDirWith(repo, checklist) {
  const rd = join(repo.dir, "rd");
  mkdirSync(join(rd, "EX-9"), { recursive: true });
  writeFileSync(join(rd, "EX-9", "ac-checklist.json"), JSON.stringify(checklist));
  return rd;
}

test("the merge floor is complete for a graded checklist and not complete once a row is stripped or reworded", () => {
  const repo = scratchRepo();
  const context = { cwd: repo.dir, headSha: repo.head };
  const passed = () => rows().map((r) => ({ ...r, human_only: false }));
  const ok = runDirWith(repo, checklistOf(passed()));
  assert.equal(readAcComplete(ok, "EX-9", context), true);
  assert.deepEqual(readAcFloor(ok, "EX-9", null, context), { complete: true, called_out: [] });

  const stripped = runDirWith(repo, checklistOf(passed().map((r, i) => (i === 1 ? { ...r, text_sha256: undefined } : r))));
  assert.equal(readAcComplete(stripped, "EX-9", context), false);
  assert.equal(readAcFloor(stripped, "EX-9", null, context).complete, false);

  const reworded = runDirWith(repo, checklistOf(passed().map((r, i) => (i === 1 ? { ...r, ac: "anything", text_sha256: digest("anything") } : r))));
  assert.equal(readAcComplete(reworded, "EX-9", context), false);
  assert.equal(readAcFloor(reworded, "EX-9", { unattended: true, ids: ["ex-9#ac-2"] }, context).complete, false);
});

test("the merge floor finds the spec under the committed spec folder despite a second ticket-named file elsewhere", () => {
  const checklist = checklistOf(rows().map((r) => ({ ...r, human_only: false })));
  const repo = scratchRepo({ ".faff/config.yaml": CONFIG_FOR("specs/custom/"), [`specs/custom/${SPEC_FILE}`]: SPEC9, "records/spikes/2027-01-01-EX-9-log.md": "a log" });
  assert.equal(readAcComplete(runDirWith(repo, checklist), "EX-9", { cwd: repo.dir, headSha: repo.head }), true);
});

test("the merge floor names the text reader's problem as the reason", () => {
  const noSpec = scratchRepo({ "README.md": "no spec is committed here" });
  const context = { cwd: noSpec.dir, headSha: noSpec.head };
  const rd = runDirWith(noSpec, checklistOf(rows().map((r) => ({ ...r, human_only: false }))));
  const floor = readAcFloor(rd, "EX-9", null, context);
  assert.equal(floor.complete, false);
  assert.equal(floor.reason, "committed spec not found");
});

test("the merge floor reads a checklist with no text_sha256 exactly as before", () => {
  const repo = scratchRepo({ "README.md": "no spec is committed in this repository" });
  const legacy = checklistOf(rows().map(({ text_sha256: _, ...rest }) => ({ ...rest, human_only: false })));
  const rd = runDirWith(repo, legacy);
  assert.equal(readAcComplete(rd, "EX-9", { cwd: repo.dir, headSha: repo.head }), true);
});

function anchorWith(repo, criteria) {
  const runDir = join(repo.dir, ".faff", "runs", "run-1");
  const anchor = join(repo.dir, ".faff", "anchors", "run-1", "EX-9");
  for (const dir of [join(runDir, "EX-9"), anchor]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ac-checklist.json"), JSON.stringify(checklistOf(criteria)));
    writeFileSync(join(dir, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  }
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({
    run_id: "run-1", admitted: ["EX-9"], outcomes: { "EX-9": "shipped" },
    owner: { status: "done", last_heartbeat: new Date().toISOString() },
  }));
  writeFileSync(join(runDir, "events.jsonl"), JSON.stringify({
    schema: 1, run_id: "run-1", seq: 0, ts: new Date().toISOString(), phase: "run", type: "budget-checkpoint",
    data: { spent: { attempts: 1, tokens: 1000 }, tokens_source: "transcript", breached: [], outcome: "none" },
  }) + "\n");
  return { runDir, anchor };
}

const governanceArgv = ({ runDir, anchor }) => ["governance-check", "--run-dir", runDir, "--anchor-dir", anchor, "--json"];

function mergeFloorLeg(repo, paths) {
  const r = spawnSync(process.execPath, [CLI, ...governanceArgv(paths)], { cwd: repo.dir, encoding: "utf8" });
  return JSON.parse(r.stdout).runs.find((run) => run.is_anchor).legs.merge_floor;
}

test("governance-check fails the merge floor when a row loses its digest or is reworded with its digest recomputed", () => {
  const repo = scratchRepo();
  const passed = () => rows().map((r) => ({ ...r, human_only: false }));
  assert.equal(mergeFloorLeg(repo, anchorWith(repo, passed())).pass, true);

  const stripped = mergeFloorLeg(repo, anchorWith(repo, passed().map((r, i) => (i === 1 ? { ...r, text_sha256: undefined } : r))));
  assert.equal(stripped.pass, false);
  assert.deepEqual(stripped.issues[0].reasons, ["ac-checklist.json incomplete: criteria: every criterion carries text_sha256, or none does"]);

  const reworded = mergeFloorLeg(repo, anchorWith(repo, passed().map((r, i) => (i === 1 ? { ...r, ac: "anything", text_sha256: digest("anything") } : r))));
  assert.equal(reworded.pass, false);
  assert.equal(reworded.issues[0].ac_complete, false);
});

// --- one spec from staging to the merge floor ---

const READY = "```faff-contract:spec-readiness\n{ \"confidence\": \"high\", \"decisions\": [ { \"marker\": \"chosen\" } ] }\n```";
const stageable = (done) => ["# EX: a smoke spec", "", "## Decisions", "", "**Chosen:** one thing.", "", "## 7. DONE", "", ...done, "", "confidence: high", "", READY, ""].join("\n");

function cli(cwd, args, input) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", input });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) };
}

test("smoke: staging writes ids, grading records digests, the pull request line shows them, and the floor refuses an edited row", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-1623-smoke-"));
  const main = join(root, "main");
  mkdirSync(join(main, ".faff"), { recursive: true });
  writeFileSync(join(main, ".faff", "config.yaml"), "tracking:\n  tracker: none\nslots:\n  spec: faffter-dark-nlspec\n");
  writeFileSync(join(main, ".faff", ".gitignore"), "*\n!.gitignore\n");
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "t@example.com");
  git(main, "config", "user.name", "T");
  mkdirSync(join(main, "docs"));
  writeFileSync(join(main, "docs", "a.txt"), "hi\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "init");
  const wt = join(root, "wt");
  git(main, "worktree", "add", "-q", wt, "-b", "feat");
  mkdirSync(join(wt, ".faff"), { recursive: true });
  writeFileSync(join(wt, ".faff", "config.yaml"), readFileSync(join(main, ".faff", "config.yaml")));

  const spec = join(root, "s.md");
  writeFileSync(spec, stageable(["- [ ] `faff x` exits 0", "- [ ] the report lists  every item", "- [ ] needs-human: the colours look right"]));
  const staged = cli(main, ["prep", "attach", "--issue", "EX-3", "--spec", spec, "--mode", "interactive", "--root", main, "--json"]).json();
  assert.equal(staged.ac_ids_minted, 3);
  assert.deepEqual(parseDoneChecklist(readFileSync(spec, "utf8")), ["[ac-1] `faff x` exits 0", "[ac-2] the report lists  every item", "[ac-3] needs-human: the colours look right"]);

  const rd = join(main, ".faff", "runs", "smoke");
  const committed = cli(main, ["spec", "commit", "--issue", "EX-3", "--title", "Smoke", "--spec", spec, "--worktree", wt, "--run-dir", rd, "--json"]);
  assert.equal(committed.status, 0, committed.stderr);
  const info = cli(main, ["spec", "verify", "--issue", "EX-3", "--spec", spec, "--worktree", wt, "--run-dir", rd, "--criteria", "--json"]).json();
  assert.deepEqual(info.criteria.map((c) => c.ac_id), ["ex-3#ac-1", "ex-3#ac-2", "ex-3#ac-3"]);
  const grades = info.criteria.map((c) => ({ ac_id: c.ac_id, passed: true, verified: "checked", verifications: c.human_only ? [{ kind: "tool", tool: "interaction", artifact: "x", media_type: "application/json" }] : [{ kind: "command", locator: "npm test" }] }));
  const recorded = cli(main, ["graft", "record-criteria", "--worktree", wt, "--spec", spec, "--run-dir", rd, "--issue", "EX-3", "--builder-sha", info.builder_sha256], JSON.stringify(grades.map((g, i) => (i === 2 ? { ...g, passed: false, verifications: [{ kind: "human" }] } : g))));
  assert.equal(recorded.status, 0, recorded.stderr);
  const file = join(rd, "EX-3", "ac-checklist.json");
  const checklist = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(checklist.criteria.map((c) => c.text_sha256), ["`faff x` exits 0", "the report lists every item", "the colours look right"].map(digest));

  const rendered = cli(main, ["evidence", "render", "ac-checklist", "--run-dir", rd, "--issue", "EX-3"]);
  assert.equal(rendered.status, 0, rendered.stderr);
  for (const c of checklist.criteria) assert.ok(rendered.stdout.includes(`\`${c.ac_id}\` \`${c.text_sha256.slice(0, 8)}\` ${c.ac}`), rendered.stdout);

  const context = { cwd: wt, headSha: git(wt, "rev-parse", "HEAD") };
  assert.deepEqual(readCriterionTextAgainstSpec(join(rd, "EX-3"), checklist, "EX-3", context), []);
  const edited = structuredClone(checklist);
  edited.criteria[1].ac = "the report lists nothing";
  edited.criteria[1].text_sha256 = digest(edited.criteria[1].ac);
  assert.deepEqual(readCriterionTextAgainstSpec(join(rd, "EX-3"), edited, "EX-3", context), ["criteria[1]: criterion text differs from the committed spec"]);
  writeFileSync(file, JSON.stringify(edited));
  assert.equal(readAcComplete(rd, "EX-3", context), false);
});

function renderedBlock(criteria) {
  const root = mkdtempSync(join(tmpdir(), "faff-1623-render-"));
  const rd = join(root, ".faff", "runs", "render");
  mkdirSync(join(rd, "EX-3"), { recursive: true });
  writeFileSync(join(rd, "EX-3", "ac-checklist.json"), JSON.stringify({ schema_version: 1, all_verified: true, criteria }));
  const r = cli(root, ["evidence", "render", "ac-checklist", "--run-dir", rd, "--issue", "EX-3"]);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("a row with text_sha256 shows its first 8 characters after the id and a row without it renders as before", () => {
  const base = { ac_id: "ex-3#ac-1", human_only: false, ac: "The command exits 0", verified: "ran", passed: true, verifications: [{ kind: "command", locator: "npm test" }] };
  const sha = digest(base.ac);
  assert.ok(renderedBlock([{ ...base, text_sha256: sha }]).includes(`- [x] \`ex-3#ac-1\` \`${sha.slice(0, 8)}\` The command exits 0\n`));
  assert.ok(renderedBlock([base]).includes("- [x] `ex-3#ac-1` The command exits 0\n"));
});
