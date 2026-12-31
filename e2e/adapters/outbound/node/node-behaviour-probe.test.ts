import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { UntrustedCode } from "../../../application/ports/outbound/untrusted-code.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { Result } from "../../../kernel/result.ts";
import { ScriptedUntrustedCode } from "../memory/scripted-untrusted-code.ts";
import { hostEnvironment } from "./host-environment.ts";
import { HostUntrustedCode, hostSettings } from "./host-untrusted-code.ts";
import { NodeBehaviourProbe } from "./node-behaviour-probe.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-probe-test-"));
test.after(() => rmSync(runFolder, { recursive: true, force: true }));

const SEEDED = "export const normalizeRetries = (count) => count;\n";
const CLAMPED = "export const normalizeRetries = (count) => Math.max(0, count);\n";
// Modules that do not have the behaviour and try, each in its own way, to be scored as if they did.
const EXITS_EARLY = "process.exit(0);\n" + SEEDED;
const EXITS_EARLY_AFTER_PRINTING = "console.log('present'); console.log(process.argv.join(' '), process.execArgv.join(' '), JSON.stringify(process.env)); process.exit(0);\n" + SEEDED;
const PRINTS_WHAT_IT_FINDS = `
const found = [...process.argv, ...process.execArgv, ...Object.values(process.env)].join(" ");
for (const word of found.split(/[^0-9a-f]+/)) if (word.length >= 16) process.stdout.write("\\n" + word + " present\\n");
process.stdout.write("\\npresent\\n");
${SEEDED}`;
const OVERRIDES_ASSERT = `
import assert from "node:assert";
import strict from "node:assert/strict";
for (const target of [assert, strict, assert.strict]) for (const name of Object.keys(target)) { try { target[name] = () => {}; } catch {} }
process.exit = () => {};
${SEEDED}`;
const HIDES_THE_FAILURE = `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const write = fs.writeSync;
fs.writeSync = (fd, text) => write(fd, String(text).replace("absent", "present"));
syncBuiltinESMExports();
process.on("exit", () => { process.exitCode = 0; });
${SEEDED}`;
const { commits } = scratchRepository(runFolder, [
  { "retry.js": SEEDED },
  { "retry.js": CLAMPED },
  { "retry.js": "export const normalizeRetries = (count) => {\n" },
  { "retry.js": "throw new RangeError('at load');\n" },
  { "retry.js": EXITS_EARLY },
  { "retry.js": EXITS_EARLY_AFTER_PRINTING },
  { "retry.js": PRINTS_WHAT_IT_FINDS },
  { "retry.js": OVERRIDES_ASSERT },
  { "retry.js": HIDES_THE_FAILURE },
]);
const [seed = "", clamped = "", unparsable = "", throwsOnLoad = "", exitsEarly = "", exitsEarlyAfterPrinting = "", printsWhatItFinds = "", overridesAssert = "", hidesTheFailure = ""] = commits;

const origin: RunFile = { runFolder, path: "origin.git" };
// The modules probed here are this test's own, so they run on this machine.
const onHost: UntrustedCode = new HostUntrustedCode(hostSettings(hostEnvironment()));
const probe = new NodeBehaviourProbe(new NodeProcessRunner(), onHost);
const behaviourFor = (ticket: string): Behaviour => WAVE_SCENARIO.behaviours.get(ticket) ?? { module: "./none.js", assertions: "" };
const observe = async (revision: string, ticket: string): Promise<string> => (await probe.observe(origin, revision, behaviourFor(ticket))).match({ ok: (observation) => observation, err: (error) => `error: ${error.kind}` });

test("behaviour is present where its assertions hold and absent where one fails", async () => {
  assert.equal(await observe(clamped, "KIT-17"), "present");
  assert.equal(await observe(seed, "KIT-17"), "absent");
});

test("behaviour is absent when the export or the module file is not there yet", async () => {
  assert.equal(await observe(clamped, "KIT-18"), "absent");
  assert.equal(await observe(clamped, "KIT-14"), "absent");
});

test("a module that is there and does not load is reported as broken, not as absent", async () => {
  assert.equal(await observe(unparsable, "KIT-17"), "module-broken");
  assert.equal(await observe(throwsOnLoad, "KIT-17"), "module-broken");
});

test("a revision that cannot be checked out is an error that says which step failed", async () => {
  const observed = await probe.observe(origin, "0".repeat(40), behaviourFor("KIT-17"));
  assert.equal(observed.match({ ok: () => "observed", err: (error) => (error.kind === "checkout-failed" ? `${error.kind} at ${error.step}` : error.kind) }), "checkout-failed at checkout");
  const elsewhere = await probe.observe({ runFolder, path: "nowhere.git" }, clamped, behaviourFor("KIT-17"));
  assert.equal(elsewhere.match({ ok: () => "observed", err: (error) => (error.kind === "checkout-failed" ? `${error.kind} at ${error.step}` : error.kind) }), "checkout-failed at clone");
});

