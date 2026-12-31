import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import { Result } from "../../../kernel/result.ts";
import { ScriptedProcessRunner } from "../memory/scripted-process-runner.ts";
import { FaffCageAdmission, faffIn } from "./faff-cage-admission.ts";

test("the check is the gate of the faff it was given, and its answer is read as the verdict", async () => {
  const processes = new ScriptedProcessRunner(() => Result.ok({ code: 0, stdout: '{"verdict":"pass","contained":true,"basis":"k8s","host_socket":{"present":false,"path":null,"state":"absent"}}\n', stderr: "" }));
  const verdict = await new FaffCageAdmission(processes, faffIn("/harness")).verdict();
  assert.deepEqual(verdict.unwrapOr((error) => assert.fail(describeCageAdmissionError(error))), { kind: "admitted", basis: "k8s" });
  assert.deepEqual(processes.started.map((command) => [command.program, command.args]), [["/harness/plugin/skills/faff/bin/faff", ["container-check", "--gate", "--json"]]]);
});

test("a check that cannot be run gives no verdict", async () => {
  const processes = new ScriptedProcessRunner(() => Result.err({ kind: "timed-out", program: "faff", afterMs: 20_000, stdout: "", stderr: "" }));
  const verdict = await new FaffCageAdmission(processes, faffIn("/harness")).verdict();
  assert.equal(verdict.match({ ok: () => "a verdict", err: describeCageAdmissionError }), "faff did not finish within 20000 ms");
});
