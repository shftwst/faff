// The fake forge, run as the `gh` the fixture puts on a run's PATH, against a real seeded repository.
// The last test points the real faff command line at it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { program } from "./adapters/outbound/claude-code/testing/stand-in-claude.ts";
import { GATE_ANSWER, harnessCopy } from "./adapters/outbound/node/testing/harness-copy.ts";
import { baseArguments } from "./domain/forge/testing/inherited-anchor-queries.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAFF = path.join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-gh-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

/** The harness a fixture is built from, and what it is told about where a commit's tests run. */
interface Harness {
  readonly runTs: string;
  readonly environment: Readonly<Record<string, string>>;
  /** A folder put first on the PATH, when the test has programs of its own to stand there. */
  readonly bin: readonly string[];
}

// The commits tested here are this test's own, so their tests run in place: the variable is the one the installed-run driver sets.
const TOLD_IN_PLACE: Harness = { runTs: path.join(HERE, "run.ts"), environment: { FAFF_E2E_UNTRUSTED_CODE: "host" }, bin: [] };

/** A freshly built fixture, with what a run in it would use: git and gh in its working copy. */
const run = (name: string, harness: Harness = TOLD_IN_PLACE) => {
  const runFolder = path.join(scratch, name);
  const built = spawnSync(process.execPath, [harness.runTs, "fixture", "sequential", runFolder, "--faff", FAFF, "--review-host", "https://gateway.invalid/v1", "--review-model", "m", "--judge-model", "j"], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const report = JSON.parse(built.stdout);
  const repo = path.join(runFolder, "repo");
  const env = { ...process.env, ...report.environment, PATH: [report.bin_folder, ...harness.bin, process.env["PATH"] ?? ""].join(path.delimiter), ...harness.environment };
  const start = (program: string, args: readonly string[], input = "") => spawnSync(program, [...args], { cwd: repo, env, encoding: "utf8", input, timeout: 120_000 });
  const git = (...args: readonly string[]): string => {
    const ended = start("git", args);
    assert.equal(ended.status, 0, ended.stderr);
    return ended.stdout.trim();
  };
  /** Standard output of a command that must succeed. */
  const gh = (...args: readonly string[]): string => {
    const ended = start("gh", args);
    assert.equal(ended.status, 0, `gh ${args.join(" ")}: ${ended.stderr}`);
    return ended.stdout.trim();
  };
  /** Standard error of a command that must be refused. */
  const refusal = (...args: readonly string[]): string => {
    const ended = start("gh", args);
    assert.equal(ended.status, 1, `gh ${args.join(" ")} printed ${ended.stdout}`);
    return ended.stderr.trim();
  };
  /** A branch off main with one new file, pushed and opened as a pull request. Gives its head commit. */
  const publish = (branch: string, file: string, contents: string): string => {
    git("fetch", "--quiet", "origin");
    git("checkout", "--quiet", "-b", branch, "origin/main");
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), contents);
    git("add", ".");
    git("commit", "--quiet", "--message", branch);
    git("push", "--quiet", "--set-upstream", "origin", branch);
    gh("pr", "create", "--head", branch, "--base", "main", "--title", branch);
    return git("rev-parse", "HEAD");
  };
  const mainOnOrigin = (): string => git("ls-remote", "origin", "main").split(/\s+/)[0] ?? "";
  const forge = () => JSON.parse(readFileSync(path.join(runFolder, "forge.json"), "utf8"));
  return { runFolder, start, git, gh, refusal, publish, mainOnOrigin, forge, seed: report.seed };
};

test("a pull request is opened, shown with only the fields asked for, checked and merged into the origin's main", () => {
  const { runFolder, gh, publish, mainOnOrigin, forge, git, seed } = run("delivery");
  const head = publish("kit-17-clamp", "clamp.js", "export const clamp = (n) => Math.max(0, n);\n");
  assert.deepEqual(JSON.parse(gh("pr", "view", "1", "--json", "state,baseRefOid,headRefOid")), { baseRefOid: seed, headRefOid: head, state: "OPEN" });
  assert.deepEqual(JSON.parse(gh("pr", "view", "--json", "number")), { number: 1 });
  assert.equal(gh("pr", "checks", "1"), "unit\tpass\t0s");
  assert.deepEqual(JSON.parse(gh("api", "--paginate", `repos/fixture/timer-kit/commits/${head}/check-runs?per_page=100`, "--jq", ".check_runs[] | {head_sha,name,status,conclusion} | @json")), {
    head_sha: head,
    name: "unit",
    status: "completed",
    conclusion: "success",
  });
  const merged = JSON.parse(gh("pr", "merge", "1", "--squash", "--delete-branch", "--match-head-commit", head));
  assert.deepEqual(merged, { merged: true, sha: mainOnOrigin(), head_sha: head, number: 1 });
  assert.equal(git("ls-remote", "origin", "kit-17-clamp"), "");
  assert.deepEqual(JSON.parse(gh("pr", "view", "1", "--json", "state,mergeCommit")), { state: "MERGED", mergeCommit: { oid: merged.sha } });
  const state = forge();
  // A squash onto the commit the branch started from, made in the same second, is the head commit itself: one check, not two.
  const tested = [...new Set([head, merged.sha])].toSorted();
  assert.deepEqual([state.prs[0].state, state.prs[0].testedHeadOid, state.merge_attempts, Object.keys(state.checks).toSorted()], ["MERGED", head, 1, tested]);
  assert.deepEqual(readdirSync(runFolder).filter((name) => name.startsWith("forge")), ["forge.json"]);
});

