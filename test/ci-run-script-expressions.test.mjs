// GitHub pastes a `${{ }}` value into a `run:` script before bash parses it, so the value is read
// as shell source. Values reach a script through the step's `env:`; this test keeps it that way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const { extractRunCommandsWithContext } = createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/gates.js");

function runScriptExpressions(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const found = [];
  let cursor = 0;
  for (const { command, step_name: stepName } of extractRunCommandsWithContext(yamlText)) {
    const index = lines.findIndex((line, i) => i >= cursor && line.includes(command));
    assert.notEqual(index, -1, `the extracted command is not in the file text: ${command}`);
    cursor = index + 1;
    if (command.includes("${{")) found.push({ step_name: stepName, line: index + 1, command });
  }
  return found;
}

function workflowFiles() {
  const dir = join(repoRoot, ".github", "workflows");
  return readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort().map((name) => join(dir, name));
}

function actionFiles(dir = join(repoRoot, ".github", "actions")) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return actionFiles(path);
    return /^action\.ya?ml$/.test(entry.name) ? [path] : [];
  });
}

test("the expression finder reports the three run: forms, a comment line and a heredoc body, and none for env:", () => {
  const fixture = [
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: inline",
    "        run: echo ${{ matrix.a }}",
    "      - name: literal block",
    "        env:",
    "          SAFE: ${{ matrix.b }}",
    "        run: |",
    "          echo ${{ matrix.c }}",
    "          # a comment with ${{ matrix.d }}",
    "          cat <<EOF",
    "          ${{ matrix.e }}",
    "          EOF",
    "      - name: folded block",
    "        run: >",
    "          echo start",
    "          ${{ matrix.f }}",
  ].join("\n");
  const found = runScriptExpressions(fixture);
  assert.deepEqual(found.map((f) => [f.step_name, f.line]), [
    ["inline", 6],
    ["literal block", 11],
    ["literal block", 12],
    ["literal block", 14],
    ["folded block", 19],
  ]);
});

test("the directory walk finds the two composite actions and governance.yml", () => {
  const files = [...workflowFiles(), ...actionFiles()].map((file) => relative(repoRoot, file));
  for (const expected of [
    ".github/actions/governance-check/action.yml",
    ".github/actions/faff-landing-comment/action.yml",
    ".github/workflows/governance.yml",
  ]) {
    assert.ok(files.includes(expected), `the walk found ${expected}`);
  }
});

test("the scan sees at least one run: command in each file the guard must cover", () => {
  for (const name of [
    ".github/actions/governance-check/action.yml",
    ".github/actions/faff-landing-comment/action.yml",
    ".github/workflows/validate.yml",
  ]) {
    const commands = extractRunCommandsWithContext(readFileSync(join(repoRoot, name), "utf8"));
    assert.ok(commands.length >= 1, `${name} yields at least one run: command`);
  }
});

for (const file of [...workflowFiles(), ...actionFiles()]) {
  test(`${relative(repoRoot, file)} has no \${{ }} expression inside a run: script`, () => {
    const found = runScriptExpressions(readFileSync(file, "utf8"));
    assert.deepEqual(found, [], found.map((f) => `${relative(repoRoot, file)}:${f.line} (${f.step_name}): ${f.command}`).join("\n"));
  });
}
