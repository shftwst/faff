// The host launcher (host/run-daily.sh) through whole runs, with a stand-in `docker` on the PATH
// that runs a container's command on this machine. The checkout under test and its origin are
// scratch repositories; the suite's own code is this checkout's, reached through a one-line run.ts.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEEDED = ["flock", "timeout", "git", "bash"];
const missing = NEEDED.filter((program) => spawnSync("sh", ["-c", `command -v ${program}`]).status !== 0);
const skip = missing.length > 0 ? `the launcher needs ${missing.join(", ")}, which this machine lacks` : false;

/** Runs what a container would: reads `docker run`'s options up to the image, then starts the command in the working folder with the variables given a value. */
const STAND_IN_DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$FAFF_E2E_ROOT/docker.log"
[ "$1" = run ] || exit 0
shift
while [ $# -gt 0 ]; do
  case "$1" in
    --rm | --init) shift ;;
    --env) case "$2" in *=*) export "$2" ;; esac; shift 2 ;;
    --workdir) cd "$2" || exit 97; shift 2 ;;
    --user | --volume | --name | --add-host) shift 2 ;;
    test-image) shift; break ;;
    *) echo "stand-in docker: unexpected option $1" >&2; exit 98 ;;
  esac
done
exec "$@"
`;

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "Scratch", GIT_AUTHOR_EMAIL: "scratch@example.invalid", GIT_COMMITTER_NAME: "Scratch", GIT_COMMITTER_EMAIL: "scratch@example.invalid" };
const git = (cwd: string, ...args: readonly string[]): string => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

interface Host {
  readonly root: string;
  readonly commit: (files: Readonly<Record<string, string>>) => string;
  readonly origin: (...args: readonly string[]) => string;
  readonly launch: (tiers: readonly string[], environment?: Readonly<Record<string, string>>, wrapper?: string) => { readonly code: number; readonly stdout: string; readonly stderr: string };
  readonly runs: () => readonly string[];
  readonly read: (...parts: readonly string[]) => string;
}

const host = (t: { after: (cleanup: () => void) => void }): Host => {
  const root = mkdtempSync(path.join(tmpdir(), "faff-e2e-host-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "--quiet", "--initial-branch=main");
  const commit = (files: Readonly<Record<string, string>>): string => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(origin, name)), { recursive: true });
      writeFileSync(path.join(origin, name), text);
    }
    git(origin, "add", "--all");
    git(origin, "commit", "--quiet", "--message", "change");
    return git(origin, "rev-parse", "HEAD");
  };
  // The suite's checkout holds this checkout's host files, and a run.ts that is this checkout's own.
  cpSync(path.join(HERE, "host"), path.join(origin, "e2e", "host"), { recursive: true });
  commit({ "e2e/run.ts": `await import(${JSON.stringify(pathToFileURL(path.join(HERE, "run.ts")).href)});\n`, "plugin/skills/faff/SKILL.md": "x".repeat(1000) });
  git(root, "clone", "--quiet", origin, path.join(root, "repo"));
  cpSync(path.join(HERE, "host"), path.join(root, "host"), { recursive: true });
  writeFileSync(path.join(root, "suite.local.conf"), `IMAGE=test-image\nCLAUDE_BIN=/bin/true\nNOTIFY_CMD='echo "$1 $2" >> "${root}/notified.txt"'\nBASELINE_FILE=\n`);
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "docker"), STAND_IN_DOCKER);
  chmodSync(path.join(bin, "docker"), 0o755);
  const launch: Host["launch"] = (tiers, environment = {}, wrapper = '"$0" "$@"') => {
    const ended = spawnSync("bash", ["-c", wrapper, path.join(root, "host", "run-daily.sh"), ...tiers], {
      env: { ...GIT_ENV, PATH: `${bin}:${process.env["PATH"] ?? ""}`, HOME: root, FAFF_E2E_ROOT: root, ...environment },
      encoding: "utf8",
    });
    return { code: ended.status ?? -1, stdout: ended.stdout, stderr: ended.stderr };
  };
  const runs = (): readonly string[] => (existsSync(path.join(root, "runs")) ? readdirSync(path.join(root, "runs")).toSorted() : []);
  return { root, commit, origin: (...args) => git(origin, ...args), launch, runs, read: (...parts) => readFileSync(path.join(root, ...parts), "utf8") };
};

const newest = (at: Host): string => at.runs().at(-1) ?? assert.fail("no run folder was made");
/** Run names are stamped to the second, so two runs in one test are kept a second apart. */
const nextSecond = (): void => void spawnSync("sleep", ["1.1"]);

test("a run fetches main, takes each step the suite names in a container, and leaves a summary, the history and the record store", { skip }, (t) => {
  const at = host(t);
  const head = at.origin("rev-parse", "HEAD");
  const ran = at.launch(["ledger"]);
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const run = newest(at);
  assert.match(run, /^\d{8}T\d{6}Z$/);
  assert.match(ran.stdout, new RegExp(`^# faff e2e run ${run}\\n\\nCommit under test: \`${head}\` \\(origin/main\\)\\. Result: \\*\\*pass\\*\\*\\.`));
  assert.match(ran.stdout, /\| ledger \| size-ledger \| pass \| \d+s \| SKILL\.md 1000 bytes \(\+0\.00% vs previous commit\) \|/);
  assert.match(ran.stderr, /\d\d:\d\d:\d\d ledger\/size-ledger pass \(exit 0\)/);
  assert.equal(at.read("runs", run, "steps.tsv").replace(/\t\d+\n/g, "\tN\n"), "setup\tfetch\tpass\t0\tN\nledger\tsize-ledger\tpass\t0\tN\n");
  assert.equal(at.read("runs", run, "size-ledger.log"), "SKILL.md total 1000 bytes, change +0 (+0.00%)\n");
  assert.match(at.read("ledger.csv"), new RegExp(`\\r\\n\\d{4}-\\d\\d-\\d\\d,${head},1000,1,1000,`));
  assert.equal(at.read("history.csv").split("\r\n")[1]?.startsWith(`${run},${head},pass,2,0,0,`), true);
  assert.equal(readlinkSync(path.join(at.root, "latest")), path.join(at.root, "runs", run));
  assert.equal(at.read("state", "ledger.sha"), `${head}\n`);
  assert.equal(at.read("records", "ingested.txt"), `${run}\n`);
  assert.equal(existsSync(path.join(at.root, "notified.txt")) || existsSync(path.join(at.root, "runs", run, ".next")), false);
  assert.equal(git(path.join(at.root, "work", "suite"), "rev-parse", "HEAD"), head);
});