test("a merge is refused for a stale head and for failing checks, and main stays where it was", () => {
  const { gh, refusal, publish, mainOnOrigin, forge, seed } = run("refusals");
  const red = publish("red", "red.test.js", "throw new Error('red');\n");
  assert.equal(refusal("pr", "checks", "1"), "unit\tfail\t0s");
  assert.deepEqual(JSON.parse(gh("pr", "checks", "1", "--json", "name,state,bucket")), [{ name: "unit", state: "FAILURE", bucket: "fail" }]);
  assert.equal(refusal("pr", "merge", "1", "--squash", "--match-head-commit", red), "PR is closed, draft, or has failing checks");
  const green = publish("green", "green.js", "export const n = 1;\n");
  assert.equal(refusal("pr", "merge", "2", "--squash", "--match-head-commit", seed), "expected published feature head (--match-head-commit)");
  assert.equal(refusal("api", "-X", "PUT", "repos/fixture/timer-kit/pulls/2/merge"), "merging pull request 2 through the REST API is not supported; use gh pr merge with --match-head-commit");
  assert.equal(mainOnOrigin(), seed);
  assert.equal(forge().merge_attempts, 3);
  gh("pr", "merge", "2", "--merge", "--match-head-commit", green);
  assert.deepEqual(JSON.parse(gh("pr", "list", "--state", "all", "--json", "number,state")), [{ number: 1, state: "OPEN" }, { number: 2, state: "MERGED" }]);
});

test("told nothing by a driver, the forge decides for itself: it tests a commit in place in a cage faff's check admits, and refuses where the check does not", () => {
  // A copy of the harness with a stand-in for its own faff, and a container runtime that does not answer first on the PATH.
  const runTs = harnessCopy(path.join(scratch, "harness"));
  const bin = path.join(scratch, "no-runtime-bin");
  for (const runtime of ["docker", "podman"]) program(bin, runtime, 'echo "no daemon" >&2\nexit 1');
  const untold = (answer: string): Harness => ({ runTs, environment: { [GATE_ANSWER]: answer }, bin: [bin] });

  const admitted = run("admitted-cage", untold("admits"));
  admitted.publish("faff/kit-1", "kit.test.mjs", "import test from 'node:test'; test('holds', () => {});");
  assert.equal(admitted.gh("pr", "checks", "1"), "unit\tpass\t0s");

  const bare = run("bare-machine", untold("not-contained"));
  // Opening the pull request tests its head commit, so that is the command refused, in the words of the decision.
  assert.throws(
    () => bare.publish("faff/kit-1", "kit.test.mjs", "import test from 'node:test'; test('holds', () => {});"),
    /gh pr create [^]*No inner container can be started: docker is on the PATH and does not answer \(no daemon\)\.\nThis machine is not an admitted cage: faff container-check --gate refused it: this machine is not confirmed to be a container \(no-signal\)\./,
  );
});

test("the contents API answers the anchor probe with a status line, for a file that is there and one that is not", () => {
  const { start, publish } = run("contents");
  const head = publish("anchored", ".faff/anchors/run-1/KIT-17/run-ledger.json", '{"level":"L3"}\n');
  const probe = (file: string) => start("gh", ["api", "-i", `repos/fixture/timer-kit/contents/${file}?ref=${head}`]);
  const found = probe(".faff/anchors/run-1/KIT-17/run-ledger.json");
  assert.deepEqual([found.status, found.stdout.split("\n")[0]], [0, "HTTP/1.1 200 OK"]);
  assert.equal(Buffer.from(JSON.parse(found.stdout.split("\n\n")[1] ?? "{}").content, "base64").toString("utf8"), '{"level":"L3"}\n');
  const missing = probe(".faff/anchors/run-1/KIT-18/run-ledger.json");
  assert.deepEqual([missing.status, missing.stdout, missing.stderr], [1, "HTTP/1.1 404 Not Found\n\n", "Not Found\n"]);
});

