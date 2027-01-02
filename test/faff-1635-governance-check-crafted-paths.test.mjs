// Runs the real step scripts of the governance-check action with bash in a scratch git repository,
// each `env:` name set as GitHub would set it. Commands in the crafted paths only `touch` a marker.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const faffBinary = join(repoRoot, "plugin", "skills", "faff", "bin", "faff");
const actionText = readFileSync(join(repoRoot, ".github", "actions", "governance-check", "action.yml"), "utf8");

function extractStep(name) {
  const lines = actionText.split("\n");
  const start = lines.findIndex((line) => line === `    - name: ${name}`);
  assert.notEqual(start, -1, `step not found: ${name}`);
  let end = lines.findIndex((line, i) => i > start && /^ {4}- name:/.test(line));
  if (end === -1) end = lines.length;
  const block = lines.slice(start, end);
  const env = {};
  const script = [];
  let section = null;
  for (const line of block) {
    if (/^ {6}env:\s*$/.test(line)) { section = "env"; continue; }
    if (/^ {6}run: \|\s*$/.test(line)) { section = "run"; continue; }
    if (/^ {6}\S/.test(line)) { section = null; continue; }
    if (section === "env") {
      const entry = /^ {8}([A-Z_]+): (.*)$/.exec(line);
      if (entry) env[entry[1]] = entry[2];
    } else if (section === "run") {
      script.push(line.replace(/^ {8}/, ""));
    }
  }
  assert.ok(script.length > 0, `step has no run: script: ${name}`);
  return { env, script: script.join("\n") };
}

// Resolves a step's `env:` values the way GitHub does: each `${{ a || b }}` is the first non-empty operand.
function resolveEnv(stepEnv, context) {
  const resolved = {};
  for (const [name, value] of Object.entries(stepEnv)) {
    const expression = /^\$\{\{\s*(.+?)\s*\}\}$/.exec(value);
    assert.ok(expression, `env value is not a single expression: ${name}: ${value}`);
    const operands = expression[1].split("||").map((operand) => operand.trim());
    for (const operand of operands) assert.ok(operand in context, `no test value for ${operand}`);
    resolved[name] = operands.map((operand) => context[operand]).find((v) => v !== "") ?? "";
  }
  return resolved;
}

function parseOutputs(text) {
  const out = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const heredoc = /^([A-Za-z_][A-Za-z0-9_-]*)<<(\w+)$/.exec(lines[i]);
    if (heredoc) {
      const body = [];
      for (i += 1; i < lines.length && lines[i] !== heredoc[2]; i += 1) body.push(lines[i]);
      out[heredoc[1]] = body.join("\n");
      continue;
    }
    const pair = /^([A-Za-z_][A-Za-z0-9_-]*)=(.*)$/.exec(lines[i]);
    if (pair) out[pair[1]] = pair[2];
  }
  return out;
}

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), "faff-1635-"));
  const dir = join(root, "repo");
  const temp = join(root, "temp");
  mkdirSync(dir);
  mkdirSync(temp);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "T");
  git(dir, "config", "commit.gpgsign", "false");
  writeFileSync(join(dir, "README.md"), "base\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  const base = git(dir, "rev-parse", "HEAD");
  for (const file of files) {
    mkdirSync(join(dir, dirname(file)), { recursive: true });
    writeFileSync(join(dir, file), "{}\n");
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "head", "--allow-empty");
  const stub = join(temp, "stub.mjs");
  writeFileSync(stub, 'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.STUB_ARGS_FILE, JSON.stringify(process.argv.slice(2)) + "\\n");\n');
  return { root, dir, temp, base, head: git(dir, "rev-parse", "HEAD"), stub };
}

function cleanup(repo) {
  rmSync(repo.root, { recursive: true, force: true });
}

function runStep(name, repo, context, extraEnv = {}) {
  const step = extractStep(name);
  const outputFile = join(repo.temp, "github-output");
  writeFileSync(outputFile, "");
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.script], {
    cwd: repo.dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: join(repo.temp, "summary.md"),
      RUNNER_TEMP: repo.temp,
      ...resolveEnv(step.env, context),
      ...extraEnv,
    },
  });
  const outputs = parseOutputs(readFileSync(outputFile, "utf8"));
  rmSync(outputFile, { force: true });
  return { ...result, outputs };
}

function baseContext(repo, overrides = {}) {
  return {
    "inputs.artifacts-path": ".faff/runs",
    "inputs.anchors-path": ".faff/anchors",
    "inputs.level": "L3",
    "inputs.legacy-policy": "pass",
    "inputs.evidence-schema": "require",
    "inputs.issue": "",
    "github.event.pull_request.base.sha": repo.base,
    "github.event.pull_request.head.sha": repo.head,
    "steps.use-in-checkout.outputs.bin": faffBinary,
    "steps.fetch-pinned.outputs.bin": "",
    ...overrides,
  };
}

