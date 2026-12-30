import assert from "node:assert/strict";
import { test } from "node:test";
import type { UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { DEFAULT_LIMITS, containerArguments, removalArguments } from "./container-command.ts";
import { DEFAULT_IMAGE, type RuntimeAvailability, imageNamed } from "./container-runtime.ts";
import { chooseIsolation, choiceVariable, hostChosenIn } from "./untrusted-code-choice.ts";

const settings = { runtime: "docker", image: "node:22-bookworm-slim", user: Maybe.some("1000:1000"), limits: DEFAULT_LIMITS };
const probe: UntrustedNodeRun = { args: ["--input-type=module"], checkout: "/tmp/checkout-1", stdin: Maybe.some("script"), timeoutMs: 20_000, confinement: "one-process-reading-the-checkout" };

test("the container has no network, a read-only root, no capability, limits, and the checkout as its only mount", () => {
  assert.deepEqual(containerArguments(settings, probe, "faff-e2e-untrusted-1"), [
    "run",
    "--rm",
    "--interactive",
    "--pull=never",
    "--name",
    "faff-e2e-untrusted-1",
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory=1g",
    "--memory-swap=1g",
    "--pids-limit=256",
    "--cpus=2",
    "--user",
    "1000:1000",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--env",
    "HOME=/tmp",
    "--env",
    "TMPDIR=/tmp",
    "--mount",
    "type=bind,source=/tmp/checkout-1,target=/checkout,readonly",
    "--workdir",
    "/checkout",
    "node:22-bookworm-slim",
    "node",
    "--input-type=module",
  ]);
});

test("no variable of the host is passed: the only two set are the container's own HOME and TMPDIR", () => {
  const args = containerArguments(settings, probe, "n");
  assert.deepEqual(args.filter((_, index) => args[index - 1] === "--env"), ["HOME=/tmp", "TMPDIR=/tmp"]);
  assert.equal(args.some((arg) => arg === "-e" || arg === "--env-file" || arg.startsWith("--env=") || arg === "--privileged" || arg === "--volume" || arg === "-v"), false);
});

test("a test run may write into its checkout, and a rootless runtime is left to its own user", () => {
  const args = containerArguments({ ...settings, user: Maybe.nothing() }, { ...probe, args: ["--test", "--test-reporter=tap"], confinement: "may-start-processes" }, "n");
  assert.equal(args.includes("type=bind,source=/tmp/checkout-1,target=/checkout"), true);
  assert.equal(args.includes("--user"), false);
  assert.deepEqual(args.slice(-4), ["node:22-bookworm-slim", "node", "--test", "--test-reporter=tap"]);
});

test("a container that had to be stopped is removed by name", () => {
  assert.deepEqual(removalArguments("faff-e2e-untrusted-1"), ["rm", "--force", "faff-e2e-untrusted-1"]);
});

test("the image is the default unless the operator names one", () => {
  assert.equal(imageNamed(new Map()), DEFAULT_IMAGE);
  assert.equal(imageNamed(new Map([["FAFF_E2E_SANDBOX_IMAGE", ""]])), DEFAULT_IMAGE);
  assert.equal(imageNamed(new Map([["FAFF_E2E_SANDBOX_IMAGE", "registry.example/node:22"]])), "registry.example/node:22");
});

const ready: RuntimeAvailability = { kind: "ready", settings };
const kindOf = (onHost: boolean, availability: RuntimeAvailability): string => chooseIsolation(onHost, availability).match({ ok: (isolation) => isolation.kind, err: (reason) => reason });

test("a container is used when one is ready, the host only at the operator's word, and otherwise nothing runs", () => {
  assert.equal(kindOf(false, ready), "container");
  assert.equal(kindOf(true, ready), "host");
  assert.equal(kindOf(true, { kind: "no-runtime" }), "host");
  assert.match(kindOf(false, { kind: "no-runtime" }), /will not run it on this machine unasked\.\nNeither docker nor podman is on the PATH\. Install one, or pass --run-untrusted-code-on-host /);
  assert.match(kindOf(false, { kind: "runtime-not-answering", runtime: "docker", detail: "no daemon" }), /docker is on the PATH and does not answer \(no daemon\)\. Start it, or pass --run-untrusted-code-on-host/);
  assert.match(kindOf(false, { kind: "image-missing", runtime: "podman", image: "node:22" }), /podman has no image node:22\. Pull it \(podman pull node:22\), or name another image that holds node in FAFF_E2E_SANDBOX_IMAGE, or pass --run-untrusted-code-on-host/);
});

test("the choice travels to the fake forge in one variable, and only the word for the host means the host", () => {
  assert.deepEqual(choiceVariable({ kind: "host" }), ["FAFF_E2E_UNTRUSTED_CODE", "host"]);
  assert.deepEqual(choiceVariable({ kind: "container", settings }), ["FAFF_E2E_UNTRUSTED_CODE", "container"]);
  assert.deepEqual([hostChosenIn(new Map([["FAFF_E2E_UNTRUSTED_CODE", "host"]])), hostChosenIn(new Map([["FAFF_E2E_UNTRUSTED_CODE", "container"]])), hostChosenIn(new Map())], [true, false, false]);
});