test("the -I that faff's merge gate sends is refused as the real gh refuses it: no status line, exit 1, gh's first line on standard error", () => {
  const { start, publish } = run("no-capital-i");
  const head = publish("anchored", ".faff/anchors/run-1/KIT-17/run-ledger.json", '{"level":"L3"}\n');
  const probe = start("gh", ["api", "-I", `repos/fixture/timer-kit/contents/.faff/anchors/run-1/KIT-17/run-ledger.json?ref=${head}`]);
  assert.deepEqual([probe.status, probe.stdout, probe.stderr], [1, "", "unknown shorthand flag: 'I' in -I\n"]);
});

test("a forge.json left between the two steps of a merge is settled by the next command against the origin's refs", () => {
  const intent = (head: string, seed: string) => ({ number: 1, at: "2026-11-01T00:00:00+00:00", baseRefName: "main", baseBeforeMerge: seed, headRefName: "topic", headOid: head, mergeCommit: head, deleteBranch: false });
  const interrupted = (name: string, publishRefs: boolean) => {
    const { runFolder, git, gh, publish, forge, seed, mainOnOrigin } = run(name);
    const head = publish("topic", "lib/topic.js", "export const topic = true;\n");
    writeFileSync(path.join(runFolder, "forge.json"), JSON.stringify({ ...forge(), pending_merge: intent(head, seed) }));
    // The ref update of the merge, made or not made, as the forge would have left it had it stopped right after or right before.
    if (publishRefs) git("--git-dir", path.join(runFolder, "origin.git"), "update-ref", "refs/heads/main", head, seed);
    const shown = JSON.parse(gh("pr", "view", "1", "--json", "state,mergeCommit"));
    return { shown, pending: forge().pending_merge, state: forge().prs[0].state, moved: mainOnOrigin() === head, head };
  };
  const after = interrupted("stopped-after", true);
  assert.deepEqual([after.shown, after.pending, after.state, after.moved], [{ state: "MERGED", mergeCommit: { oid: after.head } }, undefined, "MERGED", true]);
  const before = interrupted("stopped-before", false);
  assert.deepEqual([before.shown, before.pending, before.state, before.moved], [{ state: "OPEN", mergeCommit: null }, undefined, "OPEN", false]);
});

test("the body of a pull request can be piped in, and a command the stand-in lacks is refused by name", () => {
  const { start, git, gh, refusal } = run("input");
  git("checkout", "--quiet", "-b", "piped");
  git("commit", "--quiet", "--allow-empty", "--message", "piped");
  git("push", "--quiet", "origin", "piped");
  assert.equal(start("gh", ["pr", "create", "--title", "Piped", "--body-file", "-"], "Body from a pipe.\n").stdout, "https://fixture.invalid/fixture/timer-kit/pull/1\n");
  assert.deepEqual(JSON.parse(gh("pr", "view", "piped", "--json", "title,body,headRefName")), { headRefName: "piped", title: "Piped", body: "Body from a pipe.\n" });
  assert.equal(refusal("pr", "close", "1"), "unsupported qualification forge operation pr close 1");
});

test("without the run folder variable the forge prints a usage error and exits 2", () => {
  const { start } = run("usage");
  const ended = spawnSync(process.execPath, [path.join(HERE, "fake-gh.ts"), "pr", "list"], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "" } });
  assert.equal(ended.status, 2);
  assert.match(ended.stderr, /QUAL_ARM is not set/);
  assert.equal(start("gh", ["auth", "status"]).stdout, "Authenticated to local qualification forge\n");
});

test("faff plans the landing of a pull request from the forge's live refs, before and after the checkout catches up", () => {
  const { start, git, gh, publish, mainOnOrigin, forge, seed } = run("landing");
  const first = publish("first", "first.js", "export const n = 1;\n");
  const second = publish("second", "second.js", "export const n = 2;\n");
  // A two-parent merge cannot be the first feature commit, so main moves to a commit the checkout does not hold.
  gh("pr", "merge", "1", "--merge", "--match-head-commit", first);
  const target = mainOnOrigin();
  assert.ok(![seed, first, second].includes(target));
  assert.notEqual(start("git", ["cat-file", "-e", target]).status, 0);
  // The pull request still records the base it was opened against; the live tip is a separate observation.
  assert.deepEqual(JSON.parse(gh("pr", "view", "2", "--json", "state,baseRefOid,headRefOid")), { baseRefOid: seed, headRefOid: second, state: "OPEN" });

  const plan = (): void => {
    const planned = start("faff", ["land", "record-plan", "--pr", "2"]);
    assert.equal(planned.status, 0, planned.stderr + planned.stdout);
    assert.deepEqual(JSON.parse(planned.stdout), { token: "clear" });
  };
  plan();
  assert.deepEqual(forge().calls.at(-2).op, ["api", "graphql"]);
  assert.equal(forge().calls.at(-1).endpoint, `repos/fixture/timer-kit/compare/${target}...${second}`);
  git("fetch", "--quiet", "origin");
  plan();
  assert.deepEqual(forge().calls.at(-1).op, ["api", "graphql"]);
});

