// Short ways to write a journey. Each gives plain data of journey.ts.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document, DocumentValue } from "../json/document.ts";
import type { Action, Capture, CountTest, Expectation, FieldTest, FileTest, Injection, Journey, KnownFault, LookStep, Program, RunStep, Step, TextTest, ValueTest, WorldStep } from "./journey.ts";

// --- tests -------------------------------------------------------------------------------------------

export const contains = (text: string): TextTest => ({ kind: "contains", text });
export const lacks = (text: string): TextTest => ({ kind: "lacks", text });
export const matches = (pattern: string): TextTest => ({ kind: "matches", pattern });

export const equals = (value: DocumentValue): ValueTest => ({ kind: "equals", value });
export const differsFrom = (value: DocumentValue): ValueTest => ({ kind: "differs", value });
export const ABSENT: ValueTest = { kind: "absent" };
export const PRESENT: ValueTest = { kind: "present" };
export const textThat = (test: TextTest): ValueTest => ({ kind: "text", test });

export const exactly = (count: number): CountTest => ({ kind: "exactly", count });
export const atLeast = (count: number): CountTest => ({ kind: "at-least", count });

/** The value at a dotted path: `owner.status`, or `outcomes.KIT-1`. A part that holds a dot is given with `fieldAt`. */
export const field = (path: string, test: ValueTest): FieldTest => ({ path: path === "" ? [] : path.split("."), test });
export const fieldAt = (path: readonly string[], test: ValueTest): FieldTest => ({ path, test });

export const itemsWhere = (where: readonly FieldTest[], count: CountTest): ValueTest => ({ kind: "items", where, count });

// --- expectations ------------------------------------------------------------------------------------

export const exits = (claim: string, ...oneOf: readonly number[]): Expectation => ({ claim, check: { kind: "exit-code", oneOf } });
export const stdout = (claim: string, test: TextTest): Expectation => ({ claim, check: { kind: "output", stream: "stdout", test } });
export const stderr = (claim: string, test: TextTest): Expectation => ({ claim, check: { kind: "output", stream: "stderr", test } });
export const prints = (claim: string, path: string, test: ValueTest): Expectation => ({ claim, check: { kind: "output-json", field: field(path, test) } });

const fileThat = (claim: string, path: string, test: FileTest): Expectation => ({ claim, check: { kind: "file", path, test } });

export const fileAbsent = (claim: string, path: string): Expectation => fileThat(claim, path, { kind: "absent" });
export const filePresent = (claim: string, path: string): Expectation => fileThat(claim, path, { kind: "present" });
export const fileText = (claim: string, path: string, test: TextTest): Expectation => fileThat(claim, path, { kind: "text", test });
export const fileJson = (claim: string, path: string, at: string, test: ValueTest): Expectation => fileThat(claim, path, { kind: "json", field: field(at, test) });
export const fileLines = (claim: string, path: string, where: readonly FieldTest[], count: CountTest): Expectation => fileThat(claim, path, { kind: "lines", where, count });

// --- steps -------------------------------------------------------------------------------------------

const run = (program: Program, name: string, args: readonly string[], expect: readonly Expectation[]): RunStep => ({
  kind: "run",
  name,
  program,
  args,
  env: {},
  stdin: Maybe.nothing(),
  cwd: "{repo}",
  injection: Maybe.nothing(),
  expect,
  capture: [],
});

export const faff = (name: string, args: readonly string[], expect: readonly Expectation[]): RunStep => run("faff", name, args, expect);
export const git = (name: string, args: readonly string[], expect: readonly Expectation[]): RunStep => run("git", name, args, expect);
export const gh = (name: string, args: readonly string[], expect: readonly Expectation[]): RunStep => run("gh", name, args, expect);
export const node = (name: string, args: readonly string[], expect: readonly Expectation[]): RunStep => run("node", name, args, expect);

export const withEnv = (step: RunStep, env: Readonly<Record<string, string>>): RunStep => ({ ...step, env: { ...step.env, ...env } });
export const withStdin = (step: RunStep, text: string): RunStep => ({ ...step, stdin: Maybe.some(text) });
export const inFolder = (step: RunStep, cwd: string): RunStep => ({ ...step, cwd });
export const withFault = (step: RunStep, injection: Injection): RunStep => ({ ...step, injection: Maybe.some(injection) });
export const capturing = (step: RunStep, ...capture: readonly Capture[]): RunStep => ({ ...step, capture: [...step.capture, ...capture] });

export const output = (name: string): Capture => ({ kind: "output", name });
export const printed = (name: string, path: string): Capture => ({ kind: "output-json", name, path: path.split(".") });

export const look = (name: string, expect: readonly Expectation[]): LookStep => ({ kind: "look", name, expect });

const world = (name: string, action: Action): WorldStep => ({ kind: "world", name, action });

export const writeFile = (name: string, path: string, text: string): WorldStep => world(name, { kind: "write-file", path, text });
export const removeFile = (name: string, path: string): WorldStep => world(name, { kind: "remove-file", path });
export const setJson = (name: string, path: string, at: string, value: DocumentValue): WorldStep => world(name, { kind: "set-json", path, field: at.split("."), value });
export const setModifiedTime = (name: string, path: string, at: string): WorldStep => world(name, { kind: "set-modified-time", path, at });
export const replaceWithFolder = (name: string, path: string): WorldStep => world(name, { kind: "replace-with-folder", path });
export const makeUnreadable = (name: string, path: string): WorldStep => world(name, { kind: "make-unreadable", path });
export const arrange = (name: string, program: Program, args: readonly string[]): WorldStep => world(name, { kind: "run", program, args, cwd: "{repo}", capture: Maybe.nothing() });
export const arrangeKeeping = (name: string, capture: string, program: Program, args: readonly string[]): WorldStep =>
  world(name, { kind: "run", program, args, cwd: "{repo}", capture: Maybe.some(capture) });
export const trackerCall = (name: string, tool: string, args: Document): WorldStep => world(name, { kind: "tracker-call", tool, arguments: args, capture: Maybe.nothing() });
export const trackerCallKeeping = (name: string, capture: string, tool: string, args: Document): WorldStep =>
  world(name, { kind: "tracker-call", tool, arguments: args, capture: Maybe.some(capture) });

// --- journeys ----------------------------------------------------------------------------------------

export interface JourneyParts {
  readonly name: string;
  readonly proves: string;
  readonly forks: readonly string[];
  readonly fixture: Journey["fixture"];
  readonly steps: readonly Step[];
}

/** A journey faff is expected to hold. */
export const journey = (parts: JourneyParts): Journey => ({ ...parts, waitsOn: Maybe.nothing() });

/** A journey that states the correct behaviour for a fault faff still has. */
export const waitingOn = (fault: KnownFault, parts: JourneyParts): Journey => ({ ...parts, waitsOn: Maybe.some(fault) });
