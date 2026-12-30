// Holds the code under e2e/ to ADR 0143: which layer may import which, and which language features
// are kept out of the core. It reads each source with the TypeScript compiler's parser, so a rule
// sees the syntax tree and not the spelling: either kind of quote, a type-only import, and the
// expressions inside a template all count.
//
// The parser comes from the compiler installed for the plugin (plugin/skills/faff/node_modules).
// When it cannot be loaded every test here fails and says so; none is skipped.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type TypeScript from "../plugin/skills/faff/node_modules/typescript/lib/typescript.d.ts";
import { Result } from "./kernel/result.ts";
import { messageOf } from "./kernel/thrown.ts";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const COMPILER = path.join(ROOT, "../plugin/skills/faff/node_modules/typescript");

const loaded = Result.attempt((): typeof TypeScript => createRequire(import.meta.url)(COMPILER));

const compiler = (): typeof TypeScript =>
  loaded.unwrapOr((thrown) =>
    assert.fail(`the architecture guard needs the TypeScript compiler at ${COMPILER} and could not load it (${messageOf(thrown)}). Install it with: (cd plugin/skills/faff && npm ci)`),
  );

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

interface Breach {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
}

const parse = (file: string, text: string): TypeScript.SourceFile => compiler().createSourceFile(file, text, compiler().ScriptTarget.ES2023, true, compiler().ScriptKind.TS);

const lineOf = (source: TypeScript.SourceFile, node: TypeScript.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

const everyNode = (node: TypeScript.Node, visit: (node: TypeScript.Node) => void): void => {
  visit(node);
  node.forEachChild((child) => everyNode(child, visit));
};

/** Tests, and helpers kept in a testing/ folder for tests alone, may reach across layers and use what the core may not. */
const isTestCode = (file: string): boolean => file.endsWith(".test.ts") || file.split("/").includes("testing");

// ---------------------------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------------------------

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

const layerOf = (file: string): Layer | undefined => LAYERS.find((layer) => file.startsWith(layer + "/"));

/** A file at the top of e2e/ is a composition root: the one place that may build adapters from both sides. */
const isRoot = (file: string): boolean => !file.includes("/");

interface Import {
  /** The module named, or undefined when the name is worked out at run time and so cannot be checked. */
  readonly specifier: string | undefined;
  readonly line: number;
}

const textOf = (node: TypeScript.Node | undefined): string | undefined => (node !== undefined && compiler().isStringLiteralLike(node) ? node.text : undefined);

/** Every way a file names another module: import, import type, export from, import x = require(), import(), require() and import("x") in a type. */
const importsOf = (source: TypeScript.SourceFile): readonly Import[] => {
  const ts = compiler();
  const found: Import[] = [];
  everyNode(source, (node) => {
    const add = (named: TypeScript.Node | undefined): void => void found.push({ specifier: textOf(named), line: lineOf(source, node) });
    if (ts.isImportDeclaration(node)) add(node.moduleSpecifier);
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) add(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression);
    else if (ts.isImportTypeNode(node)) add(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) add(node.arguments[0]);
  });
  return found;
};

const importBreaches = (file: string, text: string): readonly Breach[] => {
  const layer = layerOf(file);
  const root = isRoot(file);
  const isTest = isTestCode(file);
  const breaches: Breach[] = [];
  if (layer === undefined && !root) breaches.push({ file, line: 1, rule: "not in a layer" });
  for (const { specifier, line } of importsOf(parse(file, text))) {
    const breach = (rule: string): void => void breaches.push({ file, line, rule });
    if (specifier === undefined) {
      if (!isTest) breach("an import whose target is worked out at run time cannot be checked");
      continue;
    }
    if (!specifier.startsWith(".")) {
      const pureLayer = layer !== undefined && !layer.startsWith("adapters/");
      if (pureLayer && !isTest) breach(`imports ${specifier}; only adapters and composition roots reach outside the program`);
      continue;
    }
    const target = relative(path.resolve(ROOT, path.dirname(file), specifier));
    const targetLayer = layerOf(target);
    if (target.startsWith("../")) {
      if (!isTest) breach(`imports ${target}, which is outside e2e/`);
    } else if (target.startsWith(`${NOT_YET_REBUILT}/`)) breach(`imports ${target}; the translated reference is not part of the program`);
    else if (!isTest && isTestCode(target)) breach(`imports test support (${target})`);
    else if (root) {
      if (targetLayer === undefined && !isRoot(target)) breach(`imports ${target}, which is in no layer`);
    } else if (targetLayer === undefined) breach(`imports ${target}, which is in no layer`);
    else if (layer !== undefined && !isTest && !MAY_IMPORT[layer].includes(targetLayer)) breach(`${layer} may not import ${targetLayer} (${target})`);
  }
  return breaches;
};

