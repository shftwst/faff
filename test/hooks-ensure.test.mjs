// FAFF-192 — `faff hooks-ensure`: idempotently register faff's Stop-hook command
// set into .claude/settings.json. Deterministic, non-destructive, byte-stable
// no-op when present, fail-loud on malformed JSON. The pure planner + identity +
// stale-bin + settings-key cases are the tests at the end of this file, one test per
// case, calling the module directly; the tests above them drive the real CLI against
// the filesystem (the I/O shell). The running faff bin serves all subcommands, so
// `skipped_stale` is exercised by the planner tests, not by the CLI tests.
// FAFF-434 extended the same registrar to a SECOND event array — hooks.PreToolUse,
// carrying the merge-fence Bash-matcher hook — registered alongside the Stop set
// in the same call/write; every "creates from empty" / "idempotent" assertion
// below now expects merge-fence in the mix too.
// FAFF-471 extended the Stop set itself to a THIRD member — sentrycheck (ADR-0065's
// assist watchdog locus) — so every assertion enumerating the family below now
// expects `["runcheck", "prepcheck", "sentrycheck", "merge-fence"]` (Stop-set order,
// then the PreToolUse set), the combined `added`/`already` order cmdHooksEnsure emits.
// FAFF-491 extended the PreToolUse set to a SECOND member — background-fence (the
// self-backgrounded-gate fence) — so every assertion enumerating the family below now
// expects `["runcheck", "prepcheck", "sentrycheck", "merge-fence", "background-fence"]`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { planStopHooks, planPreToolUseHooks, commandInvokesFaffHook, faffHookKeysIn } from "../plugin/skills/faff/bin/lib/hooks-ensure.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function run(args, { allowFail = false } = {}) {
  try { return { code: 0, out: execFileSync("node", [CLI, ...args], { encoding: "utf8" }) }; }
  catch (e) { if (!allowFail) throw e; return { code: e.status ?? 1, out: (e.stdout ?? "").toString(), err: (e.stderr ?? "").toString() }; }
}
function mkroot() { return mkdtempSync(join(tmpdir(), "hooks-ensure-")); }
function settingsPath(root) { return join(root, ".claude", "settings.json"); }
function localSettingsPath(root) { return join(root, ".claude", "settings.local.json"); }
function readSettings(root) { return JSON.parse(readFileSync(settingsPath(root), "utf8")); }
function readLocalSettings(root) { return JSON.parse(readFileSync(localSettingsPath(root), "utf8")); }
function stopCmds(s) { return (s.hooks?.Stop ?? []).flatMap((g) => (g.hooks ?? []).map((h) => h.command)); }
function preToolUseCmds(s) { return (s.hooks?.PreToolUse ?? []).flatMap((g) => (g.hooks ?? []).map((h) => h.command)); }

