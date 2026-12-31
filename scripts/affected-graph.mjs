// Reverse edges for this repository's contributor tests. Parse the source as
// data so conditional imports count and building a preview never runs a test.
import { readFileSync, realpathSync } from "node:fs";
import { posix, resolve } from "node:path";
import { syntaxCache } from "./affected-cache.mjs";
import { resolveTypescript } from "./check-no-boundary-cast.mjs";
import { addFileInputs, bin, command, lib, runtimeImports } from "./affected-inputs.mjs";

const cli = bin + "faff";
const coverage = lib + "lint-cli-coverage.js";

function read(file) {
  if (realpathSync.native(file) !== resolve(file)) throw new Error("Unsafe input " + file);
  return readFileSync(file, "utf8");
}

function walk(node, visit) {
  visit(node);
  node.forEachChild(child => walk(child, visit));
}

function registry(ts, source, name) {
  let entries;
  walk(source, node => {
    if (ts.isVariableDeclaration(node) && node.name.text === name) entries = node.initializer?.properties;
  });
  if (!entries?.length || entries.some(p => !ts.isPropertyAssignment(p) || !p.name.text)) {
    throw new Error("Unrecognised " + name + " in " + source.fileName);
  }
  return entries;
}

// The CLI loads one handler at a time. Connecting every invocation to the
// entire entry point would select every CLI test on every library edit.
function handlers(ts, source, localPath) {
  const bindings = new Map();
  walk(source, node => {
    if (!ts.isVariableDeclaration(node) || !ts.isObjectBindingPattern(node.name)) return;
    walk(node.initializer, value => {
      if (!ts.isStringLiteralLike(value) || !value.text.startsWith("./lib/")) return;
      for (const item of node.name.elements) bindings.set(item.name.text, localPath(cli, value.text));
    });
  });
  const commands = new Map();
  for (const entry of registry(ts, source, "COMMANDS")) {
    const targets = new Map();
    walk(entry.initializer, value => {
      if (ts.isIdentifier(value) && bindings.has(value.text)) targets.set(value.text, bindings.get(value.text));
      if (ts.isStringLiteralLike(value) && value.text.startsWith("./lib/")) targets.set("*", localPath(cli, value.text));
    });
    if (!targets.size) throw new Error("Unknown handler for " + entry.name.text);
    commands.set(entry.name.text, targets);
  }
  return commands;
}

// Narrow a lazy require only when its enclosing function is declared once,
// exported by name and never referenced elsewhere in the module.
function isolatedHandlers(ts, source, names) {
  const result = new Set();
  if (!names) return result;
  const uses = new Map();
  walk(source, node => {
    if (!ts.isIdentifier(node) || !names.has(node.text)) return;
    if (!uses.has(node.text)) uses.set(node.text, []);
    uses.get(node.text).push(node.parent);
  });
  for (const [name, refs] of uses) {
    const exported = refs.find(node => ts.isShorthandPropertyAssignment(node));
    const assignment = exported?.parent.parent;
    if (refs.length === 2 && refs.some(node => ts.isFunctionDeclaration(node) && node.parent === source) &&
        assignment && ts.isBinaryExpression(assignment) && assignment.left.getText(source) === "module.exports") {
      result.add(name);
    }
  }
  return result;
}

function namedImports(ts, node) {
  const parent = node.parent;
  if (!ts.isVariableDeclaration(parent) || !ts.isObjectBindingPattern(parent.name)) return;
  const fields = parent.name.elements;
  if (fields.every(field => !field.dotDotDotToken && (field.propertyName ?? field.name).text)) {
    return fields.map(field => (field.propertyName ?? field.name).text);
  }
}