test("a step's container gets the sign-in and the claude binary, and the suite's own calls get the settings and no sign-in", { skip }, (t) => {
  const at = host(t);
  at.launch(["ledger"], { CLAUDE_CODE_OAUTH_TOKEN: "host-token", PAIRED_REPEATS: "5" });
  const calls = at.read("docker.log").trim().split("\n");
  const control = calls.filter((call) => / daily-suite (begin|advance|finish) /.test(call));
  const step = calls.filter((call) => call.startsWith("run ") && !control.includes(call));
  assert.deepEqual(control.map((call) => / daily-suite (\w+)/.exec(call)?.[1]), ["begin", "advance", "advance", "finish"]);
  assert.equal(step.length, 1);
  for (const call of control) assert.deepEqual([call.includes("--env PAIRED_REPEATS"), call.includes("CLAUDE_CODE_OAUTH_TOKEN"), call.includes("/usr/local/bin/claude")], [true, false, false], call);
  assert.deepEqual([step[0]?.includes("--env CLAUDE_CODE_OAUTH_TOKEN"), step[0]?.includes("--volume /bin/true:/usr/local/bin/claude:ro"), step[0]?.includes("--env DOCKER_HOST=unix:///nonexistent/faff-e2e.sock"), step[0]?.includes("host-token")], [true, true, true, false]);
  assert.match(calls.find((call) => call.includes(" advance ") && call.includes("--finished")) ?? "", /--finished 0 --exit 0 --seconds \d+ --root /);
  assert.equal(calls.filter((call) => call.startsWith("kill faff-e2e-")).length, 1);
});

