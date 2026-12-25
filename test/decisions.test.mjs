// FAFF-448 — the `faff decisions` subcommand: deterministic mechanics over a single committed
// docs/decisions.md (match / list / validate). Read-only; the register itself is never written
// by this CLI. Mirrors test/adr.test.mjs's spawnSync-the-real-BIN shape. The last section calls the
// module in-process: those cases are the module's former --selftest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  classifyIntentComment, kebabSlug, listEntries, listRatifiedTradeoffs, matchDecision, validateEntries, validateTradeoff,
} from "../plugin/skills/faff/bin/lib/decisions.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");

const run = (args, cwd = REPO) => spawnSync(process.execPath, [BIN, "decisions", ...args], { cwd, encoding: "utf8" });

// A temp repo root with docs/decisions.md holding the given body (or none at all).
function tmpRepo(body) {
  const root = mkdtempSync(join(tmpdir(), "faff-decisions-it-"));
  if (body != null) {
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "decisions.md"), body);
  }
  return root;
}

const loggingEntry =
  "## Logging library\n" +
  "- Chosen: pino\n" +
  "- Rationale: pino is the house structured-JSON logger; already used app-wide since the platform slice shipped.\n" +
  "- Scope: all backend services; excludes the CLI (which writes plain stdout).\n" +
  "- Matches: pino vs winston; logging library; which logger\n" +
  "- Date: 2026-07-11\n";

test("match: exact-equal hit returns {id, chosen, rationale, scope}", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["match", "--punt", "pino vs winston", "--json", "--root", root]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.id, "logging-library");
  assert.equal(out.chosen, "pino");
  assert.match(out.rationale, /structured-JSON logger/);
  assert.match(out.scope, /all backend services/);
  rmSync(root, { recursive: true, force: true });
});

test("match: no declared key -> {match: null}, exit 0 (not an error)", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["match", "--punt", "redis vs memcached", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { match: null });
  rmSync(root, { recursive: true, force: true });
});

test("match: containment never fires — a declared key contained in a longer, unrelated punt returns no-match", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["match", "--punt", "structured logging library for the audit subsystem", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { match: null });
  rmSync(root, { recursive: true, force: true });
});

test("match: ambiguous — two entries equal-matching the same normalized topic -> no-match", () => {
  const body =
    "## Logging library\n- Chosen: pino\n- Rationale: r1\n- Scope: s1\n- Matches: which logger\n- Date: 2026-07-11\n\n" +
    "## Logging library redux\n- Chosen: bunyan\n- Rationale: r2\n- Scope: s2\n- Matches: which logger\n- Date: 2026-07-12\n";
  const root = tmpRepo(body);
  const r = run(["match", "--punt", "which logger", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { match: null });
  rmSync(root, { recursive: true, force: true });
});

test("match: absent docs/decisions.md -> clean no-match, exit 0", () => {
  const root = tmpRepo(null);
  const r = run(["match", "--punt", "anything", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { match: null });
  rmSync(root, { recursive: true, force: true });
});

test("match: normalizes case/whitespace/punctuation before comparing", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["match", "--punt", "  Pino   VS   Winston?  ", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).id, "logging-library");
  rmSync(root, { recursive: true, force: true });
});

test("list --json: enumerates id/topic/chosen/date", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["list", "--json", "--root", root]);
  assert.equal(r.status, 0);
  const arr = JSON.parse(r.stdout);
  assert.equal(arr.length, 1);
  assert.equal(arr[0].id, "logging-library");
  assert.equal(arr[0].topic, "Logging library");
  assert.equal(arr[0].chosen, "pino");
  assert.equal(arr[0].date, "2026-07-11");
  rmSync(root, { recursive: true, force: true });
});

test("list: absent register -> empty, exit 0", () => {
  const root = tmpRepo(null);
  const r = run(["list", "--json", "--root", root]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), []);
  rmSync(root, { recursive: true, force: true });
});

test("validate: passes a clean entry", () => {
  const root = tmpRepo(loggingEntry);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^OK —/m);
  rmSync(root, { recursive: true, force: true });
});

test("validate: fails on a missing required field", () => {
  const body = "## Storage engine\n- Chosen: postgres\n- Rationale: r\n- Matches: db choice\n- Date: 2026-07-11\n";
  const root = tmpRepo(body);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Scope/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: fails on an empty Matches list", () => {
  const body = "## Storage engine\n- Chosen: postgres\n- Rationale: r\n- Scope: s\n- Date: 2026-07-11\n";
  const root = tmpRepo(body);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Matches must be non-empty/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: fails on a duplicate citation id", () => {
  const body =
    "## Logging Library\n- Chosen: pino\n- Rationale: r\n- Scope: s\n- Matches: m1\n- Date: 2026-07-11\n\n" +
    "## logging library\n- Chosen: bunyan\n- Rationale: r2\n- Scope: s2\n- Matches: m2\n- Date: 2026-07-12\n";
  const root = tmpRepo(body);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /duplicate citation id/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: absent register -> clean OK, 0 entries", () => {
  const root = tmpRepo(null);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^OK — 0 decision\(s\)/m);
  rmSync(root, { recursive: true, force: true });
});