// An early return guarded by the first CLI argument can name a narrower
// target for quick feedback. Always retain every caller in normal feedback.
function subcommand(ts, node, scope, { commands, edge }) {
  if (!scope.includes("#")) return scope;
  const guard = ts.findAncestor(node, ts.isIfStatement);
  const fn = guard?.parent?.parent;
  if (!fn || !ts.isFunctionDeclaration(fn) || !scope.endsWith("#" + fn.name?.text) ||
      guard.elseStatement || !ts.isReturnStatement(guard.thenStatement)) return scope;
  const { left, operatorToken, right } = guard.expression;
  if (operatorToken?.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken ||
      !ts.isElementAccessExpression(left) || left.argumentExpression.text !== "0" ||
      left.expression.text !== fn.parameters[0]?.name.text || !ts.isStringLiteralLike(right)) return scope;
  const target = scope + " " + right.text;
  edge(target, "all calls to " + scope);
  edge("all calls to " + scope, scope);
  for (const [name, handlers] of commands) {
    if (handlers.get(fn.name.text) === scope.split("#")[0]) edge(target, command(name) + " " + right.text);
  }
  return target;
}

function readModule(ts, node, file, scope, context) {
  const { localPath, files, link, edge } = context;
  const load = ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword || /^require(?:Cjs)?$/.test(node.expression.text));
  const specifier = load ? node.arguments[0] : node.moduleSpecifier;
  if (!specifier) return;
  if (ts.isStringLiteralLike(specifier)) {
    if (specifier.text.startsWith(".")) link(localPath(file, specifier.text), subcommand(ts, node, scope, context), namedImports(ts, node));
    return;
  }
  const last = specifier.arguments?.at(-1);
  if (last && ts.isStringLiteralLike(last) && files.has(lib + last.text)) {
    link(lib + last.text, scope);
  } else if (file.startsWith("test/")) {
    edge("library scans", file);
  } else if (runtimeImports.has(file)) {
    for (const target of runtimeImports.get(file)) link(target, file);
  } else {
    throw new Error("Unresolved computed import in " + file);
  }
}

function readCall(ts, node, file, scope, { commands, edge, localPath, link }) {
  if (file === lib + "harness.js" && ts.isPropertyAssignment(node) &&
      node.name.text === "module" && ts.isStringLiteralLike(node.initializer)) {
    link(localPath(file, "./" + node.initializer.text), file);
  }
  if (!ts.isArrayLiteralExpression(node)) return;
  if (file === lib + "hooks-ensure.js" && node.parent.name?.text?.endsWith("_HOOKS")) {
    for (const value of node.elements) if (commands.has(value.text)) edge(command(value.text), file);
  }
  const [first, second] = node.elements;
  const entry = first?.text === "ENTRYPOINT" || first?.arguments?.at(-1)?.text === "faff/bin/faff";
  const call = node.parent.expression;
  const name = entry ? second : first;
  if (name && ts.isStringLiteralLike(name) && commands.has(name.text) &&
      (entry || (call?.name ?? call)?.text === "faff")) edge(command(name.text), scope);
}

