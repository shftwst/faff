// FAFF-219 (Split A of FAFF-217) — `faff contain`: the subtree-of-mandate
// containment primitive. Answers `parent ∈ subtree(mandate)` by walking the
// AGENT-SUPPLIED ancestry (--ancestry) from <parent> up to <mandate>:
// contained (exit 0) / outward (exit 3, fail-closed) / usage (exit 2). PURE —
// zero tracker/network calls (parity with eligible/next/intakecheck). Drives the
// real entrypoint, like intakecheck.test.mjs.
//
// FAFF-222 generalizes the mandate from issue-only to issue|project|initiative and
// the ancestry from an untyped {id, parentId} chain to a TYPED superset
// {id, type?, parentId?, projectId?, initiativeId?} walked across mixed-graph
// containment edges. The FAFF-219 cases below use the untyped form and must keep
// passing UNCHANGED (backward compat); the FAFF-222 block adds the typed cases.
// The subtree-walk and run-id tables call subtreeContains and isSafeRunId directly, one test per row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { CONTAIN_ROOT, isSafeRunId, subtreeContains } from "../plugin/skills/faff/bin/lib/contain.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function run(...args) {
  const r = spawnSync("node", [CLI, ...args], { encoding: "utf8" });
  return { code: r.status ?? 1, out: (r.stdout ?? "").toString(), err: (r.stderr ?? "").toString() };
}

// FAFF-354: --record resolves the run dir off `findRoot()` (walks up from cwd looking
// for .git or .faff) — so these tests spawn with `cwd` pointed at a tmp dir carrying
// its own `.faff/runs/<run-id>/`, never the real repo's run history.
function runIn(cwd, ...args) {
  const r = spawnSync("node", [CLI, ...args], { cwd, encoding: "utf8" });
  return { code: r.status ?? 1, out: (r.stdout ?? "").toString(), err: (r.stderr ?? "").toString() };
}
function tmpRunDir(runId = "r1") {
  const root = mkdtempSync(join(tmpdir(), "faff-contain-record-"));
  mkdirSync(join(root, ".faff", "runs", runId), { recursive: true });
  return root;
}
// FAFF-219 untyped form: a list of [id, parentId] pairs → [{id, parentId}, ...].
const anc = (...pairs) => JSON.stringify(pairs.map(([id, parentId]) => ({ id, parentId })));
// FAFF-222 typed form: pass entry objects through verbatim → JSON array.
const tanc = (...entries) => JSON.stringify(entries);

// --- the pure subtree walk and the run-id guard, one test per table row ---

