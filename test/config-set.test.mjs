// FAFF-667 — `faff config set` is the general scalar-leaf writer for the whole config schema.
// `config init` only ever covered the 7 flat tracking.* keys; every behaviour key (backends.*,
// dispatch.*, slots.*, appetite, ...) had NO sanctioned write path at all. This exercises the new
// `set` verb through the REAL CLI on the filesystem (the whole write path — cmdConfigSet →
// mergeConfigPath/emitChainBlock → the round-trip guard → fs.writeFileSync), plus the two drift
// guards the ticket asked for: usage-string/dispatcher agreement, and the schema/carve-out
// coverage assertion. configSetSelftest (pure-helper unit coverage, incl. all three carve-out
// representations) runs via `faff config set --selftest`, asserted at the bottom of this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const CONFIG_LIB = join(HERE, "..", "plugin", "skills", "faff", "bin", "lib", "config.js");
const EXAMPLE_YAML = join(HERE, "..", ".faff", "config.example.yaml");

function run(cwd, ...args) {
  try {
    const out = execFileSync("node", [CLI, ...args], { cwd, encoding: "utf8" });
    return { code: 0, out: out.trim(), err: "" };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? "").toString() };
  }
}

function tmpDir() {
  return mkdtempSync(join(tmpdir(), "faff667-"));
}

// ---------------------------------------------------------------------------
// The FAFF-665 end-to-end case: a nested backends.<name>.<field> write, from nothing.
// ---------------------------------------------------------------------------

test("config set: backends.cx.provider then backends.cx.model produces a nested, unflattened map", () => {
  const dir = tmpDir();
  assert.equal(run(dir, "config", "set", "backends.cx.provider", "codex").code, 0);
  assert.equal(run(dir, "config", "set", "backends.cx.model", "o4-mini").code, 0);
  assert.equal(run(dir, "config", "get", "backends.cx.provider").out, "codex");
  const dump = JSON.parse(run(dir, "config", "get", "backends", "--json").out);
  assert.deepEqual(dump, { cx: { provider: "codex", model: "o4-mini" } });
});

test("config set: a write into an existing file leaves other blocks + comments byte-intact", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"),
    "slots:\n  spec: gstack:autoplan  # custom\nappetite: full\n");
  assert.equal(run(dir, "config", "set", "dispatch.build.model", "sonnet").code, 0);
  const text = readFileSync(join(dir, ".faffrc.yaml"), "utf8");
  assert.match(text, /slots:\n {2}spec: gstack:autoplan {2}# custom/);
  assert.match(text, /appetite: full/);
  assert.equal(run(dir, "config", "get", "dispatch.build.model").out, "sonnet");
});

// ---------------------------------------------------------------------------
// Usage / dispatcher agreement — the drift guard the ticket asks for.
// ---------------------------------------------------------------------------

test("config (no subcommand) and config bogus print an identical verb list, matching the dispatcher", () => {
  const dir = tmpDir();
  const bare = run(dir, "config");
  const bogus = run(dir, "config", "bogus");
  assert.equal(bare.code, 2);
  assert.equal(bogus.code, 2);
  const verbsOf = (s) => {
    const m = s.match(/(?:usage: faff config <|expected one of )([a-z|-]+)/);
    assert.ok(m, `no verb list found in: ${s}`);
    return m[1].split("|").sort();
  };
  const v1 = verbsOf(bare.err);
  const v2 = verbsOf(bogus.err);
  assert.deepEqual(v1, v2);
  assert.ok(v1.includes("set"), "verb list must include 'set'");
  // Every listed verb must actually dispatch — none falls through to "expected one of".
  for (const verb of v1) {
    if (verb === "get" || verb === "set") continue; // require extra positionals; exercised elsewhere
    const r = run(dir, "config", verb);
    assert.ok(!/expected one of/.test(r.err), `verb '${verb}' is listed but did not dispatch`);
  }
});

// ---------------------------------------------------------------------------
// Every top-level key documented in .faff/config.example.yaml is writable or in the carve-out.
// ---------------------------------------------------------------------------

test("schema coverage: every .faff/config.example.yaml top-level key is a writable namespace", async () => {
  const { WRITABLE_NAMESPACES } = await import(CONFIG_LIB);
  const { parseYamlSubset } = await import(join(HERE, "..", "plugin", "skills", "faff", "bin", "lib", "shared-infra.js"));
  const exampleText = readFileSync(EXAMPLE_YAML, "utf8");
  const topKeys = Object.keys(parseYamlSubset(exampleText));
  assert.ok(topKeys.length > 0, "sanity: example file must parse to a non-empty top-level map");
  for (const key of topKeys) {
    assert.ok(WRITABLE_NAMESPACES.has(key), `'${key}' is documented in .faff/config.example.yaml but not writable`);
  }
});

