// Contributor feedback only. A trace describes a particular Git tree and the
// code paths exercised in that run. It cannot certify a later change.
import { execFileSync } from "node:child_process";
import { selected } from "../.dagger/modules/ci/src/feedback.mjs";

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
  const commit = bases[0];
  const tree = git("rev-parse", commit + "^{tree}").trim();
  return { commit, tree };
}

export function changedFiles(commit) {
  if (git("ls-files", "-u")) throw new Error("Resolve merge conflicts before selecting tests");
  const diff = paths("diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "--no-renames", commit, "--");
  const changes = new Map();
  for (let i = 0; i < diff.length; i += 2) changes.set(diff[i + 1], diff[i]);
  for (const file of paths("ls-files", "--others", "--exclude-standard", "-z")) changes.set(file, "A");
  return changes;
}

export function combine(tree, traces) {
  const tests = traces[0]?.tests;
  if (traces.length !== 2 || !Array.isArray(tests) || !tests.length ||
      JSON.stringify(selected(tests)) !== JSON.stringify(tests)) throw new Error("Invalid test inventory");
  const all = new Map();
  for (const trace of traces) {
    if (JSON.stringify(trace.tests) !== JSON.stringify(tests)) throw new Error("Test inventories differ");
    for (const [file, ids] of Object.entries(trace.inputs)) {
      if (!Array.isArray(ids) || ids.some(i => !Number.isInteger(i) || !tests[i])) throw new Error("Invalid test index");
      if (!all.has(file)) all.set(file, new Set());
      for (const id of ids) all.get(file).add(id);
    }
  }
  const inputs = Object.fromEntries([...all].map(([f, ids]) => [f, [...ids].sort((a, b) => a - b)]));
  return { tree, tests, inputs };
}

export function plan(changes, tree, trace) {
  const full = reason => ({ mode: "full", reason });
  if (!changes.size) return { mode: "none", reason: "No changes from the base. No tests ran." };
  if (trace && trace.tree !== tree) return full("The input map belongs to a different base");
  const tests = new Set();
  for (const [file, status] of changes) {
    if (status !== "A" && status !== "M") return full("Removed, renamed or replaced input");
    if (testFile(file)) tests.add(file);
    else if (status === "A" || file === "test/hermetic-env.mjs" ||
        /^(?:\.github\/|\.dagger\/|\.faff\/|dagger[.]|scripts\/(?:unit-dagger|affected-tests|record-inputs)\.)/.test(file) ||
        /(^|\/)(package(-lock)?|tsconfig)\.json$/.test(file)) return full("New or shared input");
    // TypeScript consumers load the committed JavaScript. Include it even
    // before the contributor rebuilds. Dagger will still reject a stale emit.
    const inputs = [file];
    if (/^plugin\/skills\/faff\/bin\/lib\/.+\.ts$/.test(file)) inputs.push(file.slice(0, -3) + ".js");
    for (const input of inputs) {
      const ids = trace && Object.hasOwn(trace.inputs, input) ? trace.inputs[input] : [];
      if (!ids.length && !testFile(input)) return full(trace ? "Unobserved input" : "No input map for this base. Run --learn on its clean checkout.");
      for (const id of ids) tests.add(trace.tests[id]);
    }
  }
  if ([...tests].some(test => integration.has(test))) return full("Live integration tests may be affected");
  if (tests.size > 80) return full("More than 80 test files depend on these inputs");
  return { mode: "focused", files: selected([...tests]) };
}
