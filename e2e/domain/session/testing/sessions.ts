// Test support: a harness's tool names, and short ways to build the entries and responses the rules read.

import { Maybe } from "../../../kernel/maybe.ts";
import type { Document } from "../../wire/document.ts";
import type { RecordedResponse } from "../responses.ts";
import type { AssistantResponse, ToolCall } from "../session-entry.ts";
import { type TimelineCall, type TimelineRules, markersOf } from "../timeline.ts";
import type { ToolVocabulary } from "../tool-vocabulary.ts";

export const TOOLS: ToolVocabulary = {
  shell: ["Shell"],
  dispatch: ["Dispatch"],
  fileRead: ["ReadFile"],
  taskBookkeeping: ["TaskNote"],
  trackerReads: ["tracker.get_issue"],
};

export const RULES: TimelineRules = { team: "KIT", tools: TOOLS };

export const toolCall = (id: string, name: string, input: Document = {}): ToolCall => ({ id: Maybe.some(id), name: Maybe.some(name), input });

export const assistantResponse = (id: string, more: Partial<AssistantResponse> = {}): AssistantResponse => ({
  kind: "response",
  responseId: Maybe.some(id),
  parent: Maybe.nothing(),
  model: Maybe.nothing(),
  calls: [],
  usage: new Map(),
  ...more,
});

/** A call as a timeline row holds it. A shell call's markers are worked out from `command`. */
export const timelineCall = (id: string, name: string, command = "", more: Partial<TimelineCall> = {}): TimelineCall => ({
  id: Maybe.some(id),
  name: Maybe.some(name),
  issues: [],
  categories: [],
  ...markersOf(RULES, Maybe.some(name), command),
  ...more,
});

const EPOCH_SECONDS = Date.UTC(2026, 0, 1) / 1000;

/** A response seen `second` seconds into 1 January 2026, by the orchestrator unless `parent` names a dispatch. */
export const recorded = (second: number, parent: string | undefined, calls: readonly TimelineCall[] = [], usage: Readonly<Record<string, number>> = {}): RecordedResponse => ({
  at: EPOCH_SECONDS + second,
  response: `response-${second}`,
  parent: Maybe.fromNullable(parent),
  model: Maybe.nothing(),
  calls,
  usage: new Map(Object.entries(usage)),
});

export const instantAt = (second: number): number => EPOCH_SECONDS + second;