// Rows: [mandate, parent, ancestry, want]. A parent of CONTAIN_ROOT (null) models --root. An
// ancestry element is a legacy [id, parentId] pair (FAFF-219, an untyped issue edge) or a typed
// {id, type, parentId?, projectId?, initiativeId?} entry (FAFF-222).
const CONTAIN_SELFTEST_CASES = [
  // ---- FAFF-219 cases: legacy [id, parentId] pairs, UNCHANGED (backward-compat proof) ----
  // base case: mandate == parent (first child of the mandate) → contained
  ["M", "M", [], "contained"],
  // direct child: parent C, C.parentId = M → contained
  ["M", "C", [["C", "M"]], "contained"],
  // transitive descendant: G -> C -> M → contained
  ["M", "G", [["G", "C"], ["C", "M"]], "contained"],
  // out-of-subtree: parent under a different root → outward
  ["M", "U", [["U", "OTHER"]], "outward"],
  // ancestor of the mandate (expanding upward, sibling under same root) → outward
  ["M", "P", [["M", "P"]], "outward"],
  // intended new root (--root) → outward
  ["M", CONTAIN_ROOT, [], "outward"],
  // unknown/absent parentId (walk hits a link not in the chain) → outward (fail-closed)
  ["M", "X", [], "outward"],
  // parentId present but null (explicit root that isn't the mandate) → outward
  ["M", "R", [["R", null]], "outward"],
  // cycle in the supplied ancestry (A -> B -> A) → outward (visited guard, fail-closed)
  ["M", "A", [["A", "B"], ["B", "A"]], "outward"],
  // long contained chain terminating at the mandate → contained
  ["M", "L3", [["L3", "L2"], ["L2", "L1"], ["L1", "M"]], "contained"],
  // long chain that just misses (terminates at a non-mandate root) → outward
  ["M", "L3", [["L3", "L2"], ["L2", "L1"], ["L1", "ROOT"]], "outward"],

  // ---- FAFF-222 cases: typed mixed-graph edges (issue/project/initiative) ----
  // issue created directly under its mandate-PROJECT (top-level issue → projectId=P) → contained
  ["P", "I", [{ id: "I", type: "issue", projectId: "P" }], "contained"],
  // project created under its mandate-INITIATIVE (project → initiativeId=N) → contained (walk only)
  ["N", "Q", [{ id: "Q", type: "project", initiativeId: "N" }], "contained"],
  // sub-issue S whose parent issue I is in a DIFFERENT project Q → outward (S→I→Q≠P)
  ["P", "S", [{ id: "S", type: "issue", parentId: "I" }, { id: "I", type: "issue", projectId: "Q" }], "outward"],
  // parentId-DOMINANT: sub-issue S's OWN projectId differs, but parent I is in mandate-project P → contained (S→I→P)
  ["P", "S", [{ id: "S", type: "issue", parentId: "I", projectId: "OTHER" }, { id: "I", type: "issue", projectId: "P" }], "contained"],
  // node with no container edge of its kind (project, null initiativeId) and id ≠ mandate → outward (fail-closed)
  ["N", "Q", [{ id: "Q", type: "project", initiativeId: null }], "outward"],
  // initiative node (top of hierarchy, no edge) that isn't the mandate → outward
  ["N", "X", [{ id: "X", type: "initiative" }], "outward"],
  // transitive container chain issue→project→initiative all the way up to an initiative mandate → contained
  ["N", "I", [{ id: "I", type: "issue", projectId: "Q" }, { id: "Q", type: "project", initiativeId: "N" }], "contained"],
  // cycle across TYPED edges (project Q → initiative N → ... → project Q) → outward (visited guard)
  ["M", "Q", [{ id: "Q", type: "project", initiativeId: "N" }, { id: "N", type: "initiative" }], "outward"],
  // mixed typed + untyped entries in one ancestry: untyped C defaults to issue, chains C→M → contained
  ["M", "S", [{ id: "S", type: "issue", parentId: "C" }, ["C", "M"]], "contained"],
  // project mandate, base case mandate == parent (create directly under the mandate) → contained
  ["P", "P", [], "contained"],
];

// Turns an ancestry element into the entry the walk reads: a pair becomes an untyped issue
// entry, a typed object keeps its fields. parseAncestry does the same for the CLI.
function containSelftestEntries(ancestry) {
  const m = new Map();
  for (const e of ancestry) {
    if (Array.isArray(e)) {
      const [id, parentId] = e;
      m.set(id, { id, type: "issue", parentId: typeof parentId === "string" ? parentId : null, projectId: null, initiativeId: null });
    } else {
      m.set(e.id, {
        id: e.id,
        type: e.type || "issue",
        parentId: typeof e.parentId === "string" ? e.parentId : null,
        projectId: typeof e.projectId === "string" ? e.projectId : null,
        initiativeId: typeof e.initiativeId === "string" ? e.initiativeId : null,
      });
    }
  }
  return m;
}

for (const [mandate, parent, ancestry, want] of CONTAIN_SELFTEST_CASES) {
  const p = parent === CONTAIN_ROOT ? "--root" : parent;
  test(`mandate=${mandate} parent=${p} ancestry=${JSON.stringify(ancestry)} → ${want}`, () => {
    assert.equal(subtreeContains(mandate, parent, containSelftestEntries(ancestry)), want);
  });
}

