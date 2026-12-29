// FAFF-270 — `faff env` live compose provisioning, hardened + tested.
// Two tiers: deterministic compose-gen unit tests (always run, no docker) + a docker-gated
// integration test that SKIPS (never fails) when docker is absent — the issue's "actually-tested
// where docker exists" bar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
// composeGenCore is the module's composeGen; this file's own composeGen runs the CLI.
import { composeGen as composeGenCore, envDownArgs, envEngineContext, envResolveBase, extractAppOverride, MINIO_SERVER_IMAGE } from "../plugin/skills/faff/bin/lib/env.js";
import { parseProfileInput } from "../plugin/skills/faff/bin/lib/profile.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function run(cwd, args, input) {
  try {
    const out = execFileSync("node", [CLI, ...args], { cwd, encoding: "utf8", input: input ?? "" });
    return { code: 0, out: out.trim(), err: "" };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? "").toString().trim() };
  }
}
// FAFF-371: run with an environment override (e.g. a dead DOCKER_HOST) — the env verbs must
// inherit the ambient engine context, never resolve or fall back to a different socket.
function runEnv(cwd, args, envOverride) {
  try {
    const out = execFileSync("node", [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...envOverride } });
    return { code: 0, out: out.trim(), err: "" };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? "").toString().trim() };
  }
}

function tmp() { return mkdtempSync(join(tmpdir(), "faff270-")); }
function writeProfile(dir, obj) {
  const p = join(dir, "profile.json");
  writeFileSync(p, JSON.stringify(obj));
  return p;
}
// compose-gen --profile P --out OUT --project NAME → parsed ProvisionPlan
function composeGen(dir, profile, project = "demo") {
  const p = writeProfile(dir, profile);
  const out = join(dir, "dc.yml");
  const r = run(dir, ["env", "compose-gen", "--profile", p, "--out", out, "--project", project]);
  return { r, plan: r.code === 0 ? JSON.parse(r.out) : null, out };
}

const PG_APP = { schema: 1, datastores: [{ kind: "postgres", evidence: "docker-compose.yml" }], deploy_targets: [{ kind: "container-image", evidence: "Dockerfile" }] };