// A key with a registered default is a setting: `config set` writes it and `config check` knows it.
test("schema coverage: the namespace of every registered default is writable", async () => {
  const { DEFAULTS, WRITABLE_NAMESPACES } = await import(CONFIG_LIB);
  const namespaces = new Set(Object.keys(DEFAULTS).map((key) => key.split(".")[0]));
  assert.deepEqual([...namespaces].filter((ns) => !WRITABLE_NAMESPACES.has(ns)), []);
});

test("config set writes prep.* and claim_ttl_hours, and config check reports neither", () => {
  const dir = tmpDir();
  for (const [key, value] of [["prep.spec_review_turn_budget_secs", "540"], ["claim_ttl_hours", "8"]]) {
    const r = run(dir, "config", "set", key, value);
    assert.equal(r.code, 0, r.err);
    assert.equal(run(dir, "config", "get", key).out, value);
  }
  const check = run(dir, "config", "check");
  assert.equal(check.code, 0, check.out + check.err);
});

// ---------------------------------------------------------------------------
// Holdout: the array-valued carve-out refuses by key identity, in all three representations,
// leaving the file byte-for-byte unchanged — even with --force.
// ---------------------------------------------------------------------------

test("holdout: refuses a block-sequence carve-out key, file byte-unchanged", () => {
  const dir = tmpDir();
  const before = "adversarial:\n  refs:\n    - nvidia-glm\n    - studio-vllm\n";
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "adversarial.refs", "foo");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

test("holdout: refuses the documented JSON-string fallbacks form, even with --force, file byte-unchanged", () => {
  const dir = tmpDir();
  const before = 'adversarial:\n  fallbacks: \'[{"provider":"vllm","model":"qwen3-next:80b","host":"http://studio:8000"}]\'\n';
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "adversarial.fallbacks", "foo", "--force");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before, "the fallback chain must NOT be flattened to a scalar");
});

// FAFF-870: per-consumer refs (adversarial.<consumer>.refs) are the same list-valued
// shape, refused by the open-ended regex predicate (not the exact set).
test("holdout: refuses a PER-CONSUMER refs write (adversarial.spec_review.refs), file byte-unchanged", () => {
  const dir = tmpDir();
  const before = "adversarial:\n  spec_review:\n    refs:\n      - nvidia-glm\n";
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "adversarial.spec_review.refs", "foo", "--force");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

test("per-consumer timeout IS a writable scalar leaf (not caught by the refs carve-out)", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "adversarial:\n  timeout: 120\n");
  const r = run(dir, "config", "set", "adversarial.spec_review.timeout", "240");
  assert.equal(r.code, 0, r.err);
  assert.match(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), /spec_review:/);
});

// FAFF-911: adversarial.max_tokens — the operator-configurable output-token cap for the
// adversarial-review dispatch. A plain scalar leaf under the already-writable `adversarial`
// namespace (NOT a list-valued carve-out), global and per-consumer, readable with the same
// -d fallback as adversarial.timeout / adversarial.deadline.
test("adversarial.max_tokens IS a writable scalar leaf", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "adversarial:\n  timeout: 120\n");
  const r = run(dir, "config", "set", "adversarial.max_tokens", "8000");
  assert.equal(r.code, 0, r.err);
  assert.equal(run(dir, "config", "get", "adversarial.max_tokens").out, "8000");
});

test("adversarial.spec_review.max_tokens IS a writable per-consumer scalar leaf", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "adversarial:\n  max_tokens: 8000\n");
  const r = run(dir, "config", "set", "adversarial.spec_review.max_tokens", "12000");
  assert.equal(r.code, 0, r.err);
  assert.equal(run(dir, "config", "get", "adversarial.spec_review.max_tokens").out, "12000");
  // the code_review consumer, unset, falls through to the global via the caller's -d read
  assert.equal(run(dir, "config", "get", "adversarial.code_review.max_tokens", "-d", "8000").out, "8000");
});

test("adversarial.max_tokens falls back to the -d default when unset", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "adversarial:\n  timeout: 120\n");
  // no max_tokens key present → the dispatch's `-d 2000` read yields the default
  assert.equal(run(dir, "config", "get", "adversarial.max_tokens", "-d", "2000").out, "2000");
});

