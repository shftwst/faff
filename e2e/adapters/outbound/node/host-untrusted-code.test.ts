// The hardened host adapter against real child processes: what the code is given, and what it is refused.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { hostEnvironment } from "./host-environment.ts";
import { HostUntrustedCode, hostSettings, permissionArguments, permissionFlag } from "./host-untrusted-code.ts";
import { untrustedEnvironment } from "./untrusted-environment.ts";

const checkout = realpathSync(mkdtempSync(path.join(tmpdir(), "faff-e2e-host-")));
test.after(() => rmSync(checkout, { recursive: true, force: true }));
writeFileSync(path.join(checkout, "inside.txt"), "inside");
const outside = path.join(realpathSync(tmpdir()), `faff-e2e-host-outside-${process.pid}.txt`);
writeFileSync(outside, "outside");
test.after(() => rmSync(outside, { force: true }));

/** An operator's environment with every kind of thing that must not be passed on. */
const OPERATOR = new Map([
  ...hostEnvironment(),
  ["GH_TOKEN", "secret"],
  ["GITHUB_TOKEN", "secret"],
  ["GITHUB_PERSONAL_ACCESS_TOKEN", "secret"],
  ["CLAUDE_CODE_OAUTH_TOKEN", "secret"],
  ["ANTHROPIC_API_KEY", "secret"],
  ["OPENROUTER_API_KEY", "secret"],
  ["AWS_SECRET_ACCESS_KEY", "secret"],
  ["AWS_SESSION_TOKEN", "secret"],
  ["SSH_AUTH_SOCK", "/run/agent.sock"],
  ["SSH_AGENT_PID", "1"],
  ["LOCAL_API_KEY", "secret"],
  ["NODE_OPTIONS", "--require=/operator/hook.js"],
  ["HOME", "/home/operator"],
  ["LANG", "en_CA.UTF-8"],
]);
const host = new HostUntrustedCode(hostSettings(OPERATOR));

const run = (script: string, more: Partial<UntrustedNodeRun> = {}): UntrustedNodeRun => ({ args: ["--input-type=module"], checkout, stdin: Maybe.some(script), timeoutMs: 10_000, confinement: "may-start-processes", ...more });
const printed = async (untrusted: UntrustedNodeRun): Promise<string> => (await host.runNode(untrusted)).match({ ok: (exit) => exit.stdout + exit.stderr, err: (error) => `error: ${JSON.stringify(error)}` });

test("the environment is built from nothing: no credential, no agent socket, no option for node, and none of the operator's PATH", () => {
  const environment = untrustedEnvironment(OPERATOR, "/fresh/home", "/opt/node/bin/node");
  assert.deepEqual(environment, { LANG: "en_CA.UTF-8", PATH: "/opt/node/bin:/usr/bin:/bin", HOME: "/fresh/home", TMPDIR: "/fresh/home" });
});

test("the code sees that environment and nothing else, HOME is a fresh empty folder, and the folder is gone afterwards", async () => {
  const out = await printed(run("import fs from 'node:fs'; console.log(JSON.stringify({ names: Object.keys(process.env).sort(), home: process.env.HOME, inHome: fs.readdirSync(process.env.HOME), cwd: process.cwd() }))"));
  const seen = JSON.parse(out);
  assert.deepEqual(seen.names.filter((name: string) => /^(GH_|GITHUB_|CLAUDE|ANTHROPIC_|OPENROUTER_|AWS_|SSH_|LOCAL_|NODE_OPTIONS)/.test(name)), []);
  assert.deepEqual(seen.names, ["HOME", "LANG", "PATH", "TMPDIR"]);
  assert.deepEqual([seen.inHome, seen.cwd, seen.home.startsWith("/home/operator")], [[], checkout, false]);
  assert.equal(existsSync(seen.home), false);
});

test("a run past its time limit comes back as timed-out with what it had printed", async () => {
  const ended = await host.runNode(run("console.log('started'); setInterval(() => {}, 1000)", { timeoutMs: 500 }));
  assert.deepEqual(ended.match({ ok: () => ({}), err: (error) => (error.kind === "process-failed" && error.cause.kind === "timed-out" ? [error.cause.afterMs, error.cause.stdout] : error) }), [500, "started\n"]);
});

