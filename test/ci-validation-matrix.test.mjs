// Check the published workflow so a partial matrix cannot silently turn green.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(new URL("../.github/workflows/validate.yml", import.meta.url), "utf8");

function job(name) {
  const lines = workflow.split("\n");
  const start = lines.indexOf("  " + name + ":");
  assert.ok(start >= 0, name);
  const end = lines.findIndex((line, i) => i > start && /^  [^ #]/.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

for (const [name, version] of [["unit", 20], ["source", 24]]) {
  test(name + " covers every pathless test shard exactly once on Node " + version, () => {
    const body = job(name);
    assert.match(body, new RegExp("node-version: " + version + "$", "m"));
    assert.match(body, /fail-fast: false/);
    const shards = body.match(/shard: (\[[0-9, ]+\])/);
    const command = body.match(/node --import \.\/test\/hermetic-env\.mjs --test --test-shard="\$SHARD"\/(\d+)$/m);
    assert.ok(shards && command);
    assert.ok(body.includes("SHARD: ${{ matrix.shard }}"), "the shard reaches the script through env:");
    const count = Number(command[1]);
    assert.ok(count > 1);
    assert.deepEqual(JSON.parse(shards[1]), Array.from({ length: count }, (_, i) => i + 1));
    if (name === "unit") {
      assert.match(body, /NODE_V8_COVERAGE:/);
      assert.ok(body.includes("--write-part"));
      assert.ok(job("coverage-report").includes("--merge-parts " + count + " "));
    }
    if (name === "source") {
      for (const step of ["npm ci", "npx tsc --noEmit", "npm run build", "git diff --exit-code", "unskip.tap"]) {
        assert.ok(body.includes(step) && body.indexOf(step) < command.index, step);
      }
    }
  });
}

test("PRs and main exercise one native macOS manifest on the two hosted architectures", () => {
  const body = job("validate-macos");
  assert.ok(body.includes("runs-on: ${{ github.event_name == 'pull_request' && 'macos-26-intel' || 'macos-latest' }}"));
  assert.match(body, /node-version: 20$/m);
  assert.ok(body.includes("persist-credentials: false"));
  assert.equal(body.match(/matched=\(test\/impure\/[*]\.test\.mjs\)/g)?.length, 1);
});

for (const [name, needs] of [["validate", ["unit", "contracts"]], ["typecheck", ["source"]]]) {
  test(name + " rejects every unsuccessful dependency", () => {
    const body = job(name);
    assert.ok(body.includes("needs: [" + needs.join(", ") + "]"));
    assert.ok(body.includes("if: ${{ !cancelled() }}"));
    const env = {};
    for (const dep of needs) {
      assert.ok(body.includes(dep.toUpperCase() + ": ${{ needs." + dep + ".result }}"));
      env[dep.toUpperCase()] = "success";
    }
    const script = body.match(/^        run: \|\n((?:          .*\n?)+)/m)[1];
    const run = overrides => spawnSync("bash", ["-ec", script], { env: { ...process.env, ...env, ...overrides } }).status;
    assert.equal(run({}), 0);
    for (const key of Object.keys(env)) {
      for (const result of ["failure", "cancelled", "skipped", ""]) {
        assert.equal(run({ [key]: result }), 1, key + "=" + result);
      }
    }
  });
}