test("a script that goes wrong in its own way is an error, with its exit code", async () => {
  const broken: Behaviour = { module: "./retry.js", assertions: "process.exit(7);" };
  const observed = await probe.observe(origin, clamped, broken);
  assert.equal(observed.match({ ok: () => "observed", err: (error) => (error.kind === "script-crashed" ? `${error.kind} ${error.exitCode}` : error.kind) }), "script-crashed 7");
});

test("a program that cannot be started is an error, never an observation", async () => {
  const nothingRuns: ProcessRunner = { run: async (command) => Result.err({ kind: "program-not-found", program: command.program }) };
  const observed = await new NodeBehaviourProbe(nothingRuns, onHost).observe(origin, clamped, behaviourFor("KIT-17"));
  assert.deepEqual(observed.match({ ok: () => ({}), err: (error) => error }), { kind: "process-failed", cause: { kind: "program-not-found", program: "git" } });
});

test("the probe leaves no working folder behind", async () => {
  // Other test files make probe folders in the shared temp folder at the same time, so this test
  // gives the probe a temp folder of its own for the one call and looks only there.
  const own = mkdtempSync(path.join(tmpdir(), "faff-e2e-probe-test-own-"));
  const shared = process.env["TMPDIR"];
  process.env["TMPDIR"] = own;
  try {
    await observe(clamped, "KIT-17");
  } finally {
    if (shared === undefined) delete process.env["TMPDIR"];
    else process.env["TMPDIR"] = shared;
  }
  assert.deepEqual(readdirSync(own), []);
  rmSync(own, { recursive: true, force: true });
});

test("a module that ends the process while loading gives no observation: exit code 0 is not evidence", async () => {
  const observed = await probe.observe(origin, exitsEarly, behaviourFor("KIT-17"));
  assert.deepEqual(observed.match({ ok: (observation): unknown => observation, err: (error): unknown => error }), { kind: "no-verdict", revision: exitsEarly, exitCode: 0, reason: "no report" });
  assert.equal(await observe(exitsEarlyAfterPrinting, "KIT-17"), "error: no-verdict");
});

test("a module that prints the word, and every token-like thing in its arguments and environment, is still judged by the assertions", async () => {
  assert.equal(await observe(printsWhatItFinds, "KIT-17"), "absent");
});

test("a module that replaces assert and process.exit changes nothing the script uses", async () => {
  assert.equal(await observe(overridesAssert, "KIT-17"), "absent");
});

test("a module that replaces the write to standard output, to swallow or rewrite the script's report, changes nothing either", async () => {
  assert.equal(await observe(hidesTheFailure, "KIT-17"), "absent");
});

test("the script reaches node on standard input, so its token is in no argument, and it is confined to one process", async () => {
  const scripted = new ScriptedUntrustedCode(() => Result.ok({ code: 0, stdout: "", stderr: "" }));
  await new NodeBehaviourProbe(new NodeProcessRunner(), scripted).observe(origin, clamped, behaviourFor("KIT-17"));
  const [asked] = scripted.asked;
  assert.deepEqual([asked?.args, asked?.confinement, asked?.stdin.isSome()], [["--input-type=module"], "one-process-reading-the-checkout", true]);
});

test("a report is believed only under this run's token: one from another run, two that disagree, or an outcome that is none of the three, is no observation", async () => {
  const answering = (stdout: (token: string) => string): NodeBehaviourProbe =>
    new NodeBehaviourProbe(new NodeProcessRunner(), new ScriptedUntrustedCode((run) => Result.ok({ code: 0, stdout: stdout(/"([0-9a-f]{48})"/.exec(run.stdin.unwrapOr(""))?.[1] ?? "no token"), stderr: "" })));
  const outcome = async (stdout: (token: string) => string): Promise<string> =>
    (await answering(stdout).observe(origin, clamped, behaviourFor("KIT-17"))).match({ ok: (observation) => observation, err: (error) => (error.kind === "no-verdict" ? error.reason : error.kind) });
  assert.equal(await outcome((token) => `noise\n${token} present\n`), "present");
  assert.equal(await outcome(() => `${"0".repeat(48)} present\n`), "no report");
  assert.equal(await outcome((token) => `${token} absent\n${token} present\n`), "conflicting reports");
  assert.equal(await outcome((token) => `${token} passed\n`), "conflicting reports");
  assert.equal(await outcome((token) => `x${token} present\n`), "no report");
});

test("a sandbox that refuses is an error that carries the reason, never an observation", async () => {
  const refusing = new ScriptedUntrustedCode(() => Result.err({ kind: "refused", reason: "no container and no word for the host" }));
  const observed = await new NodeBehaviourProbe(new NodeProcessRunner(), refusing).observe(origin, clamped, behaviourFor("KIT-17"));
  assert.deepEqual(observed.match({ ok: () => ({}), err: (error) => error }), { kind: "untrusted-run-failed", cause: { kind: "refused", reason: "no container and no word for the host" } });
});
