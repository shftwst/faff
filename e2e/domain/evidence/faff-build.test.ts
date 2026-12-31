import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { changeInvocation, changeLedger, changeTracker, withoutRun } from "../scoring/checks/testing/evidence-changes.ts";
import { FIRST, MISSING, passingRun, specBody } from "../scoring/checks/testing/passing-run.ts";
import { faffBuildDocument, faffBuildOf, stampedReleases } from "./faff-build.ts";
import type { RunEvidence } from "./run-evidence.ts";

const run = passingRun("sequential");
const STAMP = "> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.46.1 · confidence: high. Full spec on Linear KIT-17.";
const shown = (evidence: RunEvidence): unknown =>
  JSON.parse(JSON.stringify(faffBuildDocument(faffBuildOf(evidence)), (_key, each) => (each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));
const withComments = (bodies: readonly string[]): RunEvidence =>
  changeTracker(run, (tracker) => ({ ...tracker, comments: bodies.map((body, index) => ({ id: `stamped-${index}`, issueId: "any", body })) }));
const withoutLedgerStamp = (evidence: RunEvidence): RunEvidence => changeLedger(evidence, (ledger) => ({ ...ledger, faffVersion: Maybe.nothing() }));

test("the release comes from the ledger when it carries one, and the revision from invocation.json", () => {
  assert.deepEqual(shown(withComments([STAMP])), { version: "0.47.1", version_read_from: "the run ledger", revision: "9".repeat(40) });
});

test("a ledger without a release leaves the spec stamps to say which build ran", () => {
  assert.deepEqual(shown(withoutLedgerStamp(withComments([`# Spec\n\n${STAMP}\n`, STAMP]))), { version: "0.46.1", version_read_from: "the spec stamps on the tracker", revision: "9".repeat(40) });
  assert.deepEqual(shown(withoutRun(withComments([STAMP]), MISSING)), { version: "0.46.1", version_read_from: "the spec stamps on the tracker", revision: "9".repeat(40) });
});

test("stamps that name several releases, or none, give no release", () => {
  const mixed = withComments([STAMP, STAMP.replace("0.46.1", "0.47.1")]);
  assert.deepEqual(stampedReleases(mixed.tracker.unwrapOr(() => assert.fail("the tracker is there"))), ["0.46.1", "0.47.1"]);
  assert.deepEqual(shown(withoutLedgerStamp(mixed)), { version: null, version_read_from: null, revision: "9".repeat(40) });
  assert.deepEqual(shown(withoutLedgerStamp(withComments(["the build ran faff 0.46.1", specBody(FIRST)]))), { version: null, version_read_from: null, revision: "9".repeat(40) });
});

test("records that are not there leave each part empty", () => {
  const bare = changeInvocation({ ...withoutRun(run, MISSING), tracker: Result.err(MISSING) }, (invocation) => ({ ...invocation, revision: Maybe.nothing() }));
  assert.deepEqual(shown(bare), { version: null, version_read_from: null, revision: null });
  assert.deepEqual(shown({ ...bare, invocation: Result.err(MISSING) }), { version: null, version_read_from: null, revision: null });
});