// FAFF-911 negative test: the integer-normalisation guard both dispatch seams apply
// (`[ "$max_tokens" -gt 0 ] 2>/dev/null || max_tokens=2000`) resets a present-but-non-positive
// -integer value back to 2000, so no NaN / null / max_tokens:0 ever reaches the wire. A
// present-but-non-integer config value bypasses `-d` (config get prints it verbatim, exit 0),
// so this guard — not the -d default — is what closes the gap.
function normaliseNumPredict(input) {
  const script = 'max_tokens="$1"; [ "$max_tokens" -gt 0 ] 2>/dev/null || max_tokens=2000; printf %s "$max_tokens"';
  return execFileSync("sh", ["-c", script, "sh", String(input)], { encoding: "utf8" });
}

test("max_tokens guard: a non-positive-integer value normalises to 2000, a positive integer passes", () => {
  // invalid → reset to 2000 (covers the DONE-mandated `abc` and `0`, plus empty / float / negative)
  for (const bad of ["abc", "0", "00", "-1", "3.5", ""]) {
    assert.equal(normaliseNumPredict(bad), "2000", `input ${JSON.stringify(bad)} should reset to 2000`);
  }
  // valid positive integers pass through untouched
  assert.equal(normaliseNumPredict("8000"), "8000");
  assert.equal(normaliseNumPredict("2000"), "2000");
});

test("holdout: refuses the inline-flow refs form, even with --force, file byte-unchanged", () => {
  const dir = tmpDir();
  const before = "adversarial:\n  refs: [nvidia-glm, studio-vllm]\n";
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "adversarial.refs", "foo", "--force");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

// ---------------------------------------------------------------------------
// FAFF-1080: tracking.teams / tracking.team_routing join the sequence/map carve-out
// (same reason as adversarial.refs — preserves the scalar-only writer invariant);
// tracking.default_team is the one scalar leaf in the trio, writable like team_key.
// ---------------------------------------------------------------------------

test("holdout: refuses tracking.teams (block-sequence), file byte-unchanged", () => {
  const dir = tmpDir();
  const before = "tracking:\n  teams:\n    - IDEAS\n    - PRODUCT\n";
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "tracking.teams", "RISKS", "--force");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

test("holdout: refuses tracking.team_routing (nested map), file byte-unchanged", () => {
  const dir = tmpDir();
  const before = "tracking:\n  teams:\n    - IDEAS\n    - PRODUCT\n  team_routing:\n    spike: IDEAS\n";
  writeFileSync(join(dir, ".faffrc.yaml"), before);
  const r = run(dir, "config", "set", "tracking.team_routing", "foo", "--force");
  assert.equal(r.code, 2);
  assert.match(r.err, /list-valued key/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

test("config set: tracking.default_team is a plain writable scalar (the team_key pattern)", () => {
  const dir = tmpDir();
  assert.equal(run(dir, "config", "set", "tracking.default_team", "PRODUCT").code, 0);
  assert.equal(run(dir, "config", "get", "tracking.default_team").out, "PRODUCT");
});

test("config init --set tracking.default_team=PRODUCT is accepted (same allowlist as team_key)", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "init", "--set", "tracking.default_team=PRODUCT");
  assert.equal(r.code, 0);
  assert.equal(readFileSync(join(dir, ".faff", "config.yaml"), "utf8").includes("default_team: PRODUCT"), true);
});

test("resolveTeams: team-set / legacy team_key / zero-config resolution table", async () => {
  const { resolveTeams } = await import(CONFIG_LIB);
  // team-set wins when present
  assert.deepEqual(
    resolveTeams({ tracking: { teams: ["IDEAS", "PRODUCT", "RISKS"], default_team: "PRODUCT", team_routing: { spike: "IDEAS" } } }),
    { teams: ["IDEAS", "PRODUCT", "RISKS"], default_team: "PRODUCT", routing: { spike: "IDEAS" } },
  );
  // legacy team_key shims to a one-element set, default_team == the team, empty routing
  assert.deepEqual(resolveTeams({ tracking: { team_key: "PRODUCT" } }), { teams: ["PRODUCT"], default_team: "PRODUCT", routing: {} });
  // zero-config
  assert.deepEqual(resolveTeams({}), { teams: [], default_team: null, routing: {} });
  // a team-set with no team_routing at all -> routing defaults to {}
  assert.deepEqual(
    resolveTeams({ tracking: { teams: ["A"], default_team: "A" } }),
    { teams: ["A"], default_team: "A", routing: {} },
  );
});

test("config get --json tracking.teams / tracking.team_routing return structured values (array / object)", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"),
    "tracking:\n  teams:\n    - IDEAS\n    - PRODUCT\n  default_team: PRODUCT\n  team_routing:\n    spike: IDEAS\n");
  const teamsOut = run(dir, "config", "get", "--json", "tracking.teams");
  assert.equal(teamsOut.code, 0);
  assert.deepEqual(JSON.parse(teamsOut.out), ["IDEAS", "PRODUCT"]);
  const routingOut = run(dir, "config", "get", "--json", "tracking.team_routing");
  assert.equal(routingOut.code, 0);
  assert.deepEqual(JSON.parse(routingOut.out), { spike: "IDEAS" });
  // plain (non-json) get on the map stringifies to the documented "[object Object]" — never a crash
  const plain = run(dir, "config", "get", "tracking.team_routing");
  assert.equal(plain.code, 0);
  assert.equal(plain.out, "[object Object]");
});

test("config check: a team_routing KEY with no taxonomy match is harmless — only VALUES are membership-validated", () => {
  const dir = tmpDir();
  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.yaml"),
    "tracking:\n  teams:\n    - IDEAS\n    - PRODUCT\n  default_team: PRODUCT\n  team_routing:\n    not-a-real-type-token: IDEAS\n");
  const r = run(dir, "config", "check");
  assert.equal(r.code, 0, "an unmatched free-form routing key is never a validation error");
});