test("a run that floods its output is stopped with a typed error", async () => {
  const flooding = new HostUntrustedCode({ ...hostSettings(OPERATOR), outputLimitBytes: 50_000 });
  const ended = await flooding.runNode(run("setInterval(() => process.stdout.write('x'.repeat(65536)), 1)"));
  assert.deepEqual(ended.match({ ok: () => [], err: (error) => (error.kind === "process-failed" && error.cause.kind === "output-too-large" ? [error.cause.stream, error.cause.limitBytes] : [error.kind]) }), ["stdout", 50_000]);
});

test("a checkout that is not there is an error of the sandbox: nothing is run and no folder is left", async () => {
  // A temp folder of this call's own: other test files make homes in the shared one at the same time.
  const own = mkdtempSync(path.join(tmpdir(), "faff-e2e-own-tmp-"));
  const shared = process.env["TMPDIR"];
  process.env["TMPDIR"] = own;
  const ended = await host.runNode(run("console.log('ran')", { checkout: path.join(checkout, "missing") }));
  if (shared === undefined) delete process.env["TMPDIR"];
  else process.env["TMPDIR"] = shared;
  assert.equal(ended.match({ ok: () => "ran", err: (error) => error.kind }), "sandbox-failed");
  assert.deepEqual(readdirSync(own), []);
});

test("this Node has a permission model, and the flag that switches it on is the one it lists", () => {
  assert.equal(permissionFlag(process.allowedNodeEnvironmentFlags).unwrapOr("none"), "--permission");
  assert.equal(permissionFlag(new Set(["--experimental-permission"])).unwrapOr("none"), "--experimental-permission");
  assert.equal(permissionFlag(new Set()).isNothing(), true);
  assert.deepEqual(permissionArguments("--permission", "/checkout"), ["--permission", "--allow-fs-read=/checkout"]);
});

const ATTEMPTS = `
import fs from "node:fs";
const attempt = (name, act) => { try { act(); console.log(name + ": allowed"); } catch (error) { console.log(name + ": " + error.code); } };
attempt("read inside", () => fs.readFileSync("./inside.txt"));
attempt("read outside", () => fs.readFileSync(${JSON.stringify(outside)}));
attempt("read home", () => fs.readdirSync(process.env.HOME));
attempt("write inside", () => fs.writeFileSync("./written.txt", "x"));
attempt("start a program", () => process.getBuiltinModule("node:child_process").spawnSync("true"));
attempt("start a worker", () => new (process.getBuiltinModule("node:worker_threads").Worker)("0", { eval: true }));
attempt("open the inspector", () => new (process.getBuiltinModule("node:inspector").Session)().connect());
console.log("network covered: " + process.permission.has("net"));
`;

test("confined to one process reading the checkout, node refuses a read outside it, any write, a child process, a worker and the inspector", async () => {
  const out = await printed(run(ATTEMPTS, { confinement: "one-process-reading-the-checkout" }));
  assert.deepEqual(out.trim().split("\n"), [
    "read inside: allowed",
    "read outside: ERR_ACCESS_DENIED",
    "read home: ERR_ACCESS_DENIED",
    "write inside: ERR_ACCESS_DENIED",
    "start a program: ERR_ACCESS_DENIED",
    "start a worker: ERR_ACCESS_DENIED",
    "open the inspector: ERR_ACCESS_DENIED",
    // The permission model of this Node has no say over the network.
    "network covered: false",
  ]);
  assert.equal(existsSync(path.join(checkout, "written.txt")), false);
});

test("a test run is not confined that way, so on the host it keeps the user's reach: this is hardening, not isolation", async () => {
  const out = await printed(run(`import fs from "node:fs"; console.log(fs.readFileSync(${JSON.stringify(outside)}, "utf8"), process.permission === undefined)`));
  assert.equal(out.trim(), "outside true");
});
