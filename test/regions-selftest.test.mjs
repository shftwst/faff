// `regions selftest` proves each governance command on its own: its selftest, or for a command
// registered null, each test file its TEST_FILE_COVERAGE entry names, run as its own `node --test`
// process with the hermetic preload and the sweep's probe.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  REGION_MAP, regionsJudgeTestFile, regionsMemberProof, regionsRunMember, regionsSelftestRun, regionsSweepContext,
} from "../plugin/skills/faff/bin/lib/regions.js";

const REAL = regionsSweepContext();
const PLUGIN = path.join(REAL.root, "plugin", "skills", "faff");
const LIB = path.join(PLUGIN, "bin", "lib");
const HERMETIC = "test/hermetic-env.mjs";
const PROBE = "test/helpers/regions-selftest-probe.cjs";
const ENTRY = "bin/faff";
const COMMISSAIRE = "bin/commissaire";
const GOV = (cmd) => `test/governance/${cmd}.test.mjs`;

// Each throwaway checkout's bin/faff, also used as its bin/commissaire: `<cmd> [--exit N] [--load M]
// [--hang]` loads module M, exits 0 or N, or prints a line and hangs; `--start [@commissaire] <cmd> ...`
// first starts bin/faff (or bin/commissaire) with the rest, the way a command that spawns another does.
const FAKE_ENTRY = `#!/usr/bin/env node
"use strict";
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const args = process.argv.slice(3);
const at = args.indexOf("--start");
const own = at < 0 ? args : args.slice(0, at);
if (at >= 0) {
  const rest = args.slice(at + 1);
  const target = rest[0] === "@commissaire" ? [path.join(__dirname, "commissaire"), ...rest.slice(1)] : [__filename, ...rest];
  spawnSync(process.execPath, target, { stdio: "ignore" });
}
const load = own.indexOf("--load");
if (load >= 0) require(own[load + 1]);
const exit = own.indexOf("--exit");
process.exitCode = exit < 0 ? 0 : Number(own[exit + 1]);
if (own.includes("--hang")) { process.stdout.write("hanging\\n"); setInterval(() => {}, 1000); }
`;
// Started by a declared file: starts `<entrypoint> <cmd>` for each command it is given.
const HELPER = `"use strict";
const { spawnSync } = require("node:child_process");
const [entry, ...cmds] = process.argv.slice(2);
for (const cmd of cmds) spawnSync(process.execPath, [entry, cmd], { stdio: "ignore" });
`;
// Started by a declared file: `<module> [--worker|--hang]` loads the module, in a worker thread with
// --worker, or then prints a line and hangs with --hang.
const LOADER = `"use strict";
const [loaded, how] = process.argv.slice(2);
if (how === "--worker") {
  const { Worker } = require("node:worker_threads");
  new Worker("require(require('node:worker_threads').workerData)", { eval: true, workerData: loaded });
} else {
  require(loaded);
  if (how === "--hang") { process.stdout.write("loaded\\n"); setInterval(() => {}, 1000); }
}
`;
const FACTORY_MODULE = path.join(LIB, "discovered-scope-priority.js");

