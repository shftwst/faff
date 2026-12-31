import assert from "node:assert/strict";
import { test } from "node:test";
import type { CageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import type { CageVerdict } from "../../../domain/untrusted-code/cage-verdict.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { FixedCageAdmission } from "../memory/fixed-cage-admission.ts";
import { ScriptedProcessRunner } from "../memory/scripted-process-runner.ts";
import { DEFAULT_LIMITS } from "./container-command.ts";
import { type Found, choiceVariable, chooseIsolation, chooseUntrustedCode, inPlaceChosenIn } from "./untrusted-code-choice.ts";

const FLAG = "--run-untrusted-code-unsandboxed";
const settings = { runtime: "docker", image: "node:22-bookworm-slim", user: Maybe.some("1000:1000"), limits: DEFAULT_LIMITS };

type Cage = Result<CageVerdict, CageAdmissionError>;
const ADMITTED: Cage = Result.ok({ kind: "admitted", basis: "dockerenv" });
const NOT_CONTAINED: Cage = Result.ok({ kind: "refused", contained: false, basis: "no-signal", hostSocket: { kind: "absent" } });
const HOST_SOCKET: Cage = Result.ok({ kind: "refused", contained: true, basis: "dockerenv", hostSocket: { kind: "present", path: "/var/run/docker.sock" } });
const SOCKET_UNREADABLE: Cage = Result.ok({ kind: "refused", contained: true, basis: "k8s", hostSocket: { kind: "unreadable", path: "/run/docker.sock" } });
const BARE_WITH_SOCKET: Cage = Result.ok({ kind: "refused", contained: false, basis: "no-signal", hostSocket: { kind: "present", path: "/var/run/docker.sock" } });
const NO_VERDICT: Cage = Result.err({ kind: "check-not-run", cause: { kind: "program-not-found", program: "node" } });

const READY: Found = { kind: "container-ready", settings };
const without = (cage: Cage): Found => ({ kind: "no-container", why: { kind: "no-runtime" }, cage });

/** Where the code would run and on what basis, or the refusal. */
const decided = (override: boolean, found: Found): readonly string[] =>
  chooseIsolation(override, found).match({ ok: ({ isolation, placement }) => [isolation.kind, placement.where, placement.basis], err: (reason) => ["refused", reason] });

test("an inner container is used whenever one can be started, with the override or without it", () => {
  const inContainer = ["container", "inner-container", "docker answers and holds the image node:22-bookworm-slim"];
  assert.deepEqual(decided(false, READY), inContainer);
  assert.deepEqual(decided(true, READY), inContainer);
});

test("with no inner container, a cage faff admits runs the code in place with no flag, and the report keeps faff's basis", () => {
  const admitted = ["in-place", "admitted-cage", "neither docker nor podman is on the PATH; faff container-check --gate passed: contained (dockerenv), no host engine socket"];
  assert.deepEqual(decided(false, without(ADMITTED)), admitted);
  // The flag changes nothing where the cage is admitted, and the report does not call it an override.
  assert.deepEqual(decided(true, without(ADMITTED)), admitted);
  const imageMissing: Found = { kind: "no-container", why: { kind: "image-missing", runtime: "docker", image: "node:22" }, cage: ADMITTED };
  assert.equal(decided(false, imageMissing)[2], "docker has no image node:22; faff container-check --gate passed: contained (dockerenv), no host engine socket");
});

const REFUSALS: readonly (readonly [string, Cage, string])[] = [
  ["not contained", NOT_CONTAINED, "faff container-check --gate refused it: this machine is not confirmed to be a container (no-signal)"],
  ["contained, with a host socket", HOST_SOCKET, "faff container-check --gate refused it: a host engine socket is at /var/run/docker.sock"],
  ["contained, with a socket faff could not read", SOCKET_UNREADABLE, "faff container-check --gate refused it: a host engine socket is present or unreadable at /run/docker.sock"],
  ["not contained, with a host socket", BARE_WITH_SOCKET, "faff container-check --gate refused it: this machine is not confirmed to be a container (no-signal), and a host engine socket is at /var/run/docker.sock"],
  ["no verdict", NO_VERDICT, "faff container-check --gate gave no verdict: node is not installed"],
];

test("with no inner container and a cage that is not admitted, nothing runs, and the refusal names what was found and both ways forward", () => {
  for (const [name, cage, found] of REFUSALS) {
    assert.deepEqual(
      decided(false, without(cage)),
      [
        "refused",
        "This command runs code the harness did not write (a module an agent committed during a run, or a commit's own tests), and will not run it with no sandbox around it unasked.\n" +
          "No inner container can be started: neither docker nor podman is on the PATH.\n" +
          `This machine is not an admitted cage: ${found}.\n` +
          "Give it a container runtime (install one), or run it inside a cage that passes faff container-check --gate. " +
          `To run the code here all the same, with an emptied environment and no isolation, pass ${FLAG}.`,
      ],
      name,
    );
  }
});

test("the override runs the code in place only where the cage is not admitted, and the report says what the operator overrode", () => {
  for (const [name, cage, found] of REFUSALS) {
    assert.deepEqual(decided(true, without(cage)), ["in-place", "operator-override", `neither docker nor podman is on the PATH; ${found}; ${FLAG} was passed`], name);
  }
});

test("the refusal says how to get a container from the runtime that was found", () => {
  const refusal = (why: Extract<Found, { readonly kind: "no-container" }>["why"]): string => decided(false, { kind: "no-container", why, cage: NOT_CONTAINED })[1] ?? "";
  assert.match(refusal({ kind: "runtime-not-answering", runtime: "docker", detail: "no daemon" }), /No inner container can be started: docker is on the PATH and does not answer \(no daemon\)\.\n[^]*Give it a container runtime \(start it\), or/);
  assert.match(refusal({ kind: "image-missing", runtime: "podman", image: "node:22" }), /podman has no image node:22\.\n[^]*\(pull it with podman pull node:22, or name another image that holds node in FAFF_E2E_SANDBOX_IMAGE\), or/);
});

test("the cage is asked about only when no inner container can be started", async () => {
  const noRuntime = new Map([["PATH", "/nowhere"]]);
  const nothingRuns = new ScriptedProcessRunner(() => Result.err({ kind: "program-not-found", program: "docker" }));
  const admitting = new FixedCageAdmission(ADMITTED);
  const chosen = await chooseUntrustedCode(false, { processes: nothingRuns, admission: admitting, environment: noRuntime });
  assert.deepEqual([chosen.match({ ok: (allowed) => allowed.placement.where, err: (reason) => reason }), admitting.asked], ["admitted-cage", 1]);
  const refusing = new FixedCageAdmission(NO_VERDICT);
  const refused = await chooseUntrustedCode(false, { processes: nothingRuns, admission: refusing, environment: noRuntime });
  assert.deepEqual([refused.isErr(), refusing.asked], [true, 1]);
});

test("the choice travels to the fake forge in one variable, and only its word for in place means in place", () => {
  assert.deepEqual(choiceVariable({ kind: "in-place" }), ["FAFF_E2E_UNTRUSTED_CODE", "host"]);
  assert.deepEqual(choiceVariable({ kind: "container", settings }), ["FAFF_E2E_UNTRUSTED_CODE", "container"]);
  assert.deepEqual([inPlaceChosenIn(new Map([["FAFF_E2E_UNTRUSTED_CODE", "host"]])), inPlaceChosenIn(new Map([["FAFF_E2E_UNTRUSTED_CODE", "container"]])), inPlaceChosenIn(new Map())], [true, false, false]);
});
