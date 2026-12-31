import assert from "node:assert/strict";
import { test } from "node:test";
import { describeGuardError, refuseHandedOverRun, reservationVariables, reservedRunId, stopChecks } from "./run-guard.ts";

const NOON = Date.UTC(2026, 11, 30, 12, 34, 56, 789);

test("a reserved run id carries the time and twelve hex digits of a fresh id, in the form faff's unattended run uses", () => {
  assert.equal(reservedRunId(NOON, "3F2B1C0A-9d8e-4f7a-b6c5-d4e3f2a1b0c9").unwrapOr(() => ""), "run-20261230-123456-beepboop-full-3f2b1c0a9d8e");
});

test("an id with too few hex digits draws no run id", () => {
  assert.equal(reservedRunId(NOON, "id-1").match({ ok: () => "drawn", err: (error) => error.kind }), "run-id-not-drawn");
});

test("a run that was handed over is not reserved again", () => {
  const refused = refuseHandedOverRun(new Map([["FAFF_RUN_DIR", "/already-owned"]]));
  assert.equal(refused.match({ ok: () => "", err: describeGuardError }), "cannot reserve a new run over an inherited handoff (FAFF_RUN_DIR is set)");
  assert.equal(refuseHandedOverRun(new Map([["PATH", "/bin"]])).isOk(), true);
});

test("each Stop check is the installed faff run with the reserved folder, and only the checks are told the folder", () => {
  assert.deepEqual(stopChecks("/run/repo/.faff/runs/run-1", "/home/plugin/skills/faff/bin/faff"), [
    { name: "runcheck", command: ["env", "FAFF_RUN_DIR=/run/repo/.faff/runs/run-1", "/home/plugin/skills/faff/bin/faff", "runcheck", "--hook"] },
    { name: "inflightcheck", command: ["env", "FAFF_RUN_DIR=/run/repo/.faff/runs/run-1", "/home/plugin/skills/faff/bin/faff", "inflightcheck", "--hook"] },
    { name: "turncheck", command: ["env", "FAFF_RUN_DIR=/run/repo/.faff/runs/run-1", "/home/plugin/skills/faff/bin/faff", "turncheck", "--hook"] },
  ]);
  assert.deepEqual(reservationVariables("run-1"), [["FAFF_SELF_DRAIN_ID", "run-1"], ["FAFF_SESSION_ID", "run-1"]]);
});
