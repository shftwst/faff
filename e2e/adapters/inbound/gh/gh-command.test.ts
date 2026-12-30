// The gh command line over a forge that answers with a fixed output: what is printed, and with which exit code.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnswerForgeCommand, ForgeCommandError } from "../../../application/ports/inbound/answer-forge-command.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { ForgeOutput } from "../../../domain/forge/output.ts";
import { AT, SEED, check, commit, pullRequest } from "../../../domain/forge/testing/forge-states.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeProcessRunner } from "../../outbound/node/node-process-runner.ts";
import { GhCommand } from "./gh-command.ts";
import { RUN_FOLDER_USAGE, runFolderFrom } from "./run-folder.ts";
import { selectFields } from "./select-fields.ts";

const [HEAD, MERGED] = [commit("a"), commit("c")];
const OPEN = pullRequest(1, "topic", HEAD, { body: "A body." });
const DONE = pullRequest(2, "done", HEAD, { merge: Maybe.some({ at: AT, commitOid: MERGED, baseBeforeMerge: SEED }) });

const processes = new NodeProcessRunner();
const answering = (output: ForgeOutput): AnswerForgeCommand => ({ execute: async () => Result.ok(output) });
const refusing = (error: ForgeCommandError): AnswerForgeCommand => ({ execute: async () => Result.err(error) });
const printed = (output: ForgeOutput, ...args: readonly string[]) => new GhCommand(answering(output), processes).run(args);

test("a pull request is printed whole, in the Python forge's layout, when no fields are asked for", async () => {
  assert.deepEqual(await printed({ kind: "pull-request", pullRequest: OPEN }, "pr", "view", "1"), {
    exitCode: 0,
    stdout:
      `{"number": 1, "url": "https://fixture.invalid/fixture/timer-kit/pull/1", "baseRefName": "main", "headRefName": "topic", "baseRefOid": "${SEED}", "headRefOid": "${HEAD}", ` +
      `"title": "Change on topic", "body": "A body.", "state": "OPEN", "author": {"login": "fixture-runner"}, "createdAt": "${AT}", "mergedAt": null, "mergeCommit": null, "reviewDecision": "", ` +
      `"isDraft": false, "mergeable": "MERGEABLE", "testedHeadOid": "${HEAD}", "statusCheckRollup": [{"__typename": "CheckRun", "name": "unit", "status": "COMPLETED", "conclusion": "SUCCESS"}], "mergeStateStatus": "CLEAN"}\n`,
    stderr: "",
  });
});

test("--json prints only the fields asked for, of one pull request or of each in a list", async () => {
  assert.equal((await printed({ kind: "pull-request", pullRequest: DONE }, "pr", "view", "2", "--json", "state,mergeCommit")).stdout, `{"state": "MERGED", "mergeCommit": {"oid": "${MERGED}"}}\n`);
  assert.equal((await printed({ kind: "pull-requests", pullRequests: [OPEN, DONE] }, "pr", "list", "--json", "number,state")).stdout, '[{"number": 1, "state": "OPEN"}, {"number": 2, "state": "MERGED"}]\n');
  assert.equal((await printed({ kind: "repository" }, "repo", "view", "--json", "nameWithOwner")).stdout, '{"nameWithOwner": "fixture/timer-kit"}\n');
  assert.equal((await printed({ kind: "check-rows", conclusion: "failure" }, "pr", "checks", "1", "--json", "name,bucket,link")).stdout, '[{"name": "unit", "bucket": "fail"}]\n');
});

test("a field the stand-in does not hold is left out, and a value that is not an object is left alone", () => {
  assert.deepEqual(selectFields({ number: 1, state: "OPEN" }, ["state", "closedAt"]), { state: "OPEN" });
  assert.deepEqual(selectFields([{ a: 1, b: 2 }, "text", Maybe.nothing()], ["b"]), [{ b: 2 }, "text", Maybe.nothing()]);
});

test("--jq passes the answer through jq, which prints a string raw", async () => {
  assert.deepEqual(await printed({ kind: "viewer" }, "api", "user", "--jq", ".login"), { exitCode: 0, stdout: "fixture-runner\n", stderr: "" });
  assert.equal((await printed({ kind: "repository" }, "repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name")).stdout, "main\n");
  const rows = await printed({ kind: "check-runs", runs: [check(HEAD)] }, "api", "repos/fixture/timer-kit/commits/x/check-runs", "--jq", ".check_runs[] | {head_sha,conclusion} | @json");
  assert.equal(rows.stdout, `{"head_sha":"${HEAD}","conclusion":"success"}\n`);
});

test("a jq filter that fails gives jq's exit code and message, and jq that cannot be started is a refusal", async () => {
  const broken = await printed({ kind: "viewer" }, "api", "user", "--jq", ".login |");
  assert.notEqual(broken.exitCode, 0);
  assert.match(broken.stderr, /jq: error/);
  const noJq: ProcessRunner = { run: async () => Result.err({ kind: "program-not-found", program: "jq" }) };
  assert.deepEqual(await new GhCommand(answering({ kind: "viewer" }), noJq).run(["api", "user", "--jq", ".login"]), { exitCode: 1, stdout: "", stderr: "the --jq filter could not be applied: jq is not installed\n" });
});

