// Exercise Stop receipts without a Claude account or a running delivery.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { guard, summarize, verified } from "./wave-stop.ts";

type Row = Record<string, unknown>;

function cycle(offset = 0, block = false): Row[] {
  const start: Row[] = [0, 1, 2].map((i) => (
    { type: "system", subtype: "hook_started", hook_id: String(i + offset), hook_event: "Stop", session_id: "s" }));
  const end: Row[] = [...start].reverse().map((row) => (
    { ...row, subtype: "hook_response", outcome: "success", exit_code: 0, stdout: "" }));
  if (block) end[1]!.stdout = JSON.stringify({ decision: "block", reason: "private text" });
  return [...start, ...end];
}

/** Split a POSIX shell command line into words, as a shell would before running it. */
function shell_split(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"') word = (word ?? "") + line[++i];
      else word = (word ?? "") + ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      word ??= "";
    } else if (ch === "\\") {
      word = (word ?? "") + line[++i];
    } else if (/\s/.test(ch)) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? "") + ch;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

function temp(t: test.TestContext, prefix = "wave-stop-"): string {
  const parent = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return parent;
}

test("only the installed run checks are loaded", (t) => {
  const parent = temp(t, "fa' ff ");
  const repo = join(parent, "repo");
  mkdirSync(repo);
  const env: Record<string, string> = { CLAUDE_CODE_OAUTH_TOKEN: "test-only" };
  const binary = join(parent, "installed path", "skills/faff/bin/faff");
  const calls: { command: string[]; env: Record<string, string>; cwd: string }[] = [];
  const flags = guard(repo, binary, env, (command, options) => { calls.push({ command, ...options }); });
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.ok(!("CLAUDE_CODE_OAUTH_TOKEN" in call.env));
    assert.equal(call.cwd, repo);
  }
  const run_id = env.FAFF_SELF_DRAIN_ID!;
  assert.ok(run_id.includes("beep"));
  assert.ok(!("FAFF_RUN_DIR" in env));
  assert.equal(env.FAFF_SESSION_ID, run_id);
  const target = join(repo, ".faff/runs", run_id);
  assert.ok(!existsSync(target));
  assert.ok(flags.includes("--include-hook-events"));
  const config = JSON.parse(flags[flags.indexOf("--settings") + 1]!);
  assert.deepEqual(Object.keys(config.hooks), ["Stop"]);
  const commands: string[][] = config.hooks.Stop[0].hooks.map((h: { command: string }) => shell_split(h.command));
  const expected = ["runcheck", "inflightcheck", "turncheck"].map((k) => ["env", `FAFF_RUN_DIR=${target}`, binary, k, "--hook"]);
  assert.deepEqual(commands.map(String).sort(), expected.map(String).sort());
  assert.deepEqual(commands, calls.map((call) => call.command));
});

test("do not replace an inherited handoff", (t) => {
  const parent = temp(t);
  const env = { FAFF_RUN_DIR: "/already-owned" };
  assert.throws(() => guard(parent, join(parent, "old"), env, () => {}));
  assert.deepEqual(env, { FAFF_RUN_DIR: "/already-owned" });
});

test("silent receipt still needs stdout", () => {
  const ev = cycle();
  delete ev[3]!.stdout;
  assert.equal(verified(summarize(ev, "s")), false);
});

test("unsupported check stops before launch", (t) => {
  const parent = temp(t);
  const refuse = () => { throw new Error("old exited 2"); };
  assert.throws(() => guard(parent, join(parent, "old"), {}, refuse), /old exited 2/);
  // The real probe refuses the same way when the installed binary is absent or exits non-zero.
  assert.throws(() => guard(parent, join(parent, "old"), {}));
});

test("block followed by clean stop is visible and no hook text is saved", () => {
  const events = [...cycle(0, true), ...cycle(9).map((row) => ({ ...row, session_id: "other" })), ...cycle(3)];
  const proof = summarize(events, "s");
  assert.equal(proof.completed, 6);
  assert.equal(proof.blocks, 1);
  assert.ok(!JSON.stringify(proof).includes("private text"));
  assert.equal(verified(proof), true);
});

test("reject empty truncated corrupt duplicate or blocked terminal receipts", () => {
  const traces: Row[][] = [
    [], cycle().slice(0, -1), cycle().slice(3), [...cycle(), ...cycle()], cycle(0, true),
    cycle().map((row) => ({ ...row, hook_event: "SubagentStop" })),
    cycle().map((row) => ({ ...row, session_id: "other" })),
  ];
  for (const trace of traces) assert.equal(verified(summarize(trace, "s")), false);
  const faults: Row[] = [
    { stdout: "not JSON" }, { stdout: '{"decision":"allow"}' }, { outcome: "error" },
    { exit_code: 2 }, { exit_code: false }, { hook_id: "unknown" },
  ];
  for (const bad of faults) {
    const ev = cycle();
    Object.assign(ev[4]!, bad);
    assert.equal(verified(summarize(ev, "s")), false, JSON.stringify(bad));
  }
  assert.equal(verified(null), false);
  assert.equal(verified({ completed: -3, blocks: 0, errors: 0 }), false);
});