// Declared files live in test/governance/, two levels below the throwaway checkout's root.
const header = `import { test } from "node:test";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const fromRoot = (rel) => fileURLToPath(new URL("../../" + rel, import.meta.url));
const ENTRY = fromRoot(${JSON.stringify(ENTRY)});
`;
const realHeader = header.replace(/^const ENTRY = .*$/m, `const ENTRY = ${JSON.stringify(REAL.entrypoint)};`);
const quoted = (args) => args.map((a) => JSON.stringify(a)).join(", ");
const faff = (...args) => `spawnSync(process.execPath, [ENTRY, ${quoted(args)}], { stdio: "ignore" });`;
const runs = (...args) => `${header}test("runs ${args[0]}", () => { ${faff(...args)} });\n`;
const failing = (cmd) => `${header}test("runs ${cmd} and fails", () => { ${faff(cmd)} throw new Error("boom"); });\n`;
const skipped = (cmd) => `${header}${faff(cmd)}\ntest("runs ${cmd}", { skip: true }, () => {});\n`;
const noTest = (cmd) => `${header}${faff(cmd)}\n`;
const exitsEarly = (cmd) => `${header}${faff(cmd)}\nprocess.exit(0);\ntest("never runs", () => { throw new Error("unreachable"); });\n`;
const dataOnly = (cmd) => `${header}const argv = [${JSON.stringify(cmd)}, "--json"];\ntest("names ${cmd} in a data array", () => { if (!argv.length) throw new Error("empty"); });\n`;
const loads = (cmd, { esm = [], cjs = [] }) => `${header}import { createRequire } from "node:module";\n${esm.map((m, i) => `import lib${i} from ${JSON.stringify(path.join(LIB, m))};\n`).join("")}const require = createRequire(import.meta.url);\n${cjs.map((m) => `require(${JSON.stringify(path.join(LIB, m))});\n`).join("")}test("runs ${cmd}", () => { ${faff(cmd)} });\n`;
const throughShell = (args, suffix = "") => `${header}test("runs ${args[0]} through sh with a fresh env", () => {\n  const line = [process.execPath, ENTRY, ${quoted(args)}].map((a) => JSON.stringify(a)).join(" ");\n  execSync(line + ${JSON.stringify(suffix)}, { stdio: "ignore", env: { PATH: process.env.PATH } });\n});\n`;
const otherScript = (cmd, script) => `${header}const other = fromRoot(${JSON.stringify(script)});\ntest("runs ${script} with ${cmd}", () => { spawnSync(process.execPath, [other, ${JSON.stringify(cmd)}], { stdio: "ignore" }); });\n`;
const viaHelper = (...cmds) => `${header}const helper = fromRoot("test/helper.cjs");\ntest("runs a helper", () => { spawnSync(process.execPath, [helper, ENTRY, ${quoted(cmds)}], { stdio: "ignore" }); });\n`;
const viaLoader = (cmd, ...how) => `${header}test("runs ${cmd} and a loader", () => {\n  ${faff(cmd)}\n  spawnSync(process.execPath, [fromRoot("test/loader.cjs"), ${quoted([FACTORY_MODULE, ...how])}], { stdio: "ignore" });\n});\n`;
const likeTheSuite = (cmd) => `${header}import { realpathSync } from "node:fs";\nconst root = fromRoot(".");\ntest("runs ${cmd} from the checkout root with the hermetic preload", () => {\n  if (process.env.FAFF_RUN_DIR !== undefined) throw new Error("FAFF_RUN_DIR reached the file: " + process.env.FAFF_RUN_DIR);\n  if (realpathSync(process.cwd()) !== realpathSync(root)) throw new Error("cwd is " + process.cwd());\n  ${faff(cmd)}\n});\n`;
const hangs = (cmd) => `${header}test("runs ${cmd} and hangs", async () => { ${faff(cmd)} await new Promise((r) => setTimeout(r, 5000)); });\n`;
// The file starts `node <args>`, waits for its first output, then kills it with SIGKILL.
const kills = (cmd, args) => `${header}import { spawn } from "node:child_process";
test("runs ${cmd} and kills a process it started", async () => {
  ${faff(cmd)}
  const child = spawn(process.execPath, [${args}], { stdio: ["ignore", "pipe", "ignore"] });
  const exited = new Promise((res) => child.once("exit", res));
  await Promise.race([new Promise((res) => child.stdout.once("data", res)), exited]);
  if (!child.kill("SIGKILL")) throw new Error("the process exited before it was killed");
  await exited;
});
`;
// A worker thread of the file's process runs `code`, with `options` added to { eval: true, workerData: ENTRY }.
const inWorker = (cmd, code, options = "") => `${header}import { Worker } from "node:worker_threads";\ntest("runs ${cmd} and a worker", async () => {\n  ${faff(cmd)}\n  await new Promise((res, rej) => { const w = new Worker(${JSON.stringify(code)}, { eval: true, workerData: ENTRY, ${options} }); w.on("exit", res); w.on("error", rej); });\n});\n`;
const requireFactory = `require(${JSON.stringify(FACTORY_MODULE)});`;
const SPAWNED = ["fac-spawn", "fac-spawnsync", "fac-exec", "fac-execsync", "fac-execfile", "fac-execfilesync", "fac-fork", "fac-exec-p", "fac-execfile-p", "fac-shebang"];
const everySpawner = (cmd) => `${header}import { exec, execFile, execFileSync, fork, spawn } from "node:child_process";
import { promisify } from "node:util";
const line = (name) => [process.execPath, ENTRY, name].map((a) => JSON.stringify(a)).join(" ");
const exited = (child) => new Promise((res) => child.on("exit", res));
test("runs ${cmd} and starts factory commands every way", async () => {
  ${faff(cmd)}
  await exited(spawn(process.execPath, [ENTRY, "fac-spawn"], { stdio: "ignore" }));
  spawnSync(process.execPath, [ENTRY, "fac-spawnsync"], { stdio: "ignore", env: { ...process.env, NODE_OPTIONS: "--no-warnings" } });
  await new Promise((res) => exec(line("fac-exec"), () => res()));
  execSync(line("fac-execsync"), { stdio: "ignore" });
  await new Promise((res) => execFile(process.execPath, [ENTRY, "fac-execfile"], () => res()));
  execFileSync(process.execPath, [ENTRY, "fac-execfilesync"], { stdio: "ignore" });
  await exited(fork(ENTRY, ["fac-fork"], { stdio: "ignore" }));
  for (const result of [await promisify(exec)(line("fac-exec-p")), await promisify(execFile)(process.execPath, [ENTRY, "fac-execfile-p"])]) {
    if (typeof result.stdout !== "string") throw new Error("a promisified call lost its { stdout, stderr } result");
  }
  spawnSync(ENTRY, ["fac-shebang"], { stdio: "ignore" });
});
`;
// The file starts the real `bin/faff version`, copies the plugin to <tmp>/faff, the layout several
// existing tests use, runs `<copy>/bin/faff <args>` and removes the copy before it ends.
const throughCopy = (...args) => `${realHeader}import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
test("runs version, and ${args.join(" ")} through a copy of the CLI", () => {
  ${faff("version")}
  const dir = mkdtempSync(path.join(tmpdir(), "faff-regions-copy-"));
  try {
    const copy = path.join(dir, "faff");
    cpSync(${JSON.stringify(PLUGIN)}, copy, { recursive: true, filter: (src) => !src.includes("node_modules") });
    const r = spawnSync(process.execPath, [path.join(copy, "bin", "faff"), ${quoted(args)}], { stdio: "ignore" });
    if (r.status !== 0) throw new Error("the copy exited " + r.status);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`;
const terminatesWorker = (cmd) => `${header}import { Worker } from "node:worker_threads";\ntest("runs ${cmd} and terminates a worker", async () => {\n  ${faff(cmd)}\n  const w = new Worker(${JSON.stringify(`${requireFactory} require("node:worker_threads").parentPort.postMessage("loaded"); setInterval(() => {}, 1000);`)}, { eval: true });\n  await new Promise((res, rej) => { w.once("message", res); w.once("error", rej); });\n  await w.terminate();\n});\n`;

// A throwaway checkout: the real hermetic preload and probe (unless left out), the stand-in bin/faff
// and the given files.
function withRoot(files, fn, { hermetic = true, probe = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "faff-regions-selftest-"));
  try {
    const copied = [...(hermetic ? [HERMETIC] : []), ...(probe ? [PROBE] : [])];
    for (const rel of copied) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      copyFileSync(path.join(REAL.root, rel), path.join(root, rel));
    }
    for (const [rel, body] of Object.entries({ [ENTRY]: FAKE_ENTRY, ...files })) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), body);
    }
    chmodSync(path.join(root, ENTRY), 0o755);
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// One synthetic member: governance unless told otherwise, registered null unless given an argv, proved
// against the throwaway checkout's bin/faff. `regions` adds other commands to the region map.
function ctxFor(root, cmd, { region = "governance", argv = null, coverage, regions = {}, ...rest } = {}) {
  return {
    ...REAL,
    regionMap: { [cmd]: region, ...regions },
    argvMap: { [cmd]: argv },
    coverage: coverage === undefined ? {} : { [cmd]: coverage },
    root,
    entrypoint: path.join(root, ENTRY),
    ...rest,
  };
}

const runOne = (cmd, files, coverage, opts = {}) =>
  withRoot(files, (root) => regionsRunMember(cmd, ctxFor(root, cmd, { coverage, ...opts.ctx })), opts.root);