// FAFF-354: isSafeRunId is the pure traversal-guard predicate behind --record's usage
// check. Rows: [runId, want].
const ISSAFE_RUNID_CASES = [
  ["smoke", true],
  ["run-20260712-171150-beepboop-full", true],
  ["", false],
  ["../evil", false],
  ["a/../b", false],
  ["nested/path", false],
  ["nested\\path", false],
  ["..", false],
  [null, false],
  [undefined, false],
  [`run${String.fromCharCode(0)}trav`, false], // embedded NUL; control-char guard
  [`run${String.fromCharCode(10)}trav`, false], // embedded newline; control-char guard
];
for (const [runId, want] of ISSAFE_RUNID_CASES) {
  test(`isSafeRunId(${JSON.stringify(runId)}) → ${want}`, () => {
    assert.equal(isSafeRunId(runId), want);
  });
}

test("direct child is contained, exit 0 (C.parentId = M)", () => {
  const r = run("contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]));
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("transitive descendant is contained (G -> C -> M)", () => {
  const r = run("contain", "M", "--parent", "G", "--ancestry", anc(["G", "C"], ["C", "M"]));
  assert.equal(r.code, 0);
});

test("base case mandate == parent is contained without ancestry", () => {
  const r = run("contain", "M", "--parent", "M");
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("out-of-subtree parent is outward, exit 3 (fail-closed)", () => {
  const r = run("contain", "M", "--parent", "U", "--ancestry", anc(["U", "OTHER_ROOT"]));
  assert.equal(r.code, 3);
  assert.match(r.out, /outward/);
});

test("the mandate's ancestor (expanding upward) is outward", () => {
  // parent P is the mandate's parent — deepening would go down, not up.
  const r = run("contain", "M", "--parent", "P", "--ancestry", anc(["M", "P"]));
  assert.equal(r.code, 3);
});

test("--root (intended new root) is outward, exit 3", () => {
  const r = run("contain", "M", "--root");
  assert.equal(r.code, 3);
  assert.match(r.out, /outward/);
  assert.match(r.out, /new root/);
});

test("unknown/absent parentId is outward (fail-closed)", () => {
  // X has no entry in the supplied chain → the link is unknown → outward.
  const r = run("contain", "M", "--parent", "X", "--ancestry", anc(["Z", "M"]));
  assert.equal(r.code, 3);
});

test("explicit null parentId (a root that isn't the mandate) is outward", () => {
  const r = run("contain", "M", "--parent", "R", "--ancestry", anc(["R", null]));
  assert.equal(r.code, 3);
});

test("a cycle in the supplied ancestry is outward (visited guard, fail-closed)", () => {
  const r = run("contain", "M", "--parent", "A", "--ancestry", anc(["A", "B"], ["B", "A"]));
  assert.equal(r.code, 3);
});

test("--json emits the structured verdict for contained", () => {
  const r = run("contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]), "--json");
  assert.equal(r.code, 0);
  const o = JSON.parse(r.out);
  assert.deepEqual(o, { mandate: "M", parent: "C", root: false, verdict: "contained" });
});

test("--json emits the structured verdict for an outward root", () => {
  const r = run("contain", "M", "--root", "--json");
  assert.equal(r.code, 3);
  const o = JSON.parse(r.out);
  assert.deepEqual(o, { mandate: "M", parent: null, root: true, verdict: "outward" });
});

// --- usage / malformed-args (exit 2, never a silent verdict) ---

test("missing mandate is a usage error (exit 2)", () => {
  assert.equal(run("contain").code, 2);
});

test("neither --parent nor --root is a usage error (exit 2)", () => {
  const r = run("contain", "M");
  assert.equal(r.code, 2);
  assert.match(r.err, /exactly one of --parent .* or --root/);
});

test("--parent and --root together is a usage error (exit 2)", () => {
  const r = run("contain", "M", "--parent", "C", "--root");
  assert.equal(r.code, 2);
  assert.match(r.err, /mutually exclusive/);
});

test("malformed --ancestry JSON is a usage error, no verdict (exit 2)", () => {
  const r = run("contain", "M", "--parent", "C", "--ancestry", "not json");
  assert.equal(r.code, 2);
  assert.match(r.err, /JSON array/);
});

test("--ancestry that isn't an array is a usage error (exit 2)", () => {
  const r = run("contain", "M", "--parent", "C", "--ancestry", '{"id":"C"}');
  assert.equal(r.code, 2);
});

test("a non-root --parent (≠ mandate) with no ancestry is a usage error (exit 2)", () => {
  // Can't compute containment for a real parent without the chain → fail loud,
  // never silently outward.
  const r = run("contain", "M", "--parent", "C");
  assert.equal(r.code, 2);
  assert.match(r.err, /--ancestry .* is required/);
});

test("a dangling value flag is a usage error (exit 2)", () => {
  // FAFF-576: dangling value-flags are now caught by the shared argv parser as missing-value
  // ("flag --parent requires a value"); exit 2 is unchanged, only the wording is sharper.
  const r = run("contain", "M", "--parent", "--ancestry", anc(["C", "M"]));
  assert.equal(r.code, 2);
  assert.match(r.err, /needs a value|missing-value|requires a value/);
});

test("the command is PURE — no tracker/network call (smoke: succeeds offline)", () => {
  // No tracker env, no network — a real verdict still computes from the supplied
  // ancestry alone. (The CLI makes no MCP call by construction.)
  const r = run("contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]));
  assert.equal(r.code, 0);
});

// ===========================================================================
// FAFF-222 — container-level mandates (issue | project | initiative): typed
// AncestryEntry + the mixed-graph containment walk. The untyped cases above are
// the backward-compat contract and stay unchanged; these exercise the new edges.
// ===========================================================================

test("FAFF-222: issue created under its mandate-PROJECT is contained (top-level issue → projectId)", () => {
  // Mandate P is a project; intended parent I is a top-level issue whose projectId is P.
  const r = run("contain", "P", "--parent", "I", "--ancestry", tanc({ id: "I", type: "issue", projectId: "P" }));
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: project created under its mandate-INITIATIVE is contained (project → initiativeId)", () => {
  // Mandate N is an initiative; intended parent Q is a project whose initiativeId is N.
  // (The walk computes containment regardless of the autonomous ceiling — that's a wiring policy.)
  const r = run("contain", "N", "--parent", "Q", "--ancestry", tanc({ id: "Q", type: "project", initiativeId: "N" }));
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: sub-issue whose parent issue is in a DIFFERENT project is outward (S→I→Q≠P)", () => {
  const r = run("contain", "P", "--parent", "S", "--ancestry",
    tanc({ id: "S", type: "issue", parentId: "I" }, { id: "I", type: "issue", projectId: "Q" }));
  assert.equal(r.code, 3);
  assert.match(r.out, /outward/);
});

test("FAFF-222: parentId-DOMINANT — sub-issue's own projectId differs but its parent is in mandate-project P → contained (S→I→P)", () => {
  // S.projectId = OTHER, but S.parentId = I and I.projectId = P. parentId is climbed first,
  // so S lives under I's subtree under P. The ADR-promoted membership rule.
  const r = run("contain", "P", "--parent", "S", "--ancestry",
    tanc({ id: "S", type: "issue", parentId: "I", projectId: "OTHER" }, { id: "I", type: "issue", projectId: "P" }));
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: node with no container edge of its kind (project, null initiativeId) ≠ mandate is outward (fail-closed)", () => {
  const r = run("contain", "N", "--parent", "Q", "--ancestry", tanc({ id: "Q", type: "project", initiativeId: null }));
  assert.equal(r.code, 3);
  assert.match(r.out, /outward/);
});

test("FAFF-222: an initiative node (top of hierarchy, no edge) that isn't the mandate is outward", () => {
  const r = run("contain", "N", "--parent", "X", "--ancestry", tanc({ id: "X", type: "initiative" }));
  assert.equal(r.code, 3);
});

test("FAFF-222: transitive issue→project→initiative chain up to an initiative mandate is contained", () => {
  const r = run("contain", "N", "--parent", "I", "--ancestry",
    tanc({ id: "I", type: "issue", projectId: "Q" }, { id: "Q", type: "project", initiativeId: "N" }));
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: a cycle across TYPED edges is outward (visited guard, fail-closed)", () => {
  // Q (project) → N (initiative); N has no edge but we point it back implicitly by reusing
  // a project node with the same id chain would loop — model an explicit cross-type cycle:
  const r = run("contain", "M", "--parent", "Q", "--ancestry",
    tanc({ id: "Q", type: "project", initiativeId: "N" }, { id: "N", type: "project", initiativeId: "Q" }));
  assert.equal(r.code, 3);
  assert.match(r.out, /outward/);
});

test("FAFF-222: mixed typed + untyped entries in one ancestry — untyped defaults to issue (S→C→M contained)", () => {
  const r = run("contain", "M", "--parent", "S", "--ancestry",
    '[{"id":"S","type":"issue","parentId":"C"},{"id":"C","parentId":"M"}]');
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: a project-mandate base case (parent == mandate) is contained without ancestry", () => {
  const r = run("contain", "P", "--parent", "P");
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
});

test("FAFF-222: an unknown type value is a usage error, no verdict (exit 2)", () => {
  const r = run("contain", "M", "--parent", "X", "--ancestry", tanc({ id: "X", type: "epic" }));
  assert.equal(r.code, 2);
  assert.match(r.err, /type/);
});

test("FAFF-222: --json shape is byte-identical for a typed contained verdict (no new fields)", () => {
  const r = run("contain", "P", "--parent", "I", "--ancestry", tanc({ id: "I", type: "issue", projectId: "P" }), "--json");
  assert.equal(r.code, 0);
  const o = JSON.parse(r.out);
  assert.deepEqual(o, { mandate: "P", parent: "I", root: false, verdict: "contained" });
});

// ===========================================================================
// FAFF-354 — hardening against agent-supplied ancestry: `--record <run-id>` binds
// each verdict to the exact payload it was computed from via a `containment-check`
// event; `--phase` tags that event; both are purely additive (no --record ⇒
// byte-identical to every case above).
// ===========================================================================

test("FAFF-354: --record happy path — verdict/exit unchanged, one containment-check event appended", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]), "--record", "r1");
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
  const raw = readFileSync(join(root, ".faff", "runs", "r1", "events.jsonl"), "utf8").trim();
  const ev = JSON.parse(raw);
  assert.equal(ev.schema, 2); // FAFF-564: the chained envelope
  assert.match(ev.prev, /^[0-9a-f]{64}$/);
  assert.equal(ev.run_id, "r1");
  assert.equal(ev.seq, 0);
  assert.equal(ev.phase, "run");
  assert.equal(ev.type, "containment-check");
  assert.equal(ev.issue, "M");
  assert.deepEqual(ev.data, { mandate: "M", parent: "C", root: false, ancestry_raw: anc(["C", "M"]), verdict: "contained", exit: 0 });
});

test("FAFF-354: --record on an outward verdict records verdict:outward, exit:3 unchanged", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "M", "--root", "--record", "r1", "--phase", "tidy");
  assert.equal(r.code, 3);
  const ev = JSON.parse(readFileSync(join(root, ".faff", "runs", "r1", "events.jsonl"), "utf8").trim());
  assert.equal(ev.phase, "tidy");
  assert.deepEqual(ev.data, { mandate: "M", parent: null, root: true, ancestry_raw: null, verdict: "outward", exit: 3 });
});

test("FAFF-354: --record with a missing run dir → exit 2, no verdict printed, nothing appended", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-contain-record-")); // .faff/runs/nope never created
  const r = runIn(root, "contain", "M", "--parent", "M", "--record", "nope");
  assert.equal(r.code, 2);
  assert.match(r.err, /run dir missing/);
  assert.doesNotMatch(r.out, /contained|outward/);
  assert.equal(existsSync(join(root, ".faff", "runs", "nope", "events.jsonl")), false);
});

