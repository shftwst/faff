import assert from "node:assert/strict";
import { test } from "node:test";
import type { UntrustedCode, UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { ScriptedUntrustedCode } from "../memory/scripted-untrusted-code.ts";
import { UntrustedCodeOnDemand } from "./untrusted-code-on-demand.ts";

const run: UntrustedNodeRun = { args: ["--test"], checkout: "/checkout", stdin: Maybe.nothing(), timeoutMs: 1000, confinement: "may-start-processes" };

test("nothing is decided until code is handed over, and then the chosen runner runs it", async () => {
  const chosen = new ScriptedUntrustedCode(() => Result.ok({ code: 0, stdout: "ran", stderr: "" }));
  let asked = 0;
  const onDemand = new UntrustedCodeOnDemand(async () => {
    asked += 1;
    return Result.ok<UntrustedCode, string>(chosen);
  });
  assert.equal(asked, 0);
  assert.equal((await onDemand.runNode(run)).match({ ok: (exit) => exit.stdout, err: (error) => error.kind }), "ran");
  assert.deepEqual([asked, chosen.asked], [1, [run]]);
});

test("with nowhere to run, the run is refused with the reason", async () => {
  const onDemand = new UntrustedCodeOnDemand(async () => Result.err("no container and no word for the host"));
  assert.deepEqual((await onDemand.runNode(run)).match({ ok: (): unknown => "ran", err: (error): unknown => error }), { kind: "refused", reason: "no container and no word for the host" });
});
