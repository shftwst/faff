import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

test("prep entry schedules its five required references and completes partial reads", () => {
  const skill = readFileSync(new URL("../plugin/skills/faff-prep/SKILL.md",import.meta.url),"utf8");
  const entry = skill.split("## Configuration")[1].split("### Spec slot")[0];
  assert.deepEqual([...entry.matchAll(/faff\/references\/([a-z]+)\.md/g)].map(m => m[1]),
    ["kernel","tracker","autonomous","methodology","park"]);
  assert.match(entry,/first if absent this turn/);
  assert.match(entry,/Finish clipped or failed reads/);
  assert.match(entry,/inherits the gateway ambiently/);
});

test("standalone consumers get producer rules from the kernel and Graft keeps the review guide", () => {
  const read = path => readFileSync(new URL("../plugin/skills/" + path, import.meta.url),"utf8");
  const kernel = read("faff/references/kernel.md");
  const review = read("faff/references/review.md");
  const title = "### Producer slots vs adaptor slots (what to swap, when)";
  assert.equal(kernel.split(title).length, 2);
  assert.ok(!review.includes(title));
  const contracts = kernel.split(title)[1].split("\n### ")[0];
  assert.match(contracts, /faff-contract:spec-review-verdict.*full output.*faff spec-review round.*dispatch --record-round.*cannot approve/i);
  assert.match(contracts, /faff-contract:spec-readiness/);
  assert.match(contracts, /review-verdict.*graft Step 9.*Findings/);
  assert.match(contracts, /Only absent blocks allow/);
  assert.match(kernel, /No .spec_adaptor., .review_adaptor. or .ship_adaptor./);
  assert.match(contracts, /faff-contract:delivery-outcome/);
  const entryLead = {"faffter-noon-ship": "- Graft supplies the gateway contract.", "faffidavit-routing": "**How this contract reaches you."};
  for (const [name, lead] of Object.entries(entryLead)) {
    const entry = read(name + "/SKILL.md").split("\n").find(line => line.startsWith(lead));
    assert.ok(entry?.includes("faff/references/kernel.md"));
    assert.match(entry, /in full.*first unread line/);
    assert.ok(!entry.includes("faff/references/review.md"));
  }
  assert.match(read("faff-graft/SKILL.md"), /faff\/references\/review\.md/);
  assert.match(review, /### Review-findings comment identity[^]*### Fixture data in review/);
});