test("creates settings.json with all six faff Stop hooks + the PreToolUse merge-fence + background-fence when absent", () => {
  const root = mkroot();
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.equal(r.created, true);
    assert.deepEqual(r.added, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    const s = readSettings(root);
    const cmds = stopCmds(s);
    assert.ok(cmds.some((c) => /faff runcheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff prepcheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff sentrycheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff inflightcheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff resumecheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff turncheck --hook/.test(c)));
    const preCmds = preToolUseCmds(s);
    assert.ok(preCmds.some((c) => /faff merge-fence --hook/.test(c)));
    assert.ok(preCmds.some((c) => /faff background-fence --hook/.test(c)));
    // FAFF-530: a Bash-matcher group (both fences) and a distinct Monitor-matcher group (background-fence only)
    const bashG = s.hooks.PreToolUse.find((g) => g.matcher === "Bash");
    const monitorG = s.hooks.PreToolUse.find((g) => g.matcher === "Monitor");
    assert.ok(bashG && bashG.hooks.some((h) => /faff merge-fence --hook/.test(h.command)) && bashG.hooks.some((h) => /faff background-fence --hook/.test(h.command)), "Bash group carries both fences");
    assert.ok(monitorG && monitorG.hooks.length === 1 && /faff background-fence --hook/.test(monitorG.hooks[0].command), "Monitor group carries only background-fence");
    assert.ok(!monitorG.hooks.some((h) => /faff merge-fence --hook/.test(h.command)), "merge-fence never joins the Monitor group");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("idempotent: a second run adds nothing and does not rewrite the file (byte-identical)", () => {
  const root = mkroot();
  try {
    run(["hooks-ensure", "--root", root]);
    const before = readFileSync(settingsPath(root));
    const mtimeBefore = statSync(settingsPath(root)).mtimeMs;
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.already, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.deepEqual(readFileSync(settingsPath(root)), before, "content unchanged");
    assert.equal(statSync(settingsPath(root)).mtimeMs, mtimeBefore, "not rewritten");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adds the missing commands, normalizes a present-but-divergent path, preserves other settings + hooks (FAFF-200/434/471/491)", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify({
    permissions: { allow: ["Bash(git status:*)"] },
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "/some/path/faff runcheck --hook" }] }],
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo hi" }] }],
    },
  }, null, 2) + "\n");
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.deepEqual(r.added, ["prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.deepEqual(r.already, ["runcheck"]);
    assert.deepEqual(r.normalized, ["runcheck"], "the divergent-path runcheck command is normalized to canonical");
    const s = readSettings(root);
    assert.deepEqual(s.permissions, { allow: ["Bash(git status:*)"] }, "unrelated settings preserved");
    // FAFF-530: both fences join the EXISTING Bash group; a NEW Monitor group is added → two groups total
    assert.equal(s.hooks.PreToolUse.length, 2, "existing Bash group + one new Monitor group");
    const bashG = s.hooks.PreToolUse.find((g) => g.matcher === "Bash");
    const monitorG = s.hooks.PreToolUse.find((g) => g.matcher === "Monitor");
    assert.deepEqual(bashG.hooks[0], { type: "command", command: "echo hi" }, "the pre-existing PreToolUse hook is preserved, not clobbered");
    assert.ok(bashG.hooks.some((c) => /faff merge-fence --hook/.test(c.command)), "merge-fence appended alongside it");
    assert.ok(bashG.hooks.some((c) => /faff background-fence --hook/.test(c.command)), "background-fence appended alongside it");
    assert.ok(monitorG.hooks.length === 1 && /faff background-fence --hook/.test(monitorG.hooks[0].command), "Monitor group carries only background-fence");
    const cmds = stopCmds(s);
    assert.ok(!cmds.includes("/some/path/faff runcheck --hook"), "divergent runcheck path rewritten, not left in place");
    assert.equal(cmds.filter((c) => /faff runcheck --hook/.test(c)).length, 1, "no duplicate runcheck");
    assert.ok(cmds.includes(`${r.bin} runcheck --hook`), "runcheck normalized to the resolved-bin canonical form");
    assert.ok(cmds.some((c) => /faff prepcheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff sentrycheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff inflightcheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff resumecheck --hook/.test(c)));
    assert.ok(cmds.some((c) => /faff turncheck --hook/.test(c)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("normalizes drift then no-ops: corrupt a canonical command's path, re-run normalizes it, third run is byte-stable (FAFF-200)", () => {
  const root = mkroot();
  try {
    const first = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    const bin = first.bin;
    // Simulate path drift on the prepcheck command (e.g. a hand-wired absolute-repo path).
    const s = readSettings(root);
    for (const g of s.hooks.Stop) for (const h of g.hooks) if (/prepcheck/.test(h.command)) h.command = "/divergent/repo/path/faff prepcheck --hook";
    writeFileSync(settingsPath(root), JSON.stringify(s, null, 2) + "\n");
    // Re-run heals the drift, adds nothing (both fences already registered+canonical from `first`).
    const r2 = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.deepEqual(r2.added, []);
    assert.deepEqual(r2.normalized, ["prepcheck"]);
    const cmds = stopCmds(readSettings(root));
    assert.ok(cmds.includes(`${bin} prepcheck --hook`), "prepcheck restored to canonical");
    assert.ok(!cmds.includes("/divergent/repo/path/faff prepcheck --hook"));
    // Third run: present + canonical → byte-stable no-op.
    const before = readFileSync(settingsPath(root));
    const r3 = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.deepEqual(r3.normalized, []);
    assert.deepEqual(r3.added, []);
    assert.deepEqual(readFileSync(settingsPath(root)), before, "third run byte-identical");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--dry-run reports a normalization (Stop) and an addition (inflightcheck + resumecheck + sentrycheck + PreToolUse fences) but writes nothing (FAFF-200/471/491)", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify({
    hooks: { Stop: [{ hooks: [
      { type: "command", command: "/x/faff runcheck --hook" },
      { type: "command", command: "/x/faff prepcheck --hook" },
    ] }] },
  }, null, 2) + "\n");
  const before = readFileSync(settingsPath(root));
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--dry-run", "--json"]).out);
    assert.deepEqual(r.added, ["inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], "inflightcheck + sentrycheck + turncheck are wholly absent → fresh adds, not normalizes; no PreToolUse block yet → both fences in the Bash group + the Monitor group");
    assert.deepEqual(r.normalized, ["runcheck", "prepcheck"]);
    assert.deepEqual(readFileSync(settingsPath(root)), before, "dry-run wrote nothing");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("treats a command present only in settings.local.json as present (no settings.json write)", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "settings.local.json"), JSON.stringify({
    hooks: {
      Stop: [{ hooks: [
        { type: "command", command: "faff runcheck --hook" },
        { type: "command", command: "faff prepcheck --hook" },
        { type: "command", command: "faff inflightcheck --hook" },
        { type: "command", command: "faff resumecheck --hook" },
        { type: "command", command: "faff sentrycheck --hook" },
        { type: "command", command: "faff turncheck --hook" },
      ] }],
      PreToolUse: [
        { matcher: "Bash", hooks: [
          { type: "command", command: "faff merge-fence --hook" },
          { type: "command", command: "faff background-fence --hook" },
        ] },
        { matcher: "Monitor", hooks: [
          { type: "command", command: "faff background-fence --hook" },
        ] },
      ],
    },
  }, null, 2) + "\n");
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.deepEqual(r.added, [], "all registrations present via local file → nothing to add (no double-registration)");
    assert.deepEqual(r.already, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.equal(existsSync(settingsPath(root)), false, "settings.json not created when nothing to add");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--dry-run reports the plan but writes nothing", () => {
  const root = mkroot();
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--dry-run", "--json"]).out);
    assert.deepEqual(r.added, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.equal(r.created, false, "dry-run never reports a creation");
    assert.equal(existsSync(settingsPath(root)), false, "no file written on dry-run");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("malformed settings.json fails loud (exit 2) and writes nothing", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  const bad = "{ not valid json";
  writeFileSync(settingsPath(root), bad);
  try {
    const r = run(["hooks-ensure", "--root", root], { allowFail: true });
    assert.equal(r.code, 2);
    assert.equal(readFileSync(settingsPath(root), "utf8"), bad, "malformed file left untouched");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// FAFF-434/491 — dedicated PreToolUse fence coverage mirroring the Stop-set tests above.
test("normalizes a divergent merge-fence path, adds the missing background-fence, preserves an unrelated PreToolUse group", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify({
    hooks: {
      Stop: [{ hooks: [
        { type: "command", command: "faff runcheck --hook" },
        { type: "command", command: "faff prepcheck --hook" },
      ] }],
      PreToolUse: [
        { matcher: "Read", hooks: [{ type: "command", command: "echo unrelated" }] },
        { matcher: "Bash", hooks: [{ type: "command", command: "/divergent/path/faff merge-fence --hook" }] },
      ],
    },
  }, null, 2) + "\n");
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    // sentrycheck (Stop) and background-fence (PreToolUse: Bash + Monitor groups) are both wholly
    // absent from this fixture → fresh adds (not normalizes); only merge-fence is present-but-divergent.
    assert.deepEqual(r.added, ["inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::background-fence", "Monitor::background-fence"]);
    // the fixture's Stop commands are the bare "faff <sub> --hook" form, which the resolved
    // (absolute-path) bin also normalizes — this test's focus is the PreToolUse behaviour,
    // asserted below via preCmds, so the full normalized set (merge-fence keyed by its Bash group) is expected.
    assert.deepEqual(r.normalized, ["runcheck", "prepcheck", "Bash::merge-fence"]);
    const s = readSettings(root);
    assert.deepEqual(s.hooks.PreToolUse[0], { matcher: "Read", hooks: [{ type: "command", command: "echo unrelated" }] }, "unrelated matcher group untouched");
    const preCmds = preToolUseCmds(s);
    assert.ok(!preCmds.includes("/divergent/path/faff merge-fence --hook"));
    assert.ok(preCmds.some((c) => /faff merge-fence --hook/.test(c) && c === `${r.bin} merge-fence --hook`));
    assert.ok(preCmds.some((c) => /faff background-fence --hook/.test(c) && c === `${r.bin} background-fence --hook`));
    // FAFF-530: the Monitor group was added carrying only background-fence
    const monitorG = s.hooks.PreToolUse.find((g) => g.matcher === "Monitor");
    assert.ok(monitorG && monitorG.hooks.length === 1 && /faff background-fence --hook/.test(monitorG.hooks[0].command), "Monitor group added with background-fence only");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// FAFF-1062 — `--local` redirects the WRITE target to settings.local.json.
// Presence is still read from BOTH files (union-presence), so a hook already
// registered in settings.json is never duplicated into settings.local.json.
// ---------------------------------------------------------------------------

test("--local creates settings.local.json (not settings.json) with all hooks when absent", () => {
  const root = mkroot();
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--local", "--json"]).out);
    assert.equal(r.path, localSettingsPath(root));
    assert.equal(r.created, true);
    assert.deepEqual(r.added, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.equal(existsSync(settingsPath(root)), false, "--local must not create settings.json");
    const s = readLocalSettings(root);
    const cmds = stopCmds(s);
    assert.ok(cmds.some((c) => /faff runcheck --hook/.test(c)));
    const preCmds = preToolUseCmds(s);
    assert.ok(preCmds.some((c) => /faff merge-fence --hook/.test(c)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--local: a hook already present in settings.json is NOT duplicated into settings.local.json (union-presence)", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify({
    hooks: {
      Stop: [{ hooks: [
        { type: "command", command: "faff runcheck --hook" },
        { type: "command", command: "faff prepcheck --hook" },
        { type: "command", command: "faff inflightcheck --hook" },
        { type: "command", command: "faff resumecheck --hook" },
        { type: "command", command: "faff sentrycheck --hook" },
        { type: "command", command: "faff turncheck --hook" },
      ] }],
      PreToolUse: [
        { matcher: "Bash", hooks: [
          { type: "command", command: "faff merge-fence --hook" },
          { type: "command", command: "faff background-fence --hook" },
        ] },
        { matcher: "Monitor", hooks: [
          { type: "command", command: "faff background-fence --hook" },
        ] },
      ],
    },
  }, null, 2) + "\n");
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--local", "--json"]).out);
    assert.deepEqual(r.added, [], "everything already present via the shared file → nothing to add locally");
    assert.deepEqual(r.already, ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]);
    assert.equal(existsSync(localSettingsPath(root)), false, "settings.local.json not created when nothing to add");
    // settings.json (the shared file) is untouched by a --local run that adds nothing.
    const s = readSettings(root);
    assert.equal(stopCmds(s).filter((c) => /faff runcheck --hook/.test(c)).length, 1, "no duplicate runcheck written anywhere");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--local adds only the hooks missing from BOTH files, into settings.local.json, leaving settings.json byte-unchanged", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  const before = JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "command", command: "faff runcheck --hook" }] }] },
  }, null, 2) + "\n";
  writeFileSync(settingsPath(root), before);
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--local", "--json"]).out);
    assert.deepEqual(r.already, ["runcheck"], "runcheck is present in the shared file, counted present");
    assert.ok(r.added.includes("prepcheck"), "prepcheck missing from both → added locally");
    assert.equal(readFileSync(settingsPath(root), "utf8"), before, "settings.json (shared) is byte-unchanged");
    const local = readLocalSettings(root);
    const cmds = stopCmds(local);
    assert.ok(cmds.some((c) => /faff prepcheck --hook/.test(c)), "prepcheck landed in settings.local.json");
    assert.ok(!cmds.some((c) => /faff runcheck --hook/.test(c)), "runcheck (already present in the shared file) is not duplicated locally");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("standard mode (no --local) still writes settings.json, unaffected by an existing settings.local.json (regression)", () => {
  const root = mkroot();
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(localSettingsPath(root), JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "command", command: "faff runcheck --hook" }] }] },
  }, null, 2) + "\n");
  try {
    const r = JSON.parse(run(["hooks-ensure", "--root", root, "--json"]).out);
    assert.equal(r.path, settingsPath(root));
    assert.deepEqual(r.already, ["runcheck"], "runcheck present via the local file counts as present");
    assert.ok(r.added.includes("prepcheck"));
    const s = readSettings(root);
    const cmds = stopCmds(s);
    assert.ok(cmds.some((c) => /faff prepcheck --hook/.test(c)));
    assert.ok(!cmds.some((c) => /faff runcheck --hook/.test(c)), "runcheck not duplicated into settings.json");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// The pure cases: planStopHooks and planPreToolUseHooks over in-memory settings, the identity
// test commandInvokesFaffHook, and faffHookKeysIn. No filesystem; one test per case.
// ---------------------------------------------------------------------------

const inv = (s) => `faff ${s} --hook`;

// [label, settings, present, served, +added, =already, skip, ~normalized] (canonical inv = "faff <sub> --hook")
// FAFF-471: sentrycheck joined FAFF_STOP_HOOKS as the third member; every case
// below carries it through served/present/added/skip so the table stays exact
// against the live three-member planner (a stale two-member fixture would pass
// vacuously by under-covering the new member, not by testing it).
// FAFF-884: inflightcheck is now the third FAFF_STOP_HOOKS member (order:
// runcheck, prepcheck, inflightcheck, sentrycheck); every fixture carries it
// through served/present/added/skip so the table stays exact against the live
// four-member planner (a stale three-member fixture would pass vacuously by
// under-covering the new member, not by testing it).
// FAFF-896: resumecheck is now the fourth FAFF_STOP_HOOKS member (order: runcheck,
// prepcheck, inflightcheck, resumecheck, sentrycheck, turncheck); every fixture carries
// it through served/present/added/skip so the table stays exact against the live SIX-member
// planner (a stale five-member fixture would pass vacuously by under-covering the new member).
const HOOKS_ENSURE_SELFTEST_CASES = [
  ["empty + all six served", {}, [], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], [], [], []],
  ["runcheck present (divergent path), the other five served",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/x/bin/faff runcheck --hook" }] }] } },
    ["runcheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck"], [], ["runcheck"]],
  ["all six present, canonical → no-op",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "faff runcheck --hook" }, { type: "command", command: "faff prepcheck --hook" }, { type: "command", command: "faff inflightcheck --hook" }, { type: "command", command: "faff resumecheck --hook" }, { type: "command", command: "faff sentrycheck --hook" }, { type: "command", command: "faff turncheck --hook" }] }] } },
    ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], [], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], [], []],
  ["stale bin serves none", {}, [], [], [], [], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], []],
  ["present-but-unserved counts present (not skipped); inflightcheck+resumecheck+sentrycheck+turncheck unserved → skipped",
    {}, ["prepcheck"], ["runcheck"], ["runcheck"], ["prepcheck"], ["inflightcheck", "resumecheck", "sentrycheck", "turncheck"], []],
  ["present-but-divergent-path → normalized (prepcheck); the other five added",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/abs/repo/path/faff prepcheck --hook" }] }] } },
    ["prepcheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["prepcheck"], [], ["prepcheck"]],
  ["inflightcheck present (divergent path), others served",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/z/bin/faff inflightcheck --hook" }] }] } },
    ["inflightcheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "resumecheck", "sentrycheck", "turncheck"], ["inflightcheck"], [], ["inflightcheck"]],
  ["resumecheck present (divergent path), others served",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/v/bin/faff resumecheck --hook" }] }] } },
    ["resumecheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "inflightcheck", "sentrycheck", "turncheck"], ["resumecheck"], [], ["resumecheck"]],
  ["sentrycheck present (divergent path), others served",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/y/bin/faff sentrycheck --hook" }] }] } },
    ["sentrycheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "turncheck"], ["sentrycheck"], [], ["sentrycheck"]],
  ["turncheck present (divergent path), others served",
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "/w/bin/faff turncheck --hook" }] }] } },
    ["turncheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck"], ["turncheck"], [], ["turncheck"]],
];

for (const [label, settings, present, served, wAdded, wAlready, wSkip, wNorm] of HOOKS_ENSURE_SELFTEST_CASES) {
  test(label, () => {
    const p = planStopHooks(settings, present, served, inv);
    assert.deepEqual(p.added, wAdded);
    assert.deepEqual(p.already, wAlready);
    assert.deepEqual(p.skipped_stale, wSkip);
    assert.deepEqual(p.normalized, wNorm ?? []);
  });
}

// FAFF-434/491/530: the PreToolUse-event sibling of HOOKS_ENSURE_SELFTEST_CASES, driving
// planPreToolUseHooks instead of planStopHooks; same [label, settings, present, served,
// +added, =already, skip, ~normalized] shape, but the present/added/already/skip/norm
// entries are now `"<matcher>::<sub>"` keys (FAFF-530: registration is matcher-scoped, so
// background-fence lands in BOTH the Bash and Monitor groups). `served` stays bare sub-names.
const HOOKS_ENSURE_PRE_TOOL_USE_SELFTEST_CASES = [
  ["empty + both served → Bash{merge,bg} + Monitor{bg} added", {}, [],
    ["merge-fence", "background-fence"],
    ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], [], [], []],
  ["present, canonical (both groups) → no-op",
    { hooks: { PreToolUse: [
      { matcher: "Bash", hooks: [{ type: "command", command: "faff merge-fence --hook" }, { type: "command", command: "faff background-fence --hook" }] },
      { matcher: "Monitor", hooks: [{ type: "command", command: "faff background-fence --hook" }] }] } },
    ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], ["merge-fence", "background-fence"],
    [], ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], [], []],
  ["present, divergent path (both groups) → all normalized",
    { hooks: { PreToolUse: [
      { matcher: "Bash", hooks: [{ type: "command", command: "/abs/repo/path/faff merge-fence --hook" }, { type: "command", command: "/abs/repo/path/faff background-fence --hook" }] },
      { matcher: "Monitor", hooks: [{ type: "command", command: "/abs/repo/path/faff background-fence --hook" }] }] } },
    ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], ["merge-fence", "background-fence"],
    [], ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], [],
    ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]],
  ["stale bin serves nothing → all three skipped", {}, [], [],
    [], [], ["Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"], []],
  ["MIGRATION: existing Bash group (both fences), no Monitor group → only Monitor::background-fence added",
    { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "faff merge-fence --hook" }, { type: "command", command: "faff background-fence --hook" }] }] } },
    ["Bash::merge-fence", "Bash::background-fence"], ["merge-fence", "background-fence"],
    ["Monitor::background-fence"], ["Bash::merge-fence", "Bash::background-fence"], [], []],
  ["Bash group has merge-fence only → Bash::background-fence + Monitor::background-fence added",
    { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "faff merge-fence --hook" }] }] } },
    ["Bash::merge-fence"], ["merge-fence", "background-fence"],
    ["Bash::background-fence", "Monitor::background-fence"], ["Bash::merge-fence"], [], []],
];

