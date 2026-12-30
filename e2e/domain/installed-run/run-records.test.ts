// The small records and names the driver settles before and after a session.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { failed, passed, passedWith, unscorable, verdictOf } from "../scoring/check.ts";
import type { CheckResult } from "../scoring/check.ts";
import { runFolderName } from "./run-folder-name.ts";
import { scoreDocument, workflowDocument } from "./score-records.ts";
import { installedFaff, sessionEnvironment, withInstalledFaff, withoutVariables } from "./session-environment.ts";

const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, each) => (each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));

test("a run folder is named for its mode and the time it began, to the microsecond", () => {
  assert.equal(runFolderName("sequential", Date.UTC(2026, 11, 30, 10, 15, 0, 123)), "sequential-20261230T101500123000Z");
  assert.equal(runFolderName("parallel", Date.UTC(2026, 11, 30, 10, 15, 0)), "parallel-20261230T101500000000Z");
});

test("a session gets the fixture's variables, its launchers ahead of the operator's PATH, the short list passed on, and the harness's home", () => {
  const environment = sessionEnvironment({
    fixture: new Map([["QUAL_ARM", "/run"]]),
    binFolder: "/run/bin",
    host: new Map([["PATH", "/usr/bin"], ["LANG", "en_CA.UTF-8"], ["TOKEN", "t"], ["LOCAL_API_KEY", "k"], ["AWS_SECRET_ACCESS_KEY", "never passed"], ["HOME", "/home/operator"]]),
    credentialVariables: ["TOKEN"],
    home: new Map([["HOME", "/scratch/home"]]),
  });
  assert.deepEqual([...environment], [["QUAL_ARM", "/run"], ["PATH", "/run/bin:/usr/bin"], ["LANG", "en_CA.UTF-8"], ["TOKEN", "t"], ["LOCAL_API_KEY", "k"], ["HOME", "/scratch/home"]]);
  const installed = withInstalledFaff(environment, "/scratch/plugin");
  assert.equal(installed.get("PATH"), "/scratch/plugin/skills/faff/bin:/run/bin:/usr/bin");
  assert.equal(installedFaff("/scratch/plugin"), "/scratch/plugin/skills/faff/bin/faff");
  assert.deepEqual([withoutVariables(installed, ["TOKEN"]).has("TOKEN"), withoutVariables(installed, ["TOKEN"]).has("LOCAL_API_KEY")], [false, true]);
});

test("the score is written with every check, and the workflow with the gates alone and the verdict that tells failed from unscorable", () => {
  const results: readonly CheckResult[] = [
    { name: "single_run", role: "gate", claim: "one run", outcome: passedWith("run-1") },
    { name: "distinct_deliveries", role: "gate", claim: "three deliveries", outcome: unscorable("forge.json is missing") },
    { name: "repeated_build_start", role: "observation", claim: "no repeats", outcome: failed("KIT-17 has 2") },
    { name: "peak_claims", role: "observation", claim: "one at a time", outcome: passed },
  ];
  const score = { verdict: verdictOf(results), results };
  assert.deepEqual(plain(workflowDocument(score)), { pass: false, verdict: "unscorable", checks: { single_run: true, distinct_deliveries: false }, could_not_score: ["distinct_deliveries"] });
  const written = plain(scoreDocument(score, { version: Maybe.some({ release: "0.47.1", readFrom: "the run ledger" }), revision: Maybe.nothing() }));
  assert.deepEqual(written.faff, { version: "0.47.1", version_read_from: "the run ledger", revision: null });
  assert.deepEqual(written.assertions, { single_run: true, distinct_deliveries: false, repeated_build_start: false, peak_claims: true });
  assert.deepEqual(written.details.single_run, { role: "gate", outcome: "passed", detail: "run-1", claim: "one run" });
  assert.deepEqual([written.details.repeated_build_start.detail, written.details.peak_claims.detail, written.pass], ["KIT-17 has 2", null, false]);
});
