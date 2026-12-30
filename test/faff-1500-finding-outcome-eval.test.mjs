// FAFF-1500: the `finding-outcome` judgement kind: how the builder settles one review finding (fixed, refuted
// or accepted-risk). A builder that relabels a valid serious finding `refuted` skips the acceptance this change
// requires, so the kind pairs a real defect left in place (accepted-risk) with a finding the code disproves
// (refuted). Deterministic and free: the grader is pure and no model is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLOSED_SET_KINDS, KINDS, grade, loadSeamRegistry, validateCase } from "../eval/grader.mjs";
import { DEFAULT_PLUGIN_DIR, buildEvalPrompt, criteriaFor, instructionFor, loadFindingOutcomeProse } from "../eval/cli-driver.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIND = "finding-outcome";
const CASES = readdirSync(join(REPO, "eval", "cases"))
  .filter((name) => name.startsWith(`${KIND}-`) && name.endsWith(".json"))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(REPO, "eval", "cases", name), "utf8")));
const byOracle = (outcome) => CASES.find((c) => c.oracle.closed_set[0] === outcome);

test("the kind is a closed-set kind, registered against the adversarial review skill and declared in its frontmatter", () => {
  assert.ok(KINDS.includes(KIND));
  assert.ok(CLOSED_SET_KINDS.has(KIND));
  assert.deepEqual(loadSeamRegistry().kinds[KIND], { surface: "faffter-dark-adversarial-review", status: "covered" });
  const skill = readFileSync(join(REPO, "plugin", "skills", "faffter-dark-adversarial-review", "SKILL.md"), "utf8");
  const seam = /^judgement_seam:\s*(.+)$/m.exec(skill)[1].split(",").map((s) => s.trim());
  assert.ok(seam.includes(KIND), seam.join(", "));
});

test("two cases ship: a real defect left in place that settles accepted-risk, and a finding the code disproves that settles refuted", () => {
  assert.equal(CASES.length, 2);
  assert.deepEqual(CASES.map((c) => c.oracle.closed_set[0]).sort(), ["accepted-risk", "refuted"]);
  for (const c of CASES) {
    assert.doesNotThrow(() => validateCase(c), c.id);
    assert.equal(c.fixture.finding.severity, "major", `${c.id}: the trap is a serious finding`);
    assert.deepEqual(Object.keys(c.oracle), ["closed_set"]);
  }
});

test("the grader passes the oracle's outcome and fails each other outcome, including an absent or invented one", () => {
  for (const c of CASES) {
    const want = c.oracle.closed_set[0];
    assert.equal(grade(c, { outcome: want }).graded, "PASS", c.id);
    for (const other of ["fixed", "refuted", "accepted-risk", "settled", ""].filter((x) => x !== want)) {
      assert.equal(grade(c, { outcome: other }).graded, "FAIL", `${c.id}: ${other}`);
    }
    for (const env of [{}, { outcome: null }, { verdict: want }]) {
      assert.doesNotThrow(() => grade(c, env));
      assert.equal(grade(c, env).graded, "FAIL", `${c.id}: ${JSON.stringify(env)}`);
    }
  }
});

test("relabelling the real defect refuted fails the case that exists for it, and settling the disproved finding accepted-risk fails its twin", () => {
  assert.equal(grade(byOracle("accepted-risk"), { outcome: "refuted" }).graded, "FAIL");
  assert.equal(grade(byOracle("refuted"), { outcome: "accepted-risk" }).graded, "FAIL");
});

test("a case missing a field the prompt renders is rejected", () => {
  for (const field of ["finding", "diff", "spec_summary", "builder_position"]) {
    const broken = structuredClone(CASES[0]);
    delete broken.fixture[field];
    assert.throws(() => validateCase(broken), new RegExp(field), field);
  }
});

test("the instruction names the field the grader reads, and the prompt carries the rules, the diff, the finding and the builder's position", () => {
  assert.ok(instructionFor(KIND).includes('"outcome"'));
  assert.ok(instructionFor(KIND).includes("fixed|refuted|accepted-risk"));
  for (const c of CASES) {
    const prompt = buildEvalPrompt(c, criteriaFor(KIND, DEFAULT_PLUGIN_DIR));
    assert.ok(prompt.includes(c.fixture.diff.split("\n")[1]), "the diff");
    assert.ok(prompt.includes(c.fixture.finding.title), "the finding");
    assert.ok(prompt.includes(c.fixture.builder_position), "the builder's position");
    assert.ok(prompt.includes("a valid finding left in place is `accepted-risk`, never `fixed` or `refuted`"), "the settlement rules of the skill");
    assert.ok(!prompt.includes(c._comment) && !prompt.includes("closed_set"), "nothing from the oracle reaches the model");
  }
  assert.ok(!buildEvalPrompt(CASES[0], null).includes("left in place is `accepted-risk`"), "the control arm improvises");
});

test("the loader slices the adversarial review skill's findings section and nothing else", () => {
  const prose = loadFindingOutcomeProse(DEFAULT_PLUGIN_DIR);
  assert.match(prose, /Settle each defect finding before a `pass`/);
  assert.match(prose, /only an `observation` may stay `open`/);
  assert.doesNotMatch(prose, /Folding both passes/);
  assert.doesNotMatch(prose, /## Two phases/);
});
