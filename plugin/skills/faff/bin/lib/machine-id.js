// === region:factory — machine-id — FAFF-891: collision-resistant per-host machine id (FAFF-889 same-box gate) ===
//
// The de-risked source FAFF-889's same-box fast-path reclaim is gated on. The gate
// is only safe if two DISTINCT hosts never share a machine id, so the source order
// FAILS TOWARD UNIQUENESS and a bare hostname is NEVER a source (container/CI hosts
// routinely share a hostname — the exact input that manufactures the double-build
// collision). Order: OS machine id (sha256-hashed so a raw host id never enters a
// pushed git ref) -> a durable per-host UUID minted once under <homeDir>/.faff/ ->
// (no step 3; a hostname is never returned).
//
// `resolveMachineId(deps)` is the pure core — every source is injected, so the
// tests exercise the four negative-test rows FAFF-889 adopts (distinct-per-host,
// container hostname-collision, hostname-source-rejected, readable/idempotent)
// without touching the real filesystem. `thisMachineId(env)` wires the real deps.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { parseArgs, usageError } = require("./argv");

// Linux OS-machine-id sources, in order. macOS/Windows resolve via an injected
// platformOsId hook (default absent ⇒ mint), so a non-Linux host is never wrongly
// judged same-box off a shared placeholder — it fails toward a minted UUID.
const OS_ID_PATHS = ["/etc/machine-id", "/var/lib/dbus/machine-id"];

// Known placeholder / uninitialised machine-id values that must be treated as ABSENT
// (they are shared across hosts, so honouring one would manufacture a collision).
const PLACEHOLDER_OS_IDS = new Set([
  "",
  "uninitialized",
  "00000000000000000000000000000000",
]);

function isUsableOsId(raw) {
  if (raw == null) return false;
  const v = String(raw).trim().toLowerCase();
  return v !== "" && !PLACEHOLDER_OS_IDS.has(v);
}

// One-way digest so the raw OS machine id never lands in a pushed git ref.
function hashOsId(raw) {
  return crypto.createHash("sha256").update(String(raw).trim()).digest("hex");
}

// Pure core. deps:
//   osIdPaths:    string[]                       — OS-machine-id source paths to try in order
//   readFile:     (p) => string | null           — file bytes, or null if unreadable/absent
//   writeFile:    (p, s) => void                  — durably persist a minted id (mkdir -p + atomic)
//   platformOsId: () => string | null             — non-Linux OS id hook (null ⇒ none)
//   mintPath:     () => string                    — durable per-host path for a minted UUID
//   randomUUID:   () => string                    — fresh UUID source
//   hash:         (s) => string                   — one-way digest for the OS id
// Returns { id, source } where source ∈ os-machine-id | minted-existing | minted-new.
// NEVER returns a hostname, and never consults one.
function resolveMachineId(deps) {
  // 1. OS machine id (hashed).
  let osId = null;
  for (const p of deps.osIdPaths || OS_ID_PATHS) {
    const v = deps.readFile(p);
    if (isUsableOsId(v)) { osId = String(v).trim(); break; }
  }
  if (osId == null && typeof deps.platformOsId === "function") {
    const pv = deps.platformOsId();
    if (isUsableOsId(pv)) osId = String(pv).trim();
  }
  if (osId != null) return { id: deps.hash(osId), source: "os-machine-id" };

  // 2. Durable minted UUID (mint once, reuse). No hostname fallback below this.
  const mintPath = deps.mintPath();
  const existing = deps.readFile(mintPath);
  if (existing != null && String(existing).trim() !== "") {
    return { id: String(existing).trim(), source: "minted-existing" };
  }
  const minted = deps.randomUUID();
  deps.writeFile(mintPath, minted);
  return { id: minted, source: "minted-new" };
}

// The durable per-host mint path: under homeDir, ABOVE any worktree/checkout, so one
// host resolves one id regardless of which checkout is asking (a per-checkout .faff/
// would differ per worktree and break same-host matching).
function defaultMintPath(env = process.env) {
  const home = (env && env.HOME) || os.homedir();
  return path.join(home, ".faff", "machine-id");
}

function realReadFile(p) {
  try { return fs.readFileSync(p, "utf8"); } catch { return null; }
}

function realWriteFile(p, s) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${String(s).trim()}\n`, { mode: 0o600 });
  fs.renameSync(tmp, p); // atomic swap so a concurrent reader never sees a torn write
}

// Real-deps wiring, shared by thisMachineId + cmdMachineId. On a non-Linux host with
// no platform hook, resolution falls to the minted UUID — safe (fails toward
// uniqueness), never a hostname.
function realDeps(env = process.env) {
  return {
    osIdPaths: OS_ID_PATHS,
    readFile: realReadFile,
    writeFile: realWriteFile,
    platformOsId: null, // Linux-first; macOS/Windows mint until a real hook is wired
    mintPath: () => defaultMintPath(env),
    randomUUID: () => crypto.randomUUID(),
    hash: hashOsId,
  };
}

function thisMachineId(env = process.env) {
  return resolveMachineId(realDeps(env)).id;
}

const MACHINE_ID_USAGE = "usage: faff machine-id [--json]";
const MACHINE_ID_SPEC = { flags: { "--json": { arity: 0 } } };

function cmdMachineId(args) {
  const { values, errors } = parseArgs(args, MACHINE_ID_SPEC);
  if (errors.length) return usageError(errors, MACHINE_ID_USAGE);
  const json = !!values["--json"];
  const { id, source } = resolveMachineId(realDeps(process.env));
  if (json) console.log(JSON.stringify({ id, source }));
  else console.log(id);
  return 0;
}

module.exports = {
  MACHINE_ID_USAGE,
  OS_ID_PATHS,
  PLACEHOLDER_OS_IDS,
  cmdMachineId,
  defaultMintPath,
  hashOsId,
  isUsableOsId,
  resolveMachineId,
  thisMachineId,
};
