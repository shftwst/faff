// Select contributor feedback from the working tree. The gate always runs the whole suite.
import { execFileSync } from "node:child_process";
import { selected } from "../.dagger/modules/ci/src/feedback.mjs";
import { broad, eligible } from "./affected-inputs.mjs";
import { dependencyGraph } from "./affected-graph.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 << 20 });
const paths = (...args) => git(...args).split("\0").filter(Boolean);
const testFile = f => f.startsWith("test/") && f.endsWith(".test.mjs");
const integration = new Set([
  "test/env.test.mjs", "test/env-postgres.test.mjs", "test/holdout-evaluate-integration.test.mjs",
]);

export function baseline(ref) {
  if (!ref || ref.startsWith("-")) throw new Error("Expected a base revision");
  const head = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
  const bases = git("merge-base", "--all", "HEAD", head).trim().split("\n");
  if (bases.length !== 1) throw new Error("Choose one common ancestor with --base=<ref>");
  return bases[0];
}

export function changedFiles(commit) {
  if (git("ls-files", "-u")) throw new Error("Resolve merge conflicts before selecting tests");
  const diff = paths("diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "--no-renames", commit, "--");
  const changes = new Map();
  for (let i = 0; i < diff.length; i += 2) changes.set(diff[i + 1], diff[i]);
  for (const file of paths("ls-files", "--others", "--exclude-standard", "-z")) changes.set(file, "A");
  return changes;
}

export function workingGraph({ fresh = true, testsOnly = false } = {}) {
  const files = new Set(paths("ls-files", "--cached", "--others", "--exclude-standard", "-z"));
  const cachePath = fresh ? undefined : git("rev-parse", "--git-path", "faff-affected-syntax").trim();
  return dependencyGraph(files, { cachePath, testsOnly });
}

function dependants(file, graph, quick = false) {
  const queue = new Map([[file, [file]]]);
  for (const [input, chain] of queue) {
    // Selecting a test does not change its contents for the coverage reader.
    if (input !== file && testFile(input)) continue;
    for (const next of graph.get(input) ?? []) {
      if (quick && broad(next)) continue;
      if (!queue.has(next)) queue.set(next, [...chain, next]);
    }
  }
  return [...queue].filter(([name]) => testFile(name));
}

const full = reason => ({ mode: "full", reason });

export function plan(changes, { quick = false, fresh = false, build = workingGraph } = {}) {
  if (!changes.size) return { mode: "none", reason: "No changes from the base. No tests ran." };
  for (const [file, status] of changes) {
    if (status === "A" && testFile(file)) continue;
    if (status !== "M") return full("New, removed, renamed or replaced input " + file);
    if (!testFile(file) && !eligible(file)) return full("Shared or unknown input " + file);
  }

  const testsOnly = [...changes.keys()].every(testFile);
  let graph;
  try {
    graph = testsOnly && quick ? new Map() : build({ fresh, testsOnly });
  } catch (error) {
    return full("Cannot resolve dependencies. " + error.message);
  }
  const tests = new Map();
  const all = new Set();
  for (const file of changes.keys()) {
    const matches = dependants(file, graph);
    if (!matches.length) return full("No known consumers of " + file);
    for (const [test] of matches) all.add(test);
    // A quick pass can defer broad scans only if each edit still has coverage.
    const specific = quick ? dependants(file, graph, true) : [];
    for (const [test, chain] of specific.length ? specific : matches) {
      if (!tests.has(test) || tests.get(test).length > chain.length) tests.set(test, chain);
    }
  }
  if ([...all].some(test => integration.has(test))) return full("Live integration tests may be affected");
  if (tests.size > 128) return full(tests.size + " test files depend on these inputs");
  const files = selected([...tests.keys()]);
  return { mode: "focused", files, reasons: files.map(file => tests.get(file)), deferred: all.size - tests.size };
}