test("main that has not moved is skipped on the next run, and a step that fails makes the run red and tells the operator", { skip }, (t) => {
  const at = host(t);
  at.launch(["ledger"]);
  nextSecond();
  const unchanged = at.launch(["ledger"]);
  assert.equal(unchanged.code, 0);
  assert.match(unchanged.stdout, /\| ledger \| size-ledger \| skipped \| 0s \| skipped: origin\/main is unchanged since this last ran \|/);
  assert.equal(at.read("docker.log").split("\n").filter((line) => line.includes(" daily-suite ledger ")).length, 1);

  at.commit({ "plugin/skills/faff/SKILL.md": "x".repeat(1100) });
  nextSecond();
  const grown = at.launch(["ledger"]);
  assert.equal(grown.code, 1, grown.stdout + grown.stderr);
  assert.match(grown.stdout, /Result: \*\*fail\*\*\.[^]*\| ledger \| size-ledger \| fail \| \d+s \| SKILL\.md 1100 bytes \(\+10\.00% vs previous commit\) \|/);
  const notified = at.read("notified.txt").trim().split("\n");
  assert.deepEqual(notified, [`red ${path.join(at.root, "runs", newest(at), "summary.md")}`, `findings ${path.join(at.root, "findings", "latest.md")}`]);
  assert.match(at.read("findings", "latest.md"), /## R: size-ledger is fail on main \(new\)/);
  assert.equal(at.runs().length, 3);
});

test("a second launcher does not start while one holds the lock", { skip }, (t) => {
  const at = host(t);
  const blocked = at.launch(["ledger"], {}, 'exec 8>"$FAFF_E2E_ROOT/.lock"; flock 8; "$0" "$@"');
  assert.deepEqual([blocked.code, blocked.stderr, at.runs()], [75, `another run holds ${at.root}/.lock\n`, []]);
});

test("a fetch that fails is recorded as the run's one step, and the run is red", { skip }, (t) => {
  const at = host(t);
  at.launch(["ledger"]);
  git(path.join(at.root, "repo"), "remote", "set-url", "origin", path.join(at.root, "no-such-origin"));
  nextSecond();
  const ran = at.launch(["ledger"]);
  assert.equal(ran.code, 1);
  assert.equal(at.read("runs", newest(at), "steps.tsv"), "setup\tfetch\tfail\t1\t0\n");
  assert.match(ran.stdout, /Commit under test: `unknown` \(origin\/main\)\. Result: \*\*fail\*\*/);
});

test("the launcher takes the host files from main before it uses them, and builds the image again", { skip }, (t) => {
  const at = host(t);
  at.commit({ "e2e/host/suite.conf": `${readFileSync(path.join(HERE, "host", "suite.conf"), "utf8")}# changed on main\n` });
  const ran = at.launch(["ledger"]);
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  assert.equal(at.read("host", "suite.conf").endsWith("# changed on main\n"), true);
  assert.equal(at.read("docker.log").split("\n")[0], `build --quiet --tag test-image ${at.root}/host/image`);
  assert.equal(at.runs().length, 1);
  nextSecond();
  at.launch(["ledger"]);
  assert.equal(at.read("docker.log").split("\n").filter((line) => line.startsWith("build ")).length, 1);
});

test("a pull request is checked against its base: both sizes are measured, the history is left alone, and pr-checks.csv gets its line", { skip }, (t) => {
  const at = host(t);
  const base = at.origin("rev-parse", "main");
  at.origin("checkout", "--quiet", "-b", "feature");
  const head = at.commit({ "plugin/skills/faff/SKILL.md": "x".repeat(990) });
  at.origin("checkout", "--quiet", "--detach", "main");
  at.origin("merge", "--quiet", "--no-ff", "--no-edit", "feature");
  const merge = at.origin("rev-parse", "HEAD");
  at.origin("update-ref", "refs/pull/5/head", head);
  at.origin("update-ref", "refs/pull/5/merge", merge);
  at.origin("checkout", "--quiet", "main");
  const ran = at.launch(["ledger"], { CANDIDATE: "5" });
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const run = newest(at);
  assert.match(run, /-pr5$/);
  assert.match(ran.stdout, new RegExp(`Commit under test: \`${merge}\` \\(PR #5 merged into its base at ${base.slice(0, 9)}\\)\\. Result: \\*\\*pass\\*\\*`));
  assert.match(ran.stdout, /\| ledger \| size-ledger-base \| pass [^]*\| ledger \| size-ledger \| pass \| \d+s \| SKILL\.md 990 bytes \(-1\.00% vs previous commit\) \|/);
  // The committed baseline file holds no measurements, so the pull request is sized against its own base alone.
  assert.match(ran.stdout, /Size and TypeScript counters are compared with this PR's base at `[0-9a-f]{9}`\.\n\n[^]*\| skill_md_bytes \| 1000 \| 990 \| better \|/);
  assert.equal(at.read("pr-checks.csv"), `pr,run,checked,result,not_passing\r\n5,${run},PR #5 merged into its base at ${base.slice(0, 9)},pass,\r\n`);
  assert.deepEqual([existsSync(path.join(at.root, "history.csv")), existsSync(path.join(at.root, "ledger.csv")), existsSync(path.join(at.root, "state"))], [false, false, false]);
});

test("a call to the suite that fails is recorded by the launcher itself, so the run is red and says why", { skip }, (t) => {
  const at = host(t);
  const ran = at.launch(["no-such-tier"]);
  assert.equal(ran.code, 1);
  assert.match(ran.stderr, /the suite's own begin call failed \(exit 2\)/);
  assert.equal(at.read("runs", newest(at), "steps.tsv"), "setup\tcontrol-begin\tfail\t2\t0\n");
  assert.match(at.read("runs", newest(at), "control.log"), /"no-such-tier" is not a tier/);
  assert.match(ran.stdout, /\| setup \| control-begin \| fail \|/);
});

test("a pull request that adds skill prose is worse than its base, which makes its run red", { skip }, (t) => {
  const at = host(t);
  at.origin("checkout", "--quiet", "-b", "feature");
  const head = at.commit({ "plugin/skills/faff/SKILL.md": "x".repeat(1010) });
  at.origin("update-ref", "refs/pull/6/head", head);
  at.origin("checkout", "--quiet", "main");
  const ran = at.launch(["ledger"], { CANDIDATE: "6" });
  assert.equal(ran.code, 1, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /Result: \*\*pass\*\*\.[^]*\| skill_md_bytes \| 1000 \| 1010 \| worse \|/);
  assert.match(at.read("pr-checks.csv"), /,fail,worse-than-baseline\r\n$/);
});

test("with METRICS_DIR set a run leaves its gauges there, and only the suite's own calls are given the folder", { skip }, (t) => {
  const at = host(t);
  const folder = path.join(at.root, "collector", "textfile");
  const ran = at.launch(["ledger"], { METRICS_DIR: folder });
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const run = newest(at);
  const text = readFileSync(path.join(folder, "faff-e2e.prom"), "utf8");
  const began = Date.UTC(Number(run.slice(0, 4)), Number(run.slice(4, 6)) - 1, Number(run.slice(6, 8)), Number(run.slice(9, 11)), Number(run.slice(11, 13)), Number(run.slice(13, 15))) / 1000;
  assert.equal(text.includes(`\nfaff_e2e_last_run_timestamp_seconds{cadence="daily"} ${began}\n`), true, text);
  assert.equal(text.includes('\nfaff_e2e_last_run_red{cadence="daily"} 0\n'), true);
  assert.equal(text.includes('\nfaff_e2e_ledger{counter="skill_md_bytes"} 1000\n'), true);
  assert.deepEqual(readdirSync(folder), ["faff-e2e.prom"]);
  assert.match(at.read("runs", run, "records.log"), /\ngauges: written to .*\/collector\/textfile\/faff-e2e\.prom\n/);
  const calls = at.read("docker.log").trim().split("\n").filter((call) => call.startsWith("run "));
  const mount = `--volume ${folder}:${folder}`;
  assert.deepEqual(calls.map((call) => [/ daily-suite (begin|advance|finish) /.test(call), call.includes(mount)]).filter(([own, mounted]) => own !== mounted), []);
  assert.equal(calls.some((call) => call.includes(mount)), true);
  assert.equal(at.read("runs", run, "summary.json").includes('"tiers": [\n    "ledger"\n  ]'), true);
});

test("a run with no METRICS_DIR leaves no gauges, and one whose folder cannot be made still passes and says so", { skip }, (t) => {
  const at = host(t);
  assert.equal(at.launch(["ledger"]).code, 0);
  assert.equal(at.read("docker.log").includes("--volume " + path.join(at.root, "collector")), false);
  assert.equal(at.read("runs", newest(at), "records.log").includes("gauges"), false);
  writeFileSync(path.join(at.root, "a-file"), "");
  nextSecond();
  const blocked = at.launch(["ledger"], { METRICS_DIR: path.join(at.root, "a-file", "metrics") });
  assert.equal(blocked.code, 0, blocked.stdout + blocked.stderr);
  assert.match(blocked.stderr, /METRICS_DIR \(.*\/a-file\/metrics\) cannot be written, so this run leaves no gauges/);
  assert.equal(at.read("runs", newest(at), "records.log").includes("gauges"), false);
});

test("with OFFHOST_REPO set the launcher clones the repository, the suite commits the named files, and the launcher pushes them", { skip }, (t) => {
  const at = host(t);
  const remote = path.join(at.root, "data.git");
  git(at.root, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  const settings = { OFFHOST_REPO: remote, OFFHOST_PATH: "daily-suite/test-host", CLAUDE_CODE_OAUTH_TOKEN: "host-token" };
  const ran = at.launch(["ledger"], settings);
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const first = newest(at);
  const pushed = (): readonly string[] => git(remote, "ls-tree", "-r", "--name-only", "HEAD").split("\n");
  // Nothing of a run folder, the checkout, the state marks or the settings file is among them.
  assert.deepEqual(pushed().map((name) => name.replace(/\d{4}-W\d\d/, "WEEK")), ["findings/WEEK.json", "findings/WEEK.md", "findings/latest.json", "findings/latest.md", "findings/state.json", "history.csv", "ledger.csv", "records/checks.jsonl", "records/runs.jsonl", "records/steps.jsonl", "records/trials.jsonl"].map((name) => `daily-suite/test-host/${name}`));
  assert.equal(git(remote, "show", "HEAD:daily-suite/test-host/records/runs.jsonl"), at.read("records", "runs.jsonl").trim());
  assert.equal(git(remote, "log", "-1", "--format=%s"), `daily suite: 11 file(s) after run ${first}`);
  assert.match(at.read("runs", first, "records.log"), /\noff-host copy: 11 file\(s\) copied and committed as [0-9a-f]{9}; the launcher pushes it\n/);
  assert.equal(git(remote, "log", "--all", "--patch").includes("host-token"), false);

  at.commit({ "plugin/skills/faff/SKILL.md": "x".repeat(1001) });
  nextSecond();
  assert.equal(at.launch(["ledger"], settings).code, 0);
  assert.equal(git(remote, "rev-list", "--count", "HEAD"), "2");
  assert.equal(git(remote, "show", "HEAD:daily-suite/test-host/records/runs.jsonl").split("\n").length, 2);
});

test("an off-host repository that cannot be reached leaves the run's result alone and its reason in the run's logs", { skip }, (t) => {
  const at = host(t);
  const ran = at.launch(["ledger"], { OFFHOST_REPO: path.join(at.root, "no-such-repository.git") });
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const run = newest(at);
  assert.match(at.read("runs", run, "offhost.log"), /no-such-repository\.git/);
  assert.match(at.read("runs", run, "records.log"), /the off-host copy was not made: .*\/offhost is not a clone of the repository/);
  assert.match(at.read("runs", run, "records.log"), /^records: 1 new run\(s\) read\n/);
  const off = host(t);
  off.launch(["ledger"]);
  assert.match(off.read("runs", newest(off), "records.log"), /\noff-host copy: skipped: not configured\n/);
  assert.equal(existsSync(path.join(off.root, "offhost")), false);
});

test("the roll-ups are written on demand from the record store a run left", { skip }, (t) => {
  const at = host(t);
  at.launch(["ledger"]);
  const rolledUp = spawnSync("node", [path.join(HERE, "run.ts"), "daily-suite", "rollup", "--root", at.root], { encoding: "utf8" });
  assert.equal(rolledUp.status, 0, rolledUp.stderr);
  assert.match(rolledUp.stdout, /^1 week\(s\) rolled up in .*\/rollups; the newest is \d{4}-W\d\d\n$/);
  const week = /newest is (\S+)\n/.exec(rolledUp.stdout)?.[1] ?? "";
  assert.equal(at.read("rollups", "latest.md"), at.read("rollups", `${week}.md`));
  assert.match(at.read("rollups", "latest.md"), /\| Runs \| Daily \| Local tier \| Red \|[^\n]*\n\|[-|]*\n\| 1 \| 1 \| 0 \| 0 \| 0 \| 0 \|/);
  assert.equal(JSON.parse(at.read("rollups", `${week}.json`)).ledger.counters.skill_md_bytes.after, 1000);
});
