// FAFF-1180, FAFF-1648 — the build manifest: an untracked build output, the writer is deterministic, verify checks what the
// build wrote, and every refusal path (missing emit, uncovered source, drifted or absent compiler) fails loud.
// Pure fs and child processes: it never loads `typescript`, so it runs in every lane.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "..", "plugin", "skills", "faff");
const { computeManifest, serialiseManifest, installedCompilerVersion } = createRequire(import.meta.url)(path.join(PKG, "scripts", "build-manifest.js"));

const PACKAGE_FILES = ["tsconfig.json", "package.json", "package-lock.json"];
const MANIFEST = "build-manifest.json";
const USAGE = /usage: node scripts\/build-manifest\.js <write\|verify>/;

const tempDirs = [];
after(() => { for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true }); });

// Only the TypeScript sources and their emit matter to the manifest, so skip the rest of bin/lib.
// The copy is a built package: the manifest is computed here, because the repository no longer carries one.
const isSourceOrEmit = (src) => statSync(src).isDirectory() || src.endsWith(".ts") || existsSync(src.replace(/\.js$/, ".ts"));

function copyPackage() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "faff-manifest-"));
  tempDirs.push(dir);
  for (const file of PACKAGE_FILES) cpSync(path.join(PKG, file), path.join(dir, file));
  cpSync(path.join(PKG, "bin", "lib"), path.join(dir, "bin", "lib"), { recursive: true, filter: isSourceOrEmit });
  cpSync(path.join(PKG, "scripts"), path.join(dir, "scripts"), { recursive: true });
  writeFileSync(path.join(dir, MANIFEST), serialiseManifest(computeManifest(dir)));
  return dir;
}

function run(dir, mode) {
  return spawnSync(process.execPath, [path.join(dir, "scripts", "build-manifest.js"), ...(mode ? [mode] : [])], { cwd: dir, encoding: "utf8" });
}

function plantInstalledTypescript(dir, { version, integrity }) {
  const lockedVersion = JSON.parse(readFileSync(path.join(dir, "package-lock.json"), "utf8")).packages["node_modules/typescript"].version;
  mkdirSync(path.join(dir, "node_modules", "typescript"), { recursive: true });
  writeFileSync(path.join(dir, "node_modules", "typescript", "package.json"), JSON.stringify({ name: "typescript", version: version ?? lockedVersion }));
  writeFileSync(path.join(dir, "node_modules", ".package-lock.json"), JSON.stringify({ packages: { "node_modules/typescript": { version: version ?? lockedVersion, integrity } } }));
}

test("the manifest is deterministic: sorted keys, LF, one trailing newline, no timestamps or absolute paths", () => {
  const text = serialiseManifest(computeManifest(PKG));
  assert.ok(text.endsWith("}\n") && !text.endsWith("\n\n"));
  assert.ok(!text.includes("\r"));
  assert.ok(!text.includes(PKG) && !/\/Users\/|\/home\/|[A-Za-z]:\\\\/.test(text));
  const manifest = JSON.parse(text);
  assert.deepEqual(Object.keys(manifest), ["schema", "compiler", "config", "lock", "inputs", "outputs", "output_digest"]);
  for (const map of [manifest.lock, manifest.inputs, manifest.outputs]) {
    assert.deepEqual(Object.keys(map), Object.keys(map).sort());
  }
  assert.deepEqual(Object.keys(manifest.config), ["tsconfig.json"]);
  assert.deepEqual(Object.keys(manifest.lock), ["package-lock.json", "package.json"]);
});

test("the manifest compiler matches package-lock.json and the build script chains the writer", () => {
  const lock = JSON.parse(readFileSync(path.join(PKG, "package-lock.json"), "utf8")).packages["node_modules/typescript"];
  const manifest = computeManifest(PKG);
  assert.deepEqual(manifest.compiler, { name: "typescript", version: lock.version, integrity: lock.integrity });
  const pkg = JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8"));
  assert.equal(pkg.scripts.build, "tsc -p tsconfig.json && node scripts/build-manifest.js write");
  assert.equal(pkg.dependencies, undefined);
});

