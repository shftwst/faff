// The scheduler reserves a name. Only an inherited ledger belongs in run trigger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "faff-scheduled-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".faff"));
  const env = { PATH: process.env.PATH, HOME: root, GITHUB_ENV: join(root, "job-env") };
  function run(extra, ...args) {
    const child = spawnSync(process.execPath, [bin, ...args], {
      cwd: root, env: { ...env, ...extra }, encoding: "utf8", timeout: 15000,
    });
    assert.equal(child.status, 0, child.error?.message || child.stderr);
    return child.stdout.trim();
  }
  return { root, env, run };
}

// Execute only the launch pipeline. The fake harness records the environment
// and the fake economics sink records its own address. No account is needed.
for (const [file, suffix] of [["faff-cron.sh", "cron"], ["l3-watcher.yml", "ci"]]) {
  test(`${file} reserves the same run for trigger, open, hooks and economics`, t => {
    const { root, env, run } = fixture(t);
    const lines = readFileSync(new URL(`../operations/ci/${file}`, import.meta.url), "utf8").split("\n");
    const start = lines.findIndex(l => l.trim().startsWith('FAFF_RUN_DIR="'));
    const end = lines.findIndex(l => l.includes("| faff economics --record-claude-result"));
    assert.ok(start > 0 && end > start);
    const stub = (name, body) => writeFileSync(join(root, name), "#!/bin/bash\nset -eu\n" + body + "\n", { mode: 0o755 });
    stub("timeout", 'shift; exec "$@"');
    stub("claude", `node -e 'const e=process.env; console.log(JSON.stringify({
      FAFF_RUN_DIR:e.FAFF_RUN_DIR, FAFF_SELF_DRAIN_ID:e.FAFF_SELF_DRAIN_ID,
      FAFF_SESSION_ID:e.FAFF_SESSION_ID, CLAUDE_CODE_SESSION_ID:e.CLAUDE_CODE_SESSION_ID
    }))'`);
    stub("faff", 'test "$1" = economics; cat > launch.json; echo "$FAFF_RUN_DIR" > sink');
    const child = spawnSync("bash", ["-eu", "-o", "pipefail", "-c", lines.slice(start, end + 1).join("\n")], {
      cwd: root, env: { ...env, PATH: root + ":" + env.PATH }, encoding: "utf8", timeout: 15000,
    });
    assert.equal(child.status, 0, child.error?.message || child.stderr);
    const launch = JSON.parse(readFileSync(join(root, "launch.json"), "utf8"));
    const id = launch.FAFF_SELF_DRAIN_ID;
    assert.match(id, new RegExp(`^run-[0-9]{8}-[0-9]{6}-l3-${suffix}$`));
    const address = ".faff/runs/" + id;
    assert.equal(readFileSync(join(root, "sink"), "utf8").trim(), address);
    if (suffix === "ci") assert.equal(readFileSync(env.GITHUB_ENV, "utf8").trim(), "FAFF_RUN_DIR=" + address);
    assert.ok(launch.CLAUDE_CODE_SESSION_ID);
    const trigger = JSON.parse(run(launch, "run", "trigger", "--run-dir", launch.FAFF_RUN_DIR || "", "--json"));
    assert.equal(trigger.token, "skip", JSON.stringify(trigger.classify));
    assert.equal(existsSync(join(root, address)), false);
    assert.equal(launch.FAFF_SESSION_ID, id);
    const minted = run(launch, "run-ledger", "init-self-drain", "--id", id, "--mode", "full");
    const dir = join(root, address);
    assert.equal(minted.split("\n").at(-1), dir);
    const ledger = join(dir, "run-ledger.json");
    assert.equal(JSON.parse(readFileSync(ledger, "utf8")).owner.session_id, id);
    // A more recent, unrelated run must not hide the scheduled run.
    const foreign = join(root, ".faff/runs/run-20990101-000000-l3-other");
    mkdirSync(foreign);
    writeFileSync(join(foreign, "run-ledger.json"), "{}");
    const hook = name => run(launch, name, "--hook");
    assert.equal(JSON.parse(hook("turncheck")).decision, "block");
    const exported = { ...launch, FAFF_RUN_DIR: dir };
    run(exported, "inflightcheck", "--open", "--key", "prep");
    assert.equal(JSON.parse(hook("inflightcheck")).decision, "block");
    assert.equal(hook("turncheck"), "");
    run(launch, "inflightcheck", "--close", "--key", "prep");
    assert.equal(hook("inflightcheck"), "");
    run(launch, "inflightcheck", "--open", "--key", "graft");
    assert.equal(JSON.parse(hook("inflightcheck")).decision, "block");
    run(exported, "inflightcheck", "--close", "--key", "graft");
    assert.equal(hook("inflightcheck"), "");
    writeFileSync(ledger, "{");
    for (const name of ["runcheck", "turncheck"]) {
      assert.equal(JSON.parse(hook(name)).decision, "block");
      assert.equal(run({ ...launch, FAFF_SESSION_ID: "other" }, name, "--hook"), "");
    }
  });
}

test("an explicit missing handoff still faults even with a matching reservation", t => {
  const { root, env } = fixture(t);
  const id = "run-20261221-022800-l3-ci";
  const dir = join(root, ".faff/runs", id);
  const r = spawnSync(process.execPath, [bin, "run", "trigger", "--run-dir", dir, "--json"], {
    cwd: root, encoding: "utf8", timeout: 15000,
    env: { ...env, FAFF_RUN_DIR: dir, FAFF_SELF_DRAIN_ID: id, FAFF_SESSION_ID: id },
  });
  assert.equal(r.status, 3, r.stderr);
  assert.equal(JSON.parse(r.stdout).token, "fault");
  assert.equal(existsSync(dir), false);
});

test("only a matching, path-safe reservation supplies a missing Stop pointer", async () => {
  const { reservedCheckDir } = await import("../plugin/skills/faff/bin/lib/runcheck.js");
  const pathFor = (id, env) => reservedCheckDir({ FAFF_SELF_DRAIN_ID: id, FAFF_SESSION_ID: id, ...env }, tmpdir());
  const id = "run-20261221-022800-l3-cron";
  assert.equal(pathFor(id), join(tmpdir(), ".faff/runs", id));
  assert.equal(pathFor(id, { FAFF_RUN_DIR: "/inherited" }), null);
  assert.equal(pathFor(id, { FAFF_SESSION_ID: "another" }), null);
  for (const unsafe of ["", ".", "..", "../borrowed", "/absolute", "dir/name", "a..b"]) {
    assert.equal(pathFor(unsafe), null);
  }
});
