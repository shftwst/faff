// The reader and the minting of a requirements document's criterion ids (prd-criteria.ts),
// called in process over strings. The `faff prd` verbs and the validator are in prd-criterion-ids.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mintPrdCriterionIds, readPrdCriteria } from "../plugin/skills/faff/bin/lib/prd-criteria.js";
import { acceptanceSection, classifyAcceptanceCriteria } from "../plugin/skills/faff/bin/lib/admissibility.js";

const prdWith = (section) => `# PRD — Z\n\n- **Container:** Z\n- **Status:** Draft\n- **Date:** 2027-01-01\n- **Mode:** authored\n\n## Acceptance criteria\n\n${section}\n\n## Open questions\n\nNone.\n`;
const one = (section, opts) => readPrdCriteria(prdWith(section), opts);
const GWT = (tail = "") => `Given a, When b, Then c${tail}`;

test("reader: returns position, id, text and kind for each criterion", () => {
  const { criteria, violations } = one(`- [ac-1] ${GWT()}\n- [ac-2] The x MUST be < 2`);
  assert.deepEqual(violations, []);
  assert.deepEqual(criteria, [
    { k: 1, id: "ac-1", text: GWT(), kind: "scenario" },
    { k: 2, id: "ac-2", text: "The x MUST be < 2", kind: "assertion" },
  ]);
});

test("reader: a missing section gives no criteria and no violation without a status", () => {
  assert.deepEqual(readPrdCriteria("# PRD — Z\n\n## Problem\n\nx\n"), { criteria: [], violations: [] });
});

test("edge: a task list item reads its id after the checkbox and drops the checkbox from the text", () => {
  const { criteria, violations } = one("- [ ] [ac-2] The x MUST be y\n- [X] [ac-3] The z MUST be w");
  assert.deepEqual(violations, []);
  assert.deepEqual(criteria.map((c) => [c.id, c.text]), [["ac-2", "The x MUST be y"], ["ac-3", "The z MUST be w"]]);
});

test("edge: a holdout: prefix before the id is stripped by the classifier and the id is read", () => {
  const section = `- holdout: [ac-4] ${GWT()}`;
  const [criterion] = one(section).criteria;
  assert.deepEqual(criterion, { k: 1, id: "ac-4", text: GWT(), kind: "scenario" });
  assert.equal(classifyAcceptanceCriteria(acceptanceSection(prdWith(section)))[0].holdout, true);
});

test("edge: a holdout: prefix after the id stays in the text and sets no holdout flag", () => {
  const section = `- [ac-4] holdout: ${GWT()}`;
  const [criterion] = one(section).criteria;
  assert.deepEqual(criterion, { k: 1, id: "ac-4", text: `holdout: ${GWT()}`, kind: "scenario" });
  assert.equal(classifyAcceptanceCriteria(acceptanceSection(prdWith(section)))[0].holdout, false);
});

test("edge: a near-miss id is reported, kept in the text and gives a null id", () => {
  const { criteria, violations } = one("- [AC-2] The page MUST load in < 2 seconds");
  assert.deepEqual(violations, ["criterion 1: id is not a lowercase [ac-N]"]);
  assert.deepEqual(criteria, [{ k: 1, id: null, text: "[AC-2] The page MUST load in < 2 seconds", kind: "assertion" }]);
});

test("reader: a zero-padded id is a near miss", () => {
  assert.deepEqual(one("- [ac-03] The x MUST be y").violations, ["criterion 1: id is not a lowercase [ac-N]"]);
});

test("reader: a missing id is reported without quoting the criterion text", () => {
  const { violations } = one("- [ac-1] The a MUST be b\n- secret wording MUST stay out");
  assert.deepEqual(violations, ["criterion 2: no [ac-N] id"]);
});

test("reader: a repeated id is reported once for each repeat", () => {
  const { violations } = one("- [ac-1] The a MUST be b\n- [ac-2] The c MUST be d\n- [ac-1] The e MUST be f");
  assert.deepEqual(violations, ["criteria 1 and 3: duplicate id ac-1"]);
});