test("no docs/decisions.md in the real repo is not an error — CLI performs no tracker/network access", () => {
  // The real repo may or may not carry a register yet; either way match/list/validate must not crash.
  const m = run(["match", "--punt", "anything", "--json"]);
  assert.equal(m.status, 0);
  const l = run(["list", "--json"]);
  assert.equal(l.status, 0);
});

test("regression: the real repo's docs/decisions.md (if any) validates clean", () => {
  const r = run(["validate"]);
  assert.equal(r.status, 0, `shipped docs/decisions.md must validate:\n${r.stdout}`);
  assert.match(r.stdout, /^OK —/m);
});

// --- FAFF-910: the ratified_tradeoff entry kind -----------------------------

const RATIFIED_TRADEOFF =
  "## Single-region health readout\n" +
  "- Chosen: single-region health, no failover probe\n" +
  "- Rationale: the v1 dashboard reads one region only\n" +
  "- Scope: the v1 single-region deployment\n" +
  "- Source-issue: FAFF-910\n" +
  "- Ratified-by: human\n" +
  "- Date: 2026-08-28\n";

test("FAFF-910: list --json carries an additive `kind` field per entry", () => {
  const root = tmpRepo(RATIFIED_TRADEOFF + "\n" + loggingEntry);
  const r = run(["list", "--json", "--root", root]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  const byId = Object.fromEntries(out.map((e) => [e.id, e]));
  assert.equal(byId["single-region-health-readout"].kind, "ratified_tradeoff");
  assert.equal(byId["logging-library"].kind, "precedent");
  // additive: the precedent object keeps its existing keys/values unchanged
  assert.equal(byId["logging-library"].chosen, "pino");
  assert.equal(byId["logging-library"].date, "2026-07-11");
});

test("FAFF-910: matchDecision ignores a ratified tradeoff, still returns a precedent", () => {
  const root = tmpRepo(RATIFIED_TRADEOFF + "\n" + loggingEntry);
  const t = run(["match", "--punt", "single region health readout", "--json", "--root", root]);
  assert.equal(t.status, 0);
  assert.deepEqual(JSON.parse(t.stdout), { match: null });
  const p = run(["match", "--punt", "pino vs winston", "--json", "--root", root]);
  assert.equal(JSON.parse(p.stdout).id, "logging-library");
});

test("FAFF-910: a valid mixed register (tradeoff + precedent) validates clean", () => {
  const root = tmpRepo(RATIFIED_TRADEOFF + "\n" + loggingEntry);
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("FAFF-910: Ratified-by: loop is refused, naming FAFF-922", () => {
  const root = tmpRepo(RATIFIED_TRADEOFF.replace("- Ratified-by: human\n", "- Ratified-by: loop\n"));
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAFF-922/);
});

test("FAFF-910: a bad Source-issue is flagged", () => {
  const root = tmpRepo(RATIFIED_TRADEOFF.replace("- Source-issue: FAFF-910\n", "- Source-issue: not-a-ticket\n"));
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Source-issue/);
});

test("FAFF-910: a blank Ratified-by: is a malformed tradeoff, not a precedent fall-through", () => {
  const root = tmpRepo("## Blank rb\n- Chosen: x\n- Rationale: y\n- Scope: s\n- Source-issue: FAFF-910\n- Ratified-by: \n- Date: 2026-08-28\n");
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Ratified-by/);
});

// --- in-process: the module's former --selftest, one test per case ----------------------------------

const PINO_ENTRY =
  "## Logging library\n" +
  "- Chosen: pino\n" +
  "- Rationale: pino is the house structured-JSON logger.\n" +
  "- Scope: all backend services.\n" +
  "- Matches: pino vs winston; logging library\n" +
  "- Date: 2026-07-11\n";
const AMBIGUOUS_ENTRIES =
  "## Logging library\n- Chosen: pino\n- Rationale: r\n- Scope: s\n- Matches: which logger\n- Date: 2026-07-11\n\n" +
  "## Logging library take two\n- Chosen: bunyan\n- Rationale: r2\n- Scope: s2\n- Matches: which logger\n- Date: 2026-07-12\n";
const BLANK_CHOSEN = "## Blank chosen\n- Chosen: \n- Rationale: pino is the house logger\n- Scope: s\n- Matches: blank chosen\n- Date: 2026-07-11\n";
const BLANK_RATIFIED_BY =
  "## Blank ratified-by\n- Chosen: x\n- Rationale: y\n- Scope: s\n- Source-issue: FAFF-910\n- Ratified-by: \n- Date: 2026-08-28\n";