// The sweep's console output and stderr while `fn` runs.
function capture(fn) {
  const out = [];
  const err = [];
  const log = console.log;
  const write = process.stderr.write;
  console.log = (...args) => { out.push(args.join(" ")); };
  process.stderr.write = (chunk) => { err.push(String(chunk)); return true; };
  try {
    return { code: fn(), out: out.join("\n"), err: err.join("") };
  } finally {
    console.log = log;
    process.stderr.write = write;
  }
}

function withEnv(key, value, fn) {
  const saved = process.env[key];
  process.env[key] = value;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
}

test("a member whose selftest argv exits 0 passes", () => {
  const r = regionsRunMember("version", ctxFor("/nowhere", "version", { argv: ["version"], entrypoint: REAL.entrypoint }));
  assert.deepEqual(r, { failed: false, status: "PASS", detail: "" });
});

test("a member whose selftest argv exits non-zero fails with the exit code", () => {
  const r = regionsRunMember("gov-a", ctxFor("/nowhere", "gov-a", { argv: ["no-such-command", "--selftest"], entrypoint: REAL.entrypoint }));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (exit 2)");
  assert.match(r.detail, /unknown subcommand 'no-such-command'/);
});

test("a factory member registered null is reported no-selftest and does not fail", () => {
  const r = regionsRunMember("fac-a", ctxFor("/nowhere", "fac-a", { region: "factory" }));
  assert.deepEqual(r, { failed: false, status: "no-selftest", detail: "" });
});

test("a governance member with neither a selftest nor a declared test file fails", () => {
  const r = regionsRunMember("gov-none", ctxFor("/nowhere", "gov-none"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (governance member without a selftest or a declared test file)");
});

test("an entry that does not name test/governance/<command>.test.mjs fails before anything runs, though its file would pass", () => {
  withRoot({ [GOV("gov-other")]: runs("gov-loc"), [GOV("gov-loc-x")]: runs("gov-loc"), "test/gov-loc.test.mjs": runs("gov-loc") }, (root) => {
    const cases = [
      [GOV("gov-other"), "entry does not name test/governance/gov-loc.test.mjs"],
      [GOV("gov-loc-x"), "entry does not name test/governance/gov-loc.test.mjs"],
      ["test/gov-loc.test.mjs", "entry does not name test/governance/gov-loc.test.mjs; declared test file test/gov-loc.test.mjs is not under test/governance/"],
    ];
    for (const [coverage, reason] of cases) {
      assert.deepEqual(regionsMemberProof("gov-loc", ctxFor(root, "gov-loc", { coverage })), { kind: "fail", reason }, coverage);
      assert.deepEqual(regionsRunMember("gov-loc", ctxFor(root, "gov-loc", { coverage })), { failed: true, status: `FAIL (${reason})`, detail: "" }, coverage);
    }
  });
});

test("every file an entry names must be under test/governance/, also beside the command's own file", () => {
  withRoot({ [GOV("gov-out")]: runs("gov-out"), "test/events.test.mjs": runs("gov-out") }, (root) => {
    for (const extra of ["test/events.test.mjs", "test/governance/../events.test.mjs"]) {
      const r = regionsRunMember("gov-out", ctxFor(root, "gov-out", { coverage: [GOV("gov-out"), extra] }));
      assert.deepEqual(r, { failed: true, status: `FAIL (declared test file ${extra} is not under test/governance/)`, detail: "" });
    }
  });
});

test("a file in another folder's test/governance/, such as fixtures/test/governance/, is not under test/governance/", () => {
  const extra = "fixtures/test/governance/gov-fixt.test.mjs";
  withRoot({ [GOV("gov-fixt")]: runs("gov-fixt"), [extra]: runs("gov-fixt") }, (root) => {
    const r = regionsRunMember("gov-fixt", ctxFor(root, "gov-fixt", { coverage: [GOV("gov-fixt"), extra] }));
    assert.deepEqual(r, { failed: true, status: `FAIL (declared test file ${extra} is not under test/governance/)`, detail: "" });
  });
});

test("a declared test file that does not exist fails and is named", () => {
  const r = runOne("gov-gone", {}, GOV("gov-gone"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (declared test file test/governance/gov-gone.test.mjs not found)");
});

test("every file of an array entry must exist", () => {
  const r = runOne("gov-two", { [GOV("gov-two")]: runs("gov-two") }, [GOV("gov-two"), "test/governance/gov-two-b.test.mjs"]);
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (declared test file test/governance/gov-two-b.test.mjs not found)");
});

test("declared test files that start the command and pass prove the member, named in the report", () => {
  const files = [GOV("gov-ok"), "test/governance/gov-ok-b.test.mjs"];
  withRoot({ [files[0]]: runs("gov-ok"), [files[1]]: runs("gov-ok") }, (root) => {
    assert.deepEqual(regionsMemberProof("gov-ok", ctxFor(root, "gov-ok", { coverage: files })), { kind: "test-files", files });
    const r = regionsRunMember("gov-ok", ctxFor(root, "gov-ok", { coverage: files }));
    assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-ok.test.mjs, test/governance/gov-ok-b.test.mjs)", detail: "" });
  });
});

test("a declared test file that starts the checkout's real bin/faff proves the command", () => {
  const body = `${realHeader}test("runs version", () => { ${faff("version")} });\n`;
  const r = runOne("version", { [GOV("version")]: body }, GOV("version"), { ctx: { entrypoint: REAL.entrypoint } });
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/version.test.mjs)", detail: "" });
});

test("a failing declared test file fails the member with its output beneath", () => {
  const r = runOne("gov-bad", { [GOV("gov-bad")]: failing("gov-bad") }, GOV("gov-bad"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-bad.test.mjs exit 1)");
  assert.match(r.detail, /boom/);
});

test("a two-file entry whose second file fails names the second file", () => {
  const files = [GOV("gov-pair"), "test/governance/gov-pair-b.test.mjs"];
  const r = runOne("gov-pair", { [files[0]]: runs("gov-pair"), [files[1]]: failing("gov-pair") }, files);
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-pair-b.test.mjs exit 1)");
});

test("a two-file entry whose first file never starts the command fails, naming the first file", () => {
  const files = [GOV("gov-first"), "test/governance/gov-first-b.test.mjs"];
  const r = runOne("gov-first", { [files[0]]: dataOnly("gov-first"), [files[1]]: runs("gov-first") }, files);
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-first.test.mjs never started `bin/faff gov-first`)");
});

test("a two-file entry whose files both fail lists the problems of both", () => {
  const files = [GOV("gov-both"), "test/governance/gov-both-b.test.mjs"];
  const r = runOne("gov-both", { [files[0]]: dataOnly("gov-both"), [files[1]]: failing("gov-both") }, files);
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-both.test.mjs never started `bin/faff gov-both`; test/governance/gov-both-b.test.mjs exit 1)");
});