test("reader: a second id at the start of a later line reports a merged unit", () => {
  const fenced = "```\n[ac-1] Given a, When b, Then c\n[ac-2] Given d, When e, Then f\n```";
  assert.deepEqual(one(fenced).violations, ["criterion 1: holds more than one criterion; give each Given/When/Then block its own fence or bullet, separated by a blank line"]);
});

test("reader: a Given block in one fence with an id on the first block only reports the second block's missing id", () => {
  const { criteria, violations } = one("```\n[ac-1] Given a, When b, Then c\nGiven d, When e, Then f\n```");
  assert.equal(criteria.length, 2);
  assert.deepEqual(violations, ["criterion 2: no [ac-N] id"]);
});

test("reader: an id before Given keeps the scenario kind", () => {
  assert.equal(one("[ac-1] Given a\nWhen b\nThen c").criteria[0].kind, "scenario");
});

test("reader: a separate fence per block keeps an id on each", () => {
  const { criteria, violations } = one("```\n[ac-1] Given a, When b, Then c\n```\n\n```holdout\n[ac-2] Given d, When e, Then f\n```");
  assert.deepEqual(violations, []);
  assert.deepEqual(criteria.map((c) => c.id), ["ac-1", "ac-2"]);
});

test("edge: a non-Draft PRD with a whole-line italic line is refused at the file line", () => {
  const text = prdWith("- [ac-1] The a MUST be b\n_- [ac-2] The c MUST be d_");
  const lineNumber = text.split("\n").findIndex((l) => l.startsWith("_- [ac-2]")) + 1;
  for (const status of ["Active", "Frozen", "Stale"]) {
    assert.deepEqual(readPrdCriteria(text, { status }).violations, [`line ${lineNumber}: italic text is not read as a criterion`]);
  }
});

test("edge: the same section is valid in a Draft, with no Status field and with no status given", () => {
  const text = prdWith("- [ac-1] The a MUST be b\n_- [ac-2] The c MUST be d_");
  assert.deepEqual(readPrdCriteria(text, { status: "Draft (first pass)" }).violations, []);
  assert.deepEqual(readPrdCriteria(text, {}).violations, []);
  assert.deepEqual(readPrdCriteria(text, { status: null }).violations, []);
  assert.deepEqual(readPrdCriteria(text).violations, []);
});

test("reader: an italic line inside a fence is not refused", () => {
  const text = prdWith("```\nGiven a, When b, Then c\n_note_\n```".replace("Given", "[ac-1] Given"));
  assert.deepEqual(readPrdCriteria(text, { status: "Active" }).violations, []);
});

test("reader: outside Draft a missing, empty or italic-free section gives 'acceptance section has no criteria'", () => {
  assert.deepEqual(readPrdCriteria("# PRD — Z\n\n## Problem\n\nx\n", { status: "Active" }).violations, ["acceptance section has no criteria"]);
  assert.deepEqual(readPrdCriteria(prdWith(""), { status: "Frozen" }).violations, ["acceptance section has no criteria"]);
});

test("reader: outside Draft an italic-only section gives the italic line and not the empty-section line", () => {
  const { violations } = readPrdCriteria(prdWith("_TODO._"), { status: "Active" });
  assert.equal(violations.length, 1);
  assert.match(violations[0], /^line \d+: italic text is not read as a criterion$/);
});

test("reader: the acceptance heading matches the one acceptanceSection reads", () => {
  for (const heading of ["## Acceptance criteria", "## Acceptance Criteria (release)", "   ## acceptance criteria"]) {
    const text = `# PRD\n\n${heading}\n\n- [ac-1] The a MUST be b\n\n## Next\n\n- other\n`;
    assert.equal(readPrdCriteria(text).criteria.length, classifyAcceptanceCriteria(acceptanceSection(text)).length, heading);
  }
});

// --- minting ---

const mint = (section) => mintPrdCriterionIds(prdWith(section));