const TRADEOFF_WITH_MATCHES = RATIFIED_TRADEOFF.replace("- Date: 2026-08-28\n", "- Matches: single region health\n- Date: 2026-08-28\n");
const LOOP_TRADEOFF = RATIFIED_TRADEOFF.replace("- Ratified-by: human\n", "- Ratified-by: loop\n");
const LIVE_INTENT =
  "## Decisions-register intent\n" +
  "- topic: pino vs winston\n" +
  "- Chosen: pino\n" +
  "- Rationale: house structured-JSON logger.\n" +
  "- Scope: all backend services.\n" +
  "- Matches: pino vs winston\n";

// A register root holding `body` (no register for null), removed when the test ends.
function registerRoot(t, body) {
  const root = tmpRepo(body);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const assertFlagged = (problems, pattern) =>
  assert.ok(problems.some((p) => pattern.test(p)), `no problem matches ${pattern}: ${JSON.stringify(problems)}`);

test("match: exact-equal hit returns the entry", (t) => {
  const hit = matchDecision(listEntries(registerRoot(t, PINO_ENTRY)), "pino vs winston");
  assert.ok(hit);
  assert.equal(hit.id, "logging-library");
  assert.equal(hit.chosen, "pino");
});

test("match: normalizes case/whitespace before comparing", (t) => {
  assert.notEqual(matchDecision(listEntries(registerRoot(t, PINO_ENTRY)), "  Pino   VS Winston  "), null);
});

test("match: no declared key -> no-match", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, PINO_ENTRY)), "redis vs memcached"), null);
});

test("match: containment never fires (equality only)", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, PINO_ENTRY)), "structured logging library for the audit subsystem"), null);
});

test("match: 2+ equal-matching entries -> no-match (never a guess)", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, AMBIGUOUS_ENTRIES)), "which logger"), null);
});

test("listEntries: absent docs/decisions.md -> empty list", (t) => {
  assert.equal(listEntries(registerRoot(t, null)).length, 0);
});

test("match: absent register -> clean no-match", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, null)), "anything"), null);
});

test("list: parses 1 entry with expected fields", (t) => {
  const entries = listEntries(registerRoot(t, PINO_ENTRY));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "logging-library");
  assert.equal(entries[0].date, "2026-07-11");
});

test("FAFF-850: blank Chosen reads back null, not the Rationale line", (t) => {
  assert.equal(listEntries(registerRoot(t, BLANK_CHOSEN))[0].chosen, null);
});

test("FAFF-850: blank Chosen did not steal the next field", (t) => {
  assert.equal(listEntries(registerRoot(t, BLANK_CHOSEN))[0].rationale, "pino is the house logger");
});

test("validate: clean entry -> no problems", (t) => {
  assert.deepEqual(validateEntries(listEntries(registerRoot(t, PINO_ENTRY))), []);
});

test("validate: missing Scope field flagged", (t) => {
  const root = registerRoot(t, "## Storage engine\n- Chosen: postgres\n- Rationale: r\n- Matches: db choice\n- Date: 2026-07-11\n");
  assertFlagged(validateEntries(listEntries(root)), /Scope/);
});

test("validate: empty Matches flagged", (t) => {
  const root = registerRoot(t, "## Storage engine\n- Chosen: postgres\n- Rationale: r\n- Scope: s\n- Date: 2026-07-11\n");
  assertFlagged(validateEntries(listEntries(root)), /Matches must be non-empty/);
});

test("validate: duplicate citation id flagged", (t) => {
  const root = registerRoot(t,
    "## Logging Library\n- Chosen: pino\n- Rationale: r\n- Scope: s\n- Matches: m1\n- Date: 2026-07-11\n\n" +
    "## logging library\n- Chosen: bunyan\n- Rationale: r2\n- Scope: s2\n- Matches: m2\n- Date: 2026-07-12\n");
  assertFlagged(validateEntries(listEntries(root)), /duplicate citation id/);
});

test("FAFF-910: a Ratified-by line makes kind ratified_tradeoff", (t) => {
  assert.equal(listEntries(registerRoot(t, RATIFIED_TRADEOFF))[0].kind, "ratified_tradeoff");
});

test("FAFF-910: valid tradeoff has no validation problems", (t) => {
  assert.deepEqual(validateTradeoff(listEntries(registerRoot(t, RATIFIED_TRADEOFF))[0]), []);
});

test("FAFF-910: validateEntries clean on a valid tradeoff", (t) => {
  assert.deepEqual(validateEntries(listEntries(registerRoot(t, RATIFIED_TRADEOFF))), []);
});