// ---------------------------------------------------------------------------------------------
// What is kept out of the core
// ---------------------------------------------------------------------------------------------

const atTheBoundary = (file: string): boolean => file.startsWith("kernel/") || file.startsWith("adapters/");
const nowhere = (): boolean => false;

/** Each rule, and where the construct it names is allowed. Everywhere else is the core. */
const RULES = {
  throw: { what: "throw (only kernel/defect.ts raises, and only for a bug in this code)", allowedIn: (file: string) => file === "kernel/defect.ts" },
  null: { what: "null (use Maybe)", allowedIn: atTheBoundary },
  undefined: { what: "undefined (use Maybe)", allowedIn: atTheBoundary },
  any: { what: "any", allowedIn: nowhere },
  assertion: { what: "a type assertion", allowedIn: atTheBoundary },
  "non-null": { what: "a non-null assertion", allowedIn: atTheBoundary },
  suppression: { what: "a compiler suppression comment", allowedIn: nowhere },
  // The stand-ins: each is null or undefined by another name, or lets a new variant pass unhandled.
  "nullish-default": { what: "?? (an absent value is a Maybe; say what absence means with match or unwrapOr)", allowedIn: atTheBoundary },
  "or-default": { what: "|| with a literal on its right, which defaults an absent value (use Maybe)", allowedIn: atTheBoundary },
  optional: { what: "an optional property or parameter, or a parameter with a default (it is undefined by another name; use Maybe)", allowedIn: atTheBoundary },
  "pattern-default": { what: "a default in a destructuring pattern, which stands in for an absent value (use Maybe)", allowedIn: atTheBoundary },
  "open-default": { what: "a default branch without unreachable in a switch over a tagged union (a new variant would pass unhandled)", allowedIn: atTheBoundary },
} as const;

type Rule = keyof typeof RULES;

/** The property names this code tags its unions with. */
const TAGS: readonly string[] = ["kind", "tool", "type"];

const SUPPRESSION = /@ts-(?:ignore|expect-error|nocheck)/;

