// FAFF-628: the declared CLI grammar (bin/lib/cli-surface.js). The case moved here from the module's
// in-file self-test (FAFF-1419) checks the grammar that assembleSurfaces builds from the live COMMANDS
// registry that bin/faff exports. The last test runs the command through the CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import faffEntry from "../plugin/skills/faff/bin/faff";
import { acceptedFlags, assembleSurfaces } from "../plugin/skills/faff/bin/lib/cli-surface.js";
import { runCli } from "./helpers/run-cli.mjs";

// Built once, when the file loads; the tests only read them.
const { COMMANDS } = faffEntry;
const SURFACES = assembleSurfaces(COMMANDS);
const nullSpecCount = Object.values(SURFACES).filter((surface) => acceptedFlags(surface) === null).length;

// One real subcommand for each pinned dispatch verb, and the positional verbs audit, next and state.
const PINNED_CLASSIFICATIONS = [
  ["prd", "subcommand_dispatch", "new"],
  ["prdr", "subcommand_dispatch", "coverage"],
  ["adr", "subcommand_dispatch", "new"],
  ["env", "subcommand_dispatch", "up"],
  ["config", "subcommand_dispatch", "get"],
  ["profile", "subcommand_dispatch", "show"],
  ["holdout", "subcommand_dispatch", "verdicts"],
  ["audit", "positional", null],
  ["next", "positional", null],
  ["state", "positional", null],
];

// The self-test printed one line for the whole check: how many verbs there are and how many of them
// have no declared spec. The test keeps that line, without the PASS, as its name, computed from the
// live registry.
test(`cli-surface selftest: ${Object.keys(SURFACES).length} verbs, ${nullSpecCount} with no declared spec`, () => {
  // SURFACES is in bijection with COMMANDS
  assert.deepStrictEqual(Object.keys(SURFACES).sort(), Object.keys(COMMANDS).sort());

  // the pinned classifications hold
  for (const [verb, kind, member] of PINNED_CLASSIFICATIONS) {
    const s = SURFACES[verb];
    assert.ok(s, `${verb}: no SURFACES entry`);
    assert.equal(s.kind, kind, `${verb}: expected kind '${kind}', got '${s.kind}'`);
    if (member !== null) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(s.subcommands || {}, member),
        `${verb}: expected declared subcommand '${member}', got {${Object.keys(s.subcommands || {}).sort().join(",")}}`,
      );
    }
  }

  // every declared required flag is a member of its own verb's accepted-flag set
  for (const [verb, surface] of Object.entries(SURFACES)) {
    const accepted = acceptedFlags(surface);
    if (accepted === null) continue;
    for (const [sub, sc] of Object.entries(surface.subcommands || {})) {
      for (const flag of sc.required_flags || []) {
        assert.ok(accepted.has(flag), `${verb} ${sub}: required flag ${flag} is not in ${verb}'s own accepted-flag set`);
      }
    }
  }
});

// Runs the command through the CLI, in a temporary folder with its own .faff/config.yaml.
test("the CLI prints the declared grammar as JSON, one entry per command", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-cli-surface-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const r = runCli(["cli-surface", "--json"], { cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.deepStrictEqual(Object.keys(JSON.parse(r.stdout)).sort(), Object.keys(COMMANDS).sort());
});
