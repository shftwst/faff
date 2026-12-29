// FAFF-386 — Andon light: push alerting/escalation channel for run-critical events.
// `faff andon pump` is a cursor-based reader over events.jsonl: classify (park /
// sentry-trip / budget-breach / run-end) → dedupe → POST → advance cursor, fail-open
// throughout (a transport failure never turns into a non-zero exit). `faff andon send`
// is the direct one-shot escape hatch. Covers the spec's five scenarios + the
// non-functional assertions (payload minimisation, POST cap, zero new dependencies).
// The last section calls the module in-process: those cases are the module's former --selftest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANDON_DEFAULT_EVENTS, andonStatePath, buildNotification, classifyEvent, formatPayload, isSlackShapedUrl,
  ntfyPriority, realPostRaw, resolveAndonConfig, runPump, slackText, writeAndonState,
} from "../plugin/skills/faff/bin/lib/andon.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function tmp(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }

// Async CLI runner (spawn, not execFileSync) — REQUIRED here because several tests
// run an in-process loopback http server in this same test process; a synchronous
// execFileSync would block this process's event loop while the child's request is
// still in flight, deadlocking client and server against each other.
function run(args) {
  return new Promise((resolve) => {
    const child = spawn("node", [CLI, ...args]);
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

// A loopback server that records every POST it receives; caller controls the response.
// `t` (the running test's TestContext) registers the close so a server is NEVER left
// listening after its test ends — an unclosed handle would keep `node --test`'s process
// alive past every test finishing (the event loop never drains), hanging the whole run.
function loopbackServer(t, handler) {
  return new Promise((resolve) => {
    const posts = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        posts.push({ method: req.method, path: req.url, headers: req.headers, body });
        if (handler) handler(req, res, posts);
        else { res.writeHead(200); res.end("ok"); }
      });
    });
    t.after(() => new Promise((r) => { if (server.listening) server.close(r); else r(); }));
    server.listen(0, "127.0.0.1", () => resolve({ server, posts, url: (p) => `http://127.0.0.1:${server.address().port}${p || "/hook"}` }));
  });
}