const constructsIn = (file: string, text: string): readonly { readonly rule: Rule; readonly line: number }[] => {
  const ts = compiler();
  const Kind = ts.SyntaxKind;
  const source = parse(file, text);
  const found: { rule: Rule; line: number }[] = [];
  const isLiteralValue = (node: TypeScript.Node): boolean =>
    ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) || ts.isBigIntLiteral(node) || ts.isTemplateExpression(node) || ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node) || ts.isParenthesizedExpression(node) && isLiteralValue(node.expression);
  /** A property that happens to be called "undefined" is a name, not the value. */
  const isMemberName = (node: TypeScript.Identifier): boolean =>
    (ts.isPropertyAccessExpression(node.parent) || ts.isPropertySignature(node.parent) || ts.isPropertyAssignment(node.parent) || ts.isPropertyDeclaration(node.parent)) && node.parent.name === node;
  const callsUnreachable = (node: TypeScript.Node): boolean => {
    let called = false;
    everyNode(node, (inner) => {
      if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === "unreachable") called = true;
    });
    return called;
  };
  everyNode(source, (node) => {
    const add = (rule: Rule): void => void found.push({ rule, line: lineOf(source, node) });
    if (ts.isThrowStatement(node)) add("throw");
    if (node.kind === Kind.NullKeyword) add("null");
    if (node.kind === Kind.UndefinedKeyword || ts.isVoidExpression(node)) add("undefined");
    if (ts.isIdentifier(node) && node.text === "undefined" && !isMemberName(node)) add("undefined");
    if (node.kind === Kind.AnyKeyword) add("any");
    if (ts.isAsExpression(node) && !ts.isConstTypeReference(node.type)) add("assertion");
    if (ts.isTypeAssertionExpression(node)) add("assertion");
    if (ts.isNonNullExpression(node)) add("non-null");
    if ((ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) && node.exclamationToken !== undefined) add("non-null");
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (operator === Kind.QuestionQuestionToken || operator === Kind.QuestionQuestionEqualsToken) add("nullish-default");
      if (operator === Kind.BarBarEqualsToken || (operator === Kind.BarBarToken && isLiteralValue(node.right))) add("or-default");
    }
    if ((ts.isPropertySignature(node) || ts.isPropertyDeclaration(node) || ts.isMethodSignature(node) || ts.isMethodDeclaration(node) || ts.isNamedTupleMember(node) || ts.isMappedTypeNode(node)) && node.questionToken !== undefined) add("optional");
    if (ts.isParameter(node) && (node.questionToken !== undefined || node.initializer !== undefined)) add("optional");
    if (ts.isOptionalTypeNode(node)) add("optional");
    if (ts.isBindingElement(node) && node.initializer !== undefined) add("pattern-default");
    if (ts.isSwitchStatement(node) && ts.isPropertyAccessExpression(node.expression) && TAGS.includes(node.expression.name.text)) {
      const open = node.caseBlock.clauses.find((clause) => ts.isDefaultClause(clause) && !callsUnreachable(clause));
      if (open !== undefined) found.push({ rule: "open-default", line: lineOf(source, open) });
    }
  });
  // Comments hang off tokens, so every token is visited for the comments before and after it.
  const seen = new Set<number>();
  const everyToken = (node: TypeScript.Node): void => {
    for (const range of [...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? [])]) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      if (SUPPRESSION.test(text.slice(range.pos, range.end))) found.push({ rule: "suppression", line: source.getLineAndCharacterOfPosition(range.pos).line + 1 });
    }
    node.getChildren(source).forEach(everyToken);
  };
  everyToken(source);
  return found;
};

const constructBreaches = (file: string, text: string): readonly Breach[] =>
  isTestCode(file)
    ? []
    : constructsIn(file, text)
        .filter(({ rule }) => !RULES[rule].allowedIn(file))
        .map(({ rule, line }) => ({ file, line, rule }));

// ---------------------------------------------------------------------------------------------
// Breaches that are known and not yet fixed
// ---------------------------------------------------------------------------------------------

/**
 * Temporary. Each entry is a file with breaches that were there when a rule was added, and how many
 * of each. A file may hold that many and no more, so nothing new gets in; fixing one means lowering
 * or removing its entry. The list is to be emptied, not grown.
 */
const KNOWN_BREACHES: Readonly<Record<string, Readonly<Partial<Record<Rule, number>>>>> = {
  "application/ports/inbound/verify-history.ts": { "open-default": 1 },
  "application/use-cases/analyse-installed-run.ts": { "pattern-default": 1 },
  "application/use-cases/installed-session.ts": { "pattern-default": 1 },
  "application/use-cases/verify-history.ts": { "nullish-default": 1 },
  "compose-decision-models.ts": { "nullish-default": 1 },
  "domain/decision-models/decision.ts": { "nullish-default": 1 },
  "domain/decision-models/history.ts": { "nullish-default": 1 },
  "domain/decision-models/prepare.ts": { "nullish-default": 1 },
  "domain/decision-models/providers/chat-completions.ts": { "nullish-default": 1 },
  "domain/decision-models/shuffle.ts": { "nullish-default": 4 },
  "domain/installed-run/stop-hook-proof.ts": { optional: 1 },
  "domain/session/analysis.ts": { optional: 1 },
  "domain/session/timeline.ts": { "nullish-default": 1, "pattern-default": 1 },
  "domain/workflow-suite/parse-catalogue.ts": { "open-default": 1 },
  "domain/workflow-suite/test-run.ts": { "nullish-default": 1 },
  "run.ts": { "pattern-default": 1 },
};

interface Verdict {
  readonly breaches: readonly string[];
  /** Entries of the list above that allow more than the file now holds. */
  readonly slack: readonly string[];
}

