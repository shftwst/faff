// Writes a document as JSON text, in each layout the harnesses keep. The exact bytes matter: the
// decision-model study takes a packet's identity from the SHA-256 of its canonical text, and the
// fakes answer an agent in the form Python's json.dumps gave. A Maybe is written as its value or as
// null. Numbers are written as JavaScript writes them, so a whole-valued number is `1`, never `1.0`.

import { Nothing, Some } from "../../kernel/maybe.ts";
import { type Document, type DocumentValue, isList } from "./document.ts";

export interface JsonStyle {
  /** compact: `{"a":1}`. spaced: `{"a": 1, "b": 2}`. indented: one member a line, two spaces a level. */
  readonly layout: "compact" | "spaced" | "indented";
  readonly sortKeys: boolean;
  /** Whether every character outside printable ASCII is written as a \u escape. */
  readonly asciiOnly: boolean;
}

/** The text a digest is taken of. */
export const CANONICAL: JsonStyle = { layout: "compact", sortKeys: true, asciiOnly: false };
/** A field that holds JSON as text, such as the state a model is sent, and one line of a file of lines. */
export const COMPACT: JsonStyle = { layout: "compact", sortKeys: false, asciiOnly: false };
/** A file a harness keeps: a state file, a run's record, a report, the study's packets, key and run record. */
export const FILE: JsonStyle = { layout: "indented", sortKeys: false, asciiOnly: false };
/** A request body, a message between the harness and an adapter program, and what a fake answers: Python's json.dumps with its defaults. */
export const WIRE: JsonStyle = { layout: "spaced", sortKeys: false, asciiOnly: true };
/** The question as a model reads it. */
export const READABLE: JsonStyle = { layout: "spaced", sortKeys: false, asciiOnly: false };
/** What a command prints. */
export const PRINTED: JsonStyle = { layout: "indented", sortKeys: false, asciiOnly: true };

const NOT_PRINTABLE_ASCII = /[\u007f-\uffff]/g;

const textOf = (value: string, style: JsonStyle): string => {
  const quoted = JSON.stringify(value);
  return style.asciiOnly ? quoted.replace(NOT_PRINTABLE_ASCII, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`) : quoted;
};

// Keys compare by UTF-16 code unit. Python compared by code point; the two agree unless a key holds a character above U+FFFF.
const byCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const INDENT = "  ";

const write = (value: DocumentValue, style: JsonStyle, depth: number): string => {
  if (value instanceof Some) return write(value.value, style, depth);
  if (value instanceof Nothing) return "null";
  if (typeof value === "string") return textOf(value, style);
  if (typeof value === "boolean") return value ? "true" : "false";
  // A number that is not finite cannot be written as JSON; every number here was checked finite when it was read.
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  const indented = style.layout === "indented";
  const open = indented ? `\n${INDENT.repeat(depth + 1)}` : "";
  const close = indented ? `\n${INDENT.repeat(depth)}` : "";
  const between = (style.layout === "spaced" ? ", " : ",") + open;
  const colon = style.layout === "compact" ? ":" : ": ";
  if (isList(value)) {
    if (value.length === 0) return "[]";
    return `[${open}${value.map((item) => write(item, style, depth + 1)).join(between)}${close}]`;
  }
  const members = Object.entries(value);
  if (members.length === 0) return "{}";
  const ordered = style.sortKeys ? members.toSorted(([left], [right]) => byCodeUnit(left, right)) : members;
  return `{${open}${ordered.map(([key, member]) => textOf(key, style) + colon + write(member, style, depth + 1)).join(between)}${close}}`;
};

export const jsonText = (value: DocumentValue, style: JsonStyle): string => write(value, style, 0);

/** The whole text of a JSON file a harness keeps or prints for a person: indented, and ended with a newline. */
export const jsonFile = (value: DocumentValue): string => `${jsonText(value, FILE)}\n`;

/** One line of a file that holds a document on each line. */
export const jsonLine = (value: DocumentValue): string => `${jsonText(value, COMPACT)}\n`;

/** A document whose members are the given pairs, in their order. */
export const orderedDocument = (members: readonly (readonly [string, DocumentValue])[]): Document => Object.fromEntries(members);