test("inputs are the tsconfig include entries and outputs are their .js siblings", () => {
  const include = JSON.parse(readFileSync(path.join(PKG, "tsconfig.json"), "utf8")).include;
  const manifest = computeManifest(PKG);
  assert.deepEqual(Object.keys(manifest.inputs), [...include].sort());
  assert.deepEqual(Object.keys(manifest.outputs), include.map((f) => f.replace(/\.ts$/, ".js")).sort());
});

test("one changed byte in a .js makes outputs and output_digest differ while inputs stay the same", () => {
  const dir = copyPackage();
  const before = computeManifest(dir);
  writeFileSync(path.join(dir, "bin", "lib", "result.js"), `${readFileSync(path.join(dir, "bin", "lib", "result.js"), "utf8")} `);
  const after = computeManifest(dir);
  assert.notDeepEqual(after.outputs, before.outputs);
  assert.notEqual(after.output_digest, before.output_digest);
  assert.deepEqual(after.inputs, before.inputs);
});

test("a missing emit makes computeManifest throw naming the file", () => {
  const dir = copyPackage();
  rmSync(path.join(dir, "bin", "lib", "ids.js"));
  assert.throws(() => computeManifest(dir), /missing emit bin\/lib\/ids\.js for bin\/lib\/ids\.ts/);
});

test("a bin/lib .ts absent from include makes computeManifest throw naming the path", () => {
  for (const rel of ["extra.ts", "sub/extra.ts"]) {
    const dir = copyPackage();
    mkdirSync(path.dirname(path.join(dir, "bin", "lib", rel)), { recursive: true });
    writeFileSync(path.join(dir, "bin", "lib", rel), "export {};\n");
    assert.throws(() => computeManifest(dir), { message: `bin/lib/${rel} is not in tsconfig include; add it so it is checked and recorded` });
  }
});

test("an include with no literal .ts entry, or a non-.ts entry, is refused", () => {
  const none = copyPackage();
  writeFileSync(path.join(none, "tsconfig.json"), JSON.stringify({ include: [] }));
  assert.throws(() => computeManifest(none), /no literal \.ts entries/);
  const mixed = copyPackage();
  const cfg = JSON.parse(readFileSync(path.join(mixed, "tsconfig.json"), "utf8"));
  writeFileSync(path.join(mixed, "tsconfig.json"), JSON.stringify({ ...cfg, include: [...cfg.include, "bin/lib/**/*"] }));
  assert.throws(() => computeManifest(mixed), /bin\/lib\/\*\*\/\*/);
});

test("write exits 1 and writes nothing when typescript is not installed", () => {
  const dir = copyPackage();
  rmSync(path.join(dir, "build-manifest.json"));
  assert.equal(installedCompilerVersion(dir), null);
  const r = run(dir, "write");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /typescript is not installed; run npm ci/);
  assert.equal(existsSync(path.join(dir, "build-manifest.json")), false);
});

test("write exits 1 and writes nothing when the installed version differs from the lockfile", () => {
  const dir = copyPackage();
  rmSync(path.join(dir, "build-manifest.json"));
  const integrity = computeManifest(dir).compiler.integrity;
  plantInstalledTypescript(dir, { version: "0.0.1", integrity });
  const r = run(dir, "write");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /installed typescript 0\.0\.1 does not match package-lock\.json/);
  assert.equal(existsSync(path.join(dir, "build-manifest.json")), false);
});

test("write exits 1 and writes nothing when the installed integrity differs from the lockfile", () => {
  const dir = copyPackage();
  rmSync(path.join(dir, "build-manifest.json"));
  plantInstalledTypescript(dir, { integrity: "sha512-not-the-locked-integrity" });
  const r = run(dir, "write");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /installed typescript integrity does not match package-lock\.json/);
  assert.equal(existsSync(path.join(dir, "build-manifest.json")), false);
});