test("mint: writes ids on criteria without one and changes no other byte", () => {
  const text = prdWith(`- ${GWT()}\n- The x MUST be < 2`);
  const r = mintPrdCriterionIds(text);
  assert.deepEqual(r.violations, []);
  assert.deepEqual(r.minted, [{ k: 1, id: "ac-1" }, { k: 2, id: "ac-2" }]);
  assert.equal(r.text, text.replace(`- ${GWT()}`, `- [ac-1] ${GWT()}`).replace("- The x", "- [ac-2] The x"));
});

test("mint: keeps existing ids and numbers new ones from the highest, filling no gap", () => {
  const r = mint("- [ac-1] The a MUST be b\n- [ac-3] The c MUST be d\n- The e MUST be f\n- The g MUST be h");
  assert.deepEqual(r.minted, [{ k: 3, id: "ac-4" }, { k: 4, id: "ac-5" }]);
  assert.match(r.text, /- \[ac-1\] The a[\s\S]*- \[ac-3\] The c[\s\S]*- \[ac-4\] The e[\s\S]*- \[ac-5\] The g/);
});

test("mint: an already fully identified text is returned unchanged with nothing minted", () => {
  const text = prdWith("- [ac-1] The a MUST be b\n- [ac-2] The c MUST be d");
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: [] });
});

test("mint: running it twice changes nothing the second time", () => {
  const first = mint("- [ac-1] The a MUST be b\n- [ac-3] The c MUST be d\n- The e MUST be f");
  assert.deepEqual(mintPrdCriterionIds(first.text), { text: first.text, minted: [], violations: [] });
});

test("mint: a text with no criteria is returned unchanged", () => {
  const text = "# PRD — Z\n\n## Problem\n\nx\n";
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: [] });
});

test("mint: a near miss, a duplicate or a merged unit returns the text unchanged with violations", () => {
  const merged = "```\n[ac-1] Given a, When b, Then c\n[ac-2] Given d, When e, Then f\n```";
  const cases = [
    ["- [AC-2] The a MUST be b\n- The c MUST be d", ["criterion 1: id is not a lowercase [ac-N]"]],
    ["- [ac-1] The a MUST be b\n- [ac-1] The c MUST be d\n- The e MUST be f", ["criteria 1 and 2: duplicate id ac-1"]],
    [merged, ["criterion 1: holds more than one criterion; give each Given/When/Then block its own fence or bullet, separated by a blank line"]],
  ];
  for (const [section, expected] of cases) {
    const text = prdWith(section);
    assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: expected });
  }
});

test("edge: a task list item is minted after its checkbox", () => {
  const r = mint("- [ ] The a MUST be b\n- [x] The c MUST be d");
  assert.match(r.text, /- \[ \] \[ac-1\] The a MUST be b\n- \[x\] \[ac-2\] The c MUST be d/);
});

test("mint: a holdout: or integration: prefix stays in front of the inserted id", () => {
  const r = mint(`- holdout: ${GWT()}\n- integration: The a MUST be b`);
  assert.match(r.text, new RegExp(`- holdout: \\[ac-1\\] ${GWT()}\\n- integration: \\[ac-2\\] The a MUST be b`));
  assert.deepEqual(r.violations, []);
});

test("mint: numbered items and indented bullets keep their marker and indentation", () => {
  const r = mint("1. The a MUST be b\n2) The c MUST be d\n  * The e MUST be f");
  assert.match(r.text, /1\. \[ac-1\] The a[\s\S]*2\) \[ac-2\] The c[\s\S]*  \* \[ac-3\] The e/);
});

test("edge: a bare Given block after a blank line or the heading is minted on its Given line", () => {
  const text = prdWith(`${GWT()}\n\nGiven d, When e, Then f`);
  const r = mintPrdCriterionIds(text);
  assert.deepEqual(r.violations, []);
  assert.equal(r.text, text.replace("Given a,", "[ac-1] Given a,").replace("Given d,", "[ac-2] Given d,"));
});

