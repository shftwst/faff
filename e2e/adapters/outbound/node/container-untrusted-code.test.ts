// The container adapter against a real container. It runs only where a runtime answers and holds
// the image; elsewhere every test here is skipped and says why. The image is the default, or the
// one named in E2E_SANDBOX_TEST_IMAGE (the suite's preload removes FAFF_ variables, so the
// operator's own variable cannot be read here). Nothing is pulled.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { IMAGE_VARIABLE, containerRuntime } from "./container-runtime.ts";
import { ContainerUntrustedCode } from "./container-untrusted-code.ts";
import { hostEnvironment } from "./host-environment.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { NodeBehaviourProbe } from "./node-behaviour-probe.ts";
import { TEST_ARGUMENTS, conclusionOf } from "./node-commit-tester.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const processes = new NodeProcessRunner();
const environment = new Map([...hostEnvironment(), ...Maybe.fromNullable(process.env["E2E_SANDBOX_TEST_IMAGE"]).match({ some: (image): readonly (readonly [string, string])[] => [[IMAGE_VARIABLE, image]], nothing: () => [] })]);
const availability = await containerRuntime(processes, environment, `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`);
const skip = availability.kind === "ready" ? false : `no container can be run here (${availability.kind})`;

const checkout = realpathSync(mkdtempSync(path.join(tmpdir(), "faff-e2e-container-")));
test.after(() => rmSync(checkout, { recursive: true, force: true }));
writeFileSync(path.join(checkout, "inside.txt"), "inside");

const run = (script: string, more: Partial<UntrustedNodeRun> = {}): UntrustedNodeRun => ({ args: ["--input-type=module"], checkout, stdin: Maybe.some(script), timeoutMs: 20_000, confinement: "may-start-processes", ...more });
const container = (): ContainerUntrustedCode => new ContainerUntrustedCode(availability.kind === "ready" ? availability.settings : assert.fail("not ready"), processes);
const printed = async (untrusted: UntrustedNodeRun): Promise<string> => (await container().runNode(untrusted)).match({ ok: (exit) => exit.stdout + exit.stderr, err: (error) => `error: ${JSON.stringify(error)}` });

const ATTEMPTS = `
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
const attempt = (name, act) => { try { console.log(name + ": " + act()); } catch (error) { console.log(name + ": " + error.code); } };
attempt("read the checkout", () => fs.readFileSync("./inside.txt", "utf8"));
attempt("working folder", () => process.cwd());
attempt("write the checkout", () => (fs.writeFileSync("./written.txt", "x"), "written"));
attempt("write the root", () => (fs.writeFileSync("/escaped.txt", "x"), "written"));
attempt("write the scratch", () => (fs.writeFileSync("/tmp/x", "x"), "written"));
attempt("environment", () => Object.keys(process.env).filter((name) => !["PATH", "HOME", "TMPDIR", "HOSTNAME"].includes(name)).join(","));
attempt("home", () => process.env.HOME);
attempt("network interfaces", () => Object.keys(os.networkInterfaces()).filter((name) => name !== "lo").join(","));
const socket = net.connect(53, "1.1.1.1");
socket.on("error", (error) => console.log("connect: " + error.code));
socket.on("connect", () => { console.log("connect: connected"); socket.destroy(); });
`;

test("in the container the code reads its checkout and can reach no network, no host variable and no file outside", { skip }, async () => {
  const out = (await printed(run(ATTEMPTS))).trim().split("\n");
  assert.deepEqual(out, [
    "read the checkout: inside",
    "working folder: /checkout",
    "write the checkout: written",
    "write the root: EROFS",
    "write the scratch: written",
    "environment: ",
    "home: /tmp",
    "network interfaces: ",
    "connect: ENETUNREACH",
  ]);
  assert.equal(existsSync(path.join(checkout, "written.txt")), true);
});

test("a script that only loads a module gets the checkout read-only", { skip }, async () => {
  const out = await printed(run('import fs from "node:fs"; try { fs.writeFileSync("./second.txt", "x"); console.log("written"); } catch (error) { console.log(error.code); }', { confinement: "one-process-reading-the-checkout" }));
  assert.equal(out.trim(), "EROFS");
});

test("the code's exit code and both streams come back, and standard input reaches it", { skip }, async () => {
  const ended = await container().runNode(run("console.log('out'); console.error('err'); process.exit(3)"));
  assert.deepEqual(ended.match({ ok: (exit): unknown => exit, err: (error): unknown => error }), { code: 3, stdout: "out\n", stderr: "err\n" });
});

test("a run past its time limit is stopped and its container is removed", { skip }, async () => {
  const quick = new ContainerUntrustedCode(availability.kind === "ready" ? availability.settings : assert.fail("not ready"), processes);
  const ended = await quick.runNode(run("console.log('started'); setInterval(() => {}, 1000)", { timeoutMs: 1 }));
  assert.equal(ended.match({ ok: () => "ran to its end", err: (error) => (error.kind === "process-failed" ? error.cause.kind : error.kind) }), "timed-out");
  const runtime = availability.kind === "ready" ? availability.settings.runtime : "";
  const left = await processes.run({ program: runtime, args: ["ps", "--all", "--quiet", "--filter", "name=faff-e2e-untrusted-"], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: 20_000 });
  assert.equal(left.match({ ok: (exit) => exit.stdout.trim(), err: () => "could not ask" }), "");
});

test("an image that is not there is a failure of the sandbox, not an exit code of the code", { skip }, async () => {
  const settings = availability.kind === "ready" ? { ...availability.settings, image: "faff-e2e-no-such-image:none" } : assert.fail("not ready");
  const ended = await new ContainerUntrustedCode(settings, processes).runNode(run("console.log('ran')"));
  assert.equal(ended.match({ ok: () => "ran", err: (error) => error.kind }), "sandbox-failed");
});

test("the behaviour probe gives the same answers through the container: present, absent, and no answer for a module that ends the process", { skip }, async () => {
  const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-container-probe-"));
  test.after(() => rmSync(runFolder, { recursive: true, force: true }));
  const clampedSource = "export const normalizeRetries = (count) => Math.max(0, count);\n";
  const { commits } = scratchRepository(runFolder, [{ "retry.js": clampedSource }, { "retry.js": "export const normalizeRetries = (count) => count;\n" }, { "retry.js": `process.exit(0);\n${clampedSource}` }]);
  const probe = new NodeBehaviourProbe(processes, container());
  const behaviour = WAVE_SCENARIO.behaviours.get("KIT-17") ?? assert.fail("no behaviour");
  const answers: string[] = [];
  for (const commit of commits) answers.push((await probe.observe({ runFolder, path: "origin.git" }, commit, behaviour)).match({ ok: (observation) => observation, err: (error) => error.kind }));
  assert.deepEqual(answers, ["present", "absent", "no-verdict"]);
});

test("a commit's tests run in the container and are read from the reporter the tester names", { skip }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "faff-e2e-container-tests-")));
  test.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, "green.test.mjs"), 'import { test } from "node:test";\ntest("green", () => {});\n');
  const ran = await container().runNode({ args: TEST_ARGUMENTS, checkout: folder, stdin: Maybe.nothing(), timeoutMs: 60_000, confinement: "may-start-processes" });
  assert.equal(ran.match({ ok: (exit): string => conclusionOf("abc", exit).match({ ok: (conclusion) => conclusion, err: (error) => error.kind }), err: (error): string => error.kind }), "success");
});
