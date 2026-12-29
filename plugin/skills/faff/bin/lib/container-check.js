// ===========================================================================
// === region:factory — container-check — FAFF-42: assert the ADR-0010 blast-radius boundary. ===
// faff owns NO sandbox (ADR 0010); the boundary for an autonomous run is a
// host-isolated CONTAINER, not faff. This is the thin ASSERTION layer — detect
// whether that container is present and say so; it never enforces. PURE given
// (env, fsq) readings: no tracker, no network — parity with next/eligible.
// Reads ONLY standard runtime signals (Docker/Podman marker files, the k8s
// service-host var, the systemd `container=` convention); faff invents no
// marker and requires no container cooperation. NEVER parses /proc/1/cgroup
// (empty `0::/` under cgroup v2 — no container hint). The autonomous-entry
// preflight (gateway → Autonomous Mode Contract) calls this and WARNS by
// default — never blocks — escalating to abort only under the opt-in
// autonomous.require_container=block knob.
//
// FAFF-333 — hostSocketProbe (below) is a SEPARATE pure detector for a DIFFERENT
// axis: containment ("is there a boundary?", above) vs. boundedness ("is the
// boundary sound?"). A mounted HOST docker socket inside the cage is root-
// equivalent host control (ADR-0041 decision 3) — a `contained` containerCheck
// verdict can still be sitting behind an unbounded engine. Kept as its own
// function (not folded into containerCheck) so containerCheck's own contract/
// exit-code stay untouched; `container-check`'s CLI output below just
// SURFACES it as an additional `host_socket` field + warning line (exit
// unchanged) — the binding refuse lives on the lights-out path (lights-out.js).
// ===========================================================================

// Truthy in the shell-env sense: present and not one of the falsey tokens.

const fs = require("node:fs");

function envTruthy(v) {
  if (v === undefined || v === null) return false;
  const s = String(v).trim().toLowerCase();
  return s !== "" && s !== "0" && s !== "false" && s !== "no";
}

// Pure detection. `env` is a KEY→VALUE map; `fsq` is an injectable reader
//   { exists(path)->bool, readEnviron(path)->string }.
// Precedence: the first decisive signal wins. Returns { result, basis }; result
// is "contained" | "not_confirmed", basis names which rule fired (honest message).
function containerCheck(env, fsq) {
  env = env || {};
  if (env.KUBERNETES_SERVICE_HOST !== undefined && String(env.KUBERNETES_SERVICE_HOST) !== "") {
    return { result: "contained", basis: "k8s" };
  }
  if (fsq.exists("/.dockerenv")) return { result: "contained", basis: "dockerenv" };
  if (fsq.exists("/run/.containerenv")) return { result: "contained", basis: "containerenv" };
  // /proc/1/environ is NUL-separated KEY=VALUE; the adapter returns "" on any read error.
  const pid1 = fsq.readEnviron("/proc/1/environ") || "";
  const kv = pid1.split("\0").find((t) => t.startsWith("container="));
  if (kv) return { result: "contained", basis: "pid1-container=" + (kv.slice("container=".length) || "?") };
  if (envTruthy(env.container)) return { result: "contained", basis: "env-container" };
  return { result: "not_confirmed", basis: "no-signal" };
}

// The real-fs adapter the CLI uses (tests inject a synthetic one). This
// is where the "never throws on read errors" guarantee lives: a missing path or a
// permission error becomes a no-signal, never an exception.
function realFsq() {
  return {
    exists: (p) => { try { return fs.existsSync(p); } catch { return false; } },
    readEnviron: (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } },
    // FAFF-713: tri-state path probe — distinguishes "confirmed absent" from "could
    // not determine". `exists` (fs.existsSync) collapses EACCES to false; a strict
    // floor must not read can't-determine as absent. statSync FOLLOWS symlinks (we
    // want the reachable socket; a broken symlink yields ENOENT → absent). ENOENT is
    // confirmed absent; any other errno (EACCES on a non-searchable parent, ENOTDIR,
    // ELOOP) is `error` (conservative fail-safe — never re-bucket these to absent).
    // Never throws.
    probePath: (p) => { try { fs.statSync(p); return "present"; } catch (e) { return (e && e.code === "ENOENT") ? "absent" : "error"; } },
    // FAFF-379: additive wrappers the worktree-isolation floor probe reuses — a
    // failed stat/access becomes a no-signal (false), never an exception. Harmless
    // to existing callers (containerCheck reads only exists/readEnviron).
    isDirectory: (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
    writable: (p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } },
  };
}

// FAFF-333 — the two well-known HOST docker socket paths. /var/run is typically a
// symlink to /run on most distros; both are checked, cheap and belt-and-suspenders.
// Deliberately EXCLUDES rootless paths (/run/user/<uid>/docker.sock, podman's
// $XDG_RUNTIME_DIR/podman/podman.sock) — those are the RECOMMENDED bounded posture
// (ADR-0041 decision 3) and must never false-positive as a host-socket violation.
const HOST_SOCKET_PATHS = ["/var/run/docker.sock", "/run/docker.sock"];

