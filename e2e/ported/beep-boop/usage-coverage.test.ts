import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as report from "./analyze-responses.ts";
import * as waves from "./waves.ts";

const PARENT = { input_tokens: 4, cache_creation_input_tokens: 447, cache_read_input_tokens: 12104, output_tokens: 285 };
const MODEL = { inputTokens: 6, cacheCreationInputTokens: 859, cacheReadInputTokens: 12661, outputTokens: 320 };

function scratch(t: { after(fn: () => void): void }): string {
  const root = mkdtempSync(join(tmpdir(), "usage-coverage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("parent receipt excludes observed worker and stream lacks final output", (t) => {
  const root = scratch(t);
  const worker = { input_tokens: 2, cache_creation_input_tokens: 412, cache_read_input_tokens: 557, output_tokens: 7 };
  const parent = { ...PARENT, output_tokens: 24 };
  const data = ([["a", null, parent], ["a", null, parent], ["b", "delegation", worker]] as const).map(([key, via, usage]) => ({
    response: key, at: "2026-01-02T00:00:00Z", parent: via, usage, tools: [],
  }));
  writeFileSync(join(root, "responses.jsonl"), data.map((row) => JSON.stringify(row) + "\n").join(""));
  waves.save(join(root, "forge.json"), { prs: [] });
  waves.save(join(root, "session.json"), { usage: PARENT, model_usage: { first: MODEL } });
  const result = report.analyze(root);
  assert.equal(result.total.responses, 2);
  assert.equal(result.total.output_tokens, 31);
  const coverage = result.usage_coverage;
  assert.equal(coverage.session_input_matches, "parent");
  assert.equal(coverage.model_total.cache_read_input_tokens, 12661);
  assert.equal(coverage.model_total.output_tokens, 320);
  assert.equal(coverage.model_minus_timeline.output_tokens, 289);
  assert.equal(coverage.model_minus_timeline.cache_read_input_tokens, 0);
});

test("missing or invalid usage cannot become a total", () => {
  const cases = [null, {}, "bad", { a: {} }, { a: MODEL, b: {} }, { a: { ...MODEL, inputTokens: false } }, { a: { ...MODEL, outputTokens: -1 } }];
  for (const usage of cases) {
    const result = report.usage_coverage([], { model_usage: usage });
    assert.equal(result.model_total, null, JSON.stringify(usage));
    assert.equal(result.model_minus_timeline, null, JSON.stringify(usage));
    assert.equal(result.session_input_matches, null, JSON.stringify(usage));
  }
});

test("receipts are independent of response coverage", () => {
  const parent = { parent: null, usage: PARENT };
  const other = { parent: "subagent", usage: { ...PARENT, input_tokens: 0 } };
  const before = report.usage_coverage([parent], { usage: PARENT });
  assert.equal(before.session_input_matches, "both");
  assert.equal(before.model_total, null);
  const usage = Object.fromEntries(Object.entries(PARENT).map(([k, v]) => [k, v + other.usage[k as keyof typeof PARENT]]));
  const after = report.usage_coverage([parent, other], { usage, model_usage: { a: MODEL, b: MODEL } });
  assert.equal(after.session_input_matches, "timeline");
  assert.equal(after.model_total!.output_tokens, 640);
  assert.equal(report.usage_coverage([parent], { usage }).session_input_matches, "neither");
  assert.equal(report.usage_coverage([{ parent: null, usage: {} }], { usage: PARENT }).session_input_matches, null);
});

for (const enabled of [false, true]) {
  test(`transcripts stay in a disposable home and only token counters survive (run metrics ${enabled})`, async (t) => {
    const key = "gateway-key-that-must-not-be-kept";
    const temp = scratch(t);
    const out = join(temp, "out");
    const before = { ...process.env };
    t.after(() => {
      for (const name of ["LOCAL_BASE_URL", "LOCAL_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    });
    process.env.LOCAL_BASE_URL = "https://gateway.invalid";
    process.env.LOCAL_API_KEY = key;
    // The operator's own token has no part in this test.
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;

    const homes: string[] = [];
    const keys: (string | undefined)[] = [];
    const fixture_calls: unknown[][] = [];
    const replies: unknown[] = [[], [{ id: "faff@faff", enabled: true, installPath: temp }]];
    const review = { host: "https://gateway.invalid/v1", model: "example/review-model", judge_model: "example/judge-model" };
    const seams: Partial<waves.Seams> = {
      fixture: (...args) => {
        fixture_calls.push(args);
        return { PATH: "/bin" };
      },
      git: () => "abc",
      command: () => replies.shift(),
      digest: () => "verified",
      score: () => ({}),
      outcome: () => ({ pass: true }),
      run: async (args, { env, stdout }) => {
        homes.push(env.CLAUDE_CONFIG_DIR!);
        keys.push(env.LOCAL_API_KEY);
        writeFileSync(join(out, "tracker.json"), "comment quoting " + key);
        assert.equal(args.includes("--no-session-persistence"), !enabled);
        if (enabled) {
          mkdirSync(homes[0]!);
          writeFileSync(join(homes[0]!, "private.jsonl"), "private transcript");
        }
        // The key straddles the cut to the last 4000 characters, so it must be removed before the cut.
        const terminal = { type: "result", subtype: "success", usage: PARENT, result: key + "b".repeat(3990), modelUsage: { a: { ...MODEL, extra: "private metadata" } } };
        writeSync(stdout, JSON.stringify(terminal) + "\n");
        return { returncode: 0 };
      },
    };

    assert.equal(await waves.arm(temp, out, "model", "sequential", { review, run_metrics: enabled }, seams), 0);
    assert.deepEqual(fixture_calls, [[temp, out, "sequential", { review }]]);
    assert.equal(homes.length, 1);
    assert.ok(!existsSync(homes[0]!));
    assert.deepEqual(keys, [key]);
    const session = JSON.parse(readFileSync(join(out, "session.json"), "utf8"));
    assert.deepEqual(session.model_usage, { a: MODEL });
    assert.equal(session.result, "[redacted]" + "b".repeat(3990));
    const invocation = JSON.parse(readFileSync(join(out, "invocation.json"), "utf8"));
    assert.equal(invocation.terminal, true);
    assert.equal(invocation.run_metrics, enabled);
    assert.deepEqual([invocation.review_model, invocation.judge_model], ["example/review-model", "example/judge-model"]);
    assert.deepEqual([invocation.secret_scrubbed, invocation.secret_in_git], [["tracker.json"], false]);
    assert.equal(readFileSync(join(out, "tracker.json"), "utf8"), "comment quoting [redacted]");
    const kept = readFileSync(join(out, "session.json"), "utf8") + readFileSync(join(out, "invocation.json"), "utf8");
    assert.ok(!kept.includes(key.slice(-10)));
  });
}
