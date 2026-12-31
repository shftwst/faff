import assert from "node:assert/strict";
import { test } from "node:test";
import { renderedLines, splitLines } from "./markdown.ts";
import { closingMarker, openingMarker, reviewBlockIn, reviewRegion, statesPass } from "./review-block.ts";
import { isSpecComment } from "./spec-comment.ts";

const A = "KIT-17";
const B = "KIT-18";
const STAMP = `> Spec: faffter-noon-spec \u00b7 confidence: high. Full spec on Linear ${A}.\n`;
const ITEM = "- [ ] Negative retry counts yield zero.";

test("lines split as Python splits them, and fenced lines are not rendered", () => {
  assert.deepEqual(splitLines("a\r\nb\n"), ["a", "b"]);
  assert.deepEqual(renderedLines("one\n```md\nquoted\n```\ntwo\n~~~\nalso quoted\n~~~~\nthree"), ["one", "two", "three"]);
  assert.deepEqual(renderedLines("one\n````\n```\nstill quoted\n````\ntwo"), ["one", "two"]);
});

test("a spec comment needs the stamp for its own ticket and a populated definition of done", () => {
  const heading = "## Definition of Done\n";
  assert.equal(isSpecComment(STAMP + heading + ITEM, A), true);
  assert.equal(isSpecComment(STAMP + heading + ITEM, B), false);
  assert.equal(isSpecComment(STAMP + heading, A), false);
  assert.equal(isSpecComment(STAMP + heading + "## Notes\n" + ITEM, A), false);
  assert.equal(isSpecComment(STAMP + "~~~md\n" + heading + ITEM + "\n~~~", A), false);
  assert.equal(isSpecComment(STAMP + "## Definition of Done discussion\n" + ITEM, A), false);
  assert.equal(isSpecComment(STAMP + "## Work already done\n" + ITEM, A), false);
  assert.equal(isSpecComment(STAMP.replace("confidence: high", "confidence: unknown") + heading + ITEM, A), false);
  assert.equal(isSpecComment("Spec is attached elsewhere.\n## DONE\n- I think it passed.", A), false);
});

test("the numbered DONE heading of the default spec counts", () => {
  const heading = "### 4. DONE \u2014 Definition of Done (closed-loop)\n";
  assert.equal(isSpecComment(STAMP + heading + "- [ ] [ac-1] Negative retry counts yield zero.", A), true);
  assert.equal(isSpecComment(STAMP + heading, A), false);
  assert.equal(isSpecComment(STAMP + "```md\n" + heading + ITEM + "\n```", A), false);
  assert.equal(isSpecComment(STAMP + "## 4. HOW\n" + ITEM, A), false);
  assert.equal(isSpecComment(STAMP + "## 4x DONE\n" + ITEM, A), false);
});

test("subsections of DONE count as part of it, until a heading at its level or above", () => {
  const heading = "## 8. DONE\n\n### From WHY\n";
  assert.equal(isSpecComment(STAMP + heading + "- [ ] normalizeRetries(-3) returns 0", A), true);
  assert.equal(isSpecComment(STAMP + heading, A), false);
  assert.equal(isSpecComment(STAMP + heading + "## 9. NOTES\n" + ITEM, A), false);
  assert.equal(isSpecComment(STAMP + "## 8. HOW\n### From WHY\n" + ITEM, A), false);
});

test("a stamp for KIT-17 is not a stamp for KIT-1", () => {
  assert.equal(isSpecComment(STAMP + "## DONE\n" + ITEM, "KIT-1"), false);
});

test("review markers are found outside fences and indented blocks", () => {
  const body = [openingMarker(A), "Review passed.", closingMarker(A)].join("\n");
  assert.deepEqual(reviewBlockIn(body).markers, [
    { index: 0, text: openingMarker(A) },
    { index: 2, text: closingMarker(A) },
  ]);
  assert.deepEqual(reviewBlockIn("```\n" + body + "\n```").markers, []);
  assert.deepEqual(reviewBlockIn("    " + openingMarker(A)).markers, []);
  assert.equal(reviewRegion(reviewBlockIn(body), A).unwrapOr("none"), "Review passed.");
  assert.equal(reviewRegion(reviewBlockIn(body), B).isNothing(), true);
  assert.equal(reviewRegion(reviewBlockIn(body + "\\n" + closingMarker(A)), A).isNothing(), true);
  assert.equal(reviewRegion(reviewBlockIn(openingMarker(A) + "\\nReview passed."), A).isNothing(), true);
});

test("a review region states a pass in the forms faff writes", () => {
  for (const text of ["Review passed.", "**Verdict:** pass", "Review \u2014 PASS", "verdict - `passed`"]) assert.equal(statesPass(text), true, text);
  for (const text of ["Review failed after one pass.", "No findings.", "review: passing soon"]) assert.equal(statesPass(text), false, text);
  for (const text of ["Previous review passed. Final verdict: fail", "Review: pass\nAdversarial review: needs-human", "Review: unavailable. Earlier review passed."]) assert.equal(statesPass(text), false, text);
  assert.equal(statesPass("**Pre-PR review: pass.** 0 findings resolved across 1 pass."), true);
});