// ---------------------------------------------------------------------------
// Vocabulary / validation, --dry-run, conflicts, idempotence, namespace typo guard.
// ---------------------------------------------------------------------------

test("config set on dispatch.* runs the same validator config get runs, refuses off-vocab before writing", () => {
  const dir = tmpDir();
  const before = run(dir, "config", "get", "dispatch.build.model").out; // baked default, file absent
  const r = run(dir, "config", "set", "dispatch.build.model", "gpt-5");
  assert.equal(r.code, 2);
  assert.match(r.err, /invalid model token/);
  // still no file written
  assert.equal(run(dir, "config", "path").code, 3);
  assert.equal(run(dir, "config", "get", "dispatch.build.model").out, before);
});

test("config set --dry-run prints the would-be text and writes nothing", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "set", "dispatch.build.model", "sonnet", "--dry-run");
  assert.equal(r.code, 0);
  assert.match(r.out, /dispatch:\n {2}build:\n {4}model: sonnet/);
  assert.equal(run(dir, "config", "path").code, 3, "dry-run must not create the file");
});

test("config set: conflict without --force refuses; --force overwrites in place", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "appetite: high\nlogging: full\n");
  const refused = run(dir, "config", "set", "appetite", "low");
  assert.equal(refused.code, 2);
  assert.match(refused.err, /refusing to overwrite/);
  assert.equal(run(dir, "config", "get", "appetite").out, "high");
  const forced = run(dir, "config", "set", "appetite", "low", "--force");
  assert.equal(forced.code, 0);
  assert.equal(run(dir, "config", "get", "appetite").out, "low");
  assert.match(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), /logging: full/);
});

test("config set: an identical value is idempotent (exit 0, no write)", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "appetite: high\n");
  const before = readFileSync(join(dir, ".faffrc.yaml"), "utf8");
  const r = run(dir, "config", "set", "appetite", "high");
  assert.equal(r.code, 0);
  assert.match(r.out, /no change/);
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), before);
});

test("config set: refuses a dotted key whose first segment is not a writable namespace", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "set", "bogus.foo", "bar");
  assert.equal(r.code, 2);
  assert.match(r.err, /unknown config namespace 'bogus'/);
});

test("config set: creates .faff/config.yaml with the header when absent", () => {
  const dir = tmpDir();
  assert.equal(run(dir, "config", "path").code, 3);
  const r = run(dir, "config", "set", "appetite", "high");
  assert.equal(r.code, 0);
  const text = readFileSync(join(dir, ".faff", "config.yaml"), "utf8");
  assert.match(text, /^# \.faff\/config\.yaml/);
  assert.equal(run(dir, "config", "get", "appetite").out, "high");
});

test("config set --root writes under the named directory regardless of cwd (the FAFF-665 --root /tmp/... case)", () => {
  const targetDir = tmpDir();
  const cwdDir = tmpDir(); // a DIFFERENT directory — proves --root, not cwd, decides the target
  const r = run(cwdDir, "config", "set", "backends.cx.provider", "codex", "--root", targetDir);
  assert.equal(r.code, 0);
  assert.equal(run(cwdDir, "config", "get", "backends.cx.provider", "--root", targetDir).out, "codex");
  // nothing written under cwdDir itself
  assert.equal(run(cwdDir, "config", "path").code, 3);
});

// ---------------------------------------------------------------------------
// FAFF-1062 — `--local` redirects the writer to the gitignored overlay
// (.faff/config.local.yaml) instead of the committable base (.faff/config.yaml). Same
// merge core, same round-trip guard; only the target + existing-file lookup differ.
// ---------------------------------------------------------------------------

test("config set --local writes .faff/config.local.yaml, never .faff/config.yaml", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "set", "appetite", "high", "--local");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\.faff\/config\.local\.yaml/);
  assert.equal(readFileSync(join(dir, ".faff", "config.local.yaml"), "utf8").includes("appetite: high"), true);
  assert.equal(existsSync(join(dir, ".faff", "config.yaml")), false, "no base file must exist yet");
  const p = run(dir, "config", "path");
  assert.match(p.out, /\.faff\/config\.local\.yaml$/);
});

