// Keep the factory reference, run tutorial and setup examples reproducible offline.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import * as stack from "./fixtures/code-interface/stack.mjs";
import { buildAllowlist, handleRequest } from "../plugin/skills/faff/bin/faff-bridge-node.mjs";

const require = createRequire(import.meta.url);
const { validateManifest } = require("../plugin/skills/faff/bin/lib/manifest.js");
const { DEFAULTS, loadConfig } = require("../plugin/skills/faff/bin/lib/config-core.js");
const { DISPOSITION_DOC, REGISTER, parseSeamTableRows } = require("../plugin/skills/faff/bin/lib/harness.js");
const { docs } = require("../website/sidebars.js");
const root = fileURLToPath(new URL("../", import.meta.url));
const guide = (name) => readFileSync(join(root, "docs/guide", name + ".md"), "utf8");

function cli(args, expectedStatus = 0) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath, [join(root, "plugin/skills/faff/bin/faff"), ...args],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(status, expectedStatus, args.join(" ") + "\n" + stderr);
  return JSON.parse(stdout);
}

test("each published page has one place in the four Diátaxis sections", () => {
  const [index, ...sections] = docs;
  assert.equal(index, "guide/intro");
  assert.deepEqual(sections.map((section) => section.label),
    ["Tutorials", "How-to guides", "Reference", "Explanation"]);
  const pages = ["reference/GLOSSARY"];
  for (const folder of ["guide", "concept"]) {
    for (const file of readdirSync(join(root, "docs", folder))) {
      if (file.endsWith(".md")) pages.push(folder + "/" + file.slice(0, -3));
    }
  }
  assert.deepEqual([index, ...sections.flatMap((section) => section.items)].sort(), pages.sort());
});

test("the harness reference covers every integration point in the register", () => {
  const table = parseSeamTableRows(readFileSync(join(root, DISPOSITION_DOC), "utf8"));
  assert.ok(table?.hasTable, DISPOSITION_DOC);
  for (const seam of REGISTER) assert.ok(table.rows.includes(seam.doc_row), seam.doc_row);
});

test("the factory setup, reference tables and example config agree", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "faff-doc-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".faff"));
  const file = join(dir, ".faff/config.yaml");
  const snippet = guide("setup").match(/```yaml\n(slots:\n[\s\S]*?)```/);
  assert.ok(snippet, "missing factory configuration");
  writeFileSync(file, snippet[1]);
  const [{ slots }] = loadConfig(dir);
  assert.deepEqual(Object.keys(slots).sort(), ["concurrency", "methodology", "review", "spec", "spec_review"]);
  writeFileSync(file, readFileSync(join(root, ".faff/config.example.yaml")));
  const [example] = loadConfig(dir);
  const configured = Object.fromEntries(Object.entries(slots).map(([slot, skill]) => {
    assert.equal(example.slots[slot], skill, slot);
    assert.ok(readFileSync(join(root, "plugin/skills", skill, "SKILL.md"), "utf8").length);
    return ["slots." + slot, skill];
  }));
  const core = guide("configuration").split("## Factory settings")[1].split("\n## ")[0];
  const settings = [...core.matchAll(/^\| `(slots\.[\w-]+)` \| `(faff[\w-]+)` \|/gm)];
  assert.deepEqual(Object.fromEntries(settings.map(([, key, value]) => [key, value])), configured);

  const defaults = Object.fromEntries(Object.entries(DEFAULTS).filter(([key]) => key.startsWith("slots.")));
  const [factory, alternatives] = guide("skills").split("## Alternative skills");
  const rows = [...factory.matchAll(/^\| `([\w-]+)` \| `(faff[\w-]+)` \|/gm)];
  assert.deepEqual(Object.fromEntries(rows.map(([, slot, skill]) => ["slots." + slot, skill])),
    { ...defaults, ...configured });
  const choices = [...alternatives.matchAll(/\| `([\w-]+)` \| `(faff[\w-]+)` \|$/gm)];
  assert.deepEqual(choices.map(([, slot]) => slot).sort(), Object.keys(slots).sort());
  for (const [, slot, choice] of choices) {
    assert.notEqual(choice, slots[slot], slot);
    assert.ok(readFileSync(join(root, "plugin/skills", choice, "SKILL.md"), "utf8").length);
    assert.ok([slots[slot], choice].includes(defaults["slots." + slot]), slot + " default is undocumented");
  }
});

