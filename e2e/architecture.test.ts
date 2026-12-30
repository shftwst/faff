// Holds the code under e2e/ to ADR 0143: which layer may import which, and which language features
// are kept out of the core. It reads the sources as text, so it needs no compiler.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// The file-for-file translation of the Python harnesses is a working reference, removed as each part is rebuilt.
const NOT_YET_REBUILT = "ported";

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === NOT_YET_REBUILT || entry.name === "node_modules" ? [] : sourceFiles(full);
    return entry.isFile() && entry.name.endsWith(".ts") ? [full] : [];
  });

const relative = (file: string): string => path.relative(ROOT, file).split(path.sep).join("/");

const FILES = sourceFiles(ROOT).map((file) => ({ file: relative(file), text: readFileSync(file, "utf8") }));

/** The code with comments and the contents of string and template literals blanked, so words inside them do not count. */
const codeOnly = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/`(?:\\.|[^`\\])*`/g, "``")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''");

const LAYERS = ["kernel", "domain", "application/ports/inbound", "application/ports/outbound", "application/use-cases", "adapters/inbound", "adapters/outbound"] as const;
type Layer = (typeof LAYERS)[number];

const MAY_IMPORT: Readonly<Record<Layer, readonly Layer[]>> = {
  kernel: ["kernel"],
  domain: ["kernel", "domain"],
  "application/ports/inbound": ["kernel", "domain", "application/ports/inbound"],
  "application/ports/outbound": ["kernel", "domain", "application/ports/outbound"],
  "application/use-cases": ["kernel", "domain", "application/ports/inbound", "application/ports/outbound", "application/use-cases"],
  "adapters/inbound": ["kernel", "domain", "application/ports/inbound", "application/ports/outbound", "application/use-cases", "adapters/inbound"],
  "adapters/outbound": ["kernel", "domain", "application/ports/outbound", "adapters/outbound"],
};

/** Tests, and helpers kept in a testing/ folder for tests alone, may reach across layers and use what the core may not. */
const isTestCode = (file: string): boolean => file.endsWith(".test.ts") || file.split("/").includes("testing");

const layerOf = (file: string): Layer | undefined => LAYERS.find((layer) => file.startsWith(layer + "/"));

const importsOf = (text: string): readonly string[] =>
  [...text.matchAll(/\bfrom\s+"([^"]+)"|\bimport\s+"([^"]+)"|\bimport\(\s*"([^"]+)"\s*\)/g)].flatMap((m) => {
    const specifier = m[1] ?? m[2] ?? m[3];
    return specifier === undefined ? [] : [specifier];
  });

test("every source file sits in a layer, and each layer imports only the layers ADR 0143 allows", () => {
  const breaches: string[] = [];
  for (const { file, text } of FILES) {
    const layer = layerOf(file);
    const isRootFile = !file.includes("/");
    if (layer === undefined) {
      // The composition root and this test are the only files outside a layer.
      if (!isRootFile) breaches.push(`${file}: not in a layer`);
      continue;
    }
    const isTest = isTestCode(file);
    for (const specifier of importsOf(text)) {
      if (!specifier.startsWith(".")) {
        const pureLayer = layer === "kernel" || layer === "domain" || layer.startsWith("application/");
        if (pureLayer && !isTest) breaches.push(`${file}: imports ${specifier}; only adapters reach outside the program`);
        continue;
      }
      const target = relative(path.resolve(ROOT, path.dirname(file), specifier));
      const targetLayer = layerOf(target);
      if (!isTest && isTestCode(target)) breaches.push(`${file}: imports test support (${target})`);
      if (targetLayer === undefined) breaches.push(`${file}: imports ${target}, which is in no layer`);
      else if (!isTest && !MAY_IMPORT[layer].includes(targetLayer)) breaches.push(`${file}: ${layer} may not import ${targetLayer} (${target})`);
    }
  }
  assert.deepEqual(breaches, []);
});

const KEPT_OUT: readonly { readonly what: string; readonly pattern: RegExp; readonly allowedIn: (file: string) => boolean }[] = [
  { what: "throw (only kernel/defect.ts raises, and only for a bug in this code)", pattern: /\bthrow\b/, allowedIn: (f) => f === "kernel/defect.ts" },
  { what: "null (use Maybe)", pattern: /\bnull\b/, allowedIn: (f) => f.startsWith("kernel/") || f.startsWith("adapters/") },
  { what: "undefined (use Maybe)", pattern: /\bundefined\b/, allowedIn: (f) => f.startsWith("kernel/") || f.startsWith("adapters/") },
  { what: "any", pattern: /(?::|<|,|\bas)\s*any\b/, allowedIn: () => false },
  { what: "a type assertion with `as`", pattern: /\bas\s+(?!const\b)[A-Za-z_{[(]/, allowedIn: (f) => f.startsWith("kernel/") || f.startsWith("adapters/") },
  { what: "a non-null assertion", pattern: /[\w)\]]!(?:\.|\[|\)|,|;|\s*$)/m, allowedIn: (f) => f.startsWith("kernel/") || f.startsWith("adapters/") },
  { what: "a compiler suppression comment", pattern: /@ts-(?:ignore|expect-error|nocheck)/, allowedIn: () => false },
];

test("the core holds no throw, null, undefined, any, type assertion or non-null assertion", () => {
  const breaches: string[] = [];
  for (const { file, text } of FILES) {
    if (isTestCode(file)) continue;
    const code = codeOnly(text);
    for (const rule of KEPT_OUT) {
      const subject = rule.what.startsWith("a compiler suppression") ? text : code;
      if (!rule.allowedIn(file) && rule.pattern.test(subject)) breaches.push(`${file}: ${rule.what}`);
    }
  }
  assert.deepEqual(breaches, []);
});

test("the scan would catch a breach: each pattern matches a sample of what it forbids", () => {
  const samples: Readonly<Record<string, string>> = {
    "throw (only kernel/defect.ts raises, and only for a bug in this code)": "throw new Error()",
    "null (use Maybe)": "return null;",
    "undefined (use Maybe)": "x === undefined",
    any: "const x: any = 1",
    "a type assertion with `as`": "value as Foo",
    "a non-null assertion": "items[0]!.name",
    "a compiler suppression comment": "// @ts-ignore",
  };
  for (const rule of KEPT_OUT) assert.match(samples[rule.what] ?? "", rule.pattern, rule.what);
  assert.doesNotMatch("items as const", KEPT_OUT[4]?.pattern ?? /x/);
  assert.doesNotMatch("if (a !== b) return !ok;", KEPT_OUT[5]?.pattern ?? /x/);
});
