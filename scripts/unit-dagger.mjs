#!/usr/bin/env node
// Contributor-only UNIT runner, discovered by faff gates. No arguments means full validation.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { selected, totals } from "../.dagger/modules/ci/src/feedback.mjs";
import gates from "../plugin/skills/faff/bin/lib/gates.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const runner = "./scripts/unit-dagger.mjs";
const suite = "node --import ./test/hermetic-env.mjs --test";

function engineChoice() {
  if (process.env.DAGGER_ENGINE !== undefined) return process.env.DAGGER_ENGINE;
  const r = spawnSync("git", ["config", "--local", "--no-includes", "--get", "dagger.engine"], { encoding: "utf8" });
  if (r.status === 1) return "";
  if (r.status !== 0) throw new Error("Cannot read the local Dagger engine selection");
  return r.stdout.trim();
}

// Dagger caches transfers by input path. Reserve an empty, private directory
// atomically so concurrent agents never share source or delete each other's files.
function reserve() {
  for (let slot = 0; slot < 16; slot++) {
    const dir = join(tmpdir(), "faff-unit-" + process.getuid() + "-" + slot);
    try {
      mkdirSync(dir, { mode: 0o700 });
      return dir;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw new Error("No free input directory. Check for interrupted runs.");
}

// Keep the CLI's stable client ID between calls. A new HOME resends the
// whole worktree. The remote client needs no personal registry credentials.
function clientHome() {
  const dir = join(homedir(), ".cache", "faff-dagger");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o077)) {
    throw new Error("Expected a private Dagger client directory");
  }
  return dir;
}