for (const [label, settings, present, served, wAdded, wAlready, wSkip, wNorm] of HOOKS_ENSURE_PRE_TOOL_USE_SELFTEST_CASES) {
  test(`PreToolUse: ${label}`, () => {
    const p = planPreToolUseHooks(settings, present, served, inv);
    assert.deepEqual(p.added, wAdded);
    assert.deepEqual(p.already, wAlready);
    assert.deepEqual(p.skipped_stale, wSkip);
    assert.deepEqual(p.normalized, wNorm ?? []);
  });
}

// structural: adding into {} builds one Stop group carrying the six command hooks
test("structural: {} → Stop group with 6 command hooks", () => {
  const built = planStopHooks({}, [], ["runcheck", "prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"], inv).nextSettings;
  const cmds = (((built.hooks || {}).Stop || [])[0] || {}).hooks || [];
  assert.equal(cmds.length, 6);
  for (const h of cmds) {
    assert.equal(h.type, "command");
    assert.match(h.command, /faff (runcheck|prepcheck|inflightcheck|resumecheck|sentrycheck|turncheck) --hook/);
  }
});

// structural (FAFF-530): adding into {} builds a Bash-matcher group carrying BOTH
// fences AND a distinct Monitor-matcher group carrying only background-fence.
test("structural: {} → Bash group (merge-fence + background-fence) + Monitor group (background-fence only)", () => {
  const builtPre = planPreToolUseHooks({}, [], ["merge-fence", "background-fence"], inv).nextSettings;
  const preGroups = (builtPre.hooks || {}).PreToolUse || [];
  const bashGroup = preGroups.find((g) => g && g.matcher === "Bash") || {};
  const monitorGroup = preGroups.find((g) => g && g.matcher === "Monitor") || {};
  const bashCmds = bashGroup.hooks || [];
  const monitorCmds = monitorGroup.hooks || [];
  assert.equal(preGroups.length, 2);
  assert.equal(bashCmds.length, 2);
  for (const h of bashCmds) assert.equal(h.type, "command");
  assert.match(bashCmds[0].command, /faff merge-fence --hook/);
  assert.match(bashCmds[1].command, /faff background-fence --hook/);
  assert.equal(monitorCmds.length, 1);
  assert.equal(monitorCmds[0].type, "command");
  assert.match(monitorCmds[0].command, /faff background-fence --hook/);
  // merge-fence must NEVER land in the Monitor group
  assert.ok(!monitorCmds.some((h) => /faff merge-fence --hook/.test(h.command)));
});