test("write succeeds when the installed compiler matches the lockfile, and a second write gives identical bytes", () => {
  const dir = copyPackage();
  rmSync(path.join(dir, MANIFEST));
  plantInstalledTypescript(dir, { integrity: computeManifest(dir).compiler.integrity });
  assert.equal(run(dir, "write").status, 0);
  const written = readFileSync(path.join(dir, MANIFEST), "utf8");
  assert.equal(written, serialiseManifest(computeManifest(dir)));
  assert.equal(run(dir, "write").status, 0);
  assert.equal(readFileSync(path.join(dir, MANIFEST), "utf8"), written);
});

test("an unknown mode, the former check mode and no mode each exit 2 with the usage line", () => {
  for (const mode of ["bogus", "check", undefined]) {
    const r = run(copyPackage(), mode);
    assert.equal(r.status, 2);
    assert.match(r.stderr, USAGE);
  }
});

function writtenPackage() {
  const dir = copyPackage();
  plantInstalledTypescript(dir, { integrity: computeManifest(dir).compiler.integrity });
  assert.equal(run(dir, "write").status, 0);
  return dir;
}

function editManifest(dir, edit) {
  const file = path.join(dir, MANIFEST);
  writeFileSync(file, JSON.stringify(edit(JSON.parse(readFileSync(file, "utf8")))));
}

test("verify exits 0 on a freshly written manifest", () => {
  const r = run(writtenPackage(), "verify");
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
});

test("verify exits 1 when the manifest file is missing", () => {
  const dir = writtenPackage();
  rmSync(path.join(dir, MANIFEST));
  const r = run(dir, "verify");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /build-manifest\.json is missing/);
});

test("verify exits 1 when the manifest is not valid JSON", () => {
  const dir = writtenPackage();
  writeFileSync(path.join(dir, MANIFEST), "{ not json");
  const r = run(dir, "verify");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
});

test("verify exits 1 and names the error code when the manifest cannot be read", () => {
  const dir = writtenPackage();
  rmSync(path.join(dir, MANIFEST));
  mkdirSync(path.join(dir, MANIFEST));
  const r = run(dir, "verify");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /build-manifest\.json cannot be read \(EISDIR\)/);
});

test("verify exits 1 when a top-level key is missing or the keys are reordered", () => {
  const missing = writtenPackage();
  editManifest(missing, ({ output_digest, ...rest }) => rest);
  assert.equal(run(missing, "verify").status, 1);
  assert.match(run(missing, "verify").stderr, /top-level keys/);
  const reordered = writtenPackage();
  editManifest(reordered, ({ schema, compiler, ...rest }) => ({ compiler, schema, ...rest }));
  assert.equal(run(reordered, "verify").status, 1);
  assert.match(run(reordered, "verify").stderr, /top-level keys/);
});

test("verify exits 1 when the compiler version or integrity differs from the lockfile", () => {
  for (const field of ["version", "integrity"]) {
    const dir = writtenPackage();
    editManifest(dir, (manifest) => ({ ...manifest, compiler: { ...manifest.compiler, [field]: "0.0.1" } }));
    const r = run(dir, "verify");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /compiler does not match the typescript entry of package-lock\.json/);
  }
});

test("the build manifest is not tracked by git and plugin/skills/faff/.gitignore lists it", () => {
  const tracked = spawnSync("git", ["ls-files", "--", "plugin/skills/faff/build-manifest.json"], { cwd: path.join(HERE, ".."), encoding: "utf8" });
  assert.equal(tracked.error, undefined);
  assert.equal(tracked.status, 0, tracked.stderr);
  assert.equal(tracked.stdout, "");
  const ignore = readFileSync(path.join(PKG, ".gitignore"), "utf8").split("\n");
  assert.ok(ignore.includes(MANIFEST));
});
