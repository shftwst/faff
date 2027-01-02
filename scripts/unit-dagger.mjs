#!/usr/bin/env node
// Contributor-only UNIT runner, discovered by faff gates. No arguments means full validation.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { deathSummary, lastWholeChars, selected, totals } from "../.dagger/modules/ci/src/feedback.mjs";
import { baseline, changedFiles, plan } from "./affected-tests.mjs";
import gates from "../plugin/skills/faff/bin/lib/gates.js";
import progress from "../plugin/skills/faff/bin/lib/gates-progress.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const runner = "./scripts/unit-dagger.mjs";
const suite = "node --import ./test/hermetic-env.mjs --test";
const failureLog = ".faff/gates/unit-failure.log";
const logLimit = 16 * 1024 * 1024;
const diedLimit = 3;
const diedWidth = 120;
const unselected = "No Dagger engine is selected. A full run uses the host suite as one unit, which is slower and can pass a gate's call budget. " +
  "The operator selects an engine: see CONTRIBUTING.md, Optional Linux checks.";

function localSetting(key) {
  const r = spawnSync("git", ["config", "--local", "--no-includes", "--get", key], { encoding: "utf8" });
  if (r.status === 1) return undefined;
  if (r.status !== 0) throw new Error("Cannot read the local Dagger engine selection");
  return r.stdout.trim();
}

function engineChoice() {
  if (process.env.DAGGER_ENGINE !== undefined) return { engine: process.env.DAGGER_ENGINE, source: "environment" };
  const branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
  if (branch) {
    const engine = localSetting("branch." + branch + ".daggerEngine");
    if (engine !== undefined) return { engine, source: "branch" };
  }
  const engine = localSetting("dagger.engine");
  return engine === undefined ? { engine: "", source: "default" } : { engine, source: "clone" };
}

function target(engine) {
  if (!engine) return "host Node";
  if (engine === "image://") return "Dagger local image";
  if (engine.startsWith("unix://")) return "Dagger Unix socket";
  return "Dagger endpoint";
}

