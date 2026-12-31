import assert from "node:assert/strict";
import { test } from "node:test";
import type { UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { DEFAULT_LIMITS, containerArguments, removalArguments } from "./container-command.ts";
import { DEFAULT_IMAGE, imageNamed } from "./container-runtime.ts";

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
