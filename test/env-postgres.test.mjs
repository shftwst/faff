// Both live PostgreSQL tests publish port 5432. Keep them in one sequential
// file while the other datastores and holdout checks run alongside them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { composeGen, dockerGate, run, tmp, writeProfile } from "./helpers/env-fixture.mjs";

const { DOCKER, skipIntegration } = dockerGate();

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
test("integration: real Node + Postgres app tier (connects at boot) stands up healthy via env lane [docker-gated]", { skip: skipIntegration }, () => {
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