// Runs discover, discover-anchors and governance-check in order, feeding each step's outputs forward.
function runPipeline(repo, overrides = {}) {
  const argsFile = join(repo.temp, "stub-args");
  writeFileSync(argsFile, "");
  const context = baseContext(repo, overrides);
  const discover = runStep("Discover carried run dirs", repo, context);
  const anchors = runStep("Discover carried anchor dirs", repo, context);
  const governance = runStep("Run governance-check", repo, {
    ...context,
    "steps.use-in-checkout.outputs.bin": repo.stub,
    "steps.discover.outputs.dirs": discover.outputs.dirs ?? "",
    "steps.discover-anchors.outputs.dirs": anchors.outputs.dirs ?? "",
    "steps.discover-anchors.outputs.found": anchors.outputs.found ?? "",
    "steps.derive-issue.outputs.issue": "",
    "github.event.pull_request.body": "",
  }, { STUB_ARGS_FILE: argsFile });
  const recorded = readFileSync(argsFile, "utf8").trim();
  rmSync(argsFile, { force: true });
  return { discover, anchors, governance, args: recorded === "" ? null : JSON.parse(recorded) };
}

const occurrences = (args, flag) => args.filter((a) => a === flag).length;

test("a crafted anchor path runs no command and reaches the governance-check command as a literal directory", () => {
  const crafted = ".faff/anchors/run1/$(touch marker-anchor)";
  const repo = makeRepo([`${crafted}/events.jsonl`]);
  try {
    const { discover, anchors, governance, args } = runPipeline(repo);
    for (const step of [discover, anchors, governance]) assert.equal(step.status, 0, step.stderr);
    assert.equal(existsSync(join(repo.dir, "marker-anchor")), false, "the command in the path ran");
    assert.equal(anchors.outputs.dirs, crafted);
    assert.equal(args[args.indexOf("--anchor-dir") + 1], crafted);
  } finally { cleanup(repo); }
});

test("a crafted run-dir path runs no command and reaches the governance-check command as a literal directory", () => {
  const crafted = "runs/$(touch marker-run)";
  const repo = makeRepo([`${crafted}/run-ledger.json`]);
  try {
    const { discover, anchors, governance, args } = runPipeline(repo, { "inputs.artifacts-path": "runs" });
    for (const step of [discover, anchors, governance]) assert.equal(step.status, 0, step.stderr);
    assert.equal(existsSync(join(repo.dir, "marker-run")), false, "the command in the path ran");
    assert.equal(discover.outputs.dirs, crafted);
    assert.equal(args[args.indexOf("--run-dir") + 1], crafted);
  } finally { cleanup(repo); }
});

test("a diff with one anchor and no run dir passes exactly one --anchor-dir and no --run-dir", () => {
  const repo = makeRepo([".faff/anchors/run1/FAFF-1/events.jsonl"]);
  try {
    const { governance, args } = runPipeline(repo, { "inputs.artifacts-path": "runs" });
    assert.equal(governance.status, 0, governance.stderr);
    assert.equal(occurrences(args, "--anchor-dir"), 1);
    assert.equal(occurrences(args, "--run-dir"), 0);
  } finally { cleanup(repo); }
});

test("an ordinary anchor path produces the same governance-check arguments as before the change", () => {
  const anchor = ".faff/anchors/run-20270101-000000-graft-FAFF-1/FAFF-1";
  const repo = makeRepo([`${anchor}/events.jsonl`]);
  try {
    const { governance, args } = runPipeline(repo, { "inputs.artifacts-path": "runs" });
    assert.equal(governance.status, 0, governance.stderr);
    assert.deepEqual(args, [
      "governance-check",
      "--anchor-dir", anchor,
      "--level", "L3",
      "--legacy-policy", "pass",
      "--require-evidence-schema",
      "--anchors-root", ".faff/anchors",
      "--pr-body-file", join(repo.temp, "faff-pr-body"),
      "--summary-md", join(repo.temp, "summary.md"),
    ]);
  } finally { cleanup(repo); }
});

test("empty dirs outputs add no --run-dir or --anchor-dir argument", () => {
  const repo = makeRepo(["docs/unrelated.md"]);
  try {
    const { discover, anchors, governance, args } = runPipeline(repo, { "inputs.artifacts-path": "runs" });
    assert.equal(discover.outputs.found, "false");
    assert.equal(anchors.outputs.found, "false");
    assert.equal(governance.status, 0, governance.stderr);
    assert.equal(occurrences(args, "--run-dir") + occurrences(args, "--anchor-dir"), 0);
  } finally { cleanup(repo); }
});

