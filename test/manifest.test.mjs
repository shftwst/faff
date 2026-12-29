// FAFF-1103: the Tier-1 binding manifest validator (bin/lib/manifest.js). The cases moved here from the
// module's in-file self-test (FAFF-1419) call validateManifest and parseManifestInput directly, with no
// filesystem. The last test runs the command through the CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MANIFEST_FENCE_CLOSE,
  MANIFEST_FENCE_OPEN,
  parseManifestInput,
  validateManifest,
} from "../plugin/skills/faff/bin/lib/manifest.js";
import { runCli } from "./helpers/run-cli.mjs";

// Fixtures are built once, when the file loads, and the tests only read them.
const valid = {
  schema: 1, runtime: "python",
  bindings: [{
    name: "Stack", entry: "demo.Stack",
    construction: { kind: "ctor", arity: { required: 0 } },
    instance_ops: [
      { op: "push", arity: { required: 1, types: ["any"] } },
      { op: "pop", arity: { required: 0 } },
    ],
    static_ops: [{ op: "demo.util.drain", arity: { required: 0, optional: 1, types: ["integer"] } }],
  }],
};
const clone = (o) => JSON.parse(JSON.stringify(o));

const smuggled = clone(valid);
smuggled.bindings[0].instance_ops[1].returns = "[1,2,3]";   // a canned return value

const nonIdentOp = clone(valid);
nonIdentOp.bindings[0].instance_ops[1].op = "pop();import os";

const instanceNoCtor = {
  schema: 1, runtime: "python",
  bindings: [{ name: "Stack", entry: "demo.Stack", instance_ops: [{ op: "push", arity: { required: 1 } }] }],
};

const cases = [
  [valid, 0, "conformant names-only manifest"],
  [smuggled, 1, "smuggled 'returns' field (canned value)"],
  [nonIdentOp, 1, "non-identifier instance op"],
  [instanceNoCtor, 1, "instance op without construction"],
  [[], 1, "valid-JSON non-object (array)"],
];

const rawJson = JSON.stringify(valid);
const fenced = MANIFEST_FENCE_OPEN + "\n" + rawJson + "\n" + MANIFEST_FENCE_CLOSE + "\n";

for (const [obj, wantViol, label] of cases) {
  test(label, () => {
    const got = validateManifest(obj).length > 0 ? 1 : 0;
    assert.equal(got, wantViol);
  });
}

test("non-object top level yields the object-shape violation", () => {
  assert.equal(JSON.stringify(validateManifest([])), JSON.stringify(["manifest must be a JSON object"]));
});

test("parseManifestInput: raw form parses", () => {
  const fromRaw = parseManifestInput(rawJson);
  assert.notEqual(fromRaw, undefined);
  assert.equal(JSON.stringify(fromRaw), rawJson);
});

test("parseManifestInput: fenced form parses to the same object as raw", () => {
  const fromFenced = parseManifestInput(fenced);
  assert.notEqual(fromFenced, undefined);
  assert.equal(JSON.stringify(fromFenced), rawJson);
});

test("parseManifestInput: malformed (non-fenced) input throws (exit-2 path)", () => {
  assert.throws(() => parseManifestInput("{ not json"));
});

test("parseManifestInput: malformed fenced body throws", () => {
  assert.throws(() => parseManifestInput(MANIFEST_FENCE_OPEN + "\n{ not json\n" + MANIFEST_FENCE_CLOSE + "\n"));
});

// Runs the command through the CLI, in a temporary folder with its own .faff/config.yaml.
test("validate --file accepts a conformant manifest: exit 0 and the OK line", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-manifest-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  fs.writeFileSync(path.join(root, ".faff", "binding-manifest.json"), rawJson);
  const r = runCli(["manifest", "validate", "--file", ".faff/binding-manifest.json"], { cwd: root });
  assert.equal(r.code, 0);
  const emDash = String.fromCharCode(0x2014);
  assert.equal(r.stdout, `OK ${emDash} tier-1 binding manifest valid (schema 1).\n`);
});