test("compose-gen: postgres + container-image → postgres + app services, sql-load, empty unprovisionable", () => {
  const dir = tmp();
  try {
    const { r, plan, out } = composeGen(dir, PG_APP);
    assert.equal(r.code, 0);
    assert.equal(plan.schema, 1);
    assert.ok(plan.services.some((s) => s.name === "postgres" && s.image === "postgres:16-alpine"));
    assert.ok(plan.services.some((s) => s.name === "app" && s.built_from === "Dockerfile"));
    assert.ok(plan.seed_targets.some((t) => t.kind === "postgres" && t.strategy === "sql-load"));
    assert.equal(plan.unprovisionable.length, 0);
    assert.ok(plan.health_checks.length >= 1);
    assert.ok(existsSync(out));                                   // compose file written
    assert.match(readFileSync(out, "utf8"), /image: postgres:16-alpine/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: health_checks shape matches env-handle (name/path/expected_status)", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, PG_APP);
    for (const hc of plan.health_checks) {
      assert.equal(typeof hc.name, "string");
      assert.equal(typeof hc.path, "string");
      assert.equal(typeof hc.expected_status, "number");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: byte-identical across two runs (no timestamps, no random)", () => {
  const dir = tmp();
  try {
    const a = composeGen(dir, PG_APP);
    const aCompose = readFileSync(a.out, "utf8");
    const b = composeGen(dir, PG_APP);
    const bCompose = readFileSync(b.out, "utf8");
    assert.equal(a.r.out, b.r.out);                              // ProvisionPlan identical
    assert.equal(aCompose, bCompose);                            // compose file identical
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: unknown datastore kind → unprovisionable[], not a silent skip, no service", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, { schema: 1, datastores: [{ kind: "cassandra", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.unprovisionable.includes("cassandra"));
    assert.ok(!plan.services.some((s) => s.name === "cassandra"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: sqlite is file-based — seed target, no service, excluded from services", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, { schema: 1, datastores: [{ kind: "sqlite", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.seed_targets.some((t) => t.kind === "sqlite" && t.file_based === true));
    assert.ok(!plan.services.some((s) => s.name === "sqlite"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: redis provisions (service) and command-replay-seeds — no unseeded note", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, { schema: 1, datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.services.some((s) => s.name === "redis"));
    assert.ok(plan.seed_targets.some((t) => t.kind === "redis" && t.strategy === "command-replay"));
    assert.ok(!plan.notes.some((n) => /redis/.test(n)));          // seeded now → no "unseeded" note
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: mongo provisions (service) and mongoimport-seeds — no unseeded note", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, { schema: 1, datastores: [{ kind: "mongo", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.services.some((s) => s.name === "mongo" && s.image === "mongo:7"));
    assert.ok(plan.seed_targets.some((t) => t.kind === "mongo" && t.strategy === "mongoimport"));
    assert.ok(!plan.notes.some((n) => /mongo/.test(n)));         // seeded now → no "unseeded" note
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: minio provisions (service) with command: + object-upload seed, http endpoint, empty unprovisionable [FAFF-273]", () => {
  const dir = tmp();
  try {
    const { plan, out } = composeGen(dir, { schema: 1, datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.services.some((s) => s.name === "minio" && /^chainguard\/minio@sha256:/.test(s.image)));   // digest-pinned mirror (FAFF-1099)
    assert.ok(plan.seed_targets.some((t) => t.kind === "minio" && t.strategy === "object-upload"));
    assert.equal(plan.unprovisionable.length, 0);
    assert.equal(plan.endpoints.minio, "http://localhost:9000");   // S3 API is HTTP, not raw tcp
    const compose = readFileSync(out, "utf8");
    assert.match(compose, /command: "server \/data --console-address :9001"/);   // MinIO needs the server arg
    assert.match(compose, /mc ready local/);                        // bundled mc readiness probe (mirror ships no curl)
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: s3 is an alias for minio — provisions minio, not unprovisionable [FAFF-273]", () => {
  const dir = tmp();
  try {
    const { plan } = composeGen(dir, { schema: 1, datastores: [{ kind: "s3", evidence: "x" }], deploy_targets: [] });
    assert.ok(plan.services.some((s) => s.name === "minio"));
    assert.equal(plan.unprovisionable.length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: command: is opt-in — a datastore without one (postgres) emits no command line [FAFF-273]", () => {
  const dir = tmp();
  try {
    const { out } = composeGen(dir, PG_APP);
    assert.doesNotMatch(readFileSync(out, "utf8"), /command:/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: endpoint precedence — app when present, else first datastore", () => {
  const dir = tmp();
  try {
    const withApp = composeGen(dir, PG_APP).plan;
    assert.equal(withApp.endpoint, withApp.endpoints.app);
    const noApp = composeGen(dir, { schema: 1, datastores: [{ kind: "postgres", evidence: "x" }], deploy_targets: [] }).plan;
    assert.equal(noApp.endpoint, noApp.endpoints.postgres);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("up: unprovisionable datastore fails loud (exit 1) before touching docker", () => {
  const dir = tmp();
  try {
    const p = writeProfile(dir, { schema: 1, datastores: [{ kind: "cassandra", evidence: "x" }], deploy_targets: [] });
    const r = run(dir, ["env", "up", "--profile", p, "--project", "d"]);
    assert.equal(r.code, 1);
    assert.match(r.err, /unprovisionable/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("down: idempotent — succeeds (exit 0) even with no env / docker", () => {
  const dir = tmp();
  try { assert.equal(run(dir, ["env", "down", "--project", "nonexistent"]).code, 0); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

// FAFF-371 — a dead DOCKER_HOST is terminal + named; faff never falls back to the default socket
// (the silent fallback would re-open the exact host-socket path the bounded-engine posture closes).
// Deterministic: needs no daemon — `docker info` against the nonexistent socket fails either way.
test("up: dead DOCKER_HOST fails loud (exit 1) naming the effective engine context", () => {
  const dir = tmp();
  try {
    const p = writeProfile(dir, { schema: 1, datastores: [{ kind: "postgres", evidence: "x" }], deploy_targets: [] });
    const r = runEnv(dir, ["env", "up", "--profile", p, "--project", "d371"], { DOCKER_HOST: "unix:///nonexistent/faff371.sock" });
    assert.equal(r.code, 1);
    assert.match(r.err, /docker unavailable \(DOCKER_HOST=unix:\/\/\/nonexistent\/faff371\.sock\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("down: dead DOCKER_HOST stays idempotent OK and names the engine context", () => {
  const dir = tmp();
  try {
    const r = runEnv(dir, ["env", "down", "--project", "d371"], { DOCKER_HOST: "unix:///nonexistent/faff371.sock" });
    assert.equal(r.code, 0);
    assert.match(r.out, /docker unavailable \(DOCKER_HOST=unix:\/\/\/nonexistent\/faff371\.sock\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- docker-gated integration: FAFF-30 §5 scenario 1+3 (real env stands up, seeded, ready) ---
function dockerAvailable() {
  try { execFileSync("docker", ["info"], { stdio: "ignore", timeout: 30000 }); return true; }
  catch { return false; }
}
// FAFF-371: detect the mounted-host-socket cage — this test process is containerised, the host
// daemon socket is mounted, and the daemon is not rootless. There, containers publish on the HOST
// loopback (unreachable from in here), so host-side reachability assertions are skipped loudly.
function hostSocketCage() {
  const contained = existsSync("/.dockerenv") || existsSync("/run/.containerenv");
  if (!contained || !existsSync("/var/run/docker.sock")) return false;
  try {
    const so = execFileSync("docker", ["info", "--format", "{{.SecurityOptions}}"], { encoding: "utf8", timeout: 30000 });
    return !/rootless/.test(so);
  } catch { return true; }
}
const DOCKER = dockerAvailable();
// FAFF-274: a CI lane that MUST run this test sets FAFF_REQUIRE_DOCKER. When set + non-empty,
// docker absence is a FAILURE (run the test so it fails loudly), not a silent skip — closing the
// hole where a skipped docker-gated test is indistinguishable from a passing one in a green CI run.
// Unset / empty keeps the graceful local-dev skip; only a non-empty value arms the guard.
const REQUIRE_DOCKER = !!process.env.FAFF_REQUIRE_DOCKER;
const skipIntegration = DOCKER ? false                  // docker here → run
  : REQUIRE_DOCKER ? false                              // required but absent → RUN so it can FAIL
  : "docker unavailable";                               // local/dev → graceful skip

test("integration: postgres env stands up, seeds, and tears down [docker-gated]", { skip: skipIntegration }, () => {
  // FAFF-274: assert docker presence first so a required-but-absent lane fails loudly (not a silent skip).
  assert.ok(DOCKER, "FAFF_REQUIRE_DOCKER is set but docker is unavailable — this lane must run the env integration test (FAFF-274)");
  const dir = tmp();
  const project = "faff270-it";
  try {
    const profile = { schema: 1, datastores: [{ kind: "postgres", evidence: "x" }], deploy_targets: [] };
    const p = writeProfile(dir, profile);
    const plan = JSON.parse(run(dir, ["env", "compose-gen", "--profile", p, "--out", join(dir, "dc.yml"), "--project", project]).out);
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    // a tiny fixtures manifest so seed has something to load
    const manifest = { schema: 1, authored_at: "t", authored_by: "x", seed: "s", target_schema: { entities: [{ name: "users", fields: [{ name: "id", type: "uuid" }] }] }, volumes: { users: 2 } };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    try {
      const up = run(dir, ["env", "up", "--plan", join(dir, "plan.json"), "--project", project, "--sla-secs", "90"]);
      assert.equal(up.code, 0, `up failed: ${up.err}`);
      const seed = run(dir, ["env", "seed", "--plan", join(dir, "plan.json"), "--manifest", join(dir, "manifest.json"), "--project", project]);
      assert.equal(seed.code, 0, `seed failed: ${seed.err}`);
    } finally {
      run(dir, ["env", "down", "--project", project]);           // always tear down
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("integration: mongo env stands up, mongoimport-seeds, and tears down [docker-gated]", { skip: skipIntegration }, () => {
  // FAFF-274: assert docker presence first so a required-but-absent lane fails loudly (not a silent skip).
  assert.ok(DOCKER, "FAFF_REQUIRE_DOCKER is set but docker is unavailable — this lane must run the mongo env integration test (FAFF-272)");
  const dir = tmp();
  const project = "faff272-it";
  const compose = join(dir, "dc.yml");
  try {
    const profile = { schema: 1, datastores: [{ kind: "mongo", evidence: "x" }], deploy_targets: [] };
    const p = writeProfile(dir, profile);
    const plan = JSON.parse(run(dir, ["env", "compose-gen", "--profile", p, "--out", compose, "--project", project]).out);
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    // a tiny fixtures manifest so seed has one entity (2 rows) to import
    const manifest = { schema: 1, authored_at: "t", authored_by: "x", seed: "s", target_schema: { entities: [{ name: "users", fields: [{ name: "id", type: "uuid" }] }] }, volumes: { users: 2 } };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    try {
      const up = run(dir, ["env", "up", "--plan", join(dir, "plan.json"), "--project", project, "--sla-secs", "90"]);
      assert.equal(up.code, 0, `up failed: ${up.err}`);
      const seed = run(dir, ["env", "seed", "--plan", join(dir, "plan.json"), "--manifest", join(dir, "manifest.json"), "--project", project]);
      assert.equal(seed.code, 0, `seed failed: ${seed.err}`);
      // the born-verifiable AC: the collection actually landed the 2 documents inside the mongo service.
      const count = execFileSync("docker", ["compose", "--project-directory", dir, "-p", project, "-f", compose, "exec", "-T",
        "mongo", "mongosh", "--quiet", "--eval", 'db.getSiblingDB("app").users.countDocuments()'],
        { cwd: dir, encoding: "utf8" }).trim();
      assert.equal(count, "2", `expected 2 documents in app.users, got: ${count}`);
    } finally {
      run(dir, ["env", "down", "--project", project]);           // always tear down
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("integration: redis env stands up, command-replay-seeds, and tears down [docker-gated]", { skip: skipIntegration }, () => {
  // FAFF-274: assert docker presence first so a required-but-absent lane fails loudly (not a silent skip).
  assert.ok(DOCKER, "FAFF_REQUIRE_DOCKER is set but docker is unavailable — this lane must run the redis env integration test (FAFF-271)");
  const dir = tmp();
  const project = "faff271-it";
  const compose = join(dir, "dc.yml");
  try {
    const profile = { schema: 1, datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] };
    const p = writeProfile(dir, profile);
    const plan = JSON.parse(run(dir, ["env", "compose-gen", "--profile", p, "--out", compose, "--project", project]).out);
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    // a tiny fixtures manifest so seed has one entity (2 rows) to replay
    const manifest = { schema: 1, authored_at: "t", authored_by: "x", seed: "s", target_schema: { entities: [{ name: "users", fields: [{ name: "id", type: "uuid" }] }] }, volumes: { users: 2 } };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    try {
      const up = run(dir, ["env", "up", "--plan", join(dir, "plan.json"), "--project", project, "--sla-secs", "90"]);
      assert.equal(up.code, 0, `up failed: ${up.err}`);
      const seed = run(dir, ["env", "seed", "--plan", join(dir, "plan.json"), "--manifest", join(dir, "manifest.json"), "--project", project]);
      assert.equal(seed.code, 0, `seed failed: ${seed.err}`);
      // the born-verifiable AC: the keyspace is non-empty inside the redis service (scheme-agnostic — FAFF-271).
      const dbsize = execFileSync("docker", ["compose", "--project-directory", dir, "-p", project, "-f", compose, "exec", "-T",
        "redis", "redis-cli", "DBSIZE"],
        { cwd: dir, encoding: "utf8" }).trim();
      assert.ok(Number(dbsize) > 0, `expected DBSIZE > 0 after seed, got: ${dbsize}`);
    } finally {
      run(dir, ["env", "down", "--project", project]);           // always tear down
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("integration: minio env stands up, object-upload-seeds, and tears down [docker-gated]", { skip: skipIntegration }, () => {
  // FAFF-274: assert docker presence first so a required-but-absent lane fails loudly (not a silent skip).
  assert.ok(DOCKER, "FAFF_REQUIRE_DOCKER is set but docker is unavailable — this lane must run the minio env integration test (FAFF-273)");
  const dir = tmp();
  const project = "faff273-it";
  const compose = join(dir, "dc.yml");
  try {
    const profile = { schema: 1, datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] };
    const p = writeProfile(dir, profile);
    const plan = JSON.parse(run(dir, ["env", "compose-gen", "--profile", p, "--out", compose, "--project", project]).out);
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    // a tiny fixtures manifest so seed has one entity (2 rows) to upload
    const manifest = { schema: 1, authored_at: "t", authored_by: "x", seed: "s", target_schema: { entities: [{ name: "users", fields: [{ name: "id", type: "uuid" }] }] }, volumes: { users: 2 } };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    try {
      const up = run(dir, ["env", "up", "--plan", join(dir, "plan.json"), "--project", project, "--sla-secs", "90"]);
      assert.equal(up.code, 0, `up failed: ${up.err}`);
      const seed = run(dir, ["env", "seed", "--plan", join(dir, "plan.json"), "--manifest", join(dir, "manifest.json"), "--project", project]);
      assert.equal(seed.code, 0, `seed failed: ${seed.err}`);
      // the born-verifiable AC: the bucket "users" landed 2 objects, counted via an `mc ls` sidecar.
      const count = execFileSync("docker", ["run", "--rm", "--network", `${project}_default`,
        "-e", "MC_HOST_local=http://faffdev:faffdevsecret@minio:9000",
        // keep in sync with MINIO_CLIENT_IMAGE in env.js on any digest re-pin (concrete literal — this is a real docker pull)
        "chainguard/minio-client@sha256:b8b144ab34694ecea25aa352c4be9de4c26ee2a02701521dce02ee5593c57338",
        "ls", "--recursive", "local/users"],
        { cwd: dir, encoding: "utf8" }).split("\n").filter((l) => /\.json/.test(l)).length;
      assert.equal(count, 2, `expected 2 objects in bucket users, got: ${count}`);
    } finally {
      run(dir, ["env", "down", "--project", project]);           // always tear down
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ===========================================================================
// FAFF-303 — reconcile the synthesized app service against the repo's own compose,
// and resolve the build context to the repo root.
// ===========================================================================

const APP_PROFILE = { schema: 1, runtimes: [{ name: "node", version: "20" }], datastores: [{ kind: "postgres", evidence: "docker-compose.yml" }], deploy_targets: [{ kind: "container-image", evidence: "Dockerfile" }] };

// A production-shaped repo compose: Node api on 3000 with its own node healthcheck + DATABASE_URL,
// plus a postgres datastore named `db`.
const REPO_COMPOSE = [
  "services:",
  "  api:",
  "    build:",
  "      context: .",
  "      dockerfile: Dockerfile",
  "    ports:",
  '      - "3000:3000"',
  "    environment:",
  "      - DATABASE_URL=postgres://postgres@db:5432/app",
  "    healthcheck:",
  '      test: ["CMD-SHELL", "node -e \\"require(\'http\').get(\'http://localhost:3000/healthz\',r=>process.exit(r.statusCode===200?0:1)).on(\'error\',()=>process.exit(1))\\""]',
  "  db:",
  "    image: postgres:16-alpine",
].join("\n");

// compose-gen run with a repo compose present at --root.
function composeGenRoot(rootDir, profile, project = "demo") {
  const p = writeProfile(rootDir, profile);
  const out = join(rootDir, ".faff", "env", "dc.yml");
  const r = run(rootDir, ["env", "compose-gen", "--root", rootDir, "--profile", p, "--out", out, "--project", project]);
  return { r, plan: r.code === 0 ? JSON.parse(r.out) : null, out, compose: r.code === 0 ? readFileSync(out, "utf8") : "" };
}

test("compose-gen: repo compose present → app port/env/healthcheck/context reconciled (no curl)", () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "docker-compose.yml"), REPO_COMPOSE);
    const { r, plan, compose } = composeGenRoot(dir, APP_PROFILE);
    assert.equal(r.code, 0, r.err);
    const app = plan.services.find((s) => s.name === "app");
    assert.deepEqual(app.ports, ["3000:3000"]);                          // repo port, not 8080
    assert.equal(app.env.DATABASE_URL, "postgres://postgres@postgres:5432/app"); // host realigned db→postgres
    assert.equal(plan.endpoints.app, "http://localhost:3000");
    assert.match(compose, /context: \./);                                // relative; --project-directory resolves it
    assert.match(compose, /healthz/);                                    // repo healthcheck path
    assert.doesNotMatch(compose, /curl/);                                // never curl
    assert.match(compose, /DATABASE_URL: "postgres:\/\/postgres@postgres:5432\/app"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: NO repo compose → byte-identical to profile-only synthesis (additive)", () => {
  const dir = tmp();      // no compose file written
  try {
    const withRoot = composeGenRoot(dir, APP_PROFILE).compose;
    // same profile through the plain profile-only path (no repo compose anywhere)
    const dir2 = tmp();
    try {
      const plain = composeGen(dir2, APP_PROFILE).out;
      assert.equal(withRoot, readFileSync(plain, "utf8"));
      assert.match(withRoot, /curl -fsS http:\/\/localhost:8080\/health/); // unchanged default
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: repo compose with no app healthcheck → node http probe, never curl", () => {
  const dir = tmp();
  try {
    const noHc = [
      "services:",
      "  api:",
      "    build: .",
      "    ports:",
      '      - "3000:3000"',
      "  db:",
      "    image: postgres:16-alpine",
    ].join("\n");
    writeFileSync(join(dir, "compose.yaml"), noHc);
    const { compose } = composeGenRoot(dir, APP_PROFILE);
    assert.match(compose, /node -e .*require\('http'\)/);
    assert.doesNotMatch(compose, /curl/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("compose-gen: two buildable app services → fall back to profile defaults (no crash)", () => {
  const dir = tmp();
  try {
    const multi = ["services:", "  a:", "    build: .", "  b:", "    build: .", "  db:", "    image: postgres:16-alpine"].join("\n");
    writeFileSync(join(dir, "docker-compose.yml"), multi);
    const { r, compose } = composeGenRoot(dir, APP_PROFILE);
    assert.equal(r.code, 0);
    assert.match(compose, /8080:8080/);     // profile default app, override declined
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A repo compose whose app CONNECTS to postgres at boot, using a role+db (`linkshortener`) that
// only exist if compose-gen reconciles the datastore auth-env (FAFF-303 rev 2). The db service
// declares POSTGRES_USER/DB/PASSWORD; the app's DATABASE_URL binds to them (host `db` realigned
// to the generated `postgres` service name).
const REPO_COMPOSE_DB = [
  "services:",
  "  api:",
  "    build:",
  "      context: .",
  "      dockerfile: Dockerfile",
  "    ports:",
  '      - "3000:3000"',
  "    environment:",
  "      - DATABASE_URL=postgres://linkshortener:pw@db:5432/linkshortener",
  "    healthcheck:",
  '      test: ["CMD-SHELL", "node -e \\"require(\'http\').get(\'http://localhost:3000/healthz\',r=>process.exit(r.statusCode===200?0:1)).on(\'error\',()=>process.exit(1))\\""]',
  "  db:",
  "    image: postgres:16-alpine",
  "    environment:",
  "      POSTGRES_USER: linkshortener",
  "      POSTGRES_DB: linkshortener",
  "      POSTGRES_PASSWORD: pw",
].join("\n");

// --- docker-gated integration: a REAL Node 20 + Postgres service stands up via the env lane,
// with the app actually CONNECTING to the reconciled role/db at boot (FAFF-303 rev 2) ---
const skipAppIntegration = DOCKER ? false : REQUIRE_DOCKER ? false : "docker unavailable";

test("integration: real Node + Postgres app tier (connects at boot) stands up healthy via env lane [docker-gated]", { skip: skipAppIntegration }, () => {
  assert.ok(DOCKER, "FAFF_REQUIRE_DOCKER is set but docker is unavailable — this lane must run the app-tier integration test (FAFF-303)");
  const dir = tmp();
  const project = "faff303-it";
  try {
    // The app does a real, dependency-free Postgres startup handshake at boot, NO retry: it only
    // listens (→ healthy) if (a) the wired role+db exist [db-env reconcile] AND (b) postgres is
    // already up [depends_on service_healthy]. Without either FAFF-303 fix, the app never goes healthy.
    writeFileSync(join(dir, "server.js"), [
      "const http = require('http');",
      "const net = require('net');",
      "const u = new URL(process.env.DATABASE_URL);",   // fail-fast (throws) if unset
      "const params = `user\\0${u.username}\\0database\\0${u.pathname.slice(1)}\\0\\0`;",
      "const body = Buffer.alloc(4 + Buffer.byteLength(params));",
      "body.writeInt32BE(196608, 0); body.write(params, 4);",   // protocol 3.0
      "const msg = Buffer.alloc(4 + body.length); msg.writeInt32BE(msg.length, 0); body.copy(msg, 4);",
      "const sock = net.connect({ host: u.hostname, port: Number(u.port) || 5432 }, () => sock.write(msg));",
      "sock.once('data', (buf) => {",
      "  if (String.fromCharCode(buf[0]) === 'R') {",   // AuthenticationOk → role+db exist, trust accepted
      "    sock.end();",
      "    http.createServer((req, res) => { if (req.url === '/healthz') { res.writeHead(200); res.end('ok'); } else { res.writeHead(404); res.end(); } })",
      "      .listen(Number(process.env.PORT) || 3000, () => console.log('listening'));",
      "  } else { console.error('db handshake rejected: ' + String.fromCharCode(buf[0])); process.exit(1); }",
      "});",
      "sock.on('error', (e) => { console.error('db connect error: ' + e.message); process.exit(1); });",
    ].join("\n"));
    writeFileSync(join(dir, "Dockerfile"), ["FROM node:20-alpine", "WORKDIR /app", "COPY server.js .", "EXPOSE 3000", 'CMD ["node", "server.js"]'].join("\n"));
    writeFileSync(join(dir, "docker-compose.yml"), REPO_COMPOSE_DB);
    const p = writeProfile(dir, APP_PROFILE);
    // FAFF-371: generate at the DEFAULT compose path so the down assertion below exercises the
    // -f teardown path (envDownArgs resolves <root>/.faff/env/docker-compose.yml), not the fallback.
    const gen = run(dir, ["env", "compose-gen", "--root", dir, "--profile", p, "--out", join(dir, ".faff", "env", "docker-compose.yml"), "--project", project]);
    assert.equal(gen.code, 0, `compose-gen failed: ${gen.err}`);
    const plan = JSON.parse(gen.out);
    // the generated postgres carries the reconciled auth-env, and the app is ordered behind it
    const pg = plan.services.find((s) => s.name === "postgres");
    assert.equal(pg.env.POSTGRES_DB, "linkshortener", "db-tier auth-env reconciled");
    const app = plan.services.find((s) => s.name === "app");
    assert.equal(app.depends_on.postgres.condition, "service_healthy", "app ordered behind postgres");
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    try {
      const up = run(dir, ["env", "up", "--root", dir, "--plan", join(dir, "plan.json"), "--project", project, "--sla-secs", "180"]);
      assert.equal(up.code, 0, `up failed: ${up.err}`);    // app connects to the reconciled DB → healthy (the reopened failure no longer reproduces)
      assert.match(up.out, /2 service\(s\) healthy/);
      // FAFF-371: the plan endpoint must be reachable from THIS process — the exact property the
      // holdout evaluator depends on (the env-handle endpoint), and precisely what rootless
      // port-publishing can break while in-container healthchecks stay green. Small retry loop:
      // the publish can trail the in-container healthy by a beat.
      // Carve-out: inside a MOUNTED-HOST-SOCKET cage (containerised test process + host
      // /var/run/docker.sock + non-rootless daemon) published ports bind on the HOST loopback, so
      // the property is false by construction — that is the deprecated posture this work exists to
      // replace. Skip loudly there; the assertion runs on CI VM runners and rootless engines.
      if (hostSocketCage()) {
        console.warn("WARN: mounted host-socket cage detected — published ports bind on the host, endpoint reachability cannot hold here; skipping the reachability GET (it runs on CI runners and rootless nested engines)");
      } else {
        let reachable = false, lastErr = "";
        for (let i = 0; i < 5 && !reachable; i++) {
          try {
            execFileSync("node", ["-e",
              "require('http').get(process.argv[1], (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))",
              `${plan.endpoint}/healthz`], { timeout: 15000 });
            reachable = true;
          } catch (e) { lastErr = String(e.message || e); execFileSync("sleep", ["2"]); }
        }
        assert.ok(reachable, `plan endpoint ${plan.endpoint}/healthz not reachable from the test process: ${lastErr}`);
      }
      // FAFF-371: teardown leaves nothing behind — down exits 0 and the project's compose ps is
      // empty (the finally-down below stays as idempotent safety, not the assertion). --root makes
      // envDownArgs find the default compose file, so this exercises the hardened -f path.
      const down = run(dir, ["env", "down", "--root", dir, "--project", project]);
      assert.equal(down.code, 0, `down failed: ${down.err}`);
      const psOut = execFileSync("docker", ["compose", "-p", project, "ps", "--format", "json"], { encoding: "utf8" }).trim();
      assert.ok(psOut === "" || psOut === "[]", `project containers remain after down: ${psOut}`);
    } finally {
      run(dir, ["env", "down", "--project", project]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// In process: composeGen, extractAppOverride, envResolveBase, envDownArgs and envEngineContext of env.js and
// parseProfileInput of profile.js, one test per case. The two FAFF-840 cases at the end start the real CLI.
// ---------------------------------------------------------------------------

const p1 = { datastores: [{ kind: "postgres", evidence: "docker-compose.yml" }], deploy_targets: [{ kind: "container-image", evidence: "Dockerfile" }] };

test("pg+app: 2 services", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(r1.plan.services.length, 2);
});

test("pg+app: app built_from Dockerfile", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.ok(r1.plan.services.some(s => s.name === "app" && s.built_from === "Dockerfile"));
});

test("pg+app: postgres sql-load target", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.ok(r1.plan.seed_targets.some(t => t.kind === "postgres" && t.strategy === "sql-load"));
});

test("pg+app: empty unprovisionable", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(r1.plan.unprovisionable.length, 0);
});

test("pg+app: health_checks non-empty", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(r1.plan.health_checks.length, 2);
});

test("pg+app: endpoint is app", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(r1.plan.endpoint, r1.plan.endpoints["app"]);
});

test("determinism: compose byte-identical", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  const r1b = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(r1.compose, r1b.compose);
});

test("determinism: plan identical", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  const r1b = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.equal(JSON.stringify(r1.plan), JSON.stringify(r1b.plan));
});

test("unknown: cassandra → unprovisionable", () => {
  const r3 = composeGenCore({ datastores: [{ kind: "cassandra", evidence: "x" }], deploy_targets: [] }, "p3", "/tmp/x/dc.yml");
  assert.ok(r3.plan.unprovisionable.includes("cassandra"));
});

test("unknown: no cassandra service", () => {
  const r3 = composeGenCore({ datastores: [{ kind: "cassandra", evidence: "x" }], deploy_targets: [] }, "p3", "/tmp/x/dc.yml");
  assert.ok(!r3.plan.services.some(s => s.name === "cassandra"));
});

test("sqlite: file_based seed target", () => {
  const r4 = composeGenCore({ datastores: [{ kind: "sqlite", evidence: "x" }], deploy_targets: [] }, "p4", "/tmp/x/dc.yml");
  assert.ok(r4.plan.seed_targets.some(t => t.kind === "sqlite" && t.file_based === true));
});

test("sqlite: no sqlite service", () => {
  const r4 = composeGenCore({ datastores: [{ kind: "sqlite", evidence: "x" }], deploy_targets: [] }, "p4", "/tmp/x/dc.yml");
  assert.ok(!r4.plan.services.some(s => s.name === "sqlite"));
});

test("redis: has service", () => {
  const r5 = composeGenCore({ datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] }, "p5", "/tmp/x/dc.yml");
  assert.ok(r5.plan.services.some(s => s.name === "redis"));
});

test("redis: command-replay seed strategy (not mount)", () => {
  const r5 = composeGenCore({ datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] }, "p5", "/tmp/x/dc.yml");
  assert.ok(r5.plan.seed_targets.some(t => t.kind === "redis" && t.strategy === "command-replay"));
});

test("redis: no unseeded note", () => {
  const r5 = composeGenCore({ datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] }, "p5", "/tmp/x/dc.yml");
  assert.ok(!r5.plan.notes.some(n => /redis/.test(n)));
});

test("endpoint: first datastore when no app", () => {
  const r5 = composeGenCore({ datastores: [{ kind: "redis", evidence: "x" }], deploy_targets: [] }, "p5", "/tmp/x/dc.yml");
  assert.equal(r5.plan.endpoint, r5.plan.endpoints["redis"]);
});

test("mongo: has service", () => {
  const r5b = composeGenCore({ datastores: [{ kind: "mongo", evidence: "x" }], deploy_targets: [] }, "p5b", "/tmp/x/dc.yml");
  assert.ok(r5b.plan.services.some(s => s.name === "mongo"));
});

test("mongo: mongoimport seed strategy (not mount)", () => {
  const r5b = composeGenCore({ datastores: [{ kind: "mongo", evidence: "x" }], deploy_targets: [] }, "p5b", "/tmp/x/dc.yml");
  assert.ok(r5b.plan.seed_targets.some(t => t.kind === "mongo" && t.strategy === "mongoimport"));
});

test("mongo: no unseeded note", () => {
  const r5b = composeGenCore({ datastores: [{ kind: "mongo", evidence: "x" }], deploy_targets: [] }, "p5b", "/tmp/x/dc.yml");
  assert.ok(!r5b.plan.notes.some(n => /mongo/.test(n)));
});

// FAFF-273 (S3-compatible object store, MinIO): provision row, object-upload seed and the command: line.
test("minio: has service (Chainguard mirror)", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.ok(r5c.plan.services.some(s => s.name === "minio" && s.image === MINIO_SERVER_IMAGE));
});

test("minio: object-upload seed strategy (not mount)", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.ok(r5c.plan.seed_targets.some(t => t.kind === "minio" && t.strategy === "object-upload"));
});

test("minio: no unseeded note", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.ok(!r5c.plan.notes.some(n => /minio/.test(n)));
});

test("minio: empty unprovisionable", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.equal(r5c.plan.unprovisionable.length, 0);
});

test("minio: command: server /data emitted in compose", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.match(r5c.compose, /command: "server \/data --console-address :9001"/);
});

test("minio: http endpoint (S3 API, not tcp)", () => {
  const r5c = composeGenCore({ datastores: [{ kind: "minio", evidence: "x" }], deploy_targets: [] }, "p5c", "/tmp/x/dc.yml");
  assert.equal(r5c.plan.endpoints.minio, "http://localhost:9000");
});

// `s3` is an alias for the MinIO store: it provisions as `minio`, with no unprovisionable entry.
test("s3 alias: provisions minio service", () => {
  const r5d = composeGenCore({ datastores: [{ kind: "s3", evidence: "x" }], deploy_targets: [] }, "p5d", "/tmp/x/dc.yml");
  assert.ok(r5d.plan.services.some(s => s.name === "minio"));
});

test("s3 alias: empty unprovisionable", () => {
  const r5d = composeGenCore({ datastores: [{ kind: "s3", evidence: "x" }], deploy_targets: [] }, "p5d", "/tmp/x/dc.yml");
  assert.equal(r5d.plan.unprovisionable.length, 0);
});

// The command: line is opt-in: a datastore without a `command` (postgres) never emits one.
test("no command: for postgres (byte-identical)", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  assert.doesNotMatch(r1.compose, /command:/);
});

test("mixed: mysql service + sqlite file target", () => {
  const r6 = composeGenCore({ datastores: [{ kind: "mysql", evidence: "x" }, { kind: "sqlite", evidence: "y" }], deploy_targets: [] }, "p6", "/tmp/x/dc.yml");
  assert.ok(r6.plan.services.some(s => s.name === "mysql"));
  assert.ok(r6.plan.seed_targets.some(t => t.kind === "sqlite"));
});

// FAFF-303: app-tier reconciliation against a repo compose (pure cases).
// (a) appOverride null ⇒ byte-identical to the no-override pg+app render.
test("override: null ⇒ byte-identical to no-arg", () => {
  const r1 = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml");
  const rNull = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", null);
  assert.equal(rNull.compose, r1.compose);
});

test("override: null ⇒ app keeps curl/:8080 default", () => {
  const rNull = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", null);
  assert.match(rNull.compose, /curl -fsS http:\/\/localhost:8080\/health/);
});

// (b) an override with port 3000 / env / verbatim healthcheck ⇒ all three reflected, no curl.
const ov = {
  build_context: ".", dockerfile: "Dockerfile", ports: ["3000:3000"],
  environment: { DATABASE_URL: "postgres://postgres@postgres:5432/app" },
  healthcheck_test: ["CMD-SHELL", "wget -qO- http://localhost:3000/healthz || exit 1"],
  health_path: "/healthz", app_service_name: "api", db_service_renames: { db: "postgres" },
};

test("override: app port from repo (3000)", () => {
  const rOv = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", ov);
  const appOv = rOv.plan.services.find(s => s.name === "app");
  assert.equal(appOv.ports[0], "3000:3000");
});

test("override: app endpoint host-port 3000", () => {
  const rOv = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", ov);
  assert.equal(rOv.plan.endpoints.app, "http://localhost:3000");
});

test("override: DATABASE_URL wired into app env", () => {
  const rOv = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", ov);
  const appOv = rOv.plan.services.find(s => s.name === "app");
  assert.ok(appOv.env);
  assert.equal(appOv.env.DATABASE_URL, "postgres://postgres@postgres:5432/app");
});

test("override: healthcheck verbatim, no curl", () => {
  const rOv = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", ov);
  assert.match(rOv.compose, /wget -qO- http:\/\/localhost:3000\/healthz/);
  assert.doesNotMatch(rOv.compose, /curl/);
});

// (b') no repo healthcheck on a node runtime ⇒ synthesized node http probe, never curl.
test("override: no-hc node ⇒ node http probe", () => {
  const ovNoHc = { build_context: ".", dockerfile: "Dockerfile", ports: ["3000:3000"], environment: {}, healthcheck_test: null, health_path: null, app_service_name: "api", db_service_renames: {} };
  const rNoHc = composeGenCore({ datastores: [], deploy_targets: [{ kind: "container-image", evidence: "Dockerfile" }], runtimes: [{ name: "node", version: "20" }] }, "pn", "/tmp/x/dc.yml", ovNoHc);
  assert.match(rNoHc.compose, /node -e .*require\('http'\)/);
  assert.doesNotMatch(rNoHc.compose, /curl/);
});

// (c) the extractor lifts the app contract from real compose text + realigns the DB host.
const composeText = [
  "services:",
  "  api:",
  "    build:",
  "      context: .",
  "      dockerfile: Dockerfile",
  "    ports:",
  '      - "3000:3000"',
  "    environment:",
  "      - DATABASE_URL=postgres://postgres@db:5432/app",
  "    healthcheck:",
  '      test: ["CMD-SHELL", "wget -qO- http://localhost:3000/healthz || exit 1"]',
  "  db:",
  "    image: postgres:16-alpine",
].join("\n");

test("extract: single buildable app found", () => {
  const ex = extractAppOverride(composeText);
  assert.ok(ex);
  assert.equal(ex.app_service_name, "api");
});

test("extract: ports normalised", () => {
  const ex = extractAppOverride(composeText);
  assert.ok(ex);
  assert.equal(ex.ports[0], "3000:3000");
});

test("extract: db-host realigned db→postgres", () => {
  const ex = extractAppOverride(composeText);
  assert.ok(ex);
  assert.equal(ex.environment.DATABASE_URL, "postgres://postgres@postgres:5432/app");
});

test("extract: healthcheck.test verbatim list", () => {
  const ex = extractAppOverride(composeText);
  assert.ok(ex);
  assert.ok(Array.isArray(ex.healthcheck_test));
  assert.match(ex.healthcheck_test.join(" "), /healthz/);
});

test("extract: db rename mapped", () => {
  const ex = extractAppOverride(composeText);
  assert.ok(ex);
  assert.equal(ex.db_service_renames.db, "postgres");
});

// (c') two buildable apps ⇒ out of scope ⇒ null (profile fallback, no crash).
test("extract: 0/≥2 buildable apps ⇒ null", () => {
  const multiApp = ["services:", "  a:", "    build: .", "  b:", "    build: ."].join("\n");
  assert.equal(extractAppOverride(multiApp), null);
});

test("extract: unparseable ⇒ null", () => {
  assert.equal(extractAppOverride("\t- not: valid\nflow: {a: 1}"), null);
});

// FAFF-303 (rev 2): DB-tier auth-env reconcile + service ordering (pure cases).
// (d) db_env lifts the repo postgres auth vars onto the generated postgres service, merged over trust.
const ovDb = {
  build_context: ".", dockerfile: "Dockerfile", ports: ["3000:3000"],
  environment: { DATABASE_URL: "postgres://linkshortener:pw@postgres:5432/linkshortener" },
  healthcheck_test: ["CMD-SHELL", "wget -qO- http://localhost:3000/healthz || exit 1"],
  health_path: "/healthz", app_service_name: "api", db_service_renames: { db: "postgres" },
  db_env: { postgres: { POSTGRES_USER: "linkshortener", POSTGRES_DB: "linkshortener", POSTGRES_PASSWORD: "pw" } },
};

test("db-env: postgres carries repo POSTGRES_USER", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  const pgSvc = rDb.plan.services.find(s => s.name === "postgres");
  assert.ok(pgSvc.env);
  assert.equal(pgSvc.env.POSTGRES_USER, "linkshortener");
});

test("db-env: postgres carries repo POSTGRES_DB", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  const pgSvc = rDb.plan.services.find(s => s.name === "postgres");
  assert.ok(pgSvc.env);
  assert.equal(pgSvc.env.POSTGRES_DB, "linkshortener");
});

test("db-env: postgres carries repo POSTGRES_PASSWORD", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  const pgSvc = rDb.plan.services.find(s => s.name === "postgres");
  assert.ok(pgSvc.env);
  assert.equal(pgSvc.env.POSTGRES_PASSWORD, "pw");
});

test("db-env: trust default kept (merged, not replaced)", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  const pgSvc = rDb.plan.services.find(s => s.name === "postgres");
  assert.ok(pgSvc.env);
  assert.equal(pgSvc.env.POSTGRES_HOST_AUTH_METHOD, "trust");
});

test("db-env: rendered postgres environment carries POSTGRES_DB", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  assert.match(rDb.compose, /POSTGRES_DB/);
});

// (e) the same override ⇒ the app is ordered behind postgres with a service_healthy condition.
test("ordering: app depends_on postgres (service_healthy)", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  const appDb = rDb.plan.services.find(s => s.name === "app");
  assert.ok(appDb.depends_on);
  assert.ok(appDb.depends_on.postgres);
  assert.equal(appDb.depends_on.postgres.condition, "service_healthy");
});

test("ordering: rendered long-form depends_on", () => {
  const rDb = composeGenCore(p1, "projdb", "/tmp/x/dc.yml", ovDb);
  assert.match(rDb.compose, /depends_on:\n      postgres:\n        condition: service_healthy/);
});

// (f) appOverride null ⇒ no depends_on, postgres env is the bare trust default (byte-identical pin).
test("ordering: null ⇒ app has no depends_on", () => {
  const rNull = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", null);
  const appNull = rNull.plan.services.find(s => s.name === "app");
  assert.ok(!appNull.depends_on);
});

test("ordering: null ⇒ no depends_on in compose", () => {
  const rNull = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", null);
  assert.doesNotMatch(rNull.compose, /depends_on:/);
});

test("db-env: null ⇒ postgres env is bare trust", () => {
  const rNull = composeGenCore(p1, "proj1", "/tmp/x/docker-compose.yml", null);
  const pgNull = rNull.plan.services.find(s => s.name === "postgres");
  assert.equal(JSON.stringify(pgNull.env), JSON.stringify({ POSTGRES_HOST_AUTH_METHOD: "trust" }));
});

// (g) the extractor lifts the repo datastore service's env into db_env keyed by generated kind.
const composeTextDb = [
  "services:",
  "  api:",
  "    build: .",
  "    environment:",
  "      - DATABASE_URL=postgres://linkshortener:pw@db:5432/linkshortener",
  "  db:",
  "    image: postgres:16-alpine",
  "    environment:",
  "      POSTGRES_USER: linkshortener",
  "      POSTGRES_DB: linkshortener",
  "      POSTGRES_PASSWORD: pw",
].join("\n");

test("extract: db_env keyed by generated kind (postgres)", () => {
  const exDb = extractAppOverride(composeTextDb);
  assert.ok(exDb);
  assert.ok(exDb.db_env.postgres);
  assert.equal(exDb.db_env.postgres.POSTGRES_USER, "linkshortener");
});

test("extract: db_env captures POSTGRES_DB", () => {
  const exDb = extractAppOverride(composeTextDb);
  assert.ok(exDb);
  assert.equal(exDb.db_env.postgres.POSTGRES_DB, "linkshortener");
});

// FAFF-791: location-independent endpoint surface, with the base host resolved at compose-gen (default localhost).
// (a) default base ⇒ endpoints byte-identical to the pre-change inline strings; plan carries surfaces + base.
test("base791: default endpoints[app] localhost byte-identical", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  assert.equal(r791def.plan.endpoints.app, "http://localhost:3000");
});

test("base791: default endpoints[postgres] tcp localhost byte-identical", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  assert.equal(r791def.plan.endpoints.postgres, "tcp://localhost:5432");
});

test("base791: plan carries resolved base.host localhost", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  assert.ok(r791def.plan.base);
  assert.equal(r791def.plan.base.host, "localhost");
});

test("base791: plan carries per-service surface (app http/3000, no path)", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  assert.ok(r791def.plan.surfaces.some(s => s.service === "app" && s.scheme === "http" && s.port === "3000" && s.path === ""));
});

test("base791: explicit localhost base ⇒ byte-identical plan to the default", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  assert.equal(JSON.stringify(composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "localhost" }).plan), JSON.stringify(r791def.plan));
});

// (b) a non-default base re-bases every service's endpoint; scheme + port unchanged.
test("base791: non-default re-bases app endpoint", () => {
  const r791reb = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "10.0.0.5" });
  assert.equal(r791reb.plan.endpoints.app, "http://10.0.0.5:3000");
});

test("base791: non-default re-bases datastore endpoint (tcp scheme + port kept)", () => {
  const r791reb = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "10.0.0.5" });
  assert.equal(r791reb.plan.endpoints.postgres, "tcp://10.0.0.5:5432");
});

test("base791: re-base swaps only the host (endpoints == default with host replaced)", () => {
  const r791def = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov);
  const r791reb = composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "10.0.0.5" });
  assert.equal(JSON.stringify(r791reb.plan.endpoints), JSON.stringify(r791def.plan.endpoints).split("localhost").join("10.0.0.5"));
});

test("base791: bracketed IPv6 literal re-bases app endpoint", () => {
  assert.equal(composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "[::1]" }).plan.endpoints.app, "http://[::1]:3000");
});

test("base818: dotted-hyphen host re-bases app endpoint (allowlist accept)", () => {
  assert.equal(composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: "db-1.example.com" }).plan.endpoints.app, "http://db-1.example.com:3000");
});

// (c) a malformed base fails loud (throws) before any endpoint is resolved, so no half-formed URL is emitted.
// FAFF-818: the bare-host branch is a positive charset allowlist ([A-Za-z0-9.-]); non-authority bytes
// (space, control chars, %, _) are rejected by construction, not by denylist enumeration.
for (const bad of ["http://evil/", "1.2.3.4/admin", "user@host", "host:8080", "", "a?b", "a#b", "[:::]x", "bad host", "a\tb", "a%b", "a_b", "1.2.3.4%eth0"]) {
  test(`base791: malformed base.host ${JSON.stringify(bad)} fails loud`, () => {
    assert.throws(() => composeGenCore(p1, "proj791", "/tmp/x/dc.yml", ov, { host: bad }));
  });
}

// FAFF-371: bounded-engine hardenings (pure cases).
// (h) down argv: default compose file present ⇒ full compose context + --remove-orphans.
test("down argv: -f form carries --project-directory + -f + --remove-orphans", () => {
  const dArgs = envDownArgs("/r", "proj", "/r/.faff/env/docker-compose.yml");
  assert.equal(JSON.stringify(dArgs), JSON.stringify(["compose", "--project-directory", "/r", "-p", "proj", "-f", "/r/.faff/env/docker-compose.yml", "down", "-v", "--remove-orphans"]));
});

// (h') no default file ⇒ the label-based -p-only form, unchanged.
test("down argv: no default file ⇒ -p-only fallback", () => {
  assert.equal(JSON.stringify(envDownArgs("/r", "proj", null)), JSON.stringify(["compose", "-p", "proj", "down", "-v"]));
});

// Sets DOCKER_HOST for one test (removes it when value is undefined) and puts the earlier value back afterwards.
function setDockerHost(t, value) {
  const prev = process.env.DOCKER_HOST;
  t.after(() => { if (prev === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = prev; });
  if (value === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = value;
}

// (i) engine context naming: DOCKER_HOST echoed when set, "default socket" when not.
test("engine context: names DOCKER_HOST when set", (t) => {
  setDockerHost(t, "unix:///tmp/faff371.sock");
  assert.equal(envEngineContext(), "DOCKER_HOST=unix:///tmp/faff371.sock");
});

test("engine context: default socket when unset", (t) => {
  setDockerHost(t, undefined);
  assert.equal(envEngineContext(), "default socket");
});

// FAFF-836: envResolveBase precedence (pure, no validation) + CLI-seam re-base/failure via composeGen.
// (j) flag wins over config, config wins over the localhost default, absent-both ⇒ localhost.
test("resolveBase: flag wins over config", () => {
  assert.equal(envResolveBase("10.0.0.7", { base_host: "10.0.0.8" }).host, "10.0.0.7");
});

test("resolveBase: config wins over default", () => {
  assert.equal(envResolveBase(null, { base_host: "10.0.0.8" }).host, "10.0.0.8");
});

test("resolveBase: default localhost when neither set", () => {
  assert.equal(envResolveBase(null, {}).host, "localhost");
});

test("resolveBase: default localhost when cfgEnv absent", () => {
  assert.equal(envResolveBase(null, undefined).host, "localhost");
});

test("resolveBase: empty configured base_host falls through to default", () => {
  assert.equal(envResolveBase(null, { base_host: "" }).host, "localhost");
});

test("resolveBase: performs no validation (malformed value passed through untouched)", () => {
  assert.equal(envResolveBase("http://evil/", {}).host, "http://evil/");
});

// (k) the resolved base, fed into composeGen, re-bases the endpoint (non-default host, scheme+port kept).
test("base836: --base-host re-bases app endpoint via composeGen", () => {
  const r836base = envResolveBase("10.0.0.5", {});
  const r836 = composeGenCore(p1, "proj836", "/tmp/x/dc.yml", ov, r836base);
  assert.equal(r836.plan.endpoints.app, "http://10.0.0.5:3000");
});

test("base836: --base-host re-bases datastore endpoint (tcp scheme + port kept)", () => {
  const r836base = envResolveBase("10.0.0.5", {});
  const r836 = composeGenCore(p1, "proj836", "/tmp/x/dc.yml", ov, r836base);
  assert.equal(r836.plan.endpoints.postgres, "tcp://10.0.0.5:5432");
});

// (l) a malformed --base-host, resolved then fed to composeGen, fails loud: no plan, no endpoint.
test("base836: malformed --base-host fails loud via composeGen", () => {
  const r836bad = envResolveBase("http://evil/", {});
  assert.throws(() => composeGenCore(p1, "proj836", "/tmp/x/dc.yml", ov, r836bad));
});

// (m) with no flag and no configured base, the resolved base + composeGen output stays byte-identical
// to today's localhost plan/compose (the regression floor).
test("base836: no flag/config ⇒ byte-identical compose to the no-base-arg default", () => {
  const r836def = envResolveBase(null, {});
  const r836defPlan = composeGenCore(p1, "proj836b", "/tmp/x/docker-compose.yml", ov, r836def);
  const r836noArg = composeGenCore(p1, "proj836b", "/tmp/x/docker-compose.yml", ov);
  assert.equal(r836defPlan.compose, r836noArg.compose);
});

test("base836: no flag/config ⇒ byte-identical plan to the no-base-arg default", () => {
  const r836def = envResolveBase(null, {});
  const r836defPlan = composeGenCore(p1, "proj836b", "/tmp/x/docker-compose.yml", ov, r836def);
  const r836noArg = composeGenCore(p1, "proj836b", "/tmp/x/docker-compose.yml", ov);
  assert.equal(JSON.stringify(r836defPlan.plan), JSON.stringify(r836noArg.plan));
});

// FAFF-840: the --profile file read is fence-tolerant. A fenced `profile mine` output and its raw `--json`
// equivalent parse to the same profile object via the shared parseProfileInput.
const p840 = { schema: 1, acquired_at: "t", acquired_by: "x", datastores: [{ kind: "postgres", evidence: "docker-compose.yml" }], deploy_targets: [] };
const p840Json = JSON.stringify(p840);
const p840Fenced = "```faff-contract:infra-profile\n" + p840Json + "\n```\n";

test("FAFF-840: fenced profile parses to same object as raw", () => {
  assert.equal(JSON.stringify(parseProfileInput(p840Fenced)), JSON.stringify(parseProfileInput(p840Json)));
});

test("FAFF-840: malformed (non-fenced) profile input throws", () => {
  assert.throws(() => parseProfileInput("not json at all"));
});

// FAFF-840 (end to end): `compose-gen --profile <fenced file>` exits 0 through the real CLI, the second half of
// the documented `profile mine > profile.json | compose-gen` pipe (each test writes its profile file itself).
function runComposeGen(dir, profileFile) {
  return spawnSync(process.execPath,
    [CLI, "env", "compose-gen", "--profile", profileFile, "--project", "faff840selftest", "--out", join(dir, "docker-compose.yml")],
    { encoding: "utf8", cwd: dir });
}

test("FAFF-840: compose-gen --profile <fenced> exits 0 via the real CLI", (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p840FencedFile = join(dir, "fenced-profile.json");
  writeFileSync(p840FencedFile, p840Fenced);
  const p840FencedRun = runComposeGen(dir, p840FencedFile);
  assert.equal(p840FencedRun.status, 0, p840FencedRun.stderr);
});

test("FAFF-840: compose-gen --profile <raw> still exits 0 (no regression)", (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p840RawFile = join(dir, "raw-profile.json");
  writeFileSync(p840RawFile, p840Json);
  const p840RawRun = runComposeGen(dir, p840RawFile);
  assert.equal(p840RawRun.status, 0, p840RawRun.stderr);
});