test("a declared test file whose tests are all skipped fails: it passed no test of its own", () => {
  const r = runOne("gov-skip", { [GOV("gov-skip")]: skipped("gov-skip") }, GOV("gov-skip"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-skip.test.mjs passed no test of its own)");
});

test("a declared test file that defines no test fails: the runner's entry for the file is not a pass", () => {
  const r = runOne("gov-empty", { [GOV("gov-empty")]: noTest("gov-empty") }, GOV("gov-empty"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-empty.test.mjs passed no test of its own)");
});

test("a declared test file that exits before its tests run fails", () => {
  const r = runOne("gov-exit", { [GOV("gov-exit")]: exitsEarly("gov-exit") }, GOV("gov-exit"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-exit.test.mjs passed no test of its own)");
});

test("a declared test file that names the command only in a data array fails: it never started the command", () => {
  const r = runOne("gov-quiet", { [GOV("gov-quiet")]: dataOnly("gov-quiet") }, GOV("gov-quiet"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-quiet.test.mjs never started `bin/faff gov-quiet`)");
});

test("a two-file entry whose second file never starts the command fails, naming that file", () => {
  const files = [GOV("gov-half"), "test/governance/gov-half-b.test.mjs"];
  const r = runOne("gov-half", { [files[0]]: runs("gov-half"), [files[1]]: dataOnly("gov-half") }, files);
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-half-b.test.mjs never started `bin/faff gov-half`)");
});

test("a start of a longer command name does not count: the first argument must equal the command", () => {
  const r = runOne("gov-pre", { [GOV("gov-pre")]: runs("gov-pre-x") }, GOV("gov-pre"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-pre.test.mjs never started `bin/faff gov-pre`)");
});

test("starting another script with the command's name does not count: only the real entrypoint does", () => {
  const files = { [GOV("gov-fake")]: otherScript("gov-fake", "test/fake-faff.cjs"), "test/fake-faff.cjs": "\"use strict\";\n" };
  const r = runOne("gov-fake", files, GOV("gov-fake"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-fake.test.mjs never started `bin/faff gov-fake`)");
});

test("a script named faff outside the checkout's bin does not count, and a symlink to the entrypoint does", () => {
  const elsewhere = { [GOV("gov-copy")]: otherScript("gov-copy", "elsewhere/bin/faff"), "elsewhere/bin/faff": "\"use strict\";\n" };
  const r = runOne("gov-copy", elsewhere, GOV("gov-copy"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-copy.test.mjs never started `bin/faff gov-copy`)");
  withRoot({ [GOV("gov-link")]: otherScript("gov-link", "linked/bin/faff") }, (root) => {
    mkdirSync(path.join(root, "linked", "bin"), { recursive: true });
    symlinkSync(path.join(root, ENTRY), path.join(root, "linked", "bin", "faff"));
    const linked = regionsRunMember("gov-link", ctxFor(root, "gov-link", { coverage: GOV("gov-link") }));
    assert.deepEqual(linked, { failed: false, status: "PASS (test/governance/gov-link.test.mjs)", detail: "" });
  });
});

test("starting the entrypoint with the command's name as a later argument does not count", () => {
  const r = runOne("gov-later", { [GOV("gov-later")]: runs("help", "gov-later") }, GOV("gov-later"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-later.test.mjs never started `bin/faff gov-later`)");
});

test("a start whose first argument is a flag does not count: `bin/faff --version <command>` does not prove the command", () => {
  const r = runOne("gov-flag", { [GOV("gov-flag")]: runs("--version", "gov-flag") }, GOV("gov-flag"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-flag.test.mjs never started `bin/faff gov-flag`)");
});

test("a start of the command that exits non-zero does not count", () => {
  const r = runOne("gov-code", { [GOV("gov-code")]: runs("gov-code", "--exit", "2") }, GOV("gov-code"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-code.test.mjs started `bin/faff gov-code`, but no start exited 0)");
});

test("the command's own exit code counts, not the exit code of the shell that started it", () => {
  const r = runOne("gov-or", { [GOV("gov-or")]: throughShell(["gov-or", "--exit", "2"], " || true") }, GOV("gov-or"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-or.test.mjs started `bin/faff gov-or`, but no start exited 0)");
});

test("a start made by another bin/faff process does not prove the command", () => {
  const r = runOne("gov-inner", { [GOV("gov-inner")]: runs("gov-outer", "--start", "gov-inner") }, GOV("gov-inner"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-inner.test.mjs never started `bin/faff gov-inner` itself: only another bin/faff process did)");
});

test("the file's own failing start is not rescued by another bin/faff process's exit-0 start of the command", () => {
  const body = `${header}test("runs gov-r, and gov-outer, which starts gov-r", () => { ${faff("gov-r", "--exit", "2")} ${faff("gov-outer", "--start", "gov-r")} });\n`;
  const r = runOne("gov-r", { [GOV("gov-r")]: body }, GOV("gov-r"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-r.test.mjs started `bin/faff gov-r`, but no start exited 0)");
});

test("a start by a process the file started counts, even through sh with a fresh environment", () => {
  const r = runOne("gov-shell", { [GOV("gov-shell")]: throughShell(["gov-shell"]) }, GOV("gov-shell"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-shell.test.mjs)", detail: "" });
});

test("a start by a helper script the file started counts", () => {
  const r = runOne("gov-help", { [GOV("gov-help")]: viaHelper("gov-help"), "test/helper.cjs": HELPER }, GOV("gov-help"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-help.test.mjs)", detail: "" });
});

test("a start from a worker thread of the file's process counts", () => {
  const code = `require("node:child_process").spawnSync(process.execPath, [require("node:worker_threads").workerData, "gov-tstart"], { stdio: "ignore" });`;
  const body = inWorker("gov-tstart-other", code);
  const r = runOne("gov-tstart", { [GOV("gov-tstart")]: body }, GOV("gov-tstart"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-tstart.test.mjs)", detail: "" });
});

const FACTORY = { regions: { "fac-y": "factory", "fac-z": "factory" } };

test("a declared test file that starts factory commands itself fails, naming them", () => {
  const body = `${header}test("runs gov-fs and two factory commands", () => { ${faff("gov-fs")} ${faff("fac-y")} ${faff("fac-z", "--exit", "1")} ${faff("fac-y")} });\n`;
  const r = runOne("gov-fs", { [GOV("gov-fs")]: body }, GOV("gov-fs"), { ctx: FACTORY });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-fs.test.mjs started factory commands itself: fac-y, fac-z)");
});

test("a factory command the file starts through sh, a helper or a worker thread is still the file's", () => {
  const sh = `${header}test("runs fac-y through sh", () => {\n  ${faff("gov-fsh")}\n  execSync([process.execPath, ENTRY, "fac-y"].map((a) => JSON.stringify(a)).join(" "), { stdio: "ignore" });\n});\n`;
  const shell = runOne("gov-fsh", { [GOV("gov-fsh")]: sh }, GOV("gov-fsh"), { ctx: FACTORY });
  assert.equal(shell.status, "FAIL (test/governance/gov-fsh.test.mjs started factory commands itself: fac-y)");
  const helped = runOne("gov-fhelp", { [GOV("gov-fhelp")]: viaHelper("gov-fhelp", "fac-z"), "test/helper.cjs": HELPER }, GOV("gov-fhelp"), { ctx: FACTORY });
  assert.equal(helped.status, "FAIL (test/governance/gov-fhelp.test.mjs started factory commands itself: fac-z)");
  const code = `require("node:child_process").spawnSync(process.execPath, [require("node:worker_threads").workerData, "fac-y"], { stdio: "ignore" });`;
  const threaded = runOne("gov-fthread", { [GOV("gov-fthread")]: inWorker("gov-fthread", code) }, GOV("gov-fthread"), { ctx: FACTORY });
  assert.equal(threaded.status, "FAIL (test/governance/gov-fthread.test.mjs started factory commands itself: fac-y)");
});

test("a factory command the file starts through any child_process function or a shebang is seen, the first five named", () => {
  const regions = Object.fromEntries(SPAWNED.map((name) => [name, "factory"]));
  const r = runOne("gov-every", { [GOV("gov-every")]: everySpawner("gov-every") }, GOV("gov-every"), { ctx: { regions } });
  const sorted = [...SPAWNED].sort();
  assert.equal(r.status, `FAIL (test/governance/gov-every.test.mjs started factory commands itself: ${sorted.slice(0, 5).join(", ")} and ${sorted.length - 5} more)`);
});

test("a factory command the file starts and kills before it exits is still named", () => {
  const r = runOne("gov-kill", { [GOV("gov-kill")]: kills("gov-kill", `ENTRY, "fac-y", "--hang"`) }, GOV("gov-kill"), { ctx: { ...FACTORY, testFileTimeoutMs: 60000 } });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-kill.test.mjs started factory commands itself: fac-y)");
});

test("a factory command that the governance command itself starts is allowed", () => {
  const body = runs("gov-fok", "--start", "fac-y");
  const r = runOne("gov-fok", { [GOV("gov-fok")]: body }, GOV("gov-fok"), { ctx: FACTORY });
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-fok.test.mjs)", detail: "" });
});

test("the checkout's bin/commissaire is the commissaire command's second entrypoint", () => {
  const ctx = { regions: { commissaire: "factory" } };
  const direct = `${header}test("runs gov-com and bin/commissaire", () => { ${faff("gov-com")} spawnSync(process.execPath, [fromRoot(${JSON.stringify(COMMISSAIRE)}), "audit", "verify"], { stdio: "ignore" }); });\n`;
  const started = runOne("gov-com", { [GOV("gov-com")]: direct, [COMMISSAIRE]: FAKE_ENTRY }, GOV("gov-com"), { ctx });
  assert.equal(started.status, "FAIL (test/governance/gov-com.test.mjs started factory commands itself: commissaire)");
  const byCommand = runOne("gov-cok", { [GOV("gov-cok")]: runs("gov-cok", "--start", "@commissaire", "audit", "verify"), [COMMISSAIRE]: FAKE_ENTRY }, GOV("gov-cok"), { ctx });
  assert.deepEqual(byCommand, { failed: false, status: "PASS (test/governance/gov-cok.test.mjs)", detail: "" });
  const named = `${header}test("runs bin/commissaire gov-cp", () => { spawnSync(process.execPath, [fromRoot(${JSON.stringify(COMMISSAIRE)}), "gov-cp"], { stdio: "ignore" }); });\n`;
  const notProof = runOne("gov-cp", { [GOV("gov-cp")]: named, [COMMISSAIRE]: FAKE_ENTRY }, GOV("gov-cp"));
  assert.equal(notProof.status, "FAIL (test/governance/gov-cp.test.mjs never started `bin/faff gov-cp`)");
});

test("a declared test file whose own process loads factory modules fails, naming them", () => {
  const body = loads("gov-fac", { esm: ["discovered-scope-priority.js"], cjs: ["findings-reconcile.js"] });
  const r = runOne("gov-fac", { [GOV("gov-fac")]: body }, GOV("gov-fac"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-fac.test.mjs loaded factory modules in its own process: discovered-scope-priority.js, findings-reconcile.js)");
});

test("a factory module the file drops from require.cache still counts", () => {
  const dropped = JSON.stringify(FACTORY_MODULE);
  const body = `${header}import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nrequire(${dropped});\ndelete require.cache[${dropped}];\ntest("runs gov-drop", () => { ${faff("gov-drop")} });\n`;
  const r = runOne("gov-drop", { [GOV("gov-drop")]: body }, GOV("gov-drop"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-drop.test.mjs loaded factory modules in its own process: discovered-scope-priority.js)");
});

test("a factory module loaded by a worker thread of the file's process counts", () => {
  const r = runOne("gov-thread", { [GOV("gov-thread")]: inWorker("gov-thread", requireFactory) }, GOV("gov-thread"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-thread.test.mjs loaded factory modules in its own process: discovered-scope-priority.js)");
});

test("a factory module loaded by a worker thread started with its own execArgv counts", () => {
  for (const execArgv of ["[]", "[\"--test\"]"]) {
    const r = runOne("gov-targv", { [GOV("gov-targv")]: inWorker("gov-targv", requireFactory, `execArgv: ${execArgv}`) }, GOV("gov-targv"));
    assert.equal(r.status, "FAIL (test/governance/gov-targv.test.mjs loaded factory modules in its own process: discovered-scope-priority.js)", execArgv);
  }
});

test("a factory module loaded by a worker thread started with its own env counts", () => {
  const r = runOne("gov-tenv", { [GOV("gov-tenv")]: inWorker("gov-tenv", requireFactory, "env: {}") }, GOV("gov-tenv"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-tenv.test.mjs loaded factory modules in its own process: discovered-scope-priority.js)");
});

test("a factory module loaded by a worker thread that the file then terminates still counts", () => {
  const r = runOne("gov-tkill", { [GOV("gov-tkill")]: terminatesWorker("gov-tkill") }, GOV("gov-tkill"));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-tkill.test.mjs loaded factory modules in its own process: discovered-scope-priority.js)");
});

test("a worker thread given its own env still sees that env", () => {
  const code = `if (process.env.ONLY !== "this" || process.env.PATH !== undefined) throw new Error(JSON.stringify(process.env));`;
  const r = runOne("gov-tsees", { [GOV("gov-tsees")]: inWorker("gov-tsees", code, "env: { ONLY: \"this\" }") }, GOV("gov-tsees"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-tsees.test.mjs)", detail: "" });
});

test("a process started with its own env sees that env and, besides it, only the probe's variables", () => {
  const listEnv = "process.stdout.write(JSON.stringify(Object.keys(process.env).sort()))";
  // What such a process sees without the probe: macOS adds a variable of its own.
  const unprobed = JSON.parse(spawnSync(process.execPath, ["-e", listEnv], { encoding: "utf8", env: { ONLY: "this" } }).stdout);
  const expected = JSON.stringify([...unprobed, "NODE_OPTIONS", "REGIONS_SELFTEST_PROBE", "REGIONS_SELFTEST_PROBE_LAUNCHER", "REGIONS_SELFTEST_PROBE_SELF"].sort());
  const check = `const seen = JSON.stringify(Object.keys(process.env).sort());
if (process.env.ONLY !== "this" || seen !== ${JSON.stringify(expected)}) { process.stderr.write(seen); process.exitCode = 1; }`;
  const body = `${header}test("runs gov-csees and a process with its own env", () => {\n  ${faff("gov-csees")}\n  const r = spawnSync(process.execPath, ["-e", ${JSON.stringify(check)}], { encoding: "utf8", env: { ONLY: "this" } });\n  if (r.status !== 0) throw new Error("the process saw " + r.stderr);\n});\n`;
  const r = runOne("gov-csees", { [GOV("gov-csees")]: body }, GOV("gov-csees"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-csees.test.mjs)", detail: "" });
});

test("a declared test file may load governance and shared-infra modules in its own process", () => {
  const body = loads("gov-lib", { esm: ["faff-version.js"], cjs: ["argv.js", "shared-infra.js"] });
  const r = runOne("gov-lib", { [GOV("gov-lib")]: body }, GOV("gov-lib"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-lib.test.mjs)", detail: "" });
});

test("a factory module loaded by a process the file starts, or by that process's worker thread, fails, naming it", () => {
  for (const how of [[], ["--worker"]]) {
    const r = runOne("gov-load", { [GOV("gov-load")]: viaLoader("gov-load", ...how), "test/loader.cjs": LOADER }, GOV("gov-load"));
    assert.equal(r.status, "FAIL (test/governance/gov-load.test.mjs started processes that loaded factory modules: discovered-scope-priority.js)", how.join(" "));
  }
});

test("a factory module loaded by a process the file starts and then kills still counts", () => {
  const body = kills("gov-lkill", `fromRoot("test/loader.cjs"), ${JSON.stringify(FACTORY_MODULE)}, "--hang"`);
  const r = runOne("gov-lkill", { [GOV("gov-lkill")]: body, "test/loader.cjs": LOADER }, GOV("gov-lkill"), { ctx: { testFileTimeoutMs: 60000 } });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-lkill.test.mjs started processes that loaded factory modules: discovered-scope-priority.js)");
});

test("factory modules loaded by bin/faff, or by a command it starts, are the command's, not the file's", () => {
  const body = runs("gov-cload", "--load", FACTORY_MODULE, "--start", "fac-y", "--load", FACTORY_MODULE);
  const r = runOne("gov-cload", { [GOV("gov-cload")]: body }, GOV("gov-cload"));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-cload.test.mjs)", detail: "" });
});

test("a copy of the CLI at <tmp>/faff that runs a factory command fails, naming the factory modules it loaded", () => {
  const r = runOne("version", { [GOV("version")]: throughCopy("regions", "list") }, GOV("version"), { ctx: { entrypoint: REAL.entrypoint } });
  assert.equal(r.failed, true, r.detail);
  assert.equal(r.status, "FAIL (test/governance/version.test.mjs started processes that loaded factory modules: regions.js)");
});

test("a copy of the CLI at <tmp>/faff that runs only the governance command passes, though the copy is removed before the run ends", () => {
  const r = runOne("version", { [GOV("version")]: throughCopy("version") }, GOV("version"), { ctx: { entrypoint: REAL.entrypoint } });
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/version.test.mjs)", detail: "" });
});

test("a declared test file runs from the checkout root with the hermetic preload: the sweep's FAFF_RUN_DIR does not reach it", () => {
  const r = withEnv("FAFF_RUN_DIR", "/operator/run", () =>
    runOne("gov-suite", { [GOV("gov-suite")]: likeTheSuite("gov-suite") }, GOV("gov-suite")));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-suite.test.mjs)", detail: "" });
});

test("the caller's NODE_OPTIONS does not reach the runner: --test-only cannot hide a failing test", () => {
  const body = `${header}test.only("runs gov-only", () => { ${faff("gov-only")} });\ntest("fails", () => { throw new Error("boom"); });\n`;
  const r = withEnv("NODE_OPTIONS", "--test-only", () => runOne("gov-only", { [GOV("gov-only")]: body }, GOV("gov-only")));
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-only.test.mjs exit 1)");
  assert.match(r.detail, /boom/);
});

test("a launcher marker in the sweep's own environment does not reach the file's process", () => {
  const r = withEnv("REGIONS_SELFTEST_PROBE_LAUNCHER", "outer", () =>
    runOne("gov-marker", { [GOV("gov-marker")]: runs("gov-marker") }, GOV("gov-marker")));
  assert.deepEqual(r, { failed: false, status: "PASS (test/governance/gov-marker.test.mjs)", detail: "" });
});

test("a checkout without the hermetic preload fails the member", () => {
  const r = runOne("gov-bare", { [GOV("gov-bare")]: runs("gov-bare") }, GOV("gov-bare"), { root: { hermetic: false } });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (hermetic preload test/hermetic-env.mjs not found)");
});

test("a checkout without the sweep probe fails the member", () => {
  const r = runOne("gov-blind", { [GOV("gov-blind")]: runs("gov-blind") }, GOV("gov-blind"), { root: { probe: false } });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (sweep probe test/helpers/regions-selftest-probe.cjs not found)");
});

test("a declared test file that outlives the time limit fails", () => {
  const r = runOne("gov-slow", { [GOV("gov-slow")]: hangs("gov-slow") }, GOV("gov-slow"), { ctx: { testFileTimeoutMs: 1500 } });
  assert.equal(r.failed, true);
  assert.equal(r.status, "FAIL (test/governance/gov-slow.test.mjs exit timeout/error)");
  assert.match(r.detail, /ETIMEDOUT/);
});

// The judgement over a finished run, for records a real run cannot produce on demand.
const passedRun = () => ({ status: 0, pid: 4242, stdout: "TAP version 13\nok 1 - runs gov-j\n1..1\n# tests 1\n# pass 1\n", stderr: "" });
const fileRecord = (abs, execArgv, modules = []) => ({ role: "file", id: "f", pid: 4243, ppid: 4242, argv: [process.execPath, abs], execArgv, modules });
const startRecord = (root, cmd) => ({ role: "child", id: "c", launcher: "f", pid: 4244, ppid: 4243, argv: [process.execPath, path.join(root, ENTRY), cmd] });
const exitRecord = (code) => ({ role: "child-exit", id: "c", pid: 4244, ppid: 4243, argv: [process.execPath], code });
const judge = (root, records, opts = {}) => regionsJudgeTestFile("gov-j", GOV("gov-j"), passedRun(), records, ctxFor(root, "gov-j", opts)).problems;
const preloaded = (root) => ["--import", pathToFileURL(path.join(root, HERMETIC)).href];

test("a run that left no record from the file's own process fails", () => {
  withRoot({ [GOV("gov-j")]: runs("gov-j"), "test/governance/other.test.mjs": runs("gov-j") }, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    const fromAnotherParent = { ...fileRecord(abs, preloaded(root)), ppid: 9999 };
    const forAnotherFile = fileRecord(path.join(root, "test/governance/other.test.mjs"), preloaded(root));
    for (const records of [[], [fromAnotherParent], [forAnotherFile]]) {
      assert.deepEqual(judge(root, [...records, startRecord(root, "gov-j"), exitRecord(0)]), ["test/governance/gov-j.test.mjs left no record from its own process"]);
    }
  });
});

test("a file process that ran without the hermetic preload fails, also when it imported another file", () => {
  withRoot({ [GOV("gov-j")]: runs("gov-j"), "test/other.mjs": "" }, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    const probe = ["--require", path.join(root, PROBE)];
    const another = ["--import", pathToFileURL(path.join(root, "test/other.mjs")).href];
    for (const execArgv of [probe, [...another, ...probe]]) {
      assert.deepEqual(judge(root, [fileRecord(abs, execArgv), startRecord(root, "gov-j"), exitRecord(0)]), ["test/governance/gov-j.test.mjs ran without the hermetic preload"]);
    }
    const hermetic = pathToFileURL(path.join(root, HERMETIC)).href;
    for (const execArgv of [[...preloaded(root), ...probe], [`--import=${hermetic}`, ...probe]]) {
      assert.deepEqual(judge(root, [fileRecord(abs, execArgv), startRecord(root, "gov-j"), exitRecord(0)]), []);
    }
  });
});

test("a module under bin/lib whose banner cannot be read fails, named, in the file's process or in one it started", () => {
  withRoot({ [GOV("gov-j")]: runs("gov-j") }, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    const gone = path.join(root, "copy", "plugin", "skills", "faff", "bin", "lib", "gone.js");
    const unread = ["test/governance/gov-j.test.mjs loaded modules whose banner cannot be read: gone.js"];
    assert.deepEqual(judge(root, [fileRecord(abs, preloaded(root), [gone]), startRecord(root, "gov-j"), exitRecord(0)]), unread);
    const helper = { role: "child", id: "h", launcher: "f", pid: 4300, ppid: 4243, argv: [process.execPath, path.join(root, "test/h.cjs")] };
    const helperLoads = { role: "child-loads", id: "h", pid: 4300, ppid: 4243, argv: [process.execPath], execArgv: [], modules: [gone] };
    assert.deepEqual(judge(root, [fileRecord(abs, preloaded(root)), startRecord(root, "gov-j"), exitRecord(0), helper, helperLoads]), unread);
  });
});

test("a module in any other bin/lib folder fails when its own banner or this checkout's module of the same name says factory", () => {
  const dash = String.fromCharCode(0x2014);
  const banner = (region, name) => `// === region:${region} ${dash} ${name} ${dash} a module in a copy ===\n`;
  const files = {
    [GOV("gov-j")]: runs("gov-j"),
    "copy/bin/lib/discovered-scope-priority.js": banner("governance", "discovered-scope-priority"),
    "copy/bin/lib/faff-version.js": banner("factory", "faff-version"),
    "copy/bin/lib/copy-only.js": banner("factory", "copy-only"),
  };
  withRoot(files, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    const judged = (name) => judge(root, [fileRecord(abs, preloaded(root), [path.join(root, "copy/bin/lib", name)]), startRecord(root, "gov-j"), exitRecord(0)]);
    for (const name of ["discovered-scope-priority.js", "faff-version.js", "copy-only.js"]) {
      assert.deepEqual(judged(name), [`test/governance/gov-j.test.mjs loaded factory modules in its own process: ${name}`], name);
    }
    assert.deepEqual(judged("argv.js"), [], "a removed copy of a shared-infra module");
  });
});

test("a start with no exit record, such as one killed by a signal, does not count", () => {
  withRoot({ [GOV("gov-j")]: runs("gov-j") }, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    assert.deepEqual(judge(root, [fileRecord(abs, preloaded(root)), startRecord(root, "gov-j")]), ["test/governance/gov-j.test.mjs started `bin/faff gov-j`, but no start exited 0"]);
    assert.deepEqual(judge(root, [fileRecord(abs, preloaded(root)), startRecord(root, "gov-j"), exitRecord(0)]), []);
  });
});

test("the file's side is followed to the end: a factory start through two helpers is the file's in any record order", () => {
  withRoot({ [GOV("gov-j")]: runs("gov-j") }, (root) => {
    const abs = path.join(root, GOV("gov-j"));
    const helper = (id, launcher) => ({ role: "child", id, launcher, pid: 4300, ppid: 4243, argv: [process.execPath, path.join(root, `test/${id}.cjs`)] });
    const factory = { role: "child", id: "s", launcher: "h2", pid: 4301, ppid: 4300, argv: [process.execPath, path.join(root, ENTRY), "fac-y"] };
    const records = [fileRecord(abs, preloaded(root)), startRecord(root, "gov-j"), exitRecord(0), helper("h2", "h1"), helper("h1", "f"), factory];
    assert.deepEqual(judge(root, records, FACTORY), ["test/governance/gov-j.test.mjs started factory commands itself: fac-y"]);
  });
});

// An outer `node --test` sets NODE_TEST_CONTEXT; a nested run that inherits it skips every file and exits 0.
test("a declared test file still runs when the sweep itself runs under node --test", () => {
  const r = withEnv("NODE_TEST_CONTEXT", "child-v8", () =>
    runOne("gov-nested", { [GOV("gov-nested")]: failing("gov-nested") }, GOV("gov-nested")));
  assert.equal(r.status, "FAIL (test/governance/gov-nested.test.mjs exit 1)");
});

test("the sweep reports one line per member and exits 1 when a governance member fails", () => {
  withRoot({ [GOV("gov-pass")]: runs("gov-pass") }, (root) => {
    const ctx = {
      ...ctxFor(root, "gov-pass"),
      regionMap: { "gov-pass": "governance", "gov-none": "governance", "fac-none": "factory" },
      argvMap: { "gov-pass": null, "gov-none": null, "fac-none": null },
      coverage: { "gov-pass": GOV("gov-pass") },
    };
    const COMMANDS = { "gov-pass": function cmdGovPassFixture() {}, "gov-none": function cmdGovNoneFixture() {}, "fac-none": function cmdFacNoneFixture() {} };
    const gov = capture(() => regionsSelftestRun("governance", COMMANDS, ctx));
    assert.equal(gov.code, 1, gov.out);
    assert.match(gov.out, /^gov-pass {2}governance {2}PASS \(test\/governance\/gov-pass\.test\.mjs\)$/m);
    assert.match(gov.out, /^gov-none {2}governance {2}FAIL \(governance member without a selftest or a declared test file\)$/m);
    assert.doesNotMatch(gov.out, /fac-none/);
    assert.match(gov.out, /RESULT: FAIL \(2 members, 1 failed\)/);
    const fac = capture(() => regionsSelftestRun("factory", COMMANDS, ctx));
    assert.equal(fac.code, 0, fac.out);
    assert.match(fac.out, /^fac-none {2}factory {5}no-selftest$/m);
  });
});

test("the sweep exits 2 before running anything when a REGION_MAP command has no REGION_SELFTEST_ARGV entry", () => {
  withRoot({ [GOV("gov-ran")]: failing("gov-ran") }, (root) => {
    const ctx = { ...ctxFor(root, "gov-ran", { coverage: GOV("gov-ran") }), regionMap: { "gov-ran": "governance", "gov-unlisted": "governance" } };
    const r = capture(() => regionsSelftestRun("governance", {}, ctx));
    assert.equal(r.code, 2);
    assert.match(r.err, /REGION_MAP command\(s\) missing from the REGION_SELFTEST_ARGV allowlist: gov-unlisted\n$/);
    assert.equal(r.out, "");
  });
});

test("the sweep exits 2 before running anything on a stale null: the null's handler mentions \"--selftest\"", () => {
  const handlers = 'function cmdGovStale(args) {\n  if (args.includes("--selftest")) return 1;\n  return 0;\n}\nfunction cmdGovFresh(args) {\n  return 0; // a bare --selftest in a comment does not count\n}\n';
  withRoot({ [GOV("gov-stale")]: failing("gov-stale"), "lib/handlers.js": handlers }, (root) => {
    const ctx = {
      ...ctxFor(root, "gov-stale", { coverage: GOV("gov-stale") }),
      regionMap: { "gov-stale": "governance", "gov-fresh": "governance" },
      argvMap: { "gov-stale": null, "gov-fresh": null },
      sources: [path.join(root, "lib/handlers.js")],
    };
    const COMMANDS = { "gov-stale": { name: "cmdGovStale" }, "gov-fresh": { name: "cmdGovFresh" } };
    const r = capture(() => regionsSelftestRun("governance", COMMANDS, ctx));
    assert.equal(r.code, 2);
    assert.match(r.err, /stale null\(s\) in REGION_SELFTEST_ARGV .*: gov-stale\n$/);
    assert.equal(r.out, "");
  });
});

test("the real sweep's stale-null scan reads the entrypoint and every top-level bin/lib module", () => {
  const modules = readdirSync(LIB).filter((f) => f.endsWith(".js")).sort().map((f) => path.join(LIB, f));
  assert.deepEqual(REAL.sources, [REAL.entrypoint, ...modules]);
});

test("every governance member in the registry has a selftest or declared test files that exist", () => {
  const unproved = Object.keys(REGION_MAP)
    .filter((cmd) => REGION_MAP[cmd] === "governance")
    .map((cmd) => [cmd, regionsMemberProof(cmd, REAL)])
    .filter(([, proof]) => proof.kind === "fail")
    .map(([cmd, proof]) => `${cmd}: ${proof.reason}`);
  assert.deepEqual(unproved, []);
});

test("the checkout holds the hermetic preload and the sweep probe a declared test file needs", () => {
  const proof = regionsMemberProof("gov-real", ctxFor(REAL.root, "gov-real", { coverage: GOV("gov-real") }));
  assert.deepEqual(proof, { kind: "fail", reason: "declared test file test/governance/gov-real.test.mjs not found" });
});