test("the derive-issue step reads FAFF-12 from head branch faff-12-x when the issue input is empty", () => {
  const repo = makeRepo([]);
  try {
    const result = runStep("Derive issue from head branch (fallback default)", repo, baseContext(repo), { GITHUB_HEAD_REF: "faff-12-x" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.outputs.issue, "FAFF-12");
  } finally { cleanup(repo); }
});

test("the derive-issue step keeps an explicit issue input", () => {
  const repo = makeRepo([]);
  try {
    const result = runStep("Derive issue from head branch (fallback default)", repo, baseContext(repo, { "inputs.issue": "EX-7" }), { GITHUB_HEAD_REF: "faff-12-x" });
    assert.equal(result.outputs.issue, "EX-7");
  } finally { cleanup(repo); }
});

// Every step the spec lists, by id: the env names it must hold, each with its exact expression.
const bin = "${{ steps.use-in-checkout.outputs.bin || steps.fetch-pinned.outputs.bin }}";
const sha = { BASE_SHA: "${{ github.event.pull_request.base.sha }}", HEAD_SHA: "${{ github.event.pull_request.head.sha }}" };
const expectedEnv = [
  ["governance-check", "check-binary", { FAFF_BINARY: "${{ inputs.faff-binary }}" }],
  ["governance-check", "use-in-checkout", { FAFF_BINARY: "${{ inputs.faff-binary }}" }],
  ["governance-check", "fetch-pinned", { FAFF_BINARY: "${{ inputs.faff-binary }}", FAFF_VERSION: "${{ inputs.faff-version }}" }],
  ["governance-check", "discover", { ARTIFACTS_PATH: "${{ inputs.artifacts-path }}", ...sha }],
  ["governance-check", "anchors-touched", { ANCHORS_PATH: "${{ inputs.anchors-path }}", ...sha }],
  ["governance-check", "discover-anchors", { FAFF_BIN: bin, ANCHORS_PATH: "${{ inputs.anchors-path }}", ...sha }],
  ["governance-check", "derive-issue", { ISSUE_INPUT: "${{ inputs.issue }}" }],
  ["governance-check", "anchor-missing", { ARTIFACTS_PATH: "${{ inputs.artifacts-path }}", ANCHORS_PATH: "${{ inputs.anchors-path }}", ON_MISSING: "${{ inputs.on-missing }}" }],
  ["governance-check", "on-missing", { ARTIFACTS_PATH: "${{ inputs.artifacts-path }}", ON_MISSING: "${{ inputs.on-missing }}" }],
  ["governance-check", "governance-check", {
    FAFF_BIN: bin,
    RUN_DIRS: "${{ steps.discover.outputs.dirs }}",
    ANCHOR_DIRS: "${{ steps.discover-anchors.outputs.dirs }}",
    ANCHORS_FOUND: "${{ steps.discover-anchors.outputs.found }}",
    ISSUE: "${{ steps.derive-issue.outputs.issue }}",
    LEVEL: "${{ inputs.level }}",
    LEGACY_POLICY: "${{ inputs.legacy-policy }}",
    EVIDENCE_SCHEMA: "${{ inputs.evidence-schema }}",
    ANCHORS_PATH: "${{ inputs.anchors-path }}",
  }],
  ["faff-landing-comment", "resolve-binary", { FAFF_BINARY: "${{ inputs.faff-binary }}", FAFF_VERSION: "${{ inputs.faff-version }}" }],
  ["faff-landing-comment", "render", { FAFF_BIN: "${{ steps.resolve-binary.outputs.bin }}" }],
  ["faff-landing-comment", "Upsert landing comment", { BODY_FILE: "${{ steps.render.outputs.body_file }}" }],
];

// Reads a step by its `id:` (or its name, for the one step without an id) from an action file: its `env:` map and the text of its `run:` script.
function stepById(action, id) {
  const text = readFileSync(join(repoRoot, ".github", "actions", action, "action.yml"), "utf8");
  const lines = text.split("\n");
  const idLine = lines.findIndex((line) => line === `      id: ${id}` || line === `    - name: ${id}`);
  assert.notEqual(idLine, -1, `${action}: no step with id ${id}`);
  let start = idLine;
  while (!/^ {4}- /.test(lines[start])) start -= 1;
  let end = lines.findIndex((line, i) => i > idLine && /^ {4}- /.test(line));
  if (end === -1) end = lines.length;
  const env = {};
  const script = [];
  let section = null;
  for (const line of lines.slice(start, end)) {
    if (/^ {6}env:\s*$/.test(line)) { section = "env"; continue; }
    if (/^ {6}run:/.test(line)) { section = "run"; continue; }
    if (/^ {6}\S/.test(line)) { section = null; continue; }
    if (section === "env") {
      const entry = /^ {8}([A-Z_]+): (.*)$/.exec(line);
      if (entry) env[entry[1]] = entry[2];
    } else if (section === "run") {
      script.push(line);
    }
  }
  return { env, script: script.join("\n") };
}

for (const [action, id, names] of expectedEnv) {
  test(`${action} step ${id} holds its env names and its script reads them`, () => {
    const step = stepById(action, id);
    assert.ok(step.script.length > 0, `${action}/${id} has no run: script`);
    for (const [name, expression] of Object.entries(names)) {
      assert.equal(step.env[name], expression, `${action}/${id}: env ${name}`);
      assert.ok(new RegExp(`\\$(\\{${name}\\b|${name}\\b)`).test(step.script), `${action}/${id}: script does not read ${name}`);
    }
  });
}