// Pure detection, same injectable `fsq` shape as containerCheck. Recall-biased over
// the canonical paths only — it does not consult DOCKER_HOST and does not chase a
// socket mounted at a non-canonical path (out of faff's threat model; the cage
// itself, not this probe, is the real boundary — see the region banner above).
// FAFF-713 — tri-state result `{ present, path, state }`. `state` is the honest
// `present | absent | error`; `present` stays a boolean that is true ONLY on a
// confirmed-present socket (both `absent` and `error` keep present:false), so every
// existing `.present` consumer (the bare warning, lights-out.js) is unchanged unless
// it opts into `state`. A present path wins immediately; else the first error path
// (if any) makes the result `error`; else `absent`.
function hostSocketProbe(fsq) {
  let errorPath = null;
  for (const p of HOST_SOCKET_PATHS) {
    const s = fsq.probePath(p);
    if (s === "present") return { present: true, path: p, state: "present" };
    if (s === "error" && errorPath === null) errorPath = p;
  }
  if (errorPath !== null) return { present: false, path: errorPath, state: "error" };
  return { present: false, path: null, state: "absent" };
}

const { parseArgs, usageError } = require("./argv");
// FAFF-655 — `--gate` joins the surface flags: the binding admission verdict a
// workflow gates on, additive to the default reading (which is untouched).
const CONTAINER_CHECK_SPEC = { flags: { "--json": { arity: 0 }, "--gate": { arity: 0 } } };

// FAFF-655 — the injection seam is a defaulted `deps` param: production supplies
// nothing (defaults are the real adapters), tests pass synthetic
// { env, fsq } to drive the command over fabricated state and read the exit code.
// Mirrors the (env, fsq) seam containerCheck/hostSocketProbe already have, lifted
// to the command entry point — no global state, no process.env monkey-patching.
function cmdContainerCheck(args, { env = process.env, fsq = realFsq() } = {}) {
  const { values, errors } = parseArgs(args, CONTAINER_CHECK_SPEC);
  if (errors.length) return usageError(errors, "usage: faff container-check [--json] [--gate]");
  const json = !!values["--json"];
  const gate = !!values["--gate"];
  const { result, basis } = containerCheck(env, fsq);
  const hostSocket = hostSocketProbe(fsq);

  if (gate) {
    // FAFF-655 — the composite admission verdict. ADR-0095's two criteria, ANDed:
    // the run is `contained` AND no canonical host engine socket is reachable. The
    // load-bearing case is contained-WITH-host-socket → refuse: a contained job
    // that still reaches the host socket is root-equivalent host control (ADR-0041
    // decision 3) and is not admissible — which the default reading only WARNS
    // about. Pure (env, fsq); deliberately does NOT read autonomous.engine_bounded
    // (that downgrade is lights-out.js's, the L4 path) — `--gate` is the strict
    // floor a CI workflow gates on. "Work scoped to this checkout" is not a
    // criterion (ADR-0095 excluded it as not faff-checkable) — two criteria, not three.
    // FAFF-713 — admit ONLY on a confirmed-absent socket: `state === "absent"`. A
    // `present` OR an `error` (can't-determine) state refuses — fail-safe for a strict
    // floor. The refuse-reason branches on state so an error is not mislabelled present.
    const containedOk = result === "contained";
    const noHostSocket = hostSocket.state === "absent";
    const pass = containedOk && noHostSocket;
    const reasons = [];
    if (!containedOk) reasons.push(`containment not confirmed (${basis})`);
    if (hostSocket.state === "present") reasons.push(`host docker socket present at ${hostSocket.path}`);
    else if (hostSocket.state === "error") reasons.push(`host docker socket present-or-unreadable at ${hostSocket.path}`);
    if (json) {
      console.log(JSON.stringify({
        verdict: pass ? "pass" : "fail",
        contained: containedOk,
        basis,
        host_socket: hostSocket,
        criteria: { contained: containedOk, no_host_socket: noHostSocket },
      }));
    } else {
      console.log(pass ? "pass" : `fail — ${reasons.join("; ")}`);
    }
    return pass ? 0 : 1;
  }

  // Default surface reading — UNCHANGED exit-code contract (FAFF-333): containment
  // decides the exit code, a present host socket only WARNS. Existing callers keep
  // their contract; the binding semantics live only behind the opt-in `--gate`.
  if (json) {
    console.log(JSON.stringify({ result, basis, host_socket: hostSocket }));
  } else {
    console.log(`${result} (basis: ${basis})`);
    // FAFF-333: mode-agnostic warn (fires wherever container-check is invoked, incl.
    // interactive) — containment (exit code) is UNCHANGED; the binding refuse for
    // this axis lives on the lights-out path only (lights-out.js), never here.
    if (hostSocket.present) {
      console.log(`WARNING: host docker socket present at ${hostSocket.path} — root-equivalent host control voids host isolation regardless of containment (ADR-0041 decision 3); a bounded rootless nested engine is required`);
    }
  }
  return result === "contained" ? 0 : 1;
}

module.exports = { cmdContainerCheck, containerCheck, envTruthy, hostSocketProbe, HOST_SOCKET_PATHS, realFsq };