const omit = /(^|\/)(\.git|node_modules|\.env[^/]*|\.npmrc|\.netrc|\.ssh|\.aws|\.gnupg|\.docker|\.kube|id_(rsa|ed25519)[^/]*|credentials[^/]*|[^/]*\.(pem|key|local\.yaml)|coverage|dist)(\/|$)/i;
function snapshot(destination) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (git("ls-files", "-u")) throw new Error("Resolve merge conflicts before validation");
  if (git("ls-files", "--others", "--exclude-standard", "--", ".dagger", "dagger.lock", "dagger.toml")) {
    throw new Error("Review and stage new Dagger module inputs before connecting");
  }
  const hash = createHash("sha256").update(git("rev-parse", "HEAD"));
  const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
  const directories = new Set();
  for (const name of new Set(files.sort())) {
    if (!name || omit.test(name)) continue;
    const folder = dirname(name);
    let fd, data, mode;
    try {
      if (!directories.has(folder)) {
        if (realpathSync.native(folder) !== resolve(folder)) throw new Error("Unsafe input " + name);
        if (destination) mkdirSync(join(destination, folder), { recursive: true });
        directories.add(folder);
      }
      fd = openSync(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error("Unsafe input " + name);
      mode = stat.mode & 0o111 ? 0o755 : 0o644;
      data = readFileSync(fd);
    } catch (e) {
      if (e.code === "ENOENT") continue; // unstaged deletion
      if (e.code === "ELOOP") throw new Error("Unsafe input " + name);
      throw e;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    const digest = createHash("sha256").update(data).digest();
    hash.update(JSON.stringify([name, mode])).update(digest);
    if (destination) {
      const path = join(destination, name);
      writeFileSync(path, data, { flag: "wx", mode });
      // Dagger 1.0 compares size and mtime. A same-size edit with its old
      // timestamp must still upload, and unchanged bytes can keep their stamp.
      const stamp = 946684800 + digest.readUIntBE(0, 6) / 1e6;
      utimesSync(path, stamp, stamp);
    }
  }
  return hash.digest("hex");
}

function summary(output, files) {
  if (!output.startsWith("TypeScript passed\nRebuilt outputs match the input tree\n")) {
    throw new Error("Missing compiler or emit result");
  }
  if (!files.length) {
    const parts = output.split(/^Node (20|24)$/m);
    if (parts.length !== 5 || parts[1] !== "20" || parts[3] !== "24") throw new Error("Missing Node suite");
    return [1, 3].map(i => {
      const label = "Node " + parts[i];
      const counts = totals(parts[i + 1], label);
      if (!counts.pass) throw new Error("No passing tests on " + label);
      return label + ": " + counts.pass + " passed, " + counts.skipped + " skipped, " + counts.todo + " todo";
    }).join("\n");
  }
  const lines = output.trimEnd().split("\n").slice(2);
  if (lines.shift() !== "Focused tests only" || lines.length !== files.length * 3) {
    throw new Error("Incomplete focused feedback");
  }
  for (const file of files) {
    if (lines.shift() !== file) throw new Error("Missing result for " + file);
    let passed = 0;
    for (const node of ["20", "24"]) {
      const m = /^  Node (20|24): (\d+) passed, \d+ skipped, \d+ todo$/.exec(lines.shift());
      if (!m || m[1] !== node) throw new Error("Missing Node " + node + " totals");
      passed += Number(m[2]);
    }
    if (!passed) throw new Error("No passing tests for " + file);
  }
  return output.trimEnd();
}

async function runDagger(engine, files, fresh) {
  const dir = reserve();
  let before, output;
  try {
    const cwd = join(dir, "source");
    const mask = process.umask(0o022);
    try { before = snapshot(cwd); } finally { process.umask(mask); }
    const env = { PATH: process.env.PATH, DO_NOT_TRACK: "1", DAGGER_NO_UPDATE_CHECK: "1", DAGGER_NO_NAG: "1", NO_COLOR: "1" };
    if (engine.startsWith("unix://")) {
      env.HOME = clientHome();
    } else {
      env.HOME = process.env.HOME;
      if (process.env.DOCKER_HOST) env.DOCKER_HOST = process.env.DOCKER_HOST;
    }
    execFileSync("git", ["-c", "init.templateDir=", "init", "-q", "-b", "main"], { cwd, env });
    const args = ["--engine=" + engine, "call", "ci"];
    if (files.length) args.push("feedback", "--paths=" + files.join(","));
    else args.push("check");
    if (fresh) args.push("--fresh=" + randomUUID());
    const result = spawnSync("dagger", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status || 1;
    output = summary(result.stdout, files);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!files.length) {
    const code = await runHost(true);
    if (code) return code;
  }
  if (before !== snapshot()) throw new Error("STALE. Worktree or HEAD changed. Repeat validation.");
  // Keep both suite totals in the gate's bounded detail after any host output.
  console.log("Dagger", files.length ? "feedback" : "check", fresh ? "(fresh)" : "(cache allowed)");
  console.log(output);
  return 0;
}

async function runHost(suiteAlreadyRan) {
  // A runner displaces every workflow UNIT command. Recover the original set
  // without this runner, replacing only the pathless suite when Dagger ran.
  const cfg = gates.readGatesConfig(root);
  const { rungs } = gates.selectRunnableRungs(root, { ...cfg, exclude: [...cfg.exclude, runner] });
  const units = rungs.filter(r => r.kind === "UNIT");
  if (!units.some(r => r.command === suite) || units.some(r => r.command === runner)) {
    throw new Error("Cannot resolve the conventional faff test suite");
  }
  for (const rung of units) {
    if (suiteAlreadyRan && rung.command === suite) continue;
    console.log("Host:", rung.command);
    const result = await gates.runRung(rung, root);
    console.log(result.detail);
    if (result.status !== "pass") return result.status === "errored" ? 127 : 1;
  }
  return 0;
}

function main() {
  process.chdir(root);
  const args = process.argv.slice(2);
  const paths = args.filter(p => p !== "--fresh");
  const files = paths.length ? selected(paths) : [];
  const engine = engineChoice();
  if (engine) return runDagger(engine, files, args.includes("--fresh"));
  if (!files.length) return runHost(false);
  return spawnSync(process.execPath, ["--import", "./test/hermetic-env.mjs", "--test", ...files], { stdio: "inherit" }).status ?? 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === "ENOENT" ? 127 : 1;
}