// File URLs, join() components, CLI arguments and shell snippets. Extra
// matches here are safe, for example when a fixture mentions a command.
function readLiteral(ts, node, file, { files, commands, link, edge }) {
  if (!ts.isStringLiteralLike(node) && !ts.isTemplateLiteralToken(node)) return;
  const value = node.text;
  if (/\.(md|[mc]?js)$/.test(value) && !value.endsWith(".test.mjs")) {
    for (const path of [value, posix.join(posix.dirname(file), value), lib + value,
      "plugin/skills/" + value.replace(/^\.\.\//, ""), "plugin/skills/faff/references/" + value]) {
      if (files.has(path) && path !== file) link(path, file);
    }
  }
  if (!file.startsWith("test/")) return;
  if (commands.has(value)) {
    edge(command(value), file);
    const args = node.parent.elements ?? node.parent.arguments;
    const next = args?.[args.indexOf(node) + 1];
    if (next && ts.isStringLiteralLike(next) && /^[a-z][a-z0-9-]*$/.test(next.text)) edge(command(value) + " " + next.text, file);
  }
  for (const [, name] of value.matchAll(/\bfaff ([\w-]+)/g)) {
    if (commands.has(name)) edge(command(name), file);
  }
  if (value === "cli.md") edge("docs/guide/cli.md", file);
  if (value === "SKILL.md" || value === "/SKILL.md") {
    const skill = node.parent.arguments?.at(-2)?.text;
    const path = "plugin/skills/" + skill + "/SKILL.md";
    edge(files.has(path) ? path : "skill prompts", file);
  }
  if (value === "references") edge("skill references", file);
}

export function dependencyGraph(files, {
  sourceText = read, ts = resolveTypescript(), addInputs = addFileInputs, cachePath, testsOnly = false,
} = {}) {
  const graph = new Map();
  function edge(input, consumer) {
    if (!graph.has(input)) graph.set(input, new Set());
    graph.get(input).add(consumer);
  }
  const reader = "test/lint-cli-coverage.test.mjs";
  if (testsOnly && (!ts || !files.has(coverage))) {
    // Without the compiler include the coverage reader for every test edit.
    if (files.has(reader)) {
      for (const file of files) if (file.endsWith(".test.mjs")) edge(file, reader);
    }
    return graph;
  }
  if (!ts) throw new Error("Install the contributor tools with npm ci --ignore-scripts --prefix plugin/skills/faff");
  function parse(file, text = sourceText(file)) {
    const kind = file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
    if (source.parseDiagnostics.length) throw new Error("Cannot parse " + file);
    return source;
  }
  function localPath(file, specifier) {
    const path = posix.join(posix.dirname(file), specifier);
    const target = [path, path + ".js", path + ".json", path + "/index.js"].find(p => files.has(p));
    if (!target) throw new Error("Unresolved import " + specifier + " in " + file);
    return target;
  }

  const entrypoint = parse(cli);
  const commands = handlers(ts, entrypoint, localPath);
  const exports = new Map();
  for (const [name, targets] of commands) {
    for (const [handler, file] of targets) {
      if (!exports.has(file)) exports.set(file, new Set());
      exports.get(file).add(handler);
      edge(file, command(name));
      edge(file + "#" + handler, command(name));
    }
  }
  for (const entry of registry(ts, parse(coverage), "TEST_FILE_COVERAGE")) {
    const name = entry.name.text;
    const tests = ts.isArrayLiteralExpression(entry.initializer) ? entry.initializer.elements : [entry.initializer];
    for (const node of tests) {
      if (!commands.has(name) || !ts.isStringLiteralLike(node) || !files.has(node.text)) {
        throw new Error("Invalid coverage declaration for " + name);
      }
      edge(command(name), node.text);
      if (files.has(reader)) edge(node.text, reader);
    }
  }

  function analyse(file, text) {
    const edges = [];
    const record = (from, to) => edges.push([from, to]);
    const library = file.startsWith(lib);
    function link(input, consumer, names) {
      record(input, consumer);
      for (const handler of exports.get(input) ?? []) {
        if (!names || names.includes(handler)) record(input + "#" + handler, consumer);
      }
    }

    const context = { files, commands, edge: record, link, localPath };
    const source = parse(file, text);
    const isolated = isolatedHandlers(ts, source, exports.get(file));
    for (const statement of source.statements) {
      const scope = ts.isFunctionDeclaration(statement) && isolated.has(statement.name?.text)
        ? file + "#" + statement.name.text : file;
      walk(statement, node => {
        if (ts.isCallExpression(node) || node.moduleSpecifier) readModule(ts, node, file, scope, context);
        if (ts.isArrayLiteralExpression(node) || ts.isPropertyAssignment(node)) readCall(ts, node, file, scope, context);
        if (!library) readLiteral(ts, node, file, context);
      });
    }
    return edges;
  }

  const cache = syntaxCache(cachePath, files, ts.version, entrypoint.text);
  for (const file of files) {
    const library = file.startsWith(lib);
    const support = /^(test|plugin\/skills|eval)\/.*\.mjs$|^plugin\/hooks\/.*\.cjs$/.test(file);
    if (!support && !(library && /\.[jt]s$/.test(file))) continue;
    const text = sourceText(file);
    const edges = cache ? cache.get(file, text, analyse) : analyse(file, text);
    for (const [from, to] of edges) edge(from, to);
    if (library) {
      if (file.endsWith(".ts")) {
        const emit = file.slice(0, -3) + ".js";
        if (!files.has(emit)) throw new Error("Missing committed emit " + emit);
        edge(file, emit);
        edge(file, "TypeScript sources");
      }
      edge(file, "library scans");
    }
  }
  addInputs(files, edge);
  cache?.save();
  return graph;
}