const judge = (found: readonly Breach[], known: Readonly<Record<string, Readonly<Partial<Record<string, number>>>>>): Verdict => {
  const counts = new Map<string, Breach[]>();
  for (const breach of found) counts.set(`${breach.file}\n${breach.rule}`, [...(counts.get(`${breach.file}\n${breach.rule}`) ?? []), breach]);
  const breaches = [...counts.values()].flatMap((group) => {
    const [first] = group;
    if (first === undefined) return [];
    const allowed = known[first.file]?.[first.rule] ?? 0;
    if (group.length <= allowed) return [];
    const what = Object.hasOwn(RULES, first.rule) ? RULES[first.rule as Rule].what : first.rule;
    return group.map((breach) => `${breach.file}:${breach.line}: ${what}${allowed > 0 ? ` (${group.length} found, ${allowed} known)` : ""}`);
  });
  const slack = Object.entries(known).flatMap(([file, rules]) =>
    Object.entries(rules).flatMap(([rule, allowed]) => {
      const now = counts.get(`${file}\n${rule}`)?.length ?? 0;
      return allowed !== undefined && now < allowed ? [`${file}: ${rule} is down to ${now}; lower its entry from ${allowed}`] : [];
    }),
  );
  return { breaches, slack };
};

// ---------------------------------------------------------------------------------------------
// The code under e2e/
// ---------------------------------------------------------------------------------------------

test("every source file sits in a layer or is a composition root, and each imports only what ADR 0143 allows", () => {
  assert.deepEqual(judge(FILES.flatMap(({ file, text }) => importBreaches(file, text)), {}).breaches, []);
});

test("the core holds no throw, null, undefined, any, assertion or suppression, and none of their stand-ins", (t) => {
  const verdict = judge(FILES.flatMap(({ file, text }) => constructBreaches(file, text)), KNOWN_BREACHES);
  for (const line of verdict.slack) t.diagnostic(line);
  assert.deepEqual(verdict.breaches, []);
});

// ---------------------------------------------------------------------------------------------
// The guard itself, against small sources that each hold one thing it must catch
// ---------------------------------------------------------------------------------------------

const rulesFound = (file: string, text: string): readonly string[] => [...importBreaches(file, text), ...constructBreaches(file, text)].map((breach) => breach.rule);

const OUTWARD = "domain may not import adapters/outbound (adapters/outbound/node/x.ts)";

const FORBIDDEN_IMPORTS: readonly (readonly [string, string, string, string])[] = [
  ["a double-quoted import", "domain/a.ts", 'import { x } from "../adapters/outbound/node/x.ts";', OUTWARD],
  ["a single-quoted import", "domain/a.ts", "import { x } from '../adapters/outbound/node/x.ts';", OUTWARD],
  ["a type-only import", "domain/a.ts", 'import type { X } from "../adapters/outbound/node/x.ts";', OUTWARD],
  ["an import for its effects", "domain/a.ts", "import '../adapters/outbound/node/x.ts';", OUTWARD],
  ["a re-export", "domain/a.ts", "export { x } from '../adapters/outbound/node/x.ts';", OUTWARD],
  ["a re-export of everything", "domain/a.ts", 'export * from "../adapters/outbound/node/x.ts";', OUTWARD],
  ["a dynamic import", "domain/a.ts", "export const load = () => import('../adapters/outbound/node/x.ts');", OUTWARD],
  ["a dynamic import with a template", "domain/a.ts", "export const load = () => import(`../adapters/outbound/node/x.ts`);", OUTWARD],
  ["a require call", "domain/a.ts", "const x = require('../adapters/outbound/node/x.ts');", OUTWARD],
  ["an import in a type", "domain/a.ts", "export type X = import('../adapters/outbound/node/x.ts').X;", OUTWARD],
  ["an import spread over lines", "domain/a.ts", "import {\n  x,\n} from\n  '../adapters/outbound/node/x.ts';", OUTWARD],
  ["a computed dynamic import", "domain/a.ts", "export const load = (name: string) => import(name);", "an import whose target is worked out at run time cannot be checked"],
  ["a package in the core", "application/use-cases/a.ts", "import { readFileSync } from 'node:fs';", "imports node:fs; only adapters and composition roots reach outside the program"],
  ["one side's adapter importing the other's", "adapters/inbound/cli/a.ts", "import { x } from '../../outbound/node/x.ts';", "adapters/inbound may not import adapters/outbound (adapters/outbound/node/x.ts)"],
  ["an outbound adapter importing a use case", "adapters/outbound/node/a.ts", "import { x } from '../../../application/use-cases/x.ts';", "adapters/outbound may not import application/use-cases (application/use-cases/x.ts)"],
  ["a layer importing a composition root", "adapters/inbound/cli/a.ts", "import { x } from '../../../run.ts';", "imports run.ts, which is in no layer"],
  ["a composition root importing test support", "compose-x.ts", "import { x } from './domain/forge/testing/forge-states.ts';", "imports test support (domain/forge/testing/forge-states.ts)"],
  ["a composition root importing the translated reference", "compose-x.ts", "import { x } from './ported/lib/x.ts';", "imports ported/lib/x.ts; the translated reference is not part of the program"],
  ["a composition root importing from outside e2e/", "compose-x.ts", "import { x } from '../plugin/x.ts';", "imports ../plugin/x.ts, which is outside e2e/"],
  ["a file in no layer", "helpers/a.ts", "export const x = 1;", "not in a layer"],
];