test("FAFF-354: --phase outside EVENT_PHASES is a usage error, no verdict, nothing appended", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "M", "--parent", "M", "--record", "r1", "--phase", "bogus");
  assert.equal(r.code, 2);
  assert.match(r.err, /--phase must be one of/);
  assert.equal(existsSync(join(root, ".faff", "runs", "r1", "events.jsonl")), false);
});

test("FAFF-354: --phase without --record is a usage error (exit 2)", () => {
  const r = run("contain", "M", "--parent", "M", "--phase", "tidy");
  assert.equal(r.code, 2);
  assert.match(r.err, /--phase only makes sense alongside --record/);
});

// FAFF-494: `plot` is a first-class event phase — the autonomous plot re-entry
// harness records each write-time containment-check with `--phase plot`, so audit
// can recompute-and-compare the pass's creates. Before FAFF-494 `--phase plot`
// exited 2 ("must be one of run, tidy, prep, build"); it is now accepted and tags
// the recorded containment-check event `phase: "plot"`, identical mechanics to the
// other phases.
test("FAFF-494: --phase plot is accepted and tags the recorded containment-check event", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "R", "--parent", "R", "--record", "r1", "--phase", "plot");
  assert.equal(r.code, 0);
  assert.match(r.out, /contained/);
  const ev = JSON.parse(readFileSync(join(root, ".faff", "runs", "r1", "events.jsonl"), "utf8").trim());
  assert.equal(ev.phase, "plot");
  assert.equal(ev.type, "containment-check");
  assert.deepEqual(ev.data, { mandate: "R", parent: "R", root: false, ancestry_raw: null, verdict: "contained", exit: 0 });
});

