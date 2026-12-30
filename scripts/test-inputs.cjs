// Observe a separate Linux test run. Normal verification never loads these hooks.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { execFileSync } = require("node:child_process");
const modules = require("node:module");
const root = path.resolve(__dirname, "..") + path.sep;
const log = path.join(root, ".git", "test-inputs.ndjson");

function observe(test) {
  const reads = new Set();
  function record(value) {
    try {
      const file = path.resolve(value instanceof URL ? fileURLToPath(value) : value);
      if (file.startsWith(root) && !file.includes("/node_modules/") && !file.includes("/.git/")) {
        reads.add(file.slice(root.length));
      }
    } catch {
      // File descriptors and virtual modules have no repository path.
    }
  }
  // Node 24 includes ESM. Both runtimes expose CommonJS and synchronous reads.
  modules.registerHooks?.({
    load(url, context, next) {
      if (url.startsWith("file:")) record(new URL(url));
      return next(url, context);
    },
  });
  for (const [object, key] of [[fs, "readFileSync"], [fs, "readFile"], [fs.promises, "readFile"]]) {
    const original = object[key];
    object[key] = function (file, ...rest) {
      record(file);
      return original.call(this, file, ...rest);
    };
  }
  modules.syncBuiltinESMExports();
  process.on("exit", () => {
    for (const file of Object.keys(require.cache)) record(file);
    fs.appendFileSync(log, JSON.stringify([test, [...reads]]) + "\n");
  });
}

function collect() {
  const files = new Set(execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 16 << 20 }).split("\0"));
  const tests = [...files].filter(f => f.startsWith("test/") && f.endsWith(".test.mjs")).sort();
  const ids = new Map(tests.map((f, i) => [f, i]));
  const seen = new Set(), inputs = new Map();
  for (const line of fs.readFileSync(log, "utf8").trimEnd().split("\n")) {
    const [test, reads] = JSON.parse(line);
    if (!ids.has(test)) throw new Error("Unexpected test in input trace");
    seen.add(test);
    for (const file of reads) {
      // Keep only public snapshot paths. Never export raw reads or file contents.
      if (!files.has(file) || !file || file === test) continue;
      if (!inputs.has(file)) inputs.set(file, new Set());
      inputs.get(file).add(ids.get(test));
    }
  }
  if (!tests.length || seen.size !== tests.length) throw new Error("Incomplete test input trace");
  const rows = [...inputs].sort(([a], [b]) => a.localeCompare(b)).map(([f, ids]) => [f, [...ids].sort((a, b) => a - b)]);
  process.stdout.write(JSON.stringify({ tests, inputs: Object.fromEntries(rows) }));
}

if (require.main === module) {
  collect();
} else {
  const file = process.argv[1];
  if (!process.env.TEST_INPUT_PARENT && file?.startsWith(root + "test/") && file.endsWith(".test.mjs")) {
    process.env.TEST_INPUT_PARENT = file.slice(root.length);
    // Attribute CLI children that inherit the test's environment to their caller.
    process.env.NODE_OPTIONS = ((process.env.NODE_OPTIONS || "") + " --require=" + JSON.stringify(__filename)).trim();
  }
  if (process.env.TEST_INPUT_PARENT) observe(process.env.TEST_INPUT_PARENT);
}
