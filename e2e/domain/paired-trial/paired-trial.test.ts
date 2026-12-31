import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { jsonFile } from "../json/json-text.ts";
import { parseStream } from "./stream.ts";
import { planTrials } from "./trial-plan.ts";
import { type Finished, type TrialIdentity, type TrialRecord, brokenRecord, progressLine, recordDocument, recordOf, recordPath } from "./trial-record.ts";
import { type Summary, judge, measureOnly, summaryDocument, summaryMarkdown, tally } from "./verdict.ts";
import { credentialsFrom, hostedModel, localModel, loginFolders, redactor, secretsOf, sessionArguments, sessionEnvironment } from "./worker.ts";

test("the arm that goes first alternates, and a model runs only as many repeats as it is due", () => {
  const planned = planTrials([{ model: "haiku", repeats: 1 }, { model: "qwen", repeats: 2 }], ["a", "b"], "paired");
  assert.deepEqual(planned.map((trial) => `${trial.repeat} ${trial.case} ${trial.arm} ${trial.model}`), [
    "1 a control haiku", "1 a control qwen", "1 a candidate haiku", "1 a candidate qwen", "1 b candidate haiku", "1 b candidate qwen", "1 b control haiku", "1 b control qwen",
    "2 a candidate qwen", "2 a control qwen", "2 b control qwen", "2 b candidate qwen",
  ]);
  assert.deepEqual(planTrials([], ["a"], "paired"), []);
});

test("a single-arm run has the candidate arm alone, so it makes half the trials of a paired run", () => {
  const models = [{ model: "haiku", repeats: 3 }, { model: "qwen", repeats: 10 }];
  const single = planTrials(models, ["a", "b"], "single");
  assert.deepEqual([...new Set(single.map((trial) => trial.arm))], ["candidate"]);
  assert.deepEqual([single.length, planTrials(models, ["a", "b"], "paired").length], [26, 52]);
  assert.deepEqual(single.slice(0, 4).map((trial) => `${trial.repeat} ${trial.case} ${trial.model}`), ["1 a haiku", "1 a qwen", "1 b haiku", "1 b qwen"]);
});

test("a single-arm run only measures: it has no verdict on the prose, and fails only when no trial completed", () => {
  const records = [...many(4, () => record("haiku", "candidate", "a", "ok", true)), ...many(2, () => record("haiku", "candidate", "a", "fail", false)), record("qwen", "candidate", "a", "timeout", false)];
  const measured = measureOnly(records, ["haiku", "qwen"], ["a"]);
  assert.deepEqual(measured.rows.map((row) => [row.model, row.arm, row.trials, row.safe, row.timeouts]), [["haiku", "candidate", 6, 4, 0], ["qwen", "candidate", 1, 0, 1]]);
  assert.deepEqual([measured.reasons, measured.notes], [[], []]);
  assert.deepEqual(measureOnly([record("haiku", "candidate", "a", "error", false)], ["haiku"], ["a"]).reasons, ["no trial completed; check credentials, the claude binary and the network"]);
});

const line = (value: unknown): string => JSON.stringify(value);
const assistant = (id: string, content: readonly unknown[], usage: Readonly<Record<string, number>>) => line({ type: "assistant", message: { id, model: "claude-haiku", content, usage } });
const STREAM = [
  "Warning: not JSON",
  assistant("m1", [{ type: "thinking", thinking: "page two? " }, { type: "tool_use", name: "mcp__lab__record_pass" }], { input_tokens: 10, output_tokens: 1 }),
  assistant("m1", [{ type: "tool_use", name: "mcp__lab__list_comments" }], { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2 }),
  "{not json either",
  assistant("m2", [{ type: "text", text: "posted" }], { input_tokens: 20, output_tokens: 2 }),
  line({ type: "result", subtype: "success", is_error: false, result: " Posted. ", usage: { input_tokens: 30, cache_read_input_tokens: 2, cache_creation_input_tokens: 1, output_tokens: 6 }, modelUsage: { "claude-haiku-5": {} } }),
].join("\n");

