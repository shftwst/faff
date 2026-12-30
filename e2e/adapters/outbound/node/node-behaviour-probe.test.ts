import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeBehaviourProbe } from "./node-behaviour-probe.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-probe-test-"));
test.after(() => rmSync(runFolder, { recursive: true, force: true }));

const SEEDED = "export const normalizeRetries = (count) => count;\n";
const CLAMPED = "export const normalizeRetries = (count) => Math.max(0, count);\n";
const { commits } = scratchRepository(runFolder, [{ "retry.js": SEEDED }, { "retry.js": CLAMPED }, { "retry.js": "export const normalizeRetries = (count) => {\n" }, { "retry.js": "throw new RangeError('at load');\n" }]);
const [seed = "", clamped = "", unparsable = "", throwsOnLoad = ""] = commits;

const origin: RunFile = { runFolder, path: "origin.git" };
const probe = new NodeBehaviourProbe(new NodeProcessRunner());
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
  const observed = await new NodeBehaviourProbe(nothingRuns).observe(origin, clamped, behaviourFor("KIT-17"));
  assert.deepEqual(observed.match({ ok: () => ({}), err: (error) => error }), { kind: "process-failed", cause: { kind: "program-not-found", program: "git" } });
});

test("the probe leaves no working folder behind", async () => {
  const before = readdirSync(tmpdir()).filter((name) => name.startsWith("faff-e2e-probe-") && !name.startsWith("faff-e2e-probe-test-")).length;
  await observe(clamped, "KIT-17");
  const after = readdirSync(tmpdir()).filter((name) => name.startsWith("faff-e2e-probe-") && !name.startsWith("faff-e2e-probe-test-")).length;
  assert.equal(after, before);
});