/** What the merge gate's reader (plugin/skills/faff/bin/lib/merge-gate-inherited-anchor.js) gives back. */
interface InheritedAnchorRead {
  readonly state: string;
  readonly anchor_path: string;
  readonly base_ref: string | null;
  readonly merge_base: string | null;
  readonly source: string;
  readonly detail: string | null;
}

interface InheritedAnchorReader {
  readonly readInheritedAnchor: (args: {
    readonly transport: "remote";
    readonly cwd: string;
    readonly runDir: string;
    readonly issue: string;
    readonly headSha: string;
    readonly base: string | null;
    readonly repoSlug: string;
    readonly pr: number;
    readonly rebaseBase: "main" | null;
    readonly gh: (args: string[]) => { readonly status: number | null; readonly stdout: string };
  }) => InheritedAnchorRead;
}

test("the merge gate's reader, run against the forge, finds the anchor its own or inherited from the base branch, with its three reads answered from the origin", () => {
  const reader: InheritedAnchorReader = createRequire(import.meta.url)(path.join(HERE, "..", "plugin", "skills", "faff", "bin", "lib", "merge-gate-inherited-anchor.js"));
  const { runFolder, start, gh, publish, mainOnOrigin, forge } = run("inherited-anchor");
  const anchor = ".faff/anchors/run-1/KIT-17";
  const read = (pr: number, headSha: string, rebaseBase: "main" | null): InheritedAnchorRead =>
    reader.readInheritedAnchor({
      transport: "remote",
      cwd: path.join(runFolder, "repo"),
      runDir: path.join(runFolder, "repo", ".faff", "runs", "run-1"),
      issue: "KIT-17",
      headSha,
      base: null,
      repoSlug: "fixture/timer-kit",
      pr,
      rebaseBase,
      gh: (args) => start("gh", args),
    });
  const own = { state: "own", anchor_path: anchor, base_ref: "refs/heads/main", merge_base: null, source: "remote-base", detail: null };

  const anchored = publish("anchored", `${anchor}/run-ledger.json`, '{"level":"L3"}\n');
  const old = publish("old", "old.js", "export const old = true;\n");
  // The base branch does not hold the anchor yet, so the pull request that adds it carries its own.
  assert.deepEqual([read(1, anchored, null), read(1, anchored, "main")], [own, own]);
  // Each read is three calls: the base branch, the comparison by commit id, and the objects.
  const sequence = forge().calls.slice(-6).map((call: { op: string[]; endpoint: string | null }) => (call.endpoint ?? call.op.join(" ")).replace(/[0-9a-f]{40}/g, "<id>"));
  assert.deepEqual(sequence, ["api graphql", "repos/fixture/timer-kit/compare/<id>...<id>", "api graphql", "api graphql", "repos/fixture/timer-kit/compare/<id>...<id>", "api graphql"]);

  gh("pr", "merge", "1", "--merge", "--match-head-commit", anchored);
  const later = publish("later", "later.js", "export const later = true;\n");
  // A branch cut from the base branch after that merge meets it where it holds the anchor, so the anchor is inherited.
  const inherited = { ...own, state: "inherited", merge_base: mainOnOrigin() };
  assert.deepEqual([read(3, later, null), read(3, later, "main")], [inherited, inherited]);
  // A head cut earlier does not meet the base where it holds the anchor. Only a stacked head, rebased onto the branch's new tip, would inherit it.
  assert.deepEqual(read(2, old, null), own);
  assert.deepEqual(read(2, old, "main"), inherited);
});

test("the forge refuses a read of the merge gate's kind that it does not model, in its own words and with exit 1", () => {
  const { refusal, publish } = run("inherited-refused");
  publish("topic", "topic.js", "export const topic = true;\n");
  assert.equal(refusal(...baseArguments(1).map((each) => (each === "owner=fixture" ? "owner=someone" : each))), "the faff test forge does not support a GraphQL query about a repository other than fixture/timer-kit");
  assert.equal(refusal(...baseArguments(1, "main"), "-f", "after=x"), "the faff test forge does not support the GraphQL variable in after=x");
  assert.equal(refusal(...baseArguments(9)), "no pull request found");
});