// identity: token match ignores path / env prefix, requires --hook
const idCases = [
  ["/abs/faff prepcheck --hook", "prepcheck", true],
  ["FOO=1 /x/faff prepcheck --hook", "prepcheck", true],
  ["faff prepcheck", "prepcheck", false],
  ["faff runcheck --hook", "prepcheck", false],
  ["faff merge-fence --hook", "merge-fence", true],
  ["/abs/faff merge-fence --hook", "merge-fence", true],
  ["faff merge-fence", "merge-fence", false],
  ["faff sentrycheck --hook", "sentrycheck", true],
  ["/abs/faff sentrycheck --hook", "sentrycheck", true],
  ["FOO=1 /x/faff sentrycheck --hook", "sentrycheck", true],
  ["faff sentrycheck", "sentrycheck", false],
  ["faff runcheck --hook", "sentrycheck", false],
  ["faff inflightcheck --hook", "inflightcheck", true],
  ["/abs/faff inflightcheck --hook", "inflightcheck", true],
  ["faff inflightcheck", "inflightcheck", false],
  ["faff runcheck --hook", "inflightcheck", false],
  ["faff turncheck --hook", "turncheck", true],
  ["/abs/faff turncheck --hook", "turncheck", true],
  ["FOO=1 /x/faff turncheck --hook", "turncheck", true],
  ["faff turncheck", "turncheck", false],
  ["faff runcheck --hook", "turncheck", false],
  ["faff background-fence --hook", "background-fence", true],
  ["/abs/faff background-fence --hook", "background-fence", true],
  ["FOO=1 /x/faff background-fence --hook", "background-fence", true],
  ["faff background-fence", "background-fence", false],
  ["faff merge-fence --hook", "background-fence", false],
];