test("the setup example resolves the shared list and each review role without contacting the service", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "faff-doc-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const example = guide("setup").match(/```yaml\n(backends:\n[\s\S]*?)```/);
  assert.ok(example, "missing reviewer configuration example");
  mkdirSync(join(dir, ".faff"));
  writeFileSync(join(dir, ".faff/config.yaml"), example[1]);
  for (const role of ["", "spec_review", "code_review", "spec_judge", "build_judge", "prdr_review"]) {
    const flags = role ? ["--consumer", role] : [];
    const chain = cli(["adversarial-backends", "--root", dir, ...flags]);
    assert.deepEqual(chain, [
      { provider: "openai", model: "your-served-model", host: "http://127.0.0.1:11434/v1" },
    ], role);
  }
});

test("the documented binding and RPC conversation work with the Node bridge", async () => {
  const reference = (name) => readFileSync(join(root, "docs/reference", name + ".md"), "utf8");
  const manifest = JSON.parse(reference("tier1-binding-manifest").split("```json\n")[1].split("```")[0]);
  assert.deepEqual(validateManifest(manifest), []);
  const state = { wireMajor: 1, allowlist: buildAllowlist(manifest), moduleRoot: stack, sessions: new Map() };
  const messages = reference("session-rpc-wire").split("```jsonl\n")[1].split("```")[0].trim().split(/\n+/);
  assert.ok(messages.length && messages.length % 2 === 0);
  let session = "s-1";
  for (let i = 0; i < messages.length; i += 2) {
    const request = JSON.parse(messages[i].replaceAll("s-1", session));
    const actual = await handleRequest(request, state);
    if (request.method === "open") session = actual.result.session_id;
    const expected = JSON.parse(messages[i + 1].replaceAll("s-1", session));
    assert.deepEqual(actual, expected, "RPC request " + request.id);
  }
  assert.equal(state.sessions.size, 0);
});

test("the tutorial snapshot has a complete ledger and two tickets stopped by the budget", () => {
  const archive = guide("first-run").match(/^archive=(\.faff\/anchors\/run-[\w-]+)$/m);
  assert.ok(archive, "missing recorded run path");
  const directory = join(root, archive[1]);
  const [ticket] = readdirSync(directory).sort();
  const snapshot = join(directory, ticket);
  const ledger = JSON.parse(readFileSync(join(snapshot, "run-ledger.json"), "utf8"));
  assert.equal(ledger.budget.envelope.ceilings.max_attempts, 0);
  const check = cli(["runcheck", snapshot, "--json"]);
  assert.equal(check.clean, true);
  assert.equal(check.admitted.length, 2);
  const report = cli(["disposition", "--run-dir", snapshot, "--json"], 1);
  assert.equal(report.disposition, "needs-attention");
  const stopped = report.attention.filter((a) => a.outcome === "unreached-budget");
  assert.deepEqual(stopped.map((a) => a.issue).sort(), check.admitted.sort());
  assert.ok(report.attention.some((a) => a.cause === "budget-escalated(max_attempts)"));
});

test("the run outcomes guide's completed queue still requires operator attention", () => {
  const snapshot = join(root, ".faff/anchors/run-20260803-232227-beepboop-full/FAFF-676");
  const ledger = JSON.parse(readFileSync(join(snapshot, "run-ledger.json"), "utf8"));
  const report = cli(["disposition", "--run-dir", snapshot, "--json"], 1);
  assert.equal(report.disposition, "needs-attention");
  assert.deepEqual(report.counts, { shipped: 7, parked: 10 });
  assert.equal(ledger.admitted.length, report.counts.shipped);
  for (const id of ledger.admitted) {
    assert.equal(ledger.outcomes[id], "shipped");
    assert.ok(ledger.outcome_details[id].merge_sha);
  }
  assert.ok(report.attention.some((a) => a.cause === "sentry-abort"));
});
