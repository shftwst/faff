// FAFF-891: the per-host machine id resolver (bin/lib/machine-id.js). The cases moved here from the
// module's in-file self-test (FAFF-1419). Every source is injected through a fake host, except the
// two "this host" cases, which call the real resolver with HOME pointed at a temporary folder.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OS_ID_PATHS, hashOsId, resolveMachineId, thisMachineId } from "../plugin/skills/faff/bin/lib/machine-id.js";
import { runCli } from "./helpers/run-cli.mjs";

// In-memory fake host: `files` maps path -> contents. `opts.host` only labels the fake UUIDs;
// the resolver takes no hostname.
const makeDeps = (files, opts = {}) => {
  const store = { ...files };
  let uuidSeq = opts.uuidStart || 1;
  return {
    _store: store,
    osIdPaths: OS_ID_PATHS,
    readFile: (p) => (p in store ? store[p] : null),
    writeFile: (p, s) => { store[p] = `${String(s).trim()}\n`; },
    platformOsId: opts.platformOsId || null,
    mintPath: () => opts.mintPath || "/home/fake/.faff/machine-id",
    randomUUID: () => `uuid-${opts.host || "h"}-${uuidSeq++}`,
    hash: hashOsId,
  };
};

// Distinct per host, OS id path: two hosts with distinct /etc/machine-id give distinct ids.
test("distinct OS ids yield distinct machine ids", () => {
  const a = resolveMachineId(makeDeps({ "/etc/machine-id": "aaaa1111" }));
  const b = resolveMachineId(makeDeps({ "/etc/machine-id": "bbbb2222" }));
  assert.notEqual(a.id, b.id);
});

test("OS-id source is reported", () => {
  const a = resolveMachineId(makeDeps({ "/etc/machine-id": "aaaa1111" }));
  assert.equal(a.source, "os-machine-id");
});

test("OS id is one-way hashed (64 hex, not the raw value)", () => {
  const a = resolveMachineId(makeDeps({ "/etc/machine-id": "aaaa1111" }));
  assert.match(a.id, /^[0-9a-f]{64}$/);
  assert.notEqual(a.id, "aaaa1111");
});

// Distinct per host, minted path: two hosts with no OS id and distinct mint files give distinct ids.
test("two hosts with no OS id mint distinct ids", () => {
  const m1 = resolveMachineId(makeDeps({}, { mintPath: "/h1/.faff/machine-id", host: "h1" }));
  const m2 = resolveMachineId(makeDeps({}, { mintPath: "/h2/.faff/machine-id", host: "h2" }));
  assert.notEqual(m1.id, m2.id);
});

test("a fresh mint is reported as minted-new", () => {
  const m1 = resolveMachineId(makeDeps({}, { mintPath: "/h1/.faff/machine-id", host: "h1" }));
  assert.equal(m1.source, "minted-new");
});

// Container hostname collision: the same hostname with distinct OS ids still gives distinct ids.
test("shared hostname cannot manufacture a collision (distinct OS ids stay distinct)", () => {
  const c1 = resolveMachineId(makeDeps({ "/etc/machine-id": "cccc3333" }, { host: "shared-hostname" }));
  const c2 = resolveMachineId(makeDeps({ "/etc/machine-id": "dddd4444" }, { host: "shared-hostname" }));
  assert.notEqual(c1.id, c2.id);
});

// Hostname source rejected: with no OS id and no prior mint the resolver mints, and no hostname value appears.
test("no-OS-id host mints rather than returning a hostname", () => {
  const rej = resolveMachineId(makeDeps({}, { mintPath: "/hj/.faff/machine-id", host: "hj" }));
  assert.equal(rej.source, "minted-new");
});

test("a hostname value is never returned as the machine id", () => {
  const hostname = "collidey-host";
  const rej = resolveMachineId(makeDeps({}, { mintPath: "/hj/.faff/machine-id", host: "hj" }));
  assert.notEqual(rej.id, hostname);
});

// Placeholder guard: an all-zeros or 'uninitialized' /etc/machine-id is shared across hosts, so it counts as absent.
test("placeholder OS id (all-zeros) is treated as absent → minted", () => {
  const ph = resolveMachineId(makeDeps({ "/etc/machine-id": "00000000000000000000000000000000" }, { mintPath: "/ph/.faff/machine-id" }));
  assert.equal(ph.source, "minted-new");
});

test("placeholder OS id ('uninitialized') is treated as absent → minted", () => {
  const phu = resolveMachineId(makeDeps({ "/etc/machine-id": "uninitialized\n" }, { mintPath: "/phu/.faff/machine-id" }));
  assert.equal(phu.source, "minted-new");
});

// Readable and idempotent, OS id path: one host resolves the same id twice.
test("OS-id resolution is idempotent (stable across calls)", () => {
  const depsStable = makeDeps({ "/etc/machine-id": "eeee5555" });
  const s1 = resolveMachineId(depsStable);
  const s2 = resolveMachineId(depsStable);
  assert.equal(s1.id, s2.id);
});

// Readable and idempotent, minted path: the first call persists the mint and the second reads it back.
test("minted id persists and is reused (idempotent)", () => {
  const depsMint = makeDeps({}, { mintPath: "/idem/.faff/machine-id", host: "idem" });
  const i1 = resolveMachineId(depsMint);
  const i2 = resolveMachineId(depsMint);
  assert.equal(i1.id, i2.id);
});

test("the reused mint is reported as minted-existing", () => {
  const depsMint = makeDeps({}, { mintPath: "/idem/.faff/machine-id", host: "idem" });
  resolveMachineId(depsMint);
  const i2 = resolveMachineId(depsMint);
  assert.equal(i2.source, "minted-existing");
});

// The platformOsId hook (macOS and Windows): a platform id is honoured, and hashed, when no file exists.
test("a platform OS id (non-Linux hook) is honoured and hashed", () => {
  const plat = resolveMachineId(makeDeps({}, { platformOsId: () => "AABBCCDD-1122", mintPath: "/plat/.faff/machine-id" }));
  assert.equal(plat.source, "os-machine-id");
  assert.match(plat.id, /^[0-9a-f]{64}$/);
});

// This host: the real resolver. HOME is a temporary folder, so a minted id never lands in the real home.
const useTempHome = (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "faff-machine-id-home-"));
  const saved = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (saved === undefined) delete process.env.HOME;
    else process.env.HOME = saved;
    fs.rmSync(home, { recursive: true, force: true });
  });
};

test("thisMachineId() returns a non-empty value on this host", (t) => {
  useTempHome(t);
  const r1 = thisMachineId();
  assert.equal(typeof r1, "string");
  assert.ok(r1.length > 0);
});

test("thisMachineId() is stable across two calls on this host", (t) => {
  useTempHome(t);
  const r1 = thisMachineId();
  const r2 = thisMachineId();
  assert.equal(r1, r2);
});

// The CLI seam, in a temporary folder with its own .faff/config.yaml and its own HOME.
test("CLI: faff machine-id prints the same id plainly and as JSON, and exits 0", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-machine-id-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const opts = { cwd: root, env: { ...process.env, HOME: home } };

  const json = runCli(["machine-id", "--json"], opts);
  assert.equal(json.code, 0, json.stderr);
  const { id, source } = JSON.parse(json.stdout);
  assert.ok(id.length > 0);
  assert.ok(["os-machine-id", "minted-existing", "minted-new"].includes(source), source);

  const plain = runCli(["machine-id"], opts);
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(plain.stdout.trim(), id);
});
