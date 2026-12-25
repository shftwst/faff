import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the Step 9 signal table routes human judgement to a pre-PR park", () => {
  const skill = readFileSync(new URL("../plugin/skills/faff-graft/SKILL.md", import.meta.url), "utf8");
  const rows = skill.split("| Signal | Meaning | Autonomous action |")[1].split("\n\n")[0];
  assert.match(rows, /\| `needs-human` \|[^\n]+Park on the tracker issue before opening a PR/);
  assert.match(rows, /\| `pass` \|[^\n]+Step 9b, then the merge-confidence gate/);
  assert.doesNotMatch(rows, /flip.*draft|merge on green CI/i);
});

test("Step 9 locates the terminal tracker comment with a fresh complete thread", () => {
  const skill = readFileSync(new URL("../plugin/skills/faff-graft/SKILL.md", import.meta.url), "utf8");
  const section = skill.split("**Where findings go")[1].split("**Review-stage terminal states")[0];
  assert.match(section, /fresh `list_comments`.*terminal recording/i);
  assert.match(section, /all pages and any required evidence write to succeed before posting/i);
  assert.match(section, /Review-findings comment identity/);
  assert.match(section, /update the chosen ID in place, preserving outside text/i);
  assert.match(section, /create only at zero matches.*acknowledgement/i);
  for (const marker of ["<!-- faff-review-findings:<ISSUE-ID> -->", "<!-- /faff-review-findings:<ISSUE-ID> -->"]) {
    assert.ok(section.includes(marker), marker);
  }
});