test("FAFF-910: listRatifiedTradeoffs returns the human tradeoff", (t) => {
  const honourable = listRatifiedTradeoffs(registerRoot(t, RATIFIED_TRADEOFF));
  assert.equal(honourable.length, 1);
  assert.equal(honourable[0].id, "single-region-health-readout");
  assert.equal(honourable[0].source_issue, "FAFF-910");
});

test("FAFF-910: matchDecision ignores a tradeoff (even if it declared Matches)", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, RATIFIED_TRADEOFF)), "single-region health readout"), null);
});

test("FAFF-910: no Ratified-by line -> kind precedent", (t) => {
  assert.equal(listEntries(registerRoot(t, PINO_ENTRY))[0].kind, "precedent");
});

test("FAFF-910: precedent still matches by topic", (t) => {
  assert.notEqual(matchDecision(listEntries(registerRoot(t, PINO_ENTRY)), "pino vs winston"), null);
});

test("FAFF-910: a tradeoff with Matches is absent from matchDecision", (t) => {
  assert.equal(matchDecision(listEntries(registerRoot(t, TRADEOFF_WITH_MATCHES)), "single region health"), null);
});

test("FAFF-910: a tradeoff with Matches still validates + is honourable", (t) => {
  assert.equal(listRatifiedTradeoffs(registerRoot(t, TRADEOFF_WITH_MATCHES)).length, 1);
});

test("FAFF-910: blank Ratified-by: is still kind ratified_tradeoff (lexical presence)", (t) => {
  assert.equal(listEntries(registerRoot(t, BLANK_RATIFIED_BY))[0].kind, "ratified_tradeoff");
});

test("FAFF-910: blank Ratified-by: fails validation as a malformed tradeoff", (t) => {
  assertFlagged(validateTradeoff(listEntries(registerRoot(t, BLANK_RATIFIED_BY))[0]), /blank or missing Ratified-by/);
});

test("FAFF-910: blank Ratified-by: is not honourable", (t) => {
  assert.equal(listRatifiedTradeoffs(registerRoot(t, BLANK_RATIFIED_BY)).length, 0);
});

test("FAFF-910: Ratified-by: loop is refused and names FAFF-922", (t) => {
  assertFlagged(validateTradeoff(listEntries(registerRoot(t, LOOP_TRADEOFF))[0]), /FAFF-922/);
});

test("FAFF-910: Ratified-by: loop is not honourable", (t) => {
  assert.equal(listRatifiedTradeoffs(registerRoot(t, LOOP_TRADEOFF)).length, 0);
});

test("FAFF-910: a bad Source-issue is flagged", (t) => {
  const root = registerRoot(t, RATIFIED_TRADEOFF.replace("- Source-issue: FAFF-910\n", "- Source-issue: not-a-ticket\n"));
  assertFlagged(validateTradeoff(listEntries(root)[0]), /Source-issue/);
});

test("FAFF-910: duplicate citation id across a precedent and a tradeoff is flagged", (t) => {
  const root = registerRoot(t,
    "## Shared topic\n- Chosen: a\n- Rationale: r\n- Scope: s\n- Matches: k\n- Date: 2026-08-28\n\n" +
    "## shared topic\n- Chosen: b\n- Rationale: r2\n- Scope: s2\n- Source-issue: FAFF-910\n- Ratified-by: human\n- Date: 2026-08-28\n");
  assertFlagged(validateEntries(listEntries(root)), /duplicate citation id/);
});

test("kebabSlug kebabs a topic heading", () => {
  assert.equal(kebabSlug("Logging library!"), "logging-library");
});

test("classifyIntentComment: an intent comment with no marker line is live", () => {
  const r = classifyIntentComment(LIVE_INTENT);
  assert.equal(r.kind, "intent");
  assert.equal(r.status, "live");
});

test("classifyIntentComment: a marker line makes it superseded", () => {
  const r = classifyIntentComment(LIVE_INTENT + "\n> Superseded 2026-09-01 (FAFF-929): design dropped the sha256 digest\n");
  assert.equal(r.kind, "intent");
  assert.equal(r.status, "superseded");
});

test("classifyIntentComment: a '(superseded)' heading suffix alone (no marker line) is still live; the marker line, not the suffix, is authoritative", () => {
  const r = classifyIntentComment("## Decisions-register intent (superseded)\n- topic: x\n- Chosen: y\n");
  assert.equal(r.kind, "intent");
  assert.equal(r.status, "live");
});

test("classifyIntentComment: an unrelated comment (e.g. ADR promotion) is not-intent", () => {
  const r = classifyIntentComment("## ADR promotion intent\n- Decision: use pino\n");
  assert.equal(r.kind, "not-intent");
  assert.equal(r.status, null);
});

test("classifyIntentComment: empty/absent body is not-intent, never throws", () => {
  assert.equal(classifyIntentComment("").kind, "not-intent");
});