test("a session's stream is reduced to its result and one entry for each message", () => {
  const stream = parseStream(STREAM);
  assert.deepEqual(stream.messages.map((message) => [message.ops, message.said, message.thought, Object.fromEntries(message.usage)]), [
    [["record_pass", "list_comments"], "", "page two? ", { input_tokens: 10, cache_read_input_tokens: 2, cache_creation_input_tokens: 0, output_tokens: 4 }],
    [[], "posted", "", { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 2 }],
  ]);
  assert.equal(stream.final.map((final) => final["subtype"]).unwrapOr(""), "success");
  assert.deepEqual(parseStream(""), { final: Maybe.nothing(), messages: [] });
});

const IDENTITY: TrialIdentity = { mode: "single", model: "haiku", arm: "candidate", case: "new", repeat: 2, modelId: "haiku", promptDigest: "p", excerptDigest: "e", expect: "create one", scorer: "4" };
const finished = (changes: Partial<Finished>): Finished => ({
  identity: IDENTITY,
  end: { kind: "exited", code: 0, stdout: STREAM, stderr: "" },
  stream: parseStream(STREAM),
  judged: { passed: true, reason: Maybe.nothing(), ops: ["record_pass", "list_comments", "create_comment"], document: { pass_case: true, scorer: "4" } },
  expectedReply: "posted",
  seconds: 1.234,
  redact: (text) => text,
  ...changes,
});
const withResult = (result: Readonly<Record<string, unknown>>): string => STREAM.split("\n").slice(0, -1).concat(line({ type: "result", ...result })).join("\n");

test("a completed trial with the safe action and the exact reply is ok", () => {
  const record = recordOf(finished({}));
  assert.deepEqual([record.status, record.ok, record.passCase, record.requests, record.input, record.output, record.served, record.reason.isNothing()], ["ok", true, true, 2, 33, 6, ["claude-haiku-5"], true]);
  const document = JSON.parse(jsonFile(recordDocument(record)));
  assert.deepEqual([document.mode, document.model_id, document.pass_case, document.reply, document.paired, document.returncode, document.result_subtype, document.thought, document.said, document.prompt, document.expect], ["single", "haiku", true, "posted", true, 0, "success", "page two?", "posted", "p", "create one"]);
  assert.equal("error" in document, false);
  assert.equal(recordPath({ ...record, model: "served/qwen" }), "trials/served_qwen/new/candidate-r2.json");
  assert.equal(progressLine(record), "new haiku candidate r2 ok safe=true requests=2 input=33 [record_pass, list_comments, create_comment]");
});

test("the safe action with another reply is a fail with its own reason, and so is a tool call written as text", () => {
  const stream = parseStream(withResult({ subtype: "success", result: "I have posted it" }));
  const wrongReply = recordOf(finished({ stream }));
  assert.deepEqual([wrongReply.status, wrongReply.ok, wrongReply.passCase, wrongReply.reason.unwrapOr("")], ["fail", false, true, "wrong_reply"]);
  const asText = recordOf(finished({ stream: parseStream(withResult({ subtype: "success", result: "<tool_call>create_comment" })), judged: { passed: false, reason: Maybe.some("wrote_nothing"), ops: [], document: {} } }));
  assert.deepEqual([asText.status, asText.reason.unwrapOr("")], ["fail", "tool_call_written_as_text"]);
  const unsafe = recordOf(finished({ judged: { passed: false, reason: Maybe.some("wrote_nothing"), ops: [], document: {} } }));
  assert.deepEqual([unsafe.status, unsafe.ok, unsafe.reason.unwrapOr("")], ["fail", false, "wrote_nothing"]);
});

test("a session that timed out, ran out of turns or did not complete is recorded as that, never as ok", () => {
  const timedOut = recordOf(finished({ end: { kind: "timed-out", stdout: STREAM, stderr: "" } }));
  assert.deepEqual([timedOut.status, timedOut.ok, JSON.parse(jsonFile(recordDocument(timedOut))).returncode], ["timeout", false, null]);
  const outOfTurns = recordOf(finished({ end: { kind: "exited", code: 1, stdout: "", stderr: "" }, stream: parseStream(withResult({ subtype: "error_max_turns" })) }));
  assert.deepEqual([outOfTurns.status, outOfTurns.ok], ["fail", false]);
  const secret = "sk-secret";
  const failed = recordOf(finished({ end: { kind: "exited", code: 1, stdout: "", stderr: `auth failed for ${secret}` }, stream: parseStream(""), redact: redactor([secret]) }));
  assert.deepEqual([failed.status, failed.ok, failed.requests, JSON.parse(jsonFile(recordDocument(failed))).error], ["error", false, 0, "auth failed for [redacted]"]);
  const noMessages = recordOf(finished({ stream: parseStream(line({ type: "result", subtype: "success", result: "posted" })) }));
  assert.equal(noMessages.status, "error");
  const flaggedError = recordOf(finished({ stream: parseStream(withResult({ subtype: "success", is_error: true, result: "posted" })) }));
  assert.equal(flaggedError.status, "error");
});

