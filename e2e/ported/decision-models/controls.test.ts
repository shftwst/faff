import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CONTROLS = fileURLToPath(new URL("../../../verification/decision-models/controls.json", import.meta.url));
const FROZEN_SHA256 = "7a967e55ea5ba486b67ca7f021d5eaaa691e6bac5fc27161342af8ead9d9848c";

test("the decision controls are the frozen file", () => {
  const actual = createHash("sha256").update(readFileSync(CONTROLS)).digest("hex");
  assert.equal(actual, FROZEN_SHA256,
    "verification/decision-models/controls.json is frozen and its contents have changed. "
    + "It holds 18 cases from 6 families of small counterexamples, and was written by "
    + "`python3 -B build_controls.py --write` in that folder, which runs each family's code and records "
    + "what it returned. The builder was not ported to TypeScript, so nothing here can rebuild the file. "
    + "Restore it from Git, or rebuild it with the Python builder and update FROZEN_SHA256 in this test.");
});