test("the guard catches every form of import that points the wrong way", () => {
  for (const [name, file, text, rule] of FORBIDDEN_IMPORTS) assert.deepEqual(rulesFound(file, text), [rule], name);
});

test("the guard lets a composition root import adapters from both sides, and a layer import inward", () => {
  const root = "import { a } from './adapters/inbound/cli/a.ts';\nimport { b } from './adapters/outbound/node/b.ts';\nimport { c } from './compose-c.ts';\nimport path from 'node:path';";
  assert.deepEqual(rulesFound("run.ts", root), []);
  assert.deepEqual(rulesFound("adapters/outbound/node/a.ts", "import { readFile } from 'node:fs/promises';\nimport type { P } from '../../../application/ports/outbound/p.ts';"), []);
  assert.deepEqual(rulesFound("domain/forge/a.test.ts", "import { x } from '../../adapters/outbound/memory/x.ts';\nimport assert from 'node:assert/strict';"), []);
});

const FORBIDDEN_CONSTRUCTS: readonly (readonly [string, string, Rule])[] = [
  ["a throw", "export const f = () => { throw new Error('x'); };", "throw"],
  ["null", "export const x = null;", "null"],
  ["null in a type", "export type X = string | null;", "null"],
  ["undefined", "export const f = (x: unknown) => x === undefined;", "undefined"],
  ["undefined in a type", "export type X = string | undefined;", "undefined"],
  ["void 0", "export const x = void 0;", "undefined"],
  ["any", "export const f = (x: any) => x;", "any"],
  ["any as a type argument", "export const x: Array<any> = [];", "any"],
  ["an assertion with as", "export const f = (x: unknown) => x as string;", "assertion"],
  ["an assertion with angle brackets", "export const f = (x: unknown) => <string>x;", "assertion"],
  ["a non-null assertion", "export const f = (x: readonly string[]) => x[0]!.length;", "non-null"],
  ["a non-null assertion at the end of a line", "export const f = (x: readonly string[]) =>\n  x[0]!\n;", "non-null"],
  ["a definite assignment", "export class X { name!: string; }", "non-null"],
  ["an assertion inside a template", "export const f = (x: unknown) => `${(x as string).length}`;", "assertion"],
  ["a non-null assertion inside a template", "export const f = (x: readonly string[]) => `first: ${x[0]!}`;", "non-null"],
  ["null inside a nested template", "export const f = (x: boolean) => `a ${x ? `b ${null}` : ''}`;", "null"],
  ["a suppression comment", "// @ts-ignore\nexport const x: number = 1;", "suppression"],
  ["a suppression in a block comment", "/* @ts-expect-error */\nexport const x: number = 1;", "suppression"],
  ["a suppression inside a function", "export const f = () => {\n  // @ts-ignore\n  return 1;\n};", "suppression"],
  ["?? to default an absent value", "export const f = (x: readonly string[]) => x[0] ?? '';", "nullish-default"],
  ["??=", "export const f = (x: { a: string }) => { x.a ??= ''; };", "nullish-default"],
  ["|| to default to an empty string", "export const f = (x: string) => x || '';", "or-default"],
  ["|| to default to a list", "export const f = (x: readonly string[]) => x || [];", "or-default"],
  ["||=", "export const f = (x: { a: string }) => { x.a ||= 'none'; };", "or-default"],
  ["an optional property", "export interface X { readonly name?: string; }", "optional"],
  ["an optional property of a class", "export class X { readonly name?: string; }", "optional"],
  ["an optional parameter", "export const f = (x?: string) => x;", "optional"],
  ["a parameter with a default", "export const f = (x = '') => x;", "optional"],
  ["an optional tuple member", "export type X = readonly [string, number?];", "optional"],
  ["an optional mapped property", "export type X<T> = { readonly [K in keyof T]?: T[K] };", "optional"],
  ["a default in a destructuring pattern", "export const f = (x: readonly string[]) => { const [first = ''] = x; return first; };", "pattern-default"],
  ["a default that answers for unhandled variants", "export const f = (x: { kind: 'a' } | { kind: 'b' }) => { switch (x.kind) { case 'a': return 1; default: return 2; } };", "open-default"],
];

