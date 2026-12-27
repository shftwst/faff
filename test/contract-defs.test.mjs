// FAFF-1419: one test per fixture and per describe check of every contract in CONTRACTS.
// A fixture runs through its contract and must exit as its wantExit. A describe check must pass.
// Test names are "<contract>/<fixture> → exit <want>" and "<contract>/describe/<check>".

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { CONTRACTS } = require("../plugin/skills/faff/bin/lib/contract-defs.js");
const { describeChecks } = require("../plugin/skills/faff/bin/lib/contract-defs-describe.js");
const { exitFor } = require("../plugin/skills/faff/bin/lib/contract-engine.js");

for (const [name, contract] of Object.entries(CONTRACTS)) {
  for (const fixture of contract.fixtures) {
    test(`${name}/${fixture.name} → exit ${fixture.wantExit}`, () => {
      const result = fixture.opts ? contract.run(fixture.in, fixture.opts) : contract.run(fixture.in);
      assert.equal(exitFor(result), fixture.wantExit);
    });
  }
  // The labels come from one pass at load; each test runs the checks again and asserts its own row.
  describeChecks(name, contract).forEach((row, i) => {
    test(`${name}/${row.label}`, () => {
      assert.ok(describeChecks(name, contract)[i].ok);
    });
  });
}

// The CLI seam, in a temporary folder with its own .faff/config.yaml: the extraction goes in on stdin
// and the exit code is 0 for a clean one, 1 for a violation and 2 for a fail-loud one.
test("CLI: faff contract integrity-floor exits 0, 1 or 2 as the fixture wants", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-contract-defs-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const fixtures = CONTRACTS["integrity-floor"].fixtures;
  for (const fixtureName of ["all-green-merge-ok", "ac-incomplete", "fail-loud-bad-integrity"]) {
    const fixture = fixtures.find((f) => f.name === fixtureName);
    const r = runCli(["contract", "integrity-floor"], { cwd: root, input: JSON.stringify(fixture.in) });
    assert.equal(r.code, fixture.wantExit, `${fixtureName}: ${r.stderr}`);
  }
});