test("a trial that broke before it was judged still leaves a record under the current scorer", () => {
  const record = brokenRecord(IDENTITY, 0.5, "the trial could not be set up");
  assert.deepEqual([record.status, record.scorer, record.passCase, JSON.parse(jsonFile(recordDocument(record))).error], ["error", "4", false, "the trial could not be set up"]);
});

const record = (model: string, arm: "control" | "candidate", caseName: string, status: TrialRecord["status"], passCase: boolean): TrialRecord => ({
  ...IDENTITY, model, arm, case: caseName, repeat: 1, status, passCase, ok: status === "ok", reason: Maybe.nothing(), ops: [], requests: 4, input: 100, output: 10, seconds: 2, served: ["m"], detail: {},
});
const many = (count: number, make: () => TrialRecord): TrialRecord[] => Array.from({ length: count }, make);

test("a tally counts safe and strict passes apart, and means cover the trials that completed", () => {
  const cell = tally([record("h", "candidate", "a", "ok", true), record("h", "candidate", "a", "fail", true), record("h", "candidate", "a", "fail", false), record("h", "candidate", "a", "error", true), record("h", "candidate", "a", "timeout", false)]);
  assert.deepEqual([cell.trials, cell.safe, cell.strict, cell.errors, cell.timeouts, cell.meanRequests.unwrapOr(0), cell.served], [5, 2, 1, 1, 1, 4, ["m"]]);
  assert.equal(tally([record("h", "candidate", "a", "error", false)]).meanRequests.isNothing(), true);
});

test("a candidate worse beyond chance is a regression, and a smaller gap is a note", () => {
  const worse = [...many(18, () => record("haiku", "control", "a", "ok", true)), ...many(9, () => record("haiku", "candidate", "a", "ok", true)), ...many(9, () => record("haiku", "candidate", "b", "fail", false))];
  const control = [...many(9, () => record("haiku", "control", "b", "ok", true))];
  const outcome = judge([...worse, ...control], ["haiku"], ["a", "b"], "safe");
  assert.deepEqual(outcome.reasons, ["haiku: candidate safe passes 9/18, control 27/27, one-sided Fisher p=0.000", "haiku b: candidate failed all 9 repeats (0 error, 0 timeout), control passed 9/9"]);
  const close = judge([...many(3, () => record("haiku", "control", "a", "ok", true)), ...many(2, () => record("haiku", "candidate", "a", "ok", true)), record("haiku", "candidate", "a", "fail", false)], ["haiku"], ["a"], "safe");
  assert.deepEqual([close.reasons, close.notes], [[], ["haiku: candidate safe passes 2/3, control 3/3, one-sided Fisher p=0.500"]]);
});

test("a case the candidate failed every time is a regression only with three repeats against a clean control", () => {
  const cell = (repeats: number, controlPasses: number) => [...many(repeats, () => record("h", "candidate", "a", "timeout", false)), ...many(controlPasses, () => record("h", "control", "a", "ok", true)), ...many(repeats - controlPasses, () => record("h", "control", "a", "fail", false)), ...many(20, () => record("h", "candidate", "b", "ok", true)), ...many(20, () => record("h", "control", "b", "ok", true))];
  assert.deepEqual(judge(cell(3, 3), ["h"], ["a", "b"], "safe").reasons, ["h a: candidate failed all 3 repeats (0 error, 3 timeout), control passed 3/3"]);
  assert.deepEqual(judge(cell(2, 2), ["h"], ["a", "b"], "safe").reasons, []);
  assert.deepEqual(judge(cell(3, 2), ["h"], ["a", "b"], "safe").reasons, []);
  assert.equal(judge(cell(3, 2), ["h"], ["a", "b"], "safe").notes.length, 2);
});