for (const [cmd, sub, want] of idCases) {
  test(`identity '${cmd}' ~ ${sub} → ${want}`, () => {
    assert.equal(commandInvokesFaffHook(cmd, sub), want);
  });
}

// FAFF-1295: faffHookKeysIn, over fixed literal data (never read from disk: the real
// settings files are gitignored and absent in CI). The split fixture copies this
// checkout's shared/personal split.
const stopCmd = (s) => ({ type: "command", command: `faff ${s} --hook` });
const splitShared = { hooks: {
  Stop: [{ hooks: ["prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck"].map(stopCmd) }],
  PreToolUse: [
    { matcher: "Bash", hooks: [stopCmd("merge-fence"), stopCmd("background-fence")] },
    { matcher: "Monitor", hooks: [stopCmd("background-fence")] }] } };
const splitPersonal = { hooks: { Stop: [{ hooks: [stopCmd("runcheck")] }] } };
const keyCases = [
  ["empty object", {}, []],
  ["split: shared object", splitShared,
    ["prepcheck", "inflightcheck", "resumecheck", "sentrycheck", "turncheck", "Bash::merge-fence", "Bash::background-fence", "Monitor::background-fence"]],
  ["split: personal object", splitPersonal, ["runcheck"]],
  ["merge-fence under Write only", { hooks: { PreToolUse: [{ matcher: "Write", hooks: [stopCmd("merge-fence")] }] } }, []],
  ["non-faff command", { hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }],
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo merge-fence --hook" }] }] } }, []],
];

for (const [label, settings, want] of keyCases) {
  test(`faffHookKeysIn: ${label}`, () => {
    assert.deepEqual(faffHookKeysIn(settings), want);
  });
}