test("the guard catches each construct kept out of the core, wherever it is written", () => {
  for (const [name, text, rule] of FORBIDDEN_CONSTRUCTS) {
    assert.deepEqual(rulesFound("domain/sample.ts", text), [rule], `${name} in the domain`);
    assert.deepEqual(rulesFound("application/use-cases/sample.ts", text), [rule], `${name} in a use case`);
    assert.deepEqual(rulesFound("compose-sample.ts", text), [rule], `${name} in a composition root`);
    assert.deepEqual(rulesFound("domain/sample.test.ts", text), [], `${name} in a test`);
    assert.deepEqual(rulesFound("domain/testing/sample.ts", text), [], `${name} in test support`);
  }
});

test("the boundary may use null, undefined, assertions and defaults, and nothing may use any, a suppression or a throw", () => {
  const allowedAtTheBoundary: readonly Rule[] = ["null", "undefined", "assertion", "non-null", "nullish-default", "or-default", "optional", "pattern-default", "open-default"];
  for (const [name, text, rule] of FORBIDDEN_CONSTRUCTS) {
    const expected = allowedAtTheBoundary.includes(rule) ? [] : [rule];
    assert.deepEqual(rulesFound("adapters/outbound/node/sample.ts", text), expected, `${name} in an adapter`);
    assert.deepEqual(rulesFound("kernel/sample.ts", text), expected, `${name} in the kernel`);
  }
  assert.deepEqual(rulesFound("kernel/defect.ts", "export const f = () => { throw new Error('x'); };"), []);
});

test("the guard leaves alone what only looks forbidden", () => {
  const innocent: readonly string[] = [
    "export const x = ['a'] as const;",
    "export const f = (a: string, b: string, ok: boolean) => a !== b || !ok;",
    "export const f = (a: boolean, b: boolean) => (a || b) && !(a && b);",
    "export const x = 'null, undefined, any, x as Foo, x!, a ?? b, throw and // @ts-ignore are words here';",
    "export const x = `null and ${'undefined'} and @ts-ignore`;",
    "// null, undefined and throw in a comment\nexport const x = 1;",
    "export const f = (x: { kind: 'a' } | { kind: 'b' }) => { switch (x.kind) { case 'a': return 1; case 'b': return 2; default: return unreachable(x, 'f'); } };",
    "export const f = (word: string) => { switch (word) { case 'a': return 1; default: return 2; } };",
    "export const f = (x: { undefined: number }) => x.undefined;",
  ];
  for (const text of innocent) assert.deepEqual(rulesFound("domain/sample.ts", text), [], text);
});

test("a known breach is allowed up to its count and no further, and an entry with room to spare is reported", () => {
  const twice = constructBreaches("domain/sample.ts", "export const f = (x: readonly string[]) => (x[0] ?? '') + (x[1] ?? '');");
  assert.deepEqual(judge(twice, { "domain/sample.ts": { "nullish-default": 2 } }), { breaches: [], slack: [] });
  assert.equal(judge(twice, { "domain/sample.ts": { "nullish-default": 1 } }).breaches.length, 2);
  assert.equal(judge(twice, { "domain/other.ts": { "nullish-default": 2 } }).breaches.length, 2);
  assert.deepEqual(judge(twice, { "domain/sample.ts": { "nullish-default": 3 } }).slack, ["domain/sample.ts: nullish-default is down to 2; lower its entry from 3"]);
});
