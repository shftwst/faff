// The response timeline: one row for each response the model gave, with when it was seen, which
// tools it called and what it cost. A row keeps ticket keys and known kinds of command, and never
// the text of a prompt, a command or a tool's output.

import { Maybe } from "../../kernel/maybe.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { Document } from "../json/document.ts";
import { searchableText } from "../json/document-value.ts";
import type { AssistantResponse, ToolCall } from "./session-entry.ts";
import { type ToolVocabulary, isNamed } from "./tool-vocabulary.ts";

/** A shell command ran `faff graft verify-build`. `issue` is the ticket it named, when it named one. */
export interface VerifiedBuild {
  readonly issue: Maybe<string>;
}

export interface Markers {
  readonly verifyBuild: Maybe<VerifiedBuild>;
  /** A shell command ran `faff run checkpoint --phase wave`, which closes a wave. */
  readonly waveCheckpoint: boolean;
}

export interface TimelineCall extends Markers {
  readonly id: Maybe<string>;
  readonly name: Maybe<string>;
  /** The ticket keys the call mentions, sorted. */
  readonly issues: readonly string[];
  readonly categories: readonly string[];
}

export interface TimelineRow {
  readonly at: Timestamp;
  readonly response: string;
  readonly parent: Maybe<string>;
  readonly model: Maybe<string>;
  readonly calls: readonly TimelineCall[];
  readonly usage: ReadonlyMap<string, number>;
}

export interface TimelineRules {
  /** The tracker team whose ticket keys are kept, such as KIT. */
  readonly team: string;
  readonly tools: ToolVocabulary;
}

/** Words in a shell command that say what kind of faff bookkeeping it does. */
export const COMMAND_CATEGORIES = ["heartbeat", "sentry", "checkpoint", "run-ledger", "evidence", "decision-capture", "git ", "gh pr", "npm test"] as const;

// A direct call of the faff command line. A mention in a log line or a quoted string does not count.
const FAFF_CALL = String.raw`(?:^|[;&|(]\s*|\n\s*)(?:timeout\s+\d+[smh]?\s+)?(?:"?\$(?:faff|F|FAFF)"?|faff)\s+`;
const VERIFY_BUILD = new RegExp(FAFF_CALL + String.raw`graft\s+verify-build\s+(--[^;&|\n]+)`);
const WAVE_CHECKPOINT = new RegExp(FAFF_CALL + String.raw`run\s+checkpoint\s+[^;&|\n]*?--phase\s+wave\b`);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
const ticketKeys = (team: string): RegExp => new RegExp(String.raw`\b${escaped(team)}-\d+\b`, "g");
const verifiedIssue = (team: string): RegExp => new RegExp(String.raw`--issue\s+["']?(${escaped(team)}-\d+)\b`);

export const NO_MARKERS: Markers = { verifyBuild: Maybe.nothing(), waveCheckpoint: false };

export const markersOf = (rules: TimelineRules, name: Maybe<string>, command: string): Markers => {
  if (!name.map((tool) => isNamed(rules.tools.shell, tool)).unwrapOr(false)) return NO_MARKERS;
  const verify = Maybe.fromNullable(VERIFY_BUILD.exec(command)).map((match) => ({
    issue: Maybe.fromNullable(match[1])
      .andThen((flags) => Maybe.fromNullable(verifiedIssue(rules.team).exec(flags)))
      .andThen(([, issue]) => Maybe.fromNullable(issue)),
  }));
  return { verifyBuild: verify, waveCheckpoint: WAVE_CHECKPOINT.test(command) };
};

const inputText = (call: ToolCall, name: string): string => searchableText(Maybe.fromNullable(call.input[name]));

const timelineCall = (rules: TimelineRules, call: ToolCall): TimelineCall => {
  const command = inputText(call, "command");
  const mentioned = [...`${inputText(call, "description")} ${inputText(call, "id")} ${command}`.matchAll(ticketKeys(rules.team))].map((match) => match[0]);
  return {
    id: call.id,
    name: call.name,
    issues: [...new Set(mentioned)].toSorted(),
    categories: COMMAND_CATEGORIES.filter((category) => command.includes(category)),
    ...markersOf(rules, call.name, command),
  };
};

/** Nothing for a response the harness gave no id: rows are joined by that id later. */
export const timelineRow = (rules: TimelineRules, response: AssistantResponse, at: Timestamp): Maybe<TimelineRow> =>
  response.responseId.map((id) => ({
    at,
    response: id,
    parent: response.parent,
    model: response.model,
    calls: response.calls.map((call) => timelineCall(rules, call)),
    usage: response.usage,
  }));

const callDocument = (call: TimelineCall): Document => ({
  id: call.id,
  name: call.name,
  issues: call.issues,
  categories: call.categories,
  ...call.verifyBuild.match({ some: (verified): Document => ({ verify_build: true, verify_issue: verified.issue }), nothing: (): Document => ({}) }),
  ...(call.waveCheckpoint ? { wave_checkpoint: true } : {}),
});

/** The row as responses.jsonl holds it. The field names are the ones stored runs already use. */
export const rowDocument = (row: TimelineRow): Document => ({
  at: row.at,
  response: row.response,
  parent: row.parent,
  model: row.model,
  tools: row.calls.map(callDocument),
  usage: Object.fromEntries(row.usage),
});
