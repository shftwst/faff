import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

test("unattended tracker guidance retains marker ownership, granularity and fresh human steering", () => {
  const text = readFileSync(new URL("../plugin/skills/faff/references/tracker.md", import.meta.url), "utf8");
  const section = text.split("### Tracker as the lights-out control plane")[1].split("### Spec discovery")[0];
  for (const marker of ["Spec-attach / promote", "Park", "Resolve-attempt-proceed", "Appetite-override",
    "Discovered-scope / chain-gap filing", "Terminal disposition", "The once-per-run run-summary digest"]) {
    assert.ok(section.includes("**" + marker + "**"), marker);
  }
  assert.match(section, /Before acting on any ticket, including factory-created tickets, fetch its current state and incorporate human edits/);
  assert.match(section, /Beep-boop alone files graft's discovered scope and posts the run digest/);
  assert.match(section, /In tracker mode dispatched graft keeps its gated claim, review comment and In Review steps/);
  assert.doesNotMatch(section, /Graft records and returns without tracker writes/i);
  assert.match(section, /Jot writes the tracker only interactively, else `\.faff\/intake\/`/);
  assert.match(section, /Terminal disposition.*shipped.*routed-out.*errored.*unreached.*digest/);
  assert.match(section, /Never file vague discovered scope/);
  assert.match(section, /CI polls in .*logs and the run digest only/);
});

test("dispatch includes graft orchestration while the implementor and evaluator stay tracker-blind", () => {
  const lanes = readFileSync(new URL("../plugin/skills/faff/references/l4.md", import.meta.url), "utf8");
  const prompt = lanes.split(/^### Build worker prompt$/m)[1].split(/^### /m)[0];
  assert.match(prompt, /full autonomous `faff-graft` in its own worktree/);
  assert.match(prompt, /Pass `dispatch` intact as BuildDispatch/);
  assert.match(prompt, /Do not supplement `tracker_steps`/);
  assert.match(lanes, /\| Implementor \| Full read\/write \| No \|/);
  assert.match(lanes, /\| Evaluator \| \*\*No\*\* \| No \|/);
  assert.match(lanes, /never by the implementor writing the tracker/);
  assert.match(lanes, /Tracker credential \| Yes \| No \(host-session tool grant, no lane-held key\) \| No/);
});

test("spec discovery requires all live sources and follows only a designated file revision", () => {
  const text = readFileSync(new URL("../plugin/skills/faff/references/tracker.md", import.meta.url), "utf8");
  const discovery = text.split("### Spec discovery")[1].split("\n### ")[0];

  assert.match(discovery, /all three before choosing, even after a hit/);
  assert.match(discovery, /1\. Read every issue comment page.*\n2\. .*formal spec.*\n3\. Search committed docs.*feature branch/);
  assert.match(discovery, /Do not list or read uploads unless a source names a file as the spec\. Fetch that exact revision or stop/);
  assert.match(discovery, /most recently modified live text.*Never transfer approval/);
  assert.match(discovery, /Stop on read failure.*Report absence only after all checks succeed/);
  assert.match(discovery, /Git-only.*\.faff\/specs\/<gitkey>\.md/);
});

test("graft completes discovery before capture and does not treat a brief as a spec", () => {
  const graft = readFileSync(new URL("../plugin/skills/faff-graft/SKILL.md", import.meta.url), "utf8");
  const entry = graft.split("**Resolve tracker availability first")[1].split("**Admit (one command).**")[0];

  assert.match(entry, /Complete \*\*Spec discovery\*\* before capture, including the committed docs search/);
  assert.match(entry, /only if it contains a formal spec.*detailed brief.*needs prep/);
  assert.match(entry, /If absent, skip capture.*`found:false`.*`confidence:none`.*no `--spec-file`/);
  assert.match(entry, /resolve competing sources first.*Copy only the winning revision, once, byte-for-byte.*\.faff\/graft\/<ISSUE>\/captured-spec\.md.*before creating a worktree/);
});
