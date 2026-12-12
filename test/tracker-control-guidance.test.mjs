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