test("the answers that are not pull requests print as the REST API or the command would", async () => {
  const stdoutOf = async (output: ForgeOutput): Promise<string> => (await printed(output, "api", "x")).stdout;
  assert.equal(await stdoutOf({ kind: "authenticated" }), "Authenticated to local qualification forge\n");
  assert.equal(await stdoutOf({ kind: "viewer" }), '{"login": "fixture-runner", "id": 1, "type": "User"}\n');
  assert.equal(await stdoutOf({ kind: "commit-status" }), '{"state": "pending", "statuses": []}\n');
  assert.equal(
    await stdoutOf({ kind: "branch-rules" }),
    '[{"type": "pull_request", "parameters": {"required_approving_review_count": 0, "require_code_owner_review": false}}, {"type": "required_status_checks", "parameters": {"required_status_checks": [{"context": "unit"}]}}]\n',
  );
  assert.equal(await stdoutOf({ kind: "check-runs", runs: [check(HEAD)] }), `{"total_count": 1, "check_runs": [{"head_sha": "${HEAD}", "name": "unit", "status": "completed", "conclusion": "success", "completed_at": "${AT}"}]}\n`);
  assert.equal(
    await stdoutOf({ kind: "comparison", comparison: { base: SEED, mergeBase: SEED, aheadBy: 1, behindBy: 2, commits: [HEAD] } }),
    `{"status": "diverged", "base_commit": {"sha": "${SEED}"}, "merge_base_commit": {"sha": "${SEED}"}, "ahead_by": 1, "behind_by": 2, "commits": [{"sha": "${HEAD}"}]}\n`,
  );
  assert.equal(await stdoutOf({ kind: "created", url: "https://fixture.invalid/fixture/timer-kit/pull/1" }), "https://fixture.invalid/fixture/timer-kit/pull/1\n");
  assert.equal(await stdoutOf({ kind: "checks-passed" }), "unit\tpass\t0s\n");
  assert.equal(await stdoutOf({ kind: "merged", result: { number: 1, sha: MERGED, headSha: HEAD } }), `{"merged": true, "sha": "${MERGED}", "head_sha": "${HEAD}", "number": 1}\n`);
});

test("the landing query's answer names the live base tip, and the head branch only while the pull request is open", async () => {
  const landing = async (output: ForgeOutput) => JSON.parse((await printed(output, "api", "graphql")).stdout).data.repository;
  const open = await landing({ kind: "landing-view", pullRequest: OPEN, baseTip: MERGED });
  assert.deepEqual([open.nameWithOwner, open.pullRequest.baseRef, open.pullRequest.headRef], ["fixture/timer-kit", { name: "main", target: { oid: MERGED } }, { name: "topic", target: { oid: HEAD } }]);
  assert.equal((await landing({ kind: "landing-view", pullRequest: DONE, baseTip: MERGED })).pullRequest.headRef, null);
});

test("a contents read prints the file in base64, with the status line first when headers are asked for", async () => {
  const file: ForgeOutput = { kind: "file-content", bytes: new TextEncoder().encode("hi\n") };
  assert.equal((await printed(file, "api", "repos/fixture/timer-kit/contents/a")).stdout, '{"content": "aGkK", "encoding": "base64"}\n');
  assert.equal((await printed(file, "api", "-i", "repos/fixture/timer-kit/contents/a")).stdout, 'HTTP/1.1 200 OK\n\n{"content": "aGkK", "encoding": "base64"}\n');
  assert.equal((await printed({ kind: "folder-listing" }, "api", "--include", "repos/fixture/timer-kit/contents")).stdout, "HTTP/1.1 200 OK\n\n[]\n");
  // FAFF-1504: -I is answered as -i for now.
  assert.equal((await printed(file, "api", "-I", "repos/fixture/timer-kit/contents/a")).stdout, 'HTTP/1.1 200 OK\n\n{"content": "aGkK", "encoding": "base64"}\n');
  assert.equal((await printed({ kind: "viewer" }, "api", "-i", "user")).stdout, '{"login": "fixture-runner", "id": 1, "type": "User"}\n');
});

test("a refusal prints its words on standard error and exits 1", async () => {
  const refused = (error: ForgeCommandError, ...args: readonly string[]) => new GhCommand(refusing(error), processes).run(args);
  assert.deepEqual(await refused({ kind: "no-pull-request", selector: "9" }, "pr", "view", "9", "--json", "state"), { exitCode: 1, stdout: "", stderr: "no pull request found\n" });
  assert.deepEqual(await refused({ kind: "checks-failing" }, "pr", "checks", "1"), { exitCode: 1, stdout: "", stderr: "unit\tfail\t0s\n" });
  assert.deepEqual(await refused({ kind: "repository-failed", said: "fatal: bad object\n" }, "api", "x"), { exitCode: 1, stdout: "", stderr: "fatal: bad object\n" });
  assert.deepEqual(await refused({ kind: "repository-failed", said: "" }, "api", "x"), { exitCode: 1, stdout: "", stderr: "Git operation failed\n" });
});

test("a file that is not found prints the 404 status line when headers are asked for, and still exits 1", async () => {
  const missing: ForgeCommandError = { kind: "content-not-found", path: "a", ref: "main" };
  assert.deepEqual(await new GhCommand(refusing(missing), processes).run(["api", "-I", "repos/fixture/timer-kit/contents/a"]), { exitCode: 1, stdout: "HTTP/1.1 404 Not Found\n\n", stderr: "Not Found\n" });
  assert.deepEqual(await new GhCommand(refusing(missing), processes).run(["api", "repos/fixture/timer-kit/contents/a"]), { exitCode: 1, stdout: "", stderr: "Not Found\n" });
});

test("the run folder comes from the environment, and its absence is a usage error", () => {
  assert.equal(runFolderFrom(new Map([["QUAL_ARM", "/runs/one"]])).unwrapOr(() => ""), "/runs/one");
  assert.equal(runFolderFrom(new Map()).match({ ok: () => "", err: (usage) => usage }), RUN_FOLDER_USAGE);
  assert.equal(runFolderFrom(new Map([["QUAL_ARM", ""]])).isErr(), true);
});
