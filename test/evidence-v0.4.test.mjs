import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { validateAgainstSchema } from "../plugin/skills/faff/contracts/validate-schema.mjs";
const source = new URL("../verification/evidence/v0.4/", import.meta.url).pathname;
const bundle = new URL("../plugin/skills/faff/contracts/evidence-v0.4/", import.meta.url).pathname;
const json = p => JSON.parse(readFileSync(p, "utf8"));
const files = root => readdirSync(root).flatMap(name => statSync(join(root,name)).isDirectory() ? files(join(root,name)) : [join(root,name)]);
test("v0.4 package is mirrored byte-for-byte", () => {
  const paths = files(source).map(p=>relative(source,p));
  assert.deepEqual(paths.sort(), files(bundle).map(p=>relative(bundle,p)).sort());
  for (const p of paths) assert.deepEqual(readFileSync(join(source,p)), readFileSync(join(bundle,p)), p);
});
test("v0.4 accepts explicit tool verification while v0.3 retains its prior vocabulary", () => {
  const doc = {schema_version:1,all_verified:true,criteria:[{ac:"Save works",verified:"Observed Saved",passed:true,human_only:true,ac_id:"ex-1#ac-1",verifications:[{kind:"tool",locator:"ac-tool-evidence.json#"+"a".repeat(64)}]}]};
  assert.deepEqual(validateAgainstSchema(doc,json(join(source,"schema/ac-checklist.schema.json"))),[]);
  assert.ok(validateAgainstSchema(doc,json(new URL("../verification/evidence/v0.3/schema/ac-checklist.schema.json",import.meta.url))).length);
});
test("v0.4 registers the fixed artifact envelope and its closed example", () => {
  const manifest = json(join(source,"anchor-manifest.json"));
  assert.deepEqual(manifest.files["ac-tool-evidence.json"],{schema:"schema/ac-tool-evidence.schema.json",format:"json",versioned_by:"field"});
  assert.deepEqual(validateAgainstSchema(json(join(source,"schema/examples/ac-tool-evidence.example.json")),json(join(source,"schema/ac-tool-evidence.schema.json"))),[]);
});
