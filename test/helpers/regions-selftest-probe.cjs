"use strict";
// `faff regions selftest` preloads this into a governance command's declared test file. Each Node
// process writes records into the REGIONS_SELFTEST_PROBE directory: the file's own process, its
// execArgv and the modules it loaded (at exit); every Node process started below it, its argv and
// launcher (at start), its loads (at each load, so a killed process is still seen) and its exit code.
// Worker threads also record at each load, since a terminated thread runs no exit listener. The
// launcher is the nearest Node process whose child_process call led to the start, through sh or any
// other program. Children and worker threads get the probe even with their own env or execArgv.
// Inert without the variable and in the test runner. The sweep cannot be nested: a sweep run inside
// a declared file has this probe point its runner at the outer directory.

const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const workerThreads = require("node:worker_threads");
const Module = require("node:module");
const { promisify } = require("node:util");

const DIR = "REGIONS_SELFTEST_PROBE";
const SELF = "REGIONS_SELFTEST_PROBE_SELF";
const LAUNCHER = "REGIONS_SELFTEST_PROBE_LAUNCHER";
const SPAWNERS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"];
const dir = process.env[DIR];
const started = Symbol.for("faff.regions-selftest-probe");
const unique = () => `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function record(role, fields, name = `${role}-${unique()}.json`) {
  try {
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ role, pid: process.pid, ppid: process.ppid, argv: process.argv, ...fields }));
  } catch {
    // Best effort: the sweep fails a file whose own process left no record.
  }
}

function childEnv(env, self) {
  const base = env || process.env;
  const flag = `--require ${JSON.stringify(__filename)}`;
  const options = base.NODE_OPTIONS || "";
  return { ...base, [DIR]: dir, [LAUNCHER]: self, NODE_OPTIONS: options.includes(flag) ? options : `${flag} ${options}`.trim() };
}

// Where each child_process function takes its options, following Node's own argument rules.
function optionsIndex(name, args) {
  if (name === "exec" || name === "execSync") return 1;
  if (Array.isArray(args[1]) || args[1] == null) return 2;
  if (typeof args[1] === "object" || (name === "execFile" && typeof args[1] === "function")) return 1;
  return -1;
}

function withChildEnv(name, args, self) {
  const at = optionsIndex(name, args);
  if (at < 0) return args;
  const out = [...args];
  if (typeof out[at] === "function") out.splice(at, 0, undefined);
  const options = out[at];
  if (options != null && typeof options !== "object") return args;
  out[at] = { ...options, env: childEnv(options && options.env, self) };
  return out;
}

function wrapSpawners(self) {
  for (const name of SPAWNERS) {
    const original = childProcess[name];
    const wrapped = function (...args) { return original.apply(this, withChildEnv(name, args, self)); };
    Object.defineProperty(wrapped, "name", { value: original.name });
    const custom = original[promisify.custom];
    if (custom) Object.defineProperty(wrapped, promisify.custom, { value: (...args) => custom(...withChildEnv(name, args, self)) });
    childProcess[name] = wrapped;
  }
}

function wrapWorker(self, launcher) {
  const Original = workerThreads.Worker;
  const probed = (argv) => argv.some((a, i) => a === `--require=${__filename}` || (a === "--require" && argv[i + 1] === __filename));
  const markers = { [DIR]: dir, [SELF]: self, ...(launcher ? { [LAUNCHER]: launcher } : {}) };
  workerThreads.Worker = class Worker extends Original {
    constructor(filename, options) {
      const out = { ...options };
      if (Array.isArray(out.execArgv) && !probed(out.execArgv)) out.execArgv = [...out.execArgv, "--require", __filename];
      if (out.env !== workerThreads.SHARE_ENV) out.env = { ...(out.env || process.env), ...markers };
      super(filename, out);
    }
  };
}

function recordLoads(role, self, eager) {
  const modules = new Set();
  const name = `${role}-${unique()}.json`;
  const write = () => record(role, { id: self, execArgv: process.execArgv, modules: [...new Set([...modules, ...Object.keys(require.cache)])] }, name);
  const load = Module.prototype.load;
  Module.prototype.load = function (filename) {
    modules.add(filename);
    if (eager) write();
    return load.apply(this, arguments);
  };
  process.on("exit", write);
}

const { isMainThread } = workerThreads;
if (dir && !globalThis[started] && !(isMainThread && process.execArgv.includes("--test"))) {
  globalThis[started] = true;
  if (isMainThread) process.env[SELF] = unique();
  const self = process.env[SELF];
  const launcher = process.env[LAUNCHER];
  wrapSpawners(self);
  wrapWorker(self, launcher);
  if (launcher && isMainThread) {
    record("child", { id: self, launcher });
    process.on("exit", (code) => record("child-exit", { id: self, code }));
  }
  if (launcher) recordLoads("child-loads", self, true);
  else recordLoads(isMainThread ? "file" : "file-worker", self, !isMainThread);
}