function writeConfig(root, yaml) { writeFileSync(join(root, ".faffrc.yaml"), yaml); }
function writeEvents(runDir, lines) { writeFileSync(join(runDir, "events.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n"); }

// --- classify / build / format (pure) ---------------------------------------------

test("classifyEvent: closed class set, sorted dedupe keys", () => {
  assert.equal(classifyEvent({ seq: 1, type: "issue-admitted" }), null);
  assert.deepEqual(classifyEvent({ seq: 1, type: "park", issue: "FAFF-1" }), { cls: "park", key: "park:FAFF-1:1" });
  assert.deepEqual(
    classifyEvent({ seq: 2, type: "budget-checkpoint", data: { breached: ["cost", "tokens"] } }),
    { cls: "budget-breach", key: "budget:cost,tokens" },
  );
  assert.equal(classifyEvent({ seq: 3, type: "budget-checkpoint", data: { breached: [] } }), null);
  assert.deepEqual(
    classifyEvent({ seq: 4, type: "sentry-trip", data: { verdicts: [{ signal: "wall-clock-runaway" }] } }),
    { cls: "sentry-trip", key: "sentry:wall-clock-runaway" },
  );
  assert.deepEqual(classifyEvent({ seq: 5, type: "run-end" }), { cls: "run-end", key: "run-end" });
});

test("buildNotification: payload-minimisation assertion — IDs, class, one-liners only", () => {
  const n = buildNotification("run-1", 3, "2026-01-01T00:00:00Z", "park", { issue: "FAFF-1", data: { reason: "budget-hit" } });
  assert.deepEqual(Object.keys(n).sort(), ["body", "class", "issue", "run_id", "seq", "title", "ts"]);
  assert.ok(n.title.length < 120 && n.body.length < 200, "title/body stay one-liner-sized");
  assert.doesNotMatch(n.body, /```|diff --git|Chosen:/, "no spec/diff content leaks into the body");
});

test("formatPayload: all four presets shape the SAME notification differently, never extend it", () => {
  const n = { run_id: "r", class: "budget-breach", title: "T", body: "B", ts: "x", seq: 1 };
  assert.equal(JSON.parse(formatPayload("generic", n).body).title, "T");
  const ntfy = formatPayload("ntfy", n);
  assert.equal(ntfy.body, "B");
  assert.equal(ntfy.headers.Title, "T");
  assert.equal(ntfy.headers.Priority, "urgent");
  assert.equal(ntfyPriority("park"), "high");
  assert.equal(ntfyPriority("run-end"), "default");
  assert.equal(JSON.parse(formatPayload("slack", n).body).text, "T\nB");
  assert.equal(JSON.parse(formatPayload("discord", n).body).content, "T\nB");
});

// --- resolveAndonConfig ------------------------------------------------------------

test("resolveAndonConfig: dark by default, resolves andon.* when set", () => {
  const root = tmp("andon-cfg-");
  try {
    writeConfig(root, "tracking:\n  repo: x/y\n");
    const cfg = resolveAndonConfig(root);
    assert.equal(cfg.url, null);
    assert.equal(cfg.format, "generic");
    assert.deepEqual(cfg.events, ["park", "sentry-trip", "budget-breach"]);

    writeConfig(root, "andon:\n  url: https://ntfy.example/topic\n  format: ntfy\n  token: sekret\n  events:\n    - run-end\n");
    const cfg2 = resolveAndonConfig(root);
    assert.equal(cfg2.url, "https://ntfy.example/topic");
    assert.equal(cfg2.format, "ntfy");
    assert.equal(cfg2.token, "sekret");
    assert.deepEqual(cfg2.events, ["run-end"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- runPump: the spec's own five scenarios (§5) ------------------------------------

test("scenario 1: a park event → exactly one POST naming the issue + class + run id; cursor advances", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-s1-root-"), runDir = tmp("andon-s1-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "run-x", seq: 0, type: "park", issue: "FAFF-123", phase: "prep", data: { reason: "needs-human" } }]);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.issue, "FAFF-123");
    assert.equal(body.class, "park");
    assert.equal(body.run_id, "run-x");
    assert.equal(r.cursor, 1);
    assert.ok(existsSync(andonStatePath(runDir)));
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("scenario 2: a second pump with no new events sends nothing, exit 0", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-s2-root-"), runDir = tmp("andon-s2-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "run-x", seq: 0, type: "park", issue: "FAFF-1", phase: "prep", data: { reason: "x" } }]);
    await runPump(root, runDir);
    const r2 = await runPump(root, runDir);
    assert.equal(r2.sent, 0);
    assert.equal(posts.length, 1); // still just the one from the first pump
    const cliResult = await run(["andon", "pump", "--run-dir", runDir, "--root", root, "--json"]);
    assert.equal(cliResult.code, 0);
    assert.equal(JSON.parse(cliResult.out).sent, 0);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("scenario 3: five persisting budget-checkpoint(breached:[tokens]) events → exactly one notification", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-s3-root-"), runDir = tmp("andon-s3-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    const lines = [];
    for (let i = 0; i < 5; i++) lines.push({ schema: 2, run_id: "r", seq: i, type: "budget-checkpoint", phase: "run", data: { breached: ["tokens"] } });
    writeEvents(runDir, lines);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    assert.equal(posts.length, 1);
    assert.equal(JSON.parse(posts[0].body).class, "budget-breach");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("scenario 4: a refusing endpoint → exit 0, cursor held, failure recorded; a later pump against a recovered endpoint delivers it", async (t) => {
  // A closed port on loopback refuses the connection immediately.
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));

  const root = tmp("andon-s4-root-"), runDir = tmp("andon-s4-run-");
  try {
    writeConfig(root, `andon:\n  url: ${closedUrl}\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "r", seq: 0, type: "park", issue: "FAFF-9", phase: "build", data: { reason: "y" } }]);
    const r1 = await runPump(root, runDir);
    assert.equal(r1.sent, 0);
    assert.equal(r1.failed, 1);
    assert.equal(r1.cursor, 0, "cursor does not advance past the failed event");
    const state = JSON.parse(readFileSync(andonStatePath(runDir), "utf8"));
    assert.equal(state.failures.length, 1);
    assert.equal(state.cursor, 0);

    // Recover: point config at a live server and re-pump.
    const live = await loopbackServer(t);
    writeConfig(root, `andon:\n  url: ${live.url()}\n`);
    const r2 = await runPump(root, runDir);
    assert.equal(r2.sent, 1);
    assert.equal(r2.cursor, 1);
    assert.equal(live.posts.length, 1);
    assert.equal(JSON.parse(live.posts[0].body).issue, "FAFF-9");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("scenario 5: no andon.url configured → no network attempt, no state file written", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-s5-root-"), runDir = tmp("andon-s5-run-");
  try {
    writeConfig(root, "tracking:\n  repo: x/y\n"); // no andon.url at all
    const lines = [];
    for (let i = 0; i < 6; i++) lines.push({ schema: 2, run_id: "r", seq: i, type: "park", issue: `FAFF-${i}`, phase: "prep", data: { reason: "x" } });
    writeEvents(runDir, lines);
    const r = await runPump(root, runDir);
    assert.equal(r.disabled, true);
    assert.equal(r.sent, 0);
    assert.equal(posts.length, 0);
    assert.equal(existsSync(andonStatePath(runDir)), false);
    void url; // unused — asserting NO connection was ever attempted, not exercising it
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

// --- FAFF-781: informational lifecycle classes (admitted / prep-start / build-start) ---

test("classifyEvent: informational classes, issue-less start events unclassifiable", () => {
  assert.deepEqual(classifyEvent({ seq: 1, type: "issue-admitted", issue: "FAFF-1" }), { cls: "admitted", key: "admitted" });
  assert.equal(classifyEvent({ seq: 1, type: "issue-admitted" }), null);
  assert.deepEqual(classifyEvent({ seq: 2, type: "prep-start", issue: "FAFF-7" }), { cls: "prep-start", key: "prep-start:FAFF-7" });
  assert.equal(classifyEvent({ seq: 2, type: "prep-start" }), null);
  assert.deepEqual(classifyEvent({ seq: 3, type: "build-start", issue: "FAFF-7" }), { cls: "build-start", key: "build-start:FAFF-7" });
  assert.equal(classifyEvent({ seq: 3, type: "build-start" }), null);
});

test("resolveAndonConfig: informational classes are opt-in, absent from ANDON_DEFAULT_EVENTS", () => {
  const root = tmp("andon-info-cfg-");
  try {
    writeConfig(root, "tracking:\n  repo: x/y\n");
    assert.deepEqual(resolveAndonConfig(root).events, ["park", "sentry-trip", "budget-breach"]);
    writeConfig(root, "andon:\n  url: https://ex.invalid/hook\n  events:\n    - admitted\n    - prep-start\n    - build-start\n");
    assert.deepEqual(resolveAndonConfig(root).events, ["admitted", "prep-start", "build-start"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("spec scenario: three issue-admitted events → exactly one 'admitted' summary POST, no issue field", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-admit-root-"), runDir = tmp("andon-admit-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  events:\n    - admitted\n`);
    writeEvents(runDir, [
      { schema: 2, run_id: "run-x", seq: 0, type: "issue-admitted", issue: "FAFF-1", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 1, type: "issue-admitted", issue: "FAFF-2", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 2, type: "issue-admitted", issue: "FAFF-3", phase: "run" },
    ]);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.class, "admitted");
    assert.equal(body.issue, undefined);
    for (const id of ["FAFF-1", "FAFF-2", "FAFF-3"]) assert.ok(body.body.includes(id), `admitted body should list ${id}`);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("spec scenario: default config (no informational classes opted in) sends zero informational notifications; run-critical behaviour unchanged", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-default-root-"), runDir = tmp("andon-default-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`); // no events: override — the byte-for-byte default
    writeEvents(runDir, [
      { schema: 2, run_id: "run-x", seq: 0, type: "issue-admitted", issue: "FAFF-1", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 1, type: "prep-start", issue: "FAFF-1", phase: "prep" },
      { schema: 2, run_id: "run-x", seq: 2, type: "build-start", issue: "FAFF-1", phase: "build" },
      { schema: 2, run_id: "run-x", seq: 3, type: "park", issue: "FAFF-1", phase: "build", data: { reason: "needs-human" } },
    ]);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1); // the park only — run-critical behaviour is byte-for-byte unchanged
    assert.equal(posts.length, 1);
    assert.equal(JSON.parse(posts[0].body).class, "park");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("spec scenario: two build-start events for the same issue (e.g. a respec re-dispatch) → exactly one notification (dedupe)", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-buildstart-root-"), runDir = tmp("andon-buildstart-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  events:\n    - build-start\n`);
    writeEvents(runDir, [
      { schema: 2, run_id: "run-x", seq: 0, type: "build-start", issue: "FAFF-1", phase: "build" },
      { schema: 2, run_id: "run-x", seq: 1, type: "build-start", issue: "FAFF-1", phase: "build" },
    ]);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.class, "build-start");
    assert.equal(body.issue, "FAFF-1");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("prep-start notification names the run, issue, and stage", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-prepstart-root-"), runDir = tmp("andon-prepstart-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  events:\n    - prep-start\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "run-x", seq: 0, type: "prep-start", issue: "FAFF-7", phase: "prep" }]);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.class, "prep-start");
    assert.equal(body.issue, "FAFF-7");
    assert.equal(body.run_id, "run-x");
    assert.match(body.body, /prep/);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("informational payloads stay minimal — no spec/diff/transcript content leaks", () => {
  const admittedNotif = buildNotification("r", null, "x", "admitted", { data: { admitted: ["FAFF-1", "FAFF-2"] } });
  assert.deepEqual(Object.keys(admittedNotif).sort(), ["body", "class", "run_id", "seq", "title", "ts"]);
  assert.doesNotMatch(admittedNotif.body, /```|diff --git|Chosen:/);
  const buildStartNotif = buildNotification("r", 1, "x", "build-start", { issue: "FAFF-1" });
  assert.deepEqual(Object.keys(buildStartNotif).sort(), ["body", "class", "issue", "run_id", "seq", "title", "ts"]);
  assert.doesNotMatch(buildStartNotif.body, /```|diff --git|Chosen:/);
});

test("an informational send failure records a failure, holds the cursor, and the pump still exits 0 (fail-open unchanged)", async (t) => {
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));

  const root = tmp("andon-info-fail-root-"), runDir = tmp("andon-info-fail-run-");
  try {
    writeConfig(root, `andon:\n  url: ${closedUrl}\n  events:\n    - prep-start\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "r", seq: 0, type: "prep-start", issue: "FAFF-1", phase: "prep" }]);
    const r1 = await runPump(root, runDir);
    assert.equal(r1.sent, 0);
    assert.equal(r1.failed, 1);
    assert.equal(r1.cursor, 0, "cursor does not advance past the failed informational event");
    const state = JSON.parse(readFileSync(andonStatePath(runDir), "utf8"));
    assert.equal(state.failures.length, 1);

    const cliResult = await run(["andon", "pump", "--run-dir", runDir, "--root", root, "--json"]);
    assert.equal(cliResult.code, 0, "the pump command itself still exits 0 on a held informational failure");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("flood cap applies to informational events too: >10 pending prep-start events collapse into one rollup", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-info-flood-root-"), runDir = tmp("andon-info-flood-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  events:\n    - prep-start\n`);
    const lines = [];
    for (let i = 0; i < 15; i++) lines.push({ schema: 2, run_id: "r", seq: i, type: "prep-start", issue: `FAFF-${i}`, phase: "prep" });
    writeEvents(runDir, lines);
    const r = await runPump(root, runDir);
    assert.ok(posts.length <= 11, `expected <=11 POSTs, got ${posts.length}`);
    assert.equal(r.cursor, 15, "cursor still advances past every covered informational event");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

// --- FAFF-781 spec §8 integration smoke test (CLI-level, loopback-verified) --------

test("smoke: run-start + two issue-admitted + build-start, opted into admitted+build-start, via the CLI", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-smoke-root-"), runDir = tmp("andon-smoke-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  events:\n    - admitted\n    - build-start\n`);
    writeEvents(runDir, [
      { schema: 2, run_id: "run-x", seq: 0, type: "run-start", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 1, type: "issue-admitted", issue: "FAFF-1", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 2, type: "issue-admitted", issue: "FAFF-2", phase: "run" },
      { schema: 2, run_id: "run-x", seq: 3, type: "build-start", issue: "FAFF-1", phase: "build" },
    ]);
    const r1 = await run(["andon", "pump", "--run-dir", runDir, "--root", root, "--json"]);
    assert.equal(r1.code, 0);
    assert.equal(JSON.parse(r1.out).sent, 2);
    assert.equal(posts.length, 2);
    const admitted = posts.map((p) => JSON.parse(p.body)).find((b) => b.class === "admitted");
    assert.ok(admitted && admitted.body.includes("FAFF-1") && admitted.body.includes("FAFF-2"));
    const buildStart = posts.map((p) => JSON.parse(p.body)).find((b) => b.class === "build-start");
    assert.ok(buildStart && buildStart.issue === "FAFF-1");

    const r2 = await run(["andon", "pump", "--run-dir", runDir, "--root", root, "--json"]);
    assert.equal(JSON.parse(r2.out).sent, 0, "re-pump against the same log sends zero new notifications (dedupe)");
    assert.equal(posts.length, 2, "no additional POSTs on the second pump");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

// --- non-functional assertions -------------------------------------------------

test("flood cap: a pump over 50 critical events makes at most 11 POSTs (10 + rollup)", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-flood-root-"), runDir = tmp("andon-flood-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    const lines = [];
    for (let i = 0; i < 50; i++) lines.push({ schema: 2, run_id: "r", seq: i, type: "budget-checkpoint", phase: "run", data: { breached: [`dim${i}`] } });
    writeEvents(runDir, lines);
    const r = await runPump(root, runDir);
    assert.ok(posts.length <= 11, `expected <=11 POSTs, got ${posts.length}`);
    assert.equal(r.cursor, 50, "cursor still advances past every covered event, capped batch or not");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("malformed events.jsonl line is skipped and counted, pump still completes", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-malformed-root-"), runDir = tmp("andon-malformed-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    writeFileSync(join(runDir, "events.jsonl"), "not json at all\n" + JSON.stringify({ schema: 2, run_id: "r", seq: 1, type: "park", issue: "FAFF-1", phase: "prep", data: { reason: "x" } }) + "\n");
    const r = await runPump(root, runDir);
    assert.equal(r.malformed, 1);
    assert.equal(r.sent, 1);
    assert.equal(posts.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("absent/empty events.jsonl → { sent: 0 }, exit 0", async (t) => {
  const { url } = await loopbackServer(t);
  const root = tmp("andon-empty-root-"), runDir = tmp("andon-empty-run-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    const r = await runPump(root, runDir); // no events.jsonl written at all
    assert.equal(r.sent, 0);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

// --- faff andon send (the escape-hatch one-shot) ------------------------------------

test("andon send: disabled by default (no andon.url) → exit 0, { disabled: true }", async () => {
  const root = tmp("andon-send-off-");
  try {
    writeConfig(root, "tracking:\n  repo: x/y\n");
    const r = await run(["andon", "send", "--class", "park", "--title", "T", "--body", "B", "--root", root, "--json"]);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.out).disabled, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("andon send: delivers a one-shot notification bypassing the event log", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-send-on-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    const r = await run(["andon", "send", "--class", "sentry-trip", "--title", "T", "--body", "B", "--issue", "FAFF-1", "--root", root, "--json"]);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.out).sent, 1);
    assert.equal(posts.length, 1);
    assert.equal(JSON.parse(posts[0].body).issue, "FAFF-1");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("andon send: a refusing endpoint still exits 0 (fail-open) with failed:1", async (t) => {
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));
  const root = tmp("andon-send-fail-");
  try {
    writeConfig(root, `andon:\n  url: ${closedUrl}\n`);
    const r = await run(["andon", "send", "--class", "park", "--title", "T", "--body", "B", "--root", root, "--json"]);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.out).failed, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- usage / exit posture ------------------------------------------------------------

test("usage errors exit 2: missing verb, unknown flag, missing required flag", async () => {
  assert.equal((await run(["andon"])).code, 2);
  assert.equal((await run(["andon", "pump", "--bogus-flag"])).code, 2);
  assert.equal((await run(["andon", "pump"])).code, 2); // --run-dir required
  assert.equal((await run(["andon", "send", "--class", "park"])).code, 2); // --title/--body required
});

test("pump against a missing run dir is a usage error (exit 2), never a silent no-op", async () => {
  const root = tmp("andon-norundir-");
  try {
    const r = await run(["andon", "pump", "--run-dir", join(root, "does-not-exist"), "--root", root]);
    assert.equal(r.code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- FAFF-926: no top-level `text` on Slack payloads (renderer bug) ------------------
//
// Root cause: `resolveAndonConfig` resolved an unset `andon.format` to "generic" even
// against a Slack webhook URL, and the `generic` preset never carries a top-level
// `text` — Slack rejects the POST with HTTP 400 no_text. D1 infers `format: "slack"`
// from an unset format + a Slack-shaped host; D2 hardens the `slack` preset so its
// `text` is never empty/whitespace-only; D3-D5 add the `faff andon send --check`
// end-to-end delivery probe.

test("isSlackShapedUrl: hooks.slack.com / *.slack.com match, everything else (incl. malformed) does not", () => {
  assert.equal(isSlackShapedUrl("https://hooks.slack.com/services/T/B/C"), true);
  assert.equal(isSlackShapedUrl("https://HOOKS.SLACK.COM/x"), true, "case-insensitive host match");
  assert.equal(isSlackShapedUrl("https://team-name.slack.com/hook"), true);
  assert.equal(isSlackShapedUrl("https://example.com/hook"), false);
  assert.equal(isSlackShapedUrl("https://notslack.com/hook"), false, "suffix match only on the dot boundary");
  assert.equal(isSlackShapedUrl("not a url"), false);
});

test("D1: resolveAndonConfig — format UNSET + hooks.slack.com URL ⇒ inferred 'slack' (the live-box shape)", () => {
  const root = tmp("andon-d1-infer-");
  try {
    writeConfig(root, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n");
    assert.equal(resolveAndonConfig(root).format, "slack");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D1: resolveAndonConfig — an explicit format (incl. explicit 'generic') is always obeyed against a Slack URL", () => {
  const root = tmp("andon-d1-explicit-");
  try {
    writeConfig(root, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n  format: generic\n");
    assert.equal(resolveAndonConfig(root).format, "generic", "explicit generic is not overridden by host inference");
    writeConfig(root, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n  format: ntfy\n");
    assert.equal(resolveAndonConfig(root).format, "ntfy");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D1: resolveAndonConfig — format unset + a NON-Slack URL stays 'generic' (unchanged default)", () => {
  const root = tmp("andon-d1-nonslack-");
  try {
    writeConfig(root, "andon:\n  url: https://example.com/hook\n");
    assert.equal(resolveAndonConfig(root).format, "generic");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D2: slackText is total — non-empty title+body join by newline; empty/whitespace-only falls back, never empty", () => {
  assert.equal(slackText({ title: "T", body: "B" }), "T\nB");
  assert.equal(slackText({ run_id: "run-x", class: "sentry-trip", title: "", body: "" }), "faff run-x: sentry-trip");
  assert.equal(slackText({ title: "", body: "" }), "faff andon notification");
  assert.equal(slackText({ run_id: "r", class: "park", title: "   ", body: "\n" }), "faff r: park", "whitespace-only counts as empty");
  assert.ok(slackText({}).trim() !== "", "slackText is total — never throws, never empty, even on a bare object");
});

test("S1: the live-box shape — unset format + Slack-shaped URL — POSTs a body with non-empty top-level `text`; server accepts it", async (t) => {
  const posts = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      posts.push(body);
      const parsed = JSON.parse(body);
      // Mirrors the real Slack contract: reject an absent/empty/whitespace-only `text`.
      if (typeof parsed.text === "string" && parsed.text.trim() !== "") { res.writeHead(200); res.end("ok"); }
      else { res.writeHead(400); res.end("no_text"); }
    });
  });
  t.after(() => new Promise((r) => server.close(r)));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const root = tmp("andon-s1-live-root-"), runDir = tmp("andon-s1-live-run-");
  try {
    // The exact live-box shape from the ticket: a hooks.slack.com-style webhook, no andon.format key.
    writeConfig(root, `andon:\n  url: http://127.0.0.1:${port}/hook\n`);
    // A real webhook host wouldn't be 127.0.0.1, so drive format resolution directly against
    // the Slack-shaped host contract, then verify the loopback server accepts the resulting payload.
    const cfg = resolveAndonConfig(root);
    assert.notEqual(cfg.format, "slack", "127.0.0.1 is not Slack-shaped by design — sanity check on the fixture");

    writeEvents(runDir, [{ schema: 2, run_id: "run-x", seq: 0, type: "park", issue: "FAFF-1", phase: "prep", data: { reason: "needs-human" } }]);
    const { body } = formatPayload("slack", { run_id: "run-x", class: "park", title: "faff run-x: FAFF-1 parked", body: "reason: needs-human" });
    const posted = JSON.parse(body);
    assert.ok(typeof posted.text === "string" && posted.text.trim() !== "", "the slack preset always carries a non-empty top-level text");

    // End-to-end: point a config with an EXPLICIT format:slack (the effective post-D1 shape for a
    // real hooks.slack.com URL) at the loopback server and confirm the pump delivers successfully.
    writeConfig(root, `andon:\n  url: http://127.0.0.1:${port}/hook\n  format: slack\n`);
    const r = await runPump(root, runDir);
    assert.equal(r.sent, 1);
    assert.equal(r.failed, 0);
    assert.equal(posts.length, 1);
    const parsedPost = JSON.parse(posts[0]);
    assert.ok(typeof parsedPost.text === "string" && parsedPost.text.trim() !== "", "never no_text");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

// --- D4: realPostRaw — resolves {ok,statusCode,body} for 2xx AND non-2xx alike -------

test("D4: realPostRaw resolves ok:true on 2xx and ok:false on non-2xx (never rejects on an HTTP status)", async (t) => {
  const { server, url } = await loopbackServer(t, (req, res) => { res.writeHead(200); res.end("all good"); });
  const okRes = await realPostRaw(url(), JSON.stringify({ text: "hi" }), { "content-type": "application/json" }, 2000);
  assert.deepEqual(okRes, { ok: true, statusCode: 200, body: "all good" });
  void server;
});

test("D4: realPostRaw resolves (not rejects) on a non-2xx HTTP response, carrying the body", async (t) => {
  const { url } = await loopbackServer(t, (req, res) => { res.writeHead(400); res.end("no_text"); });
  const res = await realPostRaw(url(), JSON.stringify({}), { "content-type": "application/json" }, 2000);
  assert.deepEqual(res, { ok: false, statusCode: 400, body: "no_text" });
});

test("D4: realPostRaw rejects on a transport-level error (connection refused)", async (t) => {
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));
  await assert.rejects(() => realPostRaw(closedUrl, "{}", { "content-type": "application/json" }, 2000));
});

// --- D3/D5: `faff andon send --check` — the end-to-end delivery probe ---------------

test("S4: --check against a healthy (2xx) channel posts one real message, reports HTTP 200, exits 0", async (t) => {
  const { url, posts } = await loopbackServer(t, (req, res) => { res.writeHead(200); res.end("ok"); });
  const root = tmp("andon-check-ok-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n  format: slack\n`);
    const r = await run(["andon", "send", "--check", "--root", root, "--json"]);
    assert.equal(r.code, 0);
    const parsed = JSON.parse(r.out);
    assert.equal(parsed.check, true);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.statusCode, 200);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.ok(typeof body.text === "string" && body.text.trim() !== "", "the probe posts a real Slack-shaped payload");

    const textResult = await run(["andon", "send", "--check", "--root", root]);
    assert.equal(textResult.code, 0);
    assert.match(textResult.out, /HTTP 200/);
    assert.match(textResult.out, / ok/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("S5: --check against a 400 no_text-rejecting channel reports the failure and exits 1", async (t) => {
  const { url } = await loopbackServer(t, (req, res) => { res.writeHead(400); res.end("no_text"); });
  const root = tmp("andon-check-fail-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`); // generic (non-slack host, format unset) — deliberately still-broken shape
    const r = await run(["andon", "send", "--check", "--root", root, "--json"]);
    assert.equal(r.code, 1);
    const parsed = JSON.parse(r.out);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.statusCode, 400);

    const textResult = await run(["andon", "send", "--check", "--root", root]);
    assert.equal(textResult.code, 1);
    assert.match(textResult.out, /HTTP 400/);
    assert.match(textResult.out, /FAILED/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("S6: --check with andon.url unset prints 'not configured', exits 1, and makes no network call", async (t) => {
  const { url, posts } = await loopbackServer(t);
  const root = tmp("andon-check-nourl-");
  try {
    writeConfig(root, "tracking:\n  repo: x/y\n"); // no andon.url at all
    const r = await run(["andon", "send", "--check", "--root", root]);
    assert.equal(r.code, 1);
    assert.match(r.out, /not configured/);
    assert.equal(posts.length, 0, "no network call was made");
    void url;
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--check does not require --class/--title/--body (dispatched before requireFlags)", async (t) => {
  const { url } = await loopbackServer(t, (req, res) => { res.writeHead(200); res.end("ok"); });
  const root = tmp("andon-check-noflags-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    const r = await run(["andon", "send", "--check", "--root", root]); // no --class/--title/--body
    assert.equal(r.code, 0, r.out + r.err);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--check synthesizes a fixed diagnostic title+body when none supplied (payload minimisation, N2)", async (t) => {
  const { url, posts } = await loopbackServer(t, (req, res) => { res.writeHead(200); res.end("ok"); });
  const root = tmp("andon-check-payload-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    await run(["andon", "send", "--check", "--root", root]);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.title, "faff andon --check");
    assert.match(body.body, /^end-to-end delivery probe — /);
    assert.doesNotMatch(JSON.stringify(body), /```|diff --git|Chosen:/, "no spec/diff/transcript content leaks into the probe payload");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--check honours operator-supplied --class/--title/--body when given", async (t) => {
  const { url, posts } = await loopbackServer(t, (req, res) => { res.writeHead(200); res.end("ok"); });
  const root = tmp("andon-check-custom-");
  try {
    writeConfig(root, `andon:\n  url: ${url()}\n`);
    await run(["andon", "send", "--check", "--class", "run-end", "--title", "custom title", "--body", "custom body", "--root", root]);
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.title, "custom title");
    assert.equal(body.body, "custom body");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--check transport error (connection refused) is reported and exits 1", async (t) => {
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));
  const root = tmp("andon-check-transport-");
  try {
    writeConfig(root, `andon:\n  url: ${closedUrl}\n`);
    const r = await run(["andon", "send", "--check", "--root", root, "--json"]);
    assert.equal(r.code, 1);
    const parsed = JSON.parse(r.out);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.error, "a transport-error result carries an error message");

    const textResult = await run(["andon", "send", "--check", "--root", root]);
    assert.equal(textResult.code, 1);
    assert.match(textResult.out, /transport error/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("S7 / AC3: --check is diagnostic-only — ordinary pump/send fail-open exit-0 behaviour is unchanged", async (t) => {
  const closed = await loopbackServer(t);
  const closedUrl = closed.url();
  await new Promise((r) => closed.server.close(r));
  const root = tmp("andon-check-noregress-"), runDir = tmp("andon-check-noregress-run-");
  try {
    writeConfig(root, `andon:\n  url: ${closedUrl}\n`);
    writeEvents(runDir, [{ schema: 2, run_id: "r", seq: 0, type: "park", issue: "FAFF-1", phase: "prep", data: { reason: "x" } }]);
    const pumpResult = await run(["andon", "pump", "--run-dir", runDir, "--root", root, "--json"]);
    assert.equal(pumpResult.code, 0, "ordinary pump still exits 0 on a refusing endpoint");
    const sendResult = await run(["andon", "send", "--class", "park", "--title", "T", "--body", "B", "--root", root, "--json"]);
    assert.equal(sendResult.code, 0, "ordinary send still exits 0 on a refusing endpoint (--check absent)");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runDir, { recursive: true, force: true }); }
});

test("N3: --check is added to ANDON_SPEC.flags / ANDON_USAGE without touching send's required_flags", async () => {
  const mod = await import("../plugin/skills/faff/bin/lib/andon.js");
  assert.ok(mod.ANDON_SPEC.flags["--check"], "--check is a declared flag");
  assert.equal(mod.ANDON_SPEC.flags["--check"].arity, 0);
  assert.deepEqual(mod.ANDON_SURFACE.subcommands.send.required_flags, ["--class", "--title", "--body"],
    "an ordinary (non-check) send still requires class/title/body — unchanged");
});

// --- in-process: the module's former --selftest, one test per case ---------------------------------

// A temp folder for one test, removed when the test ends.
function scratch(t, prefix) {
  const dir = tmp(prefix);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// resolveAndonConfig over a fresh folder whose .faffrc.yaml holds `yaml`.
function resolveFrom(t, yaml) {
  const root = scratch(t, "faff-andon-cfg-");
  writeConfig(root, yaml);
  return resolveAndonConfig(root);
}
const resolveDefaults = (t) => resolveFrom(t, "tracking:\n  repo: x/y\n");
const resolveNtfy = (t) => resolveFrom(t, "andon:\n  url: http://localhost:9/hook\n  format: ntfy\n  token: shh\n  events:\n    - park\n    - run-end\n");

// classifyEvent

test("park classifies with issue+seq dedupe key", () => {
  assert.equal(
    JSON.stringify(classifyEvent({ seq: 3, type: "park", issue: "FAFF-1" })),
    JSON.stringify({ cls: "park", key: "park:FAFF-1:3" }),
  );
});

test("park with no issue → unclassifiable", () => {
  assert.equal(classifyEvent({ seq: 3, type: "park" }), null);
});

test("sentry-trip keys on sorted signal names", () => {
  assert.equal(
    classifyEvent({ seq: 5, type: "sentry-trip", data: { verdicts: [{ signal: "wall-clock-runaway" }, { signal: "budget-breach" }] } }).key,
    "sentry:budget-breach,wall-clock-runaway",
  );
});

test("budget-checkpoint with breached → budget-breach, sorted dims", () => {
  assert.equal(classifyEvent({ seq: 7, type: "budget-checkpoint", data: { breached: ["tokens", "cost"] } }).key, "budget:cost,tokens");
});

test("budget-checkpoint unbreached → null (not critical)", () => {
  assert.equal(classifyEvent({ seq: 8, type: "budget-checkpoint", data: { breached: [] } }), null);
});

test("run-end classifies, one dedupe key", () => {
  assert.equal(classifyEvent({ seq: 9, type: "run-end" }).key, "run-end");
});

test("an ordinary event type → null", () => {
  assert.equal(classifyEvent({ seq: 10, type: "tidy-done" }), null);
});

// classifyEvent: FAFF-781 informational lifecycle classes

test("issue-admitted with issue → run-level 'admitted' key", () => {
  assert.equal(
    JSON.stringify(classifyEvent({ seq: 11, type: "issue-admitted", issue: "FAFF-1" })),
    JSON.stringify({ cls: "admitted", key: "admitted" }),
  );
});

test("issue-admitted with no issue → unclassifiable", () => {
  assert.equal(classifyEvent({ seq: 11, type: "issue-admitted" }), null);
});

test("prep-start with issue → per-issue dedupe key", () => {
  assert.equal(
    JSON.stringify(classifyEvent({ seq: 12, type: "prep-start", issue: "FAFF-7" })),
    JSON.stringify({ cls: "prep-start", key: "prep-start:FAFF-7" }),
  );
});

test("prep-start with no issue → unclassifiable", () => {
  assert.equal(classifyEvent({ seq: 12, type: "prep-start" }), null);
});

test("build-start with issue → per-issue dedupe key", () => {
  assert.equal(
    JSON.stringify(classifyEvent({ seq: 13, type: "build-start", issue: "FAFF-7" })),
    JSON.stringify({ cls: "build-start", key: "build-start:FAFF-7" }),
  );
});

test("build-start with no issue → unclassifiable", () => {
  assert.equal(classifyEvent({ seq: 13, type: "build-start" }), null);
});

// buildNotification: minimal-payload assertion

test("park notification names the issue + reason, nothing more", () => {
  const parkNotif = buildNotification("run-1", 3, "2026-01-01T00:00:00Z", "park", { issue: "FAFF-1", data: { reason: "needs-human" } });
  assert.ok(parkNotif.title.includes("FAFF-1"));
  assert.ok(parkNotif.body.includes("needs-human"));
  assert.equal(Object.keys(parkNotif).sort().join(","), "body,class,issue,run_id,seq,title,ts");
});

// buildNotification: FAFF-781 informational classes

test("admitted notification has NO issue field, lists every admitted id, seq null", () => {
  const admittedNotif = buildNotification("run-1", null, "2026-01-01T00:00:00Z", "admitted", { data: { admitted: ["FAFF-1", "FAFF-2", "FAFF-3"] } });
  assert.ok(!("issue" in admittedNotif));
  assert.ok(admittedNotif.body.includes("FAFF-1"));
  assert.ok(admittedNotif.body.includes("FAFF-2"));
  assert.ok(admittedNotif.body.includes("FAFF-3"));
  assert.ok(admittedNotif.title.includes("3"));
  assert.equal(admittedNotif.seq, null);
});

test("prep-start notification names the run, issue, and stage", () => {
  const prepStartNotif = buildNotification("run-1", 4, "2026-01-01T00:00:00Z", "prep-start", { issue: "FAFF-7" });
  assert.equal(prepStartNotif.issue, "FAFF-7");
  assert.ok(prepStartNotif.title.includes("FAFF-7"));
  assert.ok(prepStartNotif.body.includes("prep"));
});

test("build-start notification names the run, issue, and stage", () => {
  const buildStartNotif = buildNotification("run-1", 5, "2026-01-01T00:00:00Z", "build-start", { issue: "FAFF-7" });
  assert.equal(buildStartNotif.issue, "FAFF-7");
  assert.ok(buildStartNotif.title.includes("FAFF-7"));
  assert.ok(buildStartNotif.body.includes("build"));
});

test("informational classes get ntfy priority 'default', matching run-end", () => {
  assert.equal(ntfyPriority("admitted"), "default");
  assert.equal(ntfyPriority("prep-start"), "default");
  assert.equal(ntfyPriority("build-start"), "default");
});

// formatPayload: all four presets

test("generic preset is the JSON record verbatim", () => {
  const n = { run_id: "r", class: "park", issue: "FAFF-1", title: "T", body: "B", ts: "x", seq: 1 };
  assert.equal(JSON.parse(formatPayload("generic", n).body).title, "T");
});

test("ntfy preset is plain-text body + Title/Priority headers", () => {
  const n = { run_id: "r", class: "park", issue: "FAFF-1", title: "T", body: "B", ts: "x", seq: 1 };
  const ntfy = formatPayload("ntfy", n);
  assert.equal(ntfy.body, "B");
  assert.equal(ntfy.headers.Title, "T");
  assert.equal(ntfy.headers.Priority, "high");
});

test("ntfy priority is urgent for sentry-trip/budget-breach", () => {
  assert.equal(ntfyPriority("sentry-trip"), "urgent");
  assert.equal(ntfyPriority("budget-breach"), "urgent");
});

test("slack preset wraps title+body in {text}", () => {
  const n = { run_id: "r", class: "park", issue: "FAFF-1", title: "T", body: "B", ts: "x", seq: 1 };
  assert.equal(JSON.parse(formatPayload("slack", n).body).text, "T\nB");
});

test("discord preset wraps title+body in {content}", () => {
  const n = { run_id: "r", class: "park", issue: "FAFF-1", title: "T", body: "B", ts: "x", seq: 1 };
  assert.equal(JSON.parse(formatPayload("discord", n).body).content, "T\nB");
});

// FAFF-926 D2: slackText is total, never empty/whitespace-only `text`

test("slackText: empty title+body falls back to 'faff <run_id>: <class>'", () => {
  assert.equal(slackText({ run_id: "run-x", class: "sentry-trip", title: "", body: "" }), "faff run-x: sentry-trip");
});

test("slackText: no run_id/class either → fixed literal fallback", () => {
  assert.equal(slackText({ title: "", body: "  " }), "faff andon notification");
});

test("slackText: whitespace-only title+body treated as empty (falls back)", () => {
  assert.equal(slackText({ run_id: "r", class: "park", title: "   ", body: "\n" }), "faff r: park");
});

test("slackText: only body present → body alone (no leading blank line)", () => {
  assert.equal(slackText({ title: "", body: "B" }), "B");
});

test("formatPayload slack branch on an all-empty notif never emits whitespace-only text", () => {
  assert.notEqual(JSON.parse(formatPayload("slack", { title: "", body: "" }).body).text.trim(), "");
});

// resolveAndonConfig: defaults + disabled-by-default

test("no andon.url configured ⇒ disabled by default", (t) => {
  const cfgDefault = resolveDefaults(t);
  assert.equal(cfgDefault.url, null);
});

test("default format is generic", (t) => {
  const cfgDefault = resolveDefaults(t);
  assert.equal(cfgDefault.format, "generic");
});

test("default events set is park/sentry-trip/budget-breach", (t) => {
  const cfgDefault = resolveDefaults(t);
  assert.equal(JSON.stringify(cfgDefault.events), JSON.stringify(ANDON_DEFAULT_EVENTS));
});

test("andon.url resolves", (t) => {
  const cfg = resolveNtfy(t);
  assert.equal(cfg.url, "http://localhost:9/hook");
});

test("andon.format resolves", (t) => {
  const cfg = resolveNtfy(t);
  assert.equal(cfg.format, "ntfy");
});

test("andon.token resolves", (t) => {
  const cfg = resolveNtfy(t);
  assert.equal(cfg.token, "shh");
});

test("andon.events resolves + filters to the closed class set", (t) => {
  const cfg = resolveNtfy(t);
  assert.equal(JSON.stringify(cfg.events), JSON.stringify(["park", "run-end"]));
});

test("andon.events accepts the three FAFF-781 informational classes, still drops unknown names", (t) => {
  const cfgInfo = resolveFrom(t,
    "andon:\n  url: http://localhost:9/hook\n  events:\n    - admitted\n    - prep-start\n    - build-start\n    - bogus-class\n");
  assert.equal(JSON.stringify(cfgInfo.events), JSON.stringify(["admitted", "prep-start", "build-start"]));
});

// FAFF-926 D1: unset format + Slack-shaped host ⇒ inferred "slack"

test("isSlackShapedUrl: hooks.slack.com is Slack-shaped", () => {
  assert.equal(isSlackShapedUrl("https://hooks.slack.com/services/X/Y/Z"), true);
});

test("isSlackShapedUrl: any *.slack.com host is Slack-shaped", () => {
  assert.equal(isSlackShapedUrl("https://foo.slack.com/hook"), true);
});

test("isSlackShapedUrl: a non-Slack host is not", () => {
  assert.equal(isSlackShapedUrl("https://example.com/hook"), false);
});

test("isSlackShapedUrl: a malformed URL is not (never throws)", () => {
  assert.equal(isSlackShapedUrl("not a url"), false);
});

test("D1: format UNSET + hooks.slack.com URL ⇒ format inferred 'slack' (the live-box bug)", (t) => {
  const cfgSlackInferred = resolveFrom(t, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n");
  assert.equal(cfgSlackInferred.format, "slack");
});

test("D1: an EXPLICIT format (incl. explicit generic) is always obeyed, never overridden by host inference", (t) => {
  const cfgSlackExplicitGeneric = resolveFrom(t, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n  format: generic\n");
  assert.equal(cfgSlackExplicitGeneric.format, "generic");
});

test("D1: format unset + non-Slack URL ⇒ format stays 'generic' (unchanged default)", (t) => {
  const cfgNonSlackUnset = resolveFrom(t, "andon:\n  url: https://example.com/hook\n");
  assert.equal(cfgNonSlackUnset.format, "generic");
});

test("D1: a present-but-garbage format string is NOT treated as unset; falls through to 'generic', no inference", (t) => {
  const cfgSlackGarbageFormat = resolveFrom(t, "andon:\n  url: https://hooks.slack.com/services/T/B/C\n  format: banana\n");
  assert.equal(cfgSlackGarbageFormat.format, "generic");
});

// runPump: disabled short-circuit writes NO state file

async function pumpDisabled(t) {
  const disabledRoot = scratch(t, "faff-andon-disabled-");
  const disabledRun = scratch(t, "faff-andon-disabled-run-");
  writeConfig(disabledRoot, "tracking:\n  repo: x/y\n");
  writeEvents(disabledRun, [{ schema: 2, run_id: "r", seq: 0, type: "park", issue: "FAFF-1", phase: "prep", data: { reason: "x" } }]);
  const r = await runPump(disabledRoot, disabledRun);
  return { r, disabledRun };
}

test("disabled config → { disabled:true }, zero sends", async (t) => {
  const { r } = await pumpDisabled(t);
  assert.equal(r.disabled, true);
  assert.equal(r.sent, 0);
});

test("disabled config → no andon-state.json written", async (t) => {
  const { disabledRun } = await pumpDisabled(t);
  assert.ok(!existsSync(andonStatePath(disabledRun)));
});

// runPump: dedupe across repeated checkpoints, flood cap, fail-open cursor-hold.
// The former self-test ran the six rows up to the recovered endpoint one after another against one run
// folder. Each of those six tests builds that folder again and runs the pumps up to the one its row asserts.

async function pumpFirst(t) {
  const pumpRoot = scratch(t, "faff-andon-pump-");
  const pumpRun = scratch(t, "faff-andon-pump-run-");
  writeConfig(pumpRoot, "andon:\n  url: http://fixture.invalid/hook\n");
  // Five budget-checkpoint events, all breached:["tokens"]. Spec scenario: exactly one notification.
  const lines = [];
  for (let i = 0; i < 5; i++) lines.push({ schema: 2, run_id: "r", seq: i, type: "budget-checkpoint", phase: "run", data: { breached: ["tokens"] } });
  writeEvents(pumpRun, lines);
  let calls = 0;
  const alwaysOk = async () => { calls++; return { statusCode: 200, body: "" }; };
  const r1 = await runPump(pumpRoot, pumpRun, alwaysOk);
  return { pumpRoot, pumpRun, alwaysOk, r1, calls: () => calls };
}

async function pumpSecond(t) {
  const first = await pumpFirst(t);
  const r2 = await runPump(first.pumpRoot, first.pumpRun, first.alwaysOk);
  return { ...first, r2 };
}

async function pumpFailing(t) {
  const second = await pumpSecond(t);
  // Fail-open: a failing postFn records the failure and HOLDS the cursor.
  writeEvents(second.pumpRun, [{ schema: 2, run_id: "r", seq: 5, type: "park", issue: "FAFF-9", phase: "build", data: { reason: "y" } }]);
  const alwaysFail = async () => { throw new Error("refused"); };
  const r3 = await runPump(second.pumpRoot, second.pumpRun, alwaysFail);
  return { ...second, r3 };
}

test("5 persisting budget-checkpoints → exactly ONE send (dedupe)", async (t) => {
  const { r1, calls } = await pumpFirst(t);
  assert.equal(r1.sent, 1);
  assert.equal(calls(), 1);
});

test("cursor advances past all 5 processed events", async (t) => {
  const { r1 } = await pumpFirst(t);
  assert.equal(r1.cursor, 5);
});

test("second pump, no new events → zero sends", async (t) => {
  const { r2 } = await pumpSecond(t);
  assert.equal(r2.sent, 0);
  assert.equal(r2.skipped, 0);
});

test("send failure → exit-0 semantics preserved by the caller (runPump itself never throws)", async (t) => {
  const { r3 } = await pumpFailing(t);
  assert.equal(r3.failed, 1);
  assert.equal(r3.sent, 0);
});

test("send failure → cursor does NOT advance past the failed event", async (t) => {
  const { r3 } = await pumpFailing(t);
  assert.equal(r3.cursor, 5);
});

test("a later pump against a recovered endpoint delivers the held park", async (t) => {
  const failing = await pumpFailing(t);
  const r4 = await runPump(failing.pumpRoot, failing.pumpRun, failing.alwaysOk);
  assert.equal(r4.sent, 1);
  assert.equal(r4.cursor, 6);
});

// Flood cap: 15 distinct budget dimension-sets → 10 sends + 1 rollup = 11 total. The former self-test
// wrote the events file and all three fields of the state file before this pump, so no state from the
// rows above reaches it.
async function pumpFlood(t) {
  const pumpRoot = scratch(t, "faff-andon-pump-");
  const pumpRun = scratch(t, "faff-andon-pump-run-");
  writeConfig(pumpRoot, "andon:\n  url: http://fixture.invalid/hook\n");
  const floodLines = [];
  for (let i = 0; i < 15; i++) floodLines.push({ schema: 2, run_id: "r", seq: 100 + i, type: "budget-checkpoint", phase: "run", data: { breached: [`dim${i}`] } });
  writeEvents(pumpRun, floodLines);
  writeAndonState(pumpRun, { cursor: 100, notified: [], failures: [] });
  let floodCalls = 0;
  const countOk = async () => { floodCalls++; return { statusCode: 200, body: "" }; };
  const r5 = await runPump(pumpRoot, pumpRun, countOk);
  return { r5, floodCalls };
}

test("15 pending critical events → 10 sends + 1 rollup = 11 POSTs (flood cap)", async (t) => {
  const { r5, floodCalls } = await pumpFlood(t);
  assert.equal(floodCalls, 11);
  assert.equal(r5.sent, 11);
});

test("flood cap still advances the cursor past every covered event", async (t) => {
  const { r5 } = await pumpFlood(t);
  assert.equal(r5.cursor, 115);
});

// runPump: FAFF-781 informational classes: admission aggregation, per-issue start dedupe, and the
// "default config sees zero informational sends" floor.

async function pumpInformationalDefault(t) {
  const infoRoot = scratch(t, "faff-andon-info-");
  const infoRun = scratch(t, "faff-andon-info-run-");
  // Default config (no andon.events override) sees the informational events but sends nothing.
  writeConfig(infoRoot, "andon:\n  url: http://fixture.invalid/hook\n");
  writeEvents(infoRun, [
    { schema: 2, run_id: "r", seq: 0, type: "issue-admitted", issue: "FAFF-1", phase: "run" },
    { schema: 2, run_id: "r", seq: 1, type: "prep-start", issue: "FAFF-1", phase: "prep" },
    { schema: 2, run_id: "r", seq: 2, type: "build-start", issue: "FAFF-1", phase: "build" },
  ]);
  let defaultCalls = 0;
  const countOk = async () => { defaultCalls++; return { statusCode: 200, body: "" }; };
  const rDefault = await runPump(infoRoot, infoRun, countOk);
  return { infoRoot, infoRun, rDefault, defaultCalls };
}

// The pump above leaves the cursor past its three events. This helper resets the state, opts into all
// three informational classes and pumps the same run again with six events: three admissions, one
// prep-start and two build-starts for the same issue.
async function pumpInformationalOptedIn(t) {
  const { infoRoot, infoRun } = await pumpInformationalDefault(t);
  writeAndonState(infoRun, { cursor: 0, notified: [], failures: [] });
  writeConfig(infoRoot, "andon:\n  url: http://fixture.invalid/hook\n  events:\n    - admitted\n    - prep-start\n    - build-start\n");
  writeEvents(infoRun, [
    { schema: 2, run_id: "r", seq: 0, type: "issue-admitted", issue: "FAFF-1", phase: "run" },
    { schema: 2, run_id: "r", seq: 1, type: "issue-admitted", issue: "FAFF-2", phase: "run" },
    { schema: 2, run_id: "r", seq: 2, type: "issue-admitted", issue: "FAFF-3", phase: "run" },
    { schema: 2, run_id: "r", seq: 3, type: "prep-start", issue: "FAFF-1", phase: "prep" },
    { schema: 2, run_id: "r", seq: 4, type: "build-start", issue: "FAFF-1", phase: "build" },
    { schema: 2, run_id: "r", seq: 5, type: "build-start", issue: "FAFF-1", phase: "build" }, // re-dispatch: must dedupe
  ]);
  const posted = [];
  const capture = async (url, body) => { posted.push(JSON.parse(body)); return { statusCode: 200, body: "" }; };
  const rInfo = await runPump(infoRoot, infoRun, capture);
  return { rInfo, posted };
}

test("default andon.events (no informational classes opted in) → zero informational sends", async (t) => {
  const { rDefault, defaultCalls } = await pumpInformationalDefault(t);
  assert.equal(rDefault.sent, 0);
  assert.equal(defaultCalls, 0);
});

test("3 issue-admitted + 1 prep-start + 2 build-start(dup) → exactly 3 sends (1 admitted summary, deduped build-start)", async (t) => {
  const { rInfo, posted } = await pumpInformationalOptedIn(t);
  assert.equal(rInfo.sent, 3);
  assert.equal(posted.length, 3);
});

test("admitted summary lists FAFF-1/2/3 and carries no issue field", async (t) => {
  const { posted } = await pumpInformationalOptedIn(t);
  const admitted = posted.find((p) => p.class === "admitted");
  assert.ok(admitted);
  assert.ok(!("issue" in admitted));
  for (const id of ["FAFF-1", "FAFF-2", "FAFF-3"]) assert.ok(admitted.body.includes(id), `admitted body should list ${id}`);
});

test("prep-start notification names the run, issue FAFF-1, and stage", async (t) => {
  const { posted } = await pumpInformationalOptedIn(t);
  const prep = posted.find((p) => p.class === "prep-start");
  assert.ok(prep);
  assert.equal(prep.issue, "FAFF-1");
  assert.ok(prep.body.includes("prep"));
});

test("build-start sent exactly once despite two events (dedupe key build-start:FAFF-1)", async (t) => {
  const { posted } = await pumpInformationalOptedIn(t);
  const build = posted.filter((p) => p.class === "build-start");
  assert.equal(build.length, 1);
  assert.equal(build[0].issue, "FAFF-1");
});

test("run-critical classification/behaviour is untouched by the informational additions", () => {
  assert.equal(JSON.stringify(ANDON_DEFAULT_EVENTS), JSON.stringify(["park", "sentry-trip", "budget-breach"]));
});