test("FAFF-354: --record with a run-id containing a path separator is a usage error (traversal guard)", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "M", "--parent", "M", "--record", "nested/path");
  assert.equal(r.code, 2);
  assert.match(r.err, /path separator/);
});

test("FAFF-354: --record with a '..' run-id segment is a usage error (traversal guard)", () => {
  const root = tmpRunDir("r1");
  const r = runIn(root, "contain", "M", "--parent", "M", "--record", "../evil");
  assert.equal(r.code, 2);
  assert.match(r.err, /path separator/);
});

test("FAFF-354: isSafeRunId rejects a control character (e.g. embedded NUL) in the run-id", async () => {
  // A real CLI invocation can never carry a NUL byte in argv — Node's own
  // child_process.spawnSync (and every POSIX shell) rejects/strips it before the
  // process even starts — so this exercises the pure predicate directly (the
  // in-process call path `cmdContain` is also exported for direct use).
  const { isSafeRunId } = await import("../plugin/skills/faff/bin/lib/contain.js");
  assert.equal(isSafeRunId(`run${String.fromCharCode(0)}trav`), false);
  assert.equal(isSafeRunId(`run${String.fromCharCode(10)}trav`), false);
});

test("FAFF-354: without --record, behaviour is byte-identical to before (back-compat)", () => {
  const r = run("contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]), "--json");
  assert.equal(r.code, 0);
  const o = JSON.parse(r.out);
  assert.deepEqual(o, { mandate: "M", parent: "C", root: false, verdict: "contained" });
});

test("FAFF-354: two --record calls into the same run append two events with monotonic seq", () => {
  const root = tmpRunDir("r1");
  runIn(root, "contain", "M", "--parent", "M", "--record", "r1");
  runIn(root, "contain", "M", "--parent", "C", "--ancestry", anc(["C", "M"]), "--record", "r1");
  const lines = readFileSync(join(root, ".faff", "runs", "r1", "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => l.seq), [0, 1]);
});
