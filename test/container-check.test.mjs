// FAFF-42 — `faff container-check`: assert the ADR-0010 blast-radius boundary.
// Exercises the real entrypoint via runCli (shebang dispatch, arg parsing, exit codes)
// and, in process, the detection functions and the command function. Per ADR 0002: assert the
// deterministic seam (token / exit / parsed JSON), never prose.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli } from "./helpers/run-cli.mjs";
import { HOST_SOCKET_PATHS, cmdContainerCheck, containerCheck, hostSocketProbe, realFsq } from "../plugin/skills/faff/bin/lib/container-check.js";

// A forced k8s signal (highest precedence) yields contained/k8s deterministically,
// regardless of any marker file on the host — exit 0.
test("container-check: KUBERNETES_SERVICE_HOST set → contained/k8s, exit 0 (--json)", () => {
  const prev = process.env.KUBERNETES_SERVICE_HOST;
  process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";
  try {
    const { stdout, code } = runCli(["container-check", "--json"]);
    assert.equal(code, 0, stdout);
    const out = JSON.parse(stdout);
    assert.equal(out.result, "contained");
    assert.equal(out.basis, "k8s");
  } finally {
    if (prev === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
    else process.env.KUBERNETES_SERVICE_HOST = prev;
  }
});

// Default (non-JSON) output is the same verdict in human form, including the basis.
test("container-check: default output names result + basis", () => {
  const prev = process.env.KUBERNETES_SERVICE_HOST;
  process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";
  try {
    const { stdout, code } = runCli(["container-check"]);
    assert.equal(code, 0, stdout);
    assert.match(stdout, /contained/);
    assert.match(stdout, /basis: k8s/);
  } finally {
    if (prev === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
    else process.env.KUBERNETES_SERVICE_HOST = prev;
  }
});

// Shape + exit-code contract hold whatever the ambient runtime is: result is one of the
// two enum values, basis is a non-empty string, and exit 0 ⟺ contained (1 ⟺ not_confirmed).
test("container-check --json: well-formed shape, exit code agrees with result", () => {
  const { stdout, code } = runCli(["container-check", "--json"]);
  const out = JSON.parse(stdout);
  assert.ok(["contained", "not_confirmed"].includes(out.result), `result=${out.result}`);
  assert.equal(typeof out.basis, "string");
  assert.ok(out.basis.length > 0);
  assert.equal(code, out.result === "contained" ? 0 : 1);
});

// FAFF-333 — hostSocketProbe: pure, injected-fsq fixtures over the two canonical
// HOST docker socket paths. A DIFFERENT axis from containment (containerCheck above) —
// boundedness (ADR-0041 decision 3), never folded into containerCheck's own contract.
// FAFF-713 — hostSocketProbe now reads `fsq.probePath` (tri-state) and returns
// `{ present, path, state }`; `present` stays true only on a confirmed-present socket.
test("hostSocketProbe: absent → {present:false, path:null, state:absent}", () => {
  const fsq = { probePath: () => "absent" };
  assert.deepEqual(hostSocketProbe(fsq), { present: false, path: null, state: "absent" });
});

test("hostSocketProbe: /var/run/docker.sock present → flagged with that path", () => {
  const fsq = { probePath: (p) => (p === "/var/run/docker.sock" ? "present" : "absent") };
  assert.deepEqual(hostSocketProbe(fsq), { present: true, path: "/var/run/docker.sock", state: "present" });
});

test("hostSocketProbe: /run/docker.sock present → flagged with that path", () => {
  const fsq = { probePath: (p) => (p === "/run/docker.sock" ? "present" : "absent") };
  assert.deepEqual(hostSocketProbe(fsq), { present: true, path: "/run/docker.sock", state: "present" });
});

test("hostSocketProbe: both present → the first checked path wins", () => {
  const fsq = { probePath: () => "present" };
  assert.deepEqual(hostSocketProbe(fsq), { present: true, path: HOST_SOCKET_PATHS[0], state: "present" });
});

test("hostSocketProbe: rootless paths are deliberately excluded (never false-positive the recommended posture)", () => {
  const fsq = { probePath: (p) => ((p === "/run/user/1000/docker.sock" || p === "/run/user/1000/podman/podman.sock") ? "present" : "absent") };
  assert.deepEqual(hostSocketProbe(fsq), { present: false, path: null, state: "absent" });
});

test("hostSocketProbe: probe error on a canonical path → {present:false, state:error} (FAFF-713)", () => {
  const fsq = { probePath: (p) => (p === "/var/run/docker.sock" ? "error" : "absent") };
  assert.deepEqual(hostSocketProbe(fsq), { present: false, path: "/var/run/docker.sock", state: "error" });
});

test("hostSocketProbe: a present path wins over an EARLIER error path — present is never masked (FAFF-713)", () => {
  // path[0] errors, path[1] is present → must return present (not error). Pins the
  // loop's present-wins-immediately invariant against future refactors.
  const fsq = { probePath: (p) => (p === HOST_SOCKET_PATHS[0] ? "error" : "present") };
  assert.deepEqual(hostSocketProbe(fsq), { present: true, path: HOST_SOCKET_PATHS[1], state: "present" });
});

// `container-check --json` surfaces host_socket as an ADDITIONAL field — exit code stays
// governed by `result` (containment) alone, never by host_socket presence.
test("container-check --json: host_socket field is well-formed and exit is unaffected by it", () => {
  const { stdout, code } = runCli(["container-check", "--json"]);
  const out = JSON.parse(stdout);
  assert.ok(out.host_socket && typeof out.host_socket === "object", "host_socket field present");
  assert.equal(typeof out.host_socket.present, "boolean");
  assert.ok(out.host_socket.path === null || typeof out.host_socket.path === "string");
  // Exit is driven by `result` only (asserted above too) — host_socket never flips it.
  assert.equal(code, out.result === "contained" ? 0 : 1);
});

// containerCheck(env, fsq) over injected readers: each signal (k8s, dockerenv, containerenv,
// pid1 container=, env container), their precedence, the no-signal result and the falsey-env edges.
// mkFsq builds the injected reader; errorSet marks the paths whose probePath result is "error".
const mkFsq = (present, environ, errorSet) => ({
  exists: (p) => present.has(p),
  readEnviron: () => environ || "",
  probePath: (p) => ((errorSet && errorSet.has(p)) ? "error" : (present.has(p) ? "present" : "absent")),
});
const CASES = [
  // [env, present-paths, environ, want-result, want-basis, label]
  [{ KUBERNETES_SERVICE_HOST: "10.0.0.1" }, [], "", "contained", "k8s", "k8s in-pod"],
  [{}, ["/.dockerenv"], "", "contained", "dockerenv", "docker marker (claude-box)"],
  [{}, ["/run/.containerenv"], "", "contained", "containerenv", "podman marker"],
  [{}, [], "HOME=/root\0container=systemd-nspawn", "contained", "pid1-container=systemd-nspawn", "pid1 container= convention"],
  [{ container: "lxc" }, [], "", "contained", "env-container", "truthy env container"],
  [{}, [], "", "not_confirmed", "no-signal", "bare host (no signal)"],
  [{ KUBERNETES_SERVICE_HOST: "x" }, ["/.dockerenv"], "", "contained", "k8s", "k8s precedence over docker"],
  [{ KUBERNETES_SERVICE_HOST: "" }, [], "", "not_confirmed", "no-signal", "empty k8s var is no signal"],
  [{ container: "false" }, [], "", "not_confirmed", "no-signal", "falsey env container ignored"],
  [{ container: "0" }, [], "", "not_confirmed", "no-signal", "zero env container ignored"],
];
for (const [env, present, environ, wantR, wantB, label] of CASES) {
  test(label, () => {
    const { result, basis } = containerCheck(env, mkFsq(new Set(present), environ));
    assert.equal(result, wantR);
    assert.equal(basis, wantB);
  });
}

// The real adapter reads an absent path as no signal. A throw fails the test, and each name
// states the mismatch the test rules out: the test passes when that mismatch does not occur.
test("real exists(absent) ≠ false", () => {
  assert.equal(realFsq().exists("/no/such/marker/xyz"), false);
});
test("real readEnviron(absent) ≠ \"\"", () => {
  assert.equal(realFsq().readEnviron("/no/such/environ/xyz"), "");
});

// FAFF-333: hostSocketProbe over injected readers: bare, var-run, run, both present (the first
// path wins when both exist) and a path that cannot be determined.
const HS_CASES = [
  // [present-paths, error-paths, want-present, want-path, want-state, label]
  [[], [], false, null, "absent", "bare (no socket)"],
  [["/var/run/docker.sock"], [], true, "/var/run/docker.sock", "present", "var-run socket present"],
  [["/run/docker.sock"], [], true, "/run/docker.sock", "present", "run socket present"],
  [["/var/run/docker.sock", "/run/docker.sock"], [], true, "/var/run/docker.sock", "present", "both present → first path wins"],
  // FAFF-713: a canonical socket that can't be stat'd (probe error) → state error,
  // present stays false, path names the indeterminate path.
  [[], ["/var/run/docker.sock"], false, "/var/run/docker.sock", "error", "socket unreadable (probe error) → error, not absent"],
];
for (const [present, errs, wantPresent, wantPath, wantState, label] of HS_CASES) {
  test(`host-socket: ${label}`, () => {
    const { present: p, path: pth, state: st } = hostSocketProbe(mkFsq(new Set(present), "", new Set(errs)));
    assert.equal(p, wantPresent);
    assert.equal(pth, wantPath);
    assert.equal(st, wantState);
  });
}

// hostSocketProbe over the real adapter does not throw and returns the well-formed shape. A real
// host socket may genuinely be present on the machine, so only the shape is asserted. The name
// states the mismatch the test rules out.
test("hostSocketProbe(realFsq()) returned a malformed shape", () => {
  const hs = hostSocketProbe(realFsq());
  assert.equal(typeof hs.present, "boolean");
  assert.ok(hs.path === null || typeof hs.path === "string");
  assert.ok(["present", "absent", "error"].includes(hs.state));
});
// FAFF-713: probePath on an absent path returns "absent" and does not throw (mirrors exists and
// readEnviron). The name states the mismatch the test rules out.
test("real probePath(absent) ≠ \"absent\"", () => {
  assert.equal(realFsq().probePath("/no/such/socket/xyz"), "absent");
});

// FAFF-655: command-level exit-code assertions. The tables above exercise the pure functions;
// these drive cmdContainerCheck itself over the injection seam and assert the RETURNED exit code
// (a gate whose exit code is untested is decoration). `capture` swaps console.log for a collector
// so the driven command's output stays out of the test log and can be asserted (the --json rows).
const capture = (args, env, present, errorSet) => {
  const log = console.log; const lines = [];
  console.log = (...a) => lines.push(a.join(" "));
  let code;
  try { code = cmdContainerCheck(args, { env, fsq: mkFsq(new Set(present), "", new Set(errorSet || [])) }); }
  finally { console.log = log; }
  return { code, out: lines.join("\n") };
};
const GATE_CASES = [
  // [args, env, present-paths, error-paths, want-code, label]
  [["--gate"], {}, ["/.dockerenv"], [], 0, "gate: contained + no socket → admit (0)"],
  [["--gate"], {}, ["/.dockerenv", "/var/run/docker.sock"], [], 1, "gate: contained + HOST SOCKET → refuse (1) [the load-bearing row]"],
  [["--gate"], {}, [], [], 1, "gate: not_confirmed + no socket → refuse (1)"],
  [["--gate"], {}, ["/run/docker.sock"], [], 1, "gate: not_confirmed + host socket → refuse (1)"],
  [["--gate"], { KUBERNETES_SERVICE_HOST: "10.0.0.1" }, [], [], 0, "gate: k8s contained + no socket → admit (0)"],
  // FAFF-713: contained + socket-ERROR (can't determine) → refuse (the tri-state fix).
  [["--gate"], {}, ["/.dockerenv"], ["/var/run/docker.sock"], 1, "gate: contained + socket-ERROR (unreadable) → refuse (1) [tri-state fail-safe]"],
  // legacy contract unchanged: bare command still ADMITS contained-with-socket (warn only)
  [[], {}, ["/.dockerenv", "/var/run/docker.sock"], [], 0, "bare: contained + socket → 0 (unchanged FAFF-333 contract)"],
  [[], {}, [], [], 1, "bare: not_confirmed → 1 (unchanged contract)"],
  // FAFF-713: bare command with a socket-error is ALSO unchanged: an error is not a
  // confirmed-present socket, so the default reading exits on containment (0), no warn.
  [[], {}, ["/.dockerenv"], ["/var/run/docker.sock"], 0, "bare: contained + socket-error → 0 (unchanged; error not present)"],
];
for (const [args, env, present, errs, wantCode, label] of GATE_CASES) {
  test(label, () => {
    const { code } = capture(args, env, present, errs);
    assert.equal(code, wantCode);
  });
}

// The composite --json shape names both criteria (so a reader sees why it refused).
test("gate --json composite shape (verdict=fail, present, state=present)", () => {
  const { code, out } = capture(["--gate", "--json"], {}, ["/.dockerenv", "/var/run/docker.sock"]);
  const j = JSON.parse(out);
  assert.equal(code, 1);
  assert.ok(j);
  assert.equal(j.verdict, "fail");
  assert.equal(j.contained, true);
  assert.ok(j.criteria);
  assert.equal(j.criteria.contained, true);
  assert.equal(j.criteria.no_host_socket, false);
  assert.ok(j.host_socket);
  assert.equal(j.host_socket.present, true);
  assert.equal(j.host_socket.state, "present");
  assert.equal(typeof j.basis, "string");
});
// FAFF-713: the composite --json carries the tri-state `error` and refuses on it.
test("gate --json socket-error (verdict=fail, present=false, state=error, no_host_socket=false)", () => {
  const { code, out } = capture(["--gate", "--json"], {}, ["/.dockerenv"], ["/var/run/docker.sock"]);
  const j = JSON.parse(out);
  assert.equal(code, 1);
  assert.ok(j);
  assert.equal(j.verdict, "fail");
  assert.equal(j.contained, true);
  assert.ok(j.host_socket);
  assert.equal(j.host_socket.present, false);
  assert.equal(j.host_socket.state, "error");
  assert.ok(j.criteria);
  assert.equal(j.criteria.no_host_socket, false);
});
