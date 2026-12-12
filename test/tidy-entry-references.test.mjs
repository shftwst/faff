import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

test("tidy entry schedules its six required references and completes partial reads", () => {
  const skill = readFileSync(new URL("../plugin/skills/faff-tidy/SKILL.md",import.meta.url),"utf8");
  const entry = skill.split("## Configuration")[1].split("**Consuming-project")[0];
  assert.deepEqual([...entry.matchAll(/faff\/references\/([a-z]+)\.md/g)].map(m => m[1]),
    ["kernel","build","tracker","autonomous","methodology","park"]);
  assert.match(entry,/first if absent this turn/);
  assert.match(entry,/Finish clipped or failed reads/);
  assert.match(entry,/inherit the gateway ambiently/);
});

test("a tidy Skill call keeps the orchestration role and only a worker requests in-context transport", () => {
  const skill = readFileSync(new URL("../plugin/skills/faff-tidy/SKILL.md",import.meta.url),"utf8");
  const block = skill.split("**Methodology transport.**")[1].split("\n\n")[0];
  const commands = [...block.matchAll(/`faff dispatch prepare-producer methodology ([^`]+)`/g)];
  assert.deepEqual(commands.map(m => m[1]), ["--in-context","--open-marker KEY"]);
  assert.match(block, /inside an Agent.*--in-context.*No nested Agent/);
  assert.match(block, /beep-boop calling tidy via Skill.*--open-marker KEY.*Agent or engine.*close any returned marker.*resume tidy/);
  assert.match(skill.split("## Autonomous Mode")[1], /finish tidy and continue the calling run/);
});