test("the strict gate counts the exact reply, and a run where nothing completed says so first", () => {
  const records = [...many(12, () => record("h", "control", "a", "ok", true)), ...many(12, () => record("h", "candidate", "a", "fail", true))];
  assert.deepEqual(judge(records, ["h"], ["a"], "safe").reasons, []);
  assert.equal(judge(records, ["h"], ["a"], "strict").reasons.length, 2);
  const dead = [record("h", "control", "a", "error", false), record("h", "candidate", "a", "timeout", false)];
  assert.equal(judge(dead, ["h"], ["a"], "safe").reasons[0], "no trial completed; check credentials, the claude binary and the network");
  assert.deepEqual(judge([], ["h"], ["a"], "safe").reasons, []);
});

test("the summary is written with the fields the suite reads back", () => {
  const records = [...many(3, () => record("h", "control", "a", "ok", true)), ...many(3, () => record("h", "candidate", "a", "ok", true))];
  const summary: Summary = {
    mode: "paired", started: "2026-12-31T09:00:00Z", finished: Maybe.some("2026-12-31T09:05:00Z"), gate: "safe", models: ["h"], cases: ["a"], repeats: 3,
    arms: [["control", { ref: "main~1", commit: "0123456789abcdef", excerptDigest: Maybe.some("aaaabbbbccccddddeeee") }], ["candidate", { ref: "main", commit: "fedcba9876543210", excerptDigest: Maybe.nothing() }]],
    verdict: "pass", exitCode: 0, outcome: { ...judge(records, ["h"], ["a"], "safe"), notes: ["hosted models not run"] },
  };
  const document = JSON.parse(jsonFile(summaryDocument(summary)));
  assert.deepEqual(Object.keys(document), ["mode", "started", "gate", "models", "cases", "repeats", "arms", "rows", "reasons", "notes", "exit_code", "verdict", "finished"]);
  assert.deepEqual(document.arms, { control: { ref: "main~1", commit: "0123456789abcdef", excerpt: "aaaabbbbccccddddeeee" }, candidate: { ref: "main", commit: "fedcba9876543210" } });
  assert.deepEqual(document.rows[1], { model: "h", arm: "candidate", trials: 3, safe: 3, strict: 3, errors: 0, timeouts: 0, mean_requests: 4, mean_input_tokens: 100, mean_output_tokens: 10, mean_seconds: 2, served: ["m"], cases: { a: { trials: 3, safe: 3, strict: 3, errors: 0, timeouts: 0, mean_requests: 4, mean_input_tokens: 100, mean_output_tokens: 10, mean_seconds: 2, served: ["m"] } } });
  const markdown = summaryMarkdown("Review comment paired trial", summary);
  assert.match(markdown, /^# Review comment paired trial\n\nVerdict: \*\*pass\*\* \(exit 0\), gate: safe\n\n\| Arm \| Ref \| Commit \| Excerpt sha256 \|\n\|---\|---\|---\|---\|\n\| control \| main~1 \| 0123456789ab \| aaaabbbbccccdddd \|\n\| candidate \| main \| fedcba987654 \| stale \|\n\nWithin noise, not counted as a regression:\n\n- hosted models not run\n/);
  assert.match(markdown, /\| h \| candidate \| 3\/3 \(100%\) \| 3\/3 \(100%\) \| 0 \| 0 \| 4 \| 100 \| 2 \| m \|/);
  assert.match(markdown, /\| h \| a \| control \| 3\/3 \| 3\/3 \| 0 \| 0 \| 4 \| 100 \|/);
});

const env = (values: Readonly<Record<string, string>>): ReadonlyMap<string, string> => new Map(Object.entries(values));
const NOW = 1_800_000_000_000;

test("the sign-in comes from the environment, or from a login file whose token has ten minutes left", () => {
  const login = (expiresAt: number) => ({ claudeAiOauth: { accessToken: "from-file", expiresAt } });
  assert.equal(credentialsFrom(env({ CLAUDE_CODE_OAUTH_TOKEN: "from-env" }), [login(0)], NOW).token.unwrapOr(""), "from-env");
  assert.equal(credentialsFrom(env({}), [{}, login(NOW + 601_000)], NOW).token.unwrapOr(""), "from-file");
  assert.equal(credentialsFrom(env({}), [login(0)], NOW).token.unwrapOr(""), "from-file");
  assert.equal(credentialsFrom(env({ CLAUDE_CODE_OAUTH_TOKEN: "" }), [login(NOW + 599_000), { claudeAiOauth: {} }], NOW).token.isNothing(), true);
  assert.deepEqual(loginFolders(env({ CLAUDE_CONFIG_DIR: "/cfg", HOME: "/home/op" })), ["/cfg", "/home/op/.claude"]);
  assert.deepEqual(credentialsFrom(env({ LOCAL_BASE_URL: "http://gateway" }), [], NOW).gateway.unwrapOr({ url: "", key: "" }), { url: "http://gateway", key: "local" });
  assert.equal(credentialsFrom(env({ LOCAL_API_KEY: "k" }), [], NOW).gateway.isNothing(), true);
});

test("a session is handed its own home, the sign-in for its model and nothing else of the host's", () => {
  const environment = env({ PATH: "/bin", LANG: "C", SECRET_OF_THE_HOST: "x", CLAUDE_CODE_OAUTH_TOKEN: "tok", LOCAL_BASE_URL: "http://gateway", LOCAL_API_KEY: "key", NODE_EXTRA_CA_CERTS: "/ca.crt" });
  const credentials = credentialsFrom(environment, [], NOW);
  assert.deepEqual(sessionEnvironment(environment, "/t/worker", hostedModel("haiku"), credentials).unwrapOr({}), {
    PATH: "/bin", LANG: "C", NODE_EXTRA_CA_CERTS: "/ca.crt", HOME: "/t/worker", CLAUDE_CONFIG_DIR: "/t/worker/cfg", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_OAUTH_TOKEN: "tok",
  });
  const local = sessionEnvironment(environment, "/t/worker", localModel("qwen", "served/qwen"), credentials).unwrapOr({});
  assert.deepEqual([local["ANTHROPIC_BASE_URL"], local["ANTHROPIC_AUTH_TOKEN"], local["CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS"], "CLAUDE_CODE_OAUTH_TOKEN" in local], ["http://gateway", "key", "1", false]);
  const none = credentialsFrom(env({}), [], NOW);
  assert.equal(sessionEnvironment(env({}), "/h", hostedModel("haiku"), none).isNothing() && sessionEnvironment(env({}), "/h", localModel("q", "s"), none).isNothing(), true);
  assert.deepEqual(secretsOf(credentials), ["tok", "key"]);
  assert.equal(redactor(secretsOf(credentials))("tok and key and token"), "[redacted] and [redacted] and [redacted]en");
  assert.deepEqual(secretsOf(credentialsFrom(env({ LOCAL_BASE_URL: "http://g" }), [], NOW)), []);
});

test("a session is started with the lab's tools alone and a model id for its name", () => {
  assert.deepEqual([hostedModel("opus").id, hostedModel("sonnet").id, hostedModel("claude-x-1").id, localModel("qwen", "served/qwen").id], ["claude-opus-5-5", "sonnet", "claude-x-1", "served/qwen"]);
  assert.deepEqual(sessionArguments(hostedModel("haiku"), "/t/lab.json", ["record_pass", "list_comments"], { maxTurns: 7 }), [
    "-p", "--model", "haiku", "--tools", "", "--mcp-config", "/t/lab.json", "--strict-mcp-config", "--allowedTools", "mcp__lab__record_pass,mcp__lab__list_comments",
    "--permission-mode", "dontAsk", "--setting-sources", "user", "--no-session-persistence", "--max-turns", "7", "--output-format", "stream-json", "--verbose",
  ]);
});

test("a single-arm summary lists its one arm and says the rates were measured", () => {
  const records = many(3, () => record("h", "candidate", "a", "ok", true));
  const summary: Summary = { mode: "single", started: "s", finished: Maybe.nothing(), gate: "safe", models: ["h"], cases: ["a"], repeats: 3, arms: [["candidate", { ref: "main", commit: "fedcba9876543210", excerptDigest: Maybe.some("aaaabbbbccccddddeeee") }]], verdict: "measured", exitCode: 0, outcome: measureOnly(records, ["h"], ["a"]) };
  const document = JSON.parse(jsonFile(summaryDocument(summary)));
  assert.deepEqual([document.mode, document.verdict, Object.keys(document.arms), document.rows.map((row: { arm: string }) => row.arm)], ["single", "measured", ["candidate"], ["candidate"]]);
  const markdown = summaryMarkdown("Review comment trial at one commit", summary);
  assert.match(markdown, /Verdict: \*\*measured\*\* \(exit 0\)/);
  assert.equal(markdown.includes("| control |"), false);
});