function describeFullCheck(engine) {
  console.log("Full UNIT runs linux/amd64 checks on Node 20 and 24 alongside Docker integration tests on the host.");
  if (engine === "image://") {
    console.log("image:// uses the configured container runtime. An ARM64 engine may emulate AMD64 and exceed the gate budget.");
  }
  console.log("The gate can only resume between units. See CONTRIBUTING.md for file-by-file resume.");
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
function snapshot(destination, changes) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (!changes && git("ls-files", "-u")) throw new Error("Resolve merge conflicts before validation");
  if (!changes && git("ls-files", "--others", "--exclude-standard", "--", ".dagger", "dagger.lock", "dagger.toml")) {
    throw new Error("Review and stage new Dagger module inputs before connecting");
  }
  const hash = createHash("sha256").update(git("rev-parse", "HEAD"));
  if (changes) hash.update(JSON.stringify([...changes]));
  const files = changes ? [...changes.keys()] : git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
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

// Keeps the Dagger CLI's stderr for the failure log, and forwards every chunk as it arrives.
function collectStderr(stream) {
  let chunks = [], size = 0;
  stream.on("data", chunk => {
    process.stderr.write(chunk);
    chunks.push(chunk);
    size += chunk.length;
    // Far more than the log keeps, so dropping old chunks never splits text that would be kept.
    while (size > 4 * logLimit) size -= chunks.shift().length;
  });
  return () => Buffer.concat(chunks).toString("utf8");
}

// The leading newline stops redactDetail from dropping the first word of a long text.
// From 500 characters redactDetail removes that newline itself, so strip it only below that.
const redactTailChars = 500;
function redact(text) {
  const padded = "\n" + text;
  const redacted = progress.redactDetail(padded, progress.knownSecrets(root));
  return padded.length >= redactTailChars ? redacted : redacted.replace(/^\n/, "");
}

function writeFailureLog(text) {
  progress.checkProgressDir(root, { create: true });
  progress.ensureProgressIgnored(root);
  const tempName = failureLog + ".tmp-" + process.pid + "-" + randomUUID();
  for (const name of [failureLog, tempName]) {
    const ignored = spawnSync("git", ["check-ignore", "-q", "--", name], { cwd: root });
    if (ignored.status !== 0) throw new Error(name + " is not ignored by git");
  }
  const body = lastWholeChars(text, logLimit);
  const temp = join(root, tempName);
  try {
    writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
    renameSync(temp, join(root, failureLog));
  } finally {
    rmSync(temp, { force: true });
  }
}

// A failed full check keeps the engine's error output, then names each test file that died.
function recordFailure(stderr) {
  let text;
  try {
    text = redact(stderr);
  } catch (e) {
    console.error("UNIT failure output was not kept: " + e.message);
    return;
  }
  const died = deathSummary(text).map(line => line.slice(0, diedWidth));
  for (const line of died.slice(0, diedLimit)) console.log(line);
  if (died.length > diedLimit) console.log("UNIT died: and " + (died.length - diedLimit) + " more");
  try {
    writeFailureLog(text);
    console.log("UNIT failure output: " + failureLog);
  } catch (e) {
    console.error("UNIT failure output was not kept: " + e.message);
  }
}

async function runDagger(engine, files, fresh) {
  const dir = reserve();
  // Let the CLI close before releasing the input path for another invocation.
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  let before, output, child, interrupted;
  function cancel(signal) {
    interrupted ??= signal;
    if (child?.exitCode === null && child.signalCode === null) child.kill(signal);
  }
  for (const signal of signals) process.on(signal, cancel);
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
    // A terminal keeps Dagger's own progress display. Otherwise keep the output for a failure log.
    const keep = !files.length && !process.stderr.isTTY;
    child = spawn("dagger", args, { cwd, env, stdio: ["ignore", "pipe", keep ? "pipe" : "inherit"] });
    const stderr = keep ? collectStderr(child.stderr) : null;
    await once(child, "spawn");
    // Start the independent integration tests only after snapshotting. Wait for
    // both processes before removing the input tree, even if one check fails.
    const [exit, stdout, host] = await Promise.allSettled([
      once(child, "close"), text(child.stdout), files.length ? 0 : runHost(true),
    ]);
    if (exit.status === "rejected") throw exit.reason;
    const [code] = exit.value;
    if (code !== 0) {
      if (stderr && !interrupted) recordFailure(stderr());
      return code ?? 1;
    }
    if (stdout.status === "rejected") throw stdout.reason;
    output = summary(stdout.value, files);
    if (host.status === "rejected") throw host.reason;
    if (host.value) return host.value;
  } finally {
    for (const signal of signals) process.off(signal, cancel);
    rmSync(dir, { recursive: true, force: true });
    if (interrupted) process.kill(process.pid, interrupted);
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
  const { engine, source } = engineChoice();
  if (args.includes("--affected")) return runAffected(args, engine, source);
  if (engine && args.every(arg => arg === "--status" || arg === "--fresh")) describeFullCheck(engine);
  console.log("UNIT: " + target(engine) + " (" + source + ")");
  const status = args.length === 1 && args[0] === "--status";
  const paths = args.filter(p => p !== "--fresh");
  // Nobody chose host Node here, so say what a full run costs and where the choice is made.
  if (source === "default" && (status || !paths.length)) console.log(unselected);
  if (status) return 0;
  const files = paths.length ? selected(paths) : [];
  return runTests(engine, files, args.includes("--fresh"));
}

function runTests(engine, files, fresh) {
  if (engine) return runDagger(engine, files, fresh);
  if (!files.length) return runHost(false);
  return hostFiles(files, process.env);
}

async function runAffected(args, engine, source) {
  const baseArgs = args.filter(p => p.startsWith("--base="));
  if (baseArgs.length > 1 || args.some(p => !["--affected", "--quick", "--fresh", "--list", ...baseArgs].includes(p))) {
    throw new Error("Use --affected [--base=<ref>] [--quick] [--list] [--fresh] without test paths");
  }
  const commit = baseline(baseArgs[0]?.slice(7) ?? "origin/main");
  const changes = changedFiles(commit);
  // A second edit can change the dependencies without changing the paths.
  const before = args.includes("--list") ? null : snapshot(null, changes);
  const result = plan(changes, { quick: args.includes("--quick"), fresh: args.includes("--fresh") });
  console.log("Affected feedback from", commit, "(" + changes.size + " changed files)", "using", target(engine), "(" + source + ")");
  if (engine && result.mode === "full") describeFullCheck(engine);
  if (result.mode === "focused") {
    if (result.deferred) console.log("Quick feedback. Deferred", result.deferred, "broader test files. Omit --quick to include them.");
    console.log("Focused tests only:\n" + result.files.join("\n"));
    if (args.includes("--list")) {
      for (const chain of result.reasons) console.log("  " + chain.join(" -> "));
    }
  } else console.log(result.mode + ": " + result.reason);
  if (args.includes("--list")) return 0;
  if (result.mode === "none") return 1;
  const status = !engine && result.mode === "focused"
    ? runAffectedHost(result.files)
    : await runTests(engine, result.files ?? [], args.includes("--fresh"));
  if (!status && before !== snapshot(null, changedFiles(commit))) {
    throw new Error("STALE. Edits changed during validation. Repeat --affected.");
  }
  return status;
}

function hostFiles(files, env) {
  return spawnSync(process.execPath, ["--import", "./test/hermetic-env.mjs", "--test", ...files], { env, stdio: "inherit" }).status ?? 1;
}

// Fixtures create Git tags and worktrees. Keep personal signing rules and ~/.faff out of them.
function runAffectedHost(files) {
  // Transcript paths derived from a fixture root must match its child's cwd.
  const temp = realpathSync.native(tmpdir());
  const home = mkdtempSync(join(temp, "faff-affected-"));
  try {
    return hostFiles(files, {
      HOME: home, PATH: process.env.PATH, TMPDIR: temp, TZ: "UTC",
      GIT_TERMINAL_PROMPT: "0", FAFF_REQUIRE_DOCKER: process.env.FAFF_REQUIRE_DOCKER,
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === "ENOENT" ? 127 : 1;
}
