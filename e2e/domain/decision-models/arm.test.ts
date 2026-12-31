import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { type ArmIdentity, type ArmSourceHashes, adapterDigest, armDocument, checkSameArm, describeArmMismatch, parseArm, parseProvider } from "./arm.ts";
import { isModuleFile, relativeImports } from "./import-specifiers.ts";
import { HASHES, errorOf } from "./testing/samples.ts";

const ARM: ArmIdentity = { schema: 2, suite: "suite", provider: "external", model: "model-1", adapter: "adapter", adapterRevision: Maybe.nothing(), keyDigest: "key" };
const SOURCES: ArmSourceHashes = { harness: [{ name: "application/use-cases/run-arm.ts", sha256: "h1" }], command: [{ name: "/usr/bin/node", sha256: "c1" }, { name: "/adapters/chat.ts", sha256: "c2" }] };
const COMMAND = Maybe.some<readonly string[]>(["node", "/adapters/chat.ts"]);

test("the four providers are known by the names the command line takes", () => {
  assert.deepEqual(["jev", "opus", "openrouter-decisions", "external", "chat"].map((name) => parseProvider(name).isSome()), [true, true, true, true, false]);
});

test("the adapter digest changes when anything the arm runs changes", () => {
  const base = adapterDigest(COMMAND, Maybe.nothing(), SOURCES, HASHES);
  assert.equal(adapterDigest(COMMAND, Maybe.nothing(), SOURCES, HASHES), base);
  const changed: readonly (readonly [string, string])[] = [
    ["the command line", adapterDigest(Maybe.some(["node", "/adapters/chat.ts", "--endpoint", "x"]), Maybe.nothing(), SOURCES, HASHES)],
    ["the revision", adapterDigest(COMMAND, Maybe.some("r2"), SOURCES, HASHES)],
    ["a harness module", adapterDigest(COMMAND, Maybe.nothing(), { ...SOURCES, harness: [{ name: "application/use-cases/run-arm.ts", sha256: "h2" }] }, HASHES)],
    ["a module added to the harness", adapterDigest(COMMAND, Maybe.nothing(), { ...SOURCES, harness: [...SOURCES.harness, { name: "kernel/result.ts", sha256: "h3" }] }, HASHES)],
    ["the program found on PATH", adapterDigest(COMMAND, Maybe.nothing(), { ...SOURCES, command: [{ name: "/usr/bin/node", sha256: "c9" }, { name: "/adapters/chat.ts", sha256: "c2" }] }, HASHES)],
    ["a module the adapter imports", adapterDigest(COMMAND, Maybe.nothing(), { ...SOURCES, command: [...SOURCES.command, { name: "/adapters/providers.ts", sha256: "c3" }] }, HASHES)],
    ["no command at all", adapterDigest(Maybe.nothing(), Maybe.nothing(), { ...SOURCES, command: [] }, HASHES)],
  ];
  for (const [what, digest] of changed) assert.notEqual(digest, base, what);
  assert.equal(new Set(changed.map(([, digest]) => digest)).size, changed.length);
});

test("an arm is written with the Python field names and reads back the same", () => {
  const revised = { ...ARM, adapterRevision: Maybe.some("r2") };
  assert.deepEqual(Object.keys(armDocument(ARM)), ["schema", "suite", "provider", "model", "adapter", "adapter_revision", "key_digest"]);
  assert.deepEqual(parseArm(JSON.parse(JSON.stringify({ ...armDocument(revised), adapter_revision: "r2" }))), Maybe.some(revised));
  assert.deepEqual(parseArm({ schema: 2, suite: "suite", provider: "external", model: "model-1", adapter: "adapter", adapter_revision: null, key_digest: "key" }), Maybe.some(ARM));
  assert.ok(parseArm({ schema: 2, suite: "suite" }).isNothing());
  assert.ok(parseArm({ ...armDocument(ARM), adapter_revision: 3 }).isNothing());
});

test("a saved run of the same arm may be resumed", () => {
  assert.ok(checkSameArm(ARM, { ...ARM }).isOk());
});

test("a run started by the Python harness is refused by name, with the reason", () => {
  const mismatch = errorOf(checkSameArm({ ...ARM, schema: 1, adapter: "python-adapter-digest" }, ARM));
  assert.deepEqual(mismatch, { kind: "started-by-earlier-harness", schema: 1 });
  assert.match(describeArmMismatch(mismatch), /arm schema 1; this harness writes 2/);
  assert.match(describeArmMismatch(mismatch), /identity includes the source of the harness/);
  assert.match(describeArmMismatch(mismatch), /can still be compared/);
});

test("a run of another arm is refused with every field that differs", () => {
  assert.deepEqual(errorOf(checkSameArm({ ...ARM, model: "model-2", suite: "other" }, ARM)), { kind: "another-arm", differing: ["suite", "model"] });
  assert.deepEqual(errorOf(checkSameArm({ ...ARM, adapterRevision: Maybe.some("r2") }, ARM)), { kind: "another-arm", differing: ["adapter_revision"] });
  assert.deepEqual(errorOf(checkSameArm({ ...ARM, provider: "jev", keyDigest: "k2" }, ARM)), { kind: "another-arm", differing: ["provider", "key_digest"] });
  const sourceChanged = errorOf(checkSameArm({ ...ARM, adapter: "older" }, ARM));
  assert.deepEqual(sourceChanged, { kind: "another-arm", differing: ["adapter"] });
  assert.match(describeArmMismatch(sourceChanged), /what the arm runs has changed since it began/);
});

test("relative imports are read from a module's text in every form, once each, and packages are left out", () => {
  const source = [
    'import { a } from "./a.ts";',
    "import type { B } from '../b.ts';",
    'import "./side-effect.ts";',
    'export { c } from "./c.ts";',
    'const d = await import("./d.ts");',
    'const e = require("./e.cjs");',
    'import { readFileSync } from "node:fs";',
    'import express from "express";',
    'import { again } from "./a.ts";',
  ].join("\n");
  assert.deepEqual(relativeImports(source), ["./a.ts", "../b.ts", "./side-effect.ts", "./c.ts", "./d.ts", "./e.cjs"]);
  assert.deepEqual(relativeImports("no imports here"), []);
});

test("only JavaScript and TypeScript files are read for imports", () => {
  assert.deepEqual(["a.ts", "a.mts", "a.js", "a.mjs", "a.cjs", "a.tsx", "adapter.py", "node", "a.json"].map(isModuleFile), [true, true, true, true, true, true, false, false, false]);
});
