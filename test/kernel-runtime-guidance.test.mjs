import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";

const skills = new URL("../plugin/skills/", import.meta.url);

test("prep, graft and beep-boop load shared runtime guidance before acting", () => {
  const kernel = readFileSync(new URL("faff/references/kernel.md", skills), "utf8");
  assert.ok(kernel.includes("Use Node for faff JSON scripts without interpreter probes; preserve project runtimes."));
  for (const name of ["faff-prep", "faff-graft", "faff-beep-boop"]) {
    const skill = readFileSync(new URL(`${name}/SKILL.md`, skills), "utf8");
    const load = skill.split("**Load the kernel first.**")[1]?.split("\n")[0];
    assert.ok(load?.includes("faff/references/kernel.md"), `${name} requires the kernel on entry`);
    assert.match(load, /Finish (?:any )?clipped or failed reads|Complete failed or clipped ranges/, `${name} completes the load`);
  }
});

test("Node-only JSON housekeeping preserves saved comment identity, ordering and continuation", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-node-json-"));
  try {
    const file = join(dir, "saved comments.json");
    const page = {comments: [{id: "first", body: "Décision", createdAt: "2026-12-09T12:00:00Z"}, {id: "second", body: "Follow-up"}], hasNextPage: true, endCursor: "continue"};
    const bytes = JSON.stringify([{type: "text", text: JSON.stringify(page)}]);
    writeFileSync(file, bytes);
    const script = 'const fs=require("node:fs"); const saved=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(JSON.stringify(JSON.parse(saved[0].text)));';
    const output = execFileSync(process.execPath, ["-e", script, file], {encoding: "utf8", env: {...process.env, PATH: ""}});
    assert.deepEqual(JSON.parse(output), page);
    assert.equal(readFileSync(file, "utf8"), bytes);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
