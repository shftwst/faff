// A scripted journey as data: a seeded world, the steps taken in it, and what must hold after each
// step. A journey starts no model. A step is either one program run against the world (faff, git or
// the fake forge) or a write to the world that stands for something outside faff: a tracker comment,
// a file that goes missing, a heartbeat that ages.
//
// A text of a journey may name a place with a placeholder in braces, filled in when the journey
// runs: {folder} (the journey's own folder), {repo}, {runs} (the repository's .faff/runs), {origin},
// {home}, {plugin} (the plugin under test), and any name a step captured.

import type { Maybe } from "../../kernel/maybe.ts";
import type { Document, DocumentValue } from "../json/document.ts";

/** What a text must be. `matches` takes the source of a regular expression. */
export type TextTest =
  | { readonly kind: "contains"; readonly text: string }
  | { readonly kind: "lacks"; readonly text: string }
  | { readonly kind: "matches"; readonly pattern: string };

export type CountTest = { readonly kind: "exactly"; readonly count: number } | { readonly kind: "at-least"; readonly count: number };

/** What the value at a place in a JSON document must be. A JSON null counts as absent. */
export type ValueTest =
  | { readonly kind: "equals"; readonly value: DocumentValue }
  /** Absent, or present with another value. */
  | { readonly kind: "differs"; readonly value: DocumentValue }
  | { readonly kind: "absent" }
  | { readonly kind: "present" }
  | { readonly kind: "text"; readonly test: TextTest }
  /** The value is a list, and this many of its items pass every one of `where`. */
  | { readonly kind: "items"; readonly where: readonly FieldTest[]; readonly count: CountTest };

/** A test of the value found by following `path` from where the test is applied. Each part is a field name or a list index. */
export interface FieldTest {
  readonly path: readonly string[];
  readonly test: ValueTest;
}

export type FileTest =
  | { readonly kind: "absent" }
  | { readonly kind: "present" }
  | { readonly kind: "text"; readonly test: TextTest }
  | { readonly kind: "json"; readonly field: FieldTest }
  /** The file holds one JSON document a line, and this many of them pass every one of `where`. */
  | { readonly kind: "lines"; readonly where: readonly FieldTest[]; readonly count: CountTest };

export type Check =
  | { readonly kind: "exit-code"; readonly oneOf: readonly number[] }
  | { readonly kind: "output"; readonly stream: "stdout" | "stderr"; readonly test: TextTest }
  /** Standard output is one JSON document. */
  | { readonly kind: "output-json"; readonly field: FieldTest }
  | { readonly kind: "file"; readonly path: string; readonly test: FileTest };

/** `claim` says, as a sentence about faff, what the check holds it to. */
export interface Expectation {
  readonly claim: string;
  readonly check: Check;
}

/** A fault put into one step. The step is judged only if the fault was reached. */
export type Injection =
  /**
   * Stops the program dead, with SIGKILL, around one of its writes: the write numbered `occurrence`
   * (1 is the first) to a file whose path ends with `pathEndsWith`. `before` stops it with the
   * write not made, `after` with the write made and nothing after it.
   */
  | { readonly kind: "stop-at-write"; readonly pathEndsWith: string; readonly occurrence: number; readonly when: "before" | "after" }
  /** The forge refuses every `gh` call whose arguments start with these words, with this message and exit code 1. Other calls reach the fake forge. */
  | { readonly kind: "forge-refuses"; readonly commandStartsWith: readonly string[]; readonly message: string };

export type Program = "faff" | "git" | "gh" | "node";

/** A value kept from a step for later steps to name as {name}. */
export type Capture =
  /** Standard output with the space around it removed. */
  | { readonly kind: "output"; readonly name: string }
  /** A text or a number in the JSON document on standard output. */
  | { readonly kind: "output-json"; readonly name: string; readonly path: readonly string[] };

export interface RunStep {
  readonly kind: "run";
  readonly name: string;
  readonly program: Program;
  readonly args: readonly string[];
  /** Added to the journey's environment for this step. A value of "" sets the variable to the empty text. */
  readonly env: Readonly<Record<string, string>>;
  readonly stdin: Maybe<string>;
  readonly cwd: string;
  readonly injection: Maybe<Injection>;
  readonly expect: readonly Expectation[];
  readonly capture: readonly Capture[];
}

/** A write to the world. One that cannot be made means the journey could not be set up; it says nothing about faff. */
export type Action =
  | { readonly kind: "write-file"; readonly path: string; readonly text: string }
  | { readonly kind: "remove-file"; readonly path: string }
  /** Sets one field of a JSON file, leaving the rest as it was. */
  | { readonly kind: "set-json"; readonly path: string; readonly field: readonly string[]; readonly value: DocumentValue }
  /** `at` is an ISO 8601 instant. */
  | { readonly kind: "set-modified-time"; readonly path: string; readonly at: string }
  /** Puts an empty folder where the file was, so that reading it as a file fails for any user. */
  | { readonly kind: "replace-with-folder"; readonly path: string }
  /** Takes every permission off the file. Refused where that does not stop a read, as for root. */
  | { readonly kind: "make-unreadable"; readonly path: string }
  /** Runs a program that must exit 0, such as a git command that arranges the repository. */
  | { readonly kind: "run"; readonly program: Program; readonly args: readonly string[]; readonly cwd: string; readonly capture: Maybe<string> }
  /** One call to the fake tracker, as an agent would make it. `capture` names the id of the record the call made. */
  | { readonly kind: "tracker-call"; readonly tool: string; readonly arguments: Document; readonly capture: Maybe<string> };

export interface WorldStep {
  readonly kind: "world";
  readonly name: string;
  readonly action: Action;
}

/** Looks at files without running anything. Only `file` checks can be met: no program ran, so there is no exit code and no output. */
export interface LookStep {
  readonly kind: "look";
  readonly name: string;
  readonly expect: readonly Expectation[];
}

export type Step = RunStep | WorldStep | LookStep;

/**
 * `empty-repository`: a git repository with one empty commit and no remote. `timer-kit`: the fixture
 * an installed run starts from, with its origin, the fake tracker's tickets and the fake forge.
 */
export type Fixture = "empty-repository" | "timer-kit";

/**
 * A fault faff still has. The journey states the correct behaviour, so it breaks at `step` until
 * `ticket` is fixed. It is reported as known-broken while it breaks there, and the suite fails once
 * it holds, so the mark is taken off.
 */
export interface KnownFault {
  readonly ticket: string;
  readonly fault: string;
  readonly step: string;
}

export interface Journey {
  /** Lower-case words joined by hyphens. */
  readonly name: string;
  readonly proves: string;
  /** The decision points of the catalogue this journey exercises, by id. */
  readonly forks: readonly string[];
  readonly fixture: Fixture;
  readonly steps: readonly Step[];
  readonly waitsOn: Maybe<KnownFault>;
}