test("config set without --local still writes .faff/config.yaml (regression)", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "set", "appetite", "high");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\.faff\/config\.yaml/);
  assert.doesNotMatch(r.out, /config\.local\.yaml/);
  assert.equal(readFileSync(join(dir, ".faff", "config.yaml"), "utf8").includes("appetite: high"), true);
});

test("config set --local merges into an existing overlay, base file untouched", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "slots:\n  spec: shared-spec\n");
  writeFileSync(join(dir, ".faffrc.local.yaml"), "appetite: low\n");
  const r = run(dir, "config", "set", "logging", "essential", "--local");
  assert.equal(r.code, 0, r.err);
  const overlay = readFileSync(join(dir, ".faffrc.local.yaml"), "utf8");
  assert.match(overlay, /appetite: low/, "existing overlay key intact");
  assert.match(overlay, /logging: essential/, "new overlay key written");
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), "slots:\n  spec: shared-spec\n", "base byte-unchanged");
});

test("config init --local writes .faff/config.local.yaml, never .faff/config.yaml", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "init", "--set", "tracking.team_key=FAFF", "--local");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\.faff\/config\.local\.yaml/);
  assert.equal(readFileSync(join(dir, ".faff", "config.local.yaml"), "utf8").includes("team_key: FAFF"), true);
  assert.equal(existsSync(join(dir, ".faff", "config.yaml")), false, "no base file must exist yet");
});

test("config init without --local still writes .faff/config.yaml (regression)", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "init", "--set", "tracking.team_key=FAFF");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\.faff\/config\.yaml/);
  assert.doesNotMatch(r.out, /config\.local\.yaml/);
  assert.equal(readFileSync(join(dir, ".faff", "config.yaml"), "utf8").includes("team_key: FAFF"), true);
});

test("config init --local merges into an existing overlay, base file untouched", () => {
  const dir = tmpDir();
  writeFileSync(join(dir, ".faffrc.yaml"), "tracking:\n  tracker: linear\n");
  writeFileSync(join(dir, ".faffrc.local.yaml"), "tracking:\n  team_key: EXISTING\n");
  const r = run(dir, "config", "init", "--set", "tracking.repo=a/b", "--local");
  assert.equal(r.code, 0, r.err);
  const overlay = readFileSync(join(dir, ".faffrc.local.yaml"), "utf8");
  assert.match(overlay, /team_key: EXISTING/, "existing overlay key intact");
  assert.match(overlay, /repo: a\/b/, "new overlay key written");
  assert.equal(readFileSync(join(dir, ".faffrc.yaml"), "utf8"), "tracking:\n  tracker: linear\n", "base byte-unchanged");
});

// ---------------------------------------------------------------------------
// The writer's pure-helper self-test (mirrors configInitSelftest, run via the CLI).
// ---------------------------------------------------------------------------

test("config set --selftest passes (writer pure-helper + carve-out + drift table)", () => {
  const dir = tmpDir();
  const r = run(dir, "config", "set", "--selftest");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /RESULT: PASS/);
});

test("config set refuses a removed models.* / effort.* key before the namespace check, naming the dispatch key", () => {
  const dir = tmpDir();
  const models = run(dir, "config", "set", "models.spec", "opus");
  assert.equal(models.code, 2);
  assert.match(models.err, /dispatch\.spec\.model/);
  const effort = run(dir, "config", "set", "effort.build_by_tier.complex", "low");
  assert.equal(effort.code, 2);
  assert.match(effort.err, /dispatch\.build\.by_tier\.complex\.effort/);
  assert.equal(run(dir, "config", "path").code, 3, "a refused write creates no file");
});