test("edge: a fenced block whose fence follows a blank line or the heading is minted on its Given line", () => {
  const text = prdWith("```\nGiven a, When b, Then c\n```\n\n```holdout\n  Given d, When e, Then f\n```");
  const r = mintPrdCriterionIds(text);
  assert.deepEqual(r.violations, []);
  assert.match(r.text, /```\n\[ac-1\] Given a[\s\S]*```holdout\n {2}\[ac-2\] Given d/);
  assert.deepEqual(readPrdCriteria(r.text).criteria.map((c) => c.id), ["ac-1", "ac-2"]);
});

test("edge: two Given blocks in one fence are refused with the merge message and nothing is written", () => {
  const text = prdWith("```\nGiven a, When b, Then c\nGiven d, When e, Then f\n```");
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: [
    "criterion 1: minting would merge it with the criterion before it; give each Given/When/Then block its own fence or bullet, separated by a blank line" ] });
});

test("edge: two fences with no blank line between are refused with the merge message", () => {
  const text = prdWith("```\nGiven a, When b, Then c\n```\n```\nGiven d, When e, Then f\n```");
  const r = mintPrdCriterionIds(text);
  assert.equal(r.text, text);
  assert.deepEqual(r.minted, []);
  assert.match(r.violations[0], /^criterion 1: minting would merge it with the criterion before it; /);
});

test("edge: a bare Given line directly after another unit is refused with the merge message", () => {
  const text = prdWith("Given a, When b, Then c\nGiven d, When e, Then f");
  const r = mintPrdCriterionIds(text);
  assert.equal(r.text, text);
  assert.match(r.violations[0], /^criterion 1: minting would merge it with the criterion before it; /);
});

test("mint: a fence with an id on the first block only refuses, leaving the text as written", () => {
  const text = prdWith("```\n[ac-1] Given a, When b, Then c\nGiven d, When e, Then f\n```");
  const r = mintPrdCriterionIds(text);
  assert.equal(r.text, text);
  assert.match(r.violations[0], /^criterion 1: minting would merge it with the criterion before it; /);
});

test("edge: after the highest id is removed minting reuses its number", () => {
  const before = mint("- [ac-1] The a MUST be b\n- The c MUST be d");
  assert.deepEqual(before.minted, [{ k: 2, id: "ac-2" }]);
  const afterRemoval = mint("- [ac-1] The a MUST be b\n- The c MUST be d").text.replace("- [ac-2] ", "- ");
  assert.deepEqual(mintPrdCriterionIds(afterRemoval).minted, [{ k: 2, id: "ac-2" }]);
});

test("mint: an id landing inside an earlier criterion is a merged unit in the reread and gets the merge message", () => {
  // The second bullet repeats a continuation line of the first, so the walk lands the id inside the first criterion.
  const text = prdWith("- The a MUST be b\n  The c MUST be d\n  more words\n- The c MUST be d");
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: [
    "criterion 1: minting would merge it with the criterion before it; give each Given/When/Then block its own fence or bullet, separated by a blank line" ] });
});

test("mint: CRLF line endings are kept", () => {
  const text = prdWith("- The a MUST be b\n- The c MUST be d").replace(/\n/g, "\r\n");
  const r = mintPrdCriterionIds(text);
  assert.equal(r.text, text.replace("- The a", "- [ac-1] The a").replace("- The c", "- [ac-2] The c"));
});

test("mint: a count that differs with an earlier criterion's text also changed gives the merge message for the first criterion that differs", () => {
  const text = prdWith("- The a MUST be b\n  The c MUST be d\n  more words\n- The c MUST be d\nGiven x, When y, Then z");
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: [
    "criterion 1: minting would merge it with the criterion before it; give each Given/When/Then block its own fence or bullet, separated by a blank line" ] });
});

test("mint: a continuation line that repeats the next criterion's words is refused with the change message", () => {
  const text = prdWith("- a MUST be 1\n  [ ] foo MUST be 2\n\nfoo MUST be 2");
  assert.deepEqual(mintPrdCriterionIds(text), { text, minted: [], violations: ["criterion 1: minting would change its text or kind; add the id by hand"] });
});
