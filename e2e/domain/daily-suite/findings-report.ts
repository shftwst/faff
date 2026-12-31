// The findings report as it is kept: latest.md and latest.json, a copy named for the ISO week, and
// state.json, which remembers the day each finding was first seen. A finding that was not in the
// previous report is new, and a new finding is what the operator is told about.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import type { JsonObject } from "../json/shapes.ts";
import { sortedTexts } from "./loose.ts";
import type { Classified, Finding } from "./findings.ts";
import { dateOf, secondOf } from "./run-stamp.ts";

/** Findings shown in full. The rest are listed by title. */
export const SHOWN_IN_FULL = 5;

export interface FindingsReport {
  readonly classified: Classified;
  /** The day each finding was first seen, by id. */
  readonly firstSeen: ReadonlyMap<string, string>;
  /** The ids that were not in the previous report, sorted. */
  readonly fresh: readonly string[];
  readonly generatedAt: number;
  readonly days: number;
  readonly trialCount: number;
  readonly runCount: number;
  /** Rows of the record store that could not be read and were left out. */
  readonly unreadableRows: number;
}

/** The first-seen days of a state.json read back. */
export const parseFindingState = (state: JsonObject): ReadonlyMap<string, string> =>
  new Map(Object.entries(state).flatMap(([id, day]) => (typeof day === "string" ? [[id, day] as const] : [])));

export interface ReportCounts {
  readonly days: number;
  readonly trialCount: number;
  readonly runCount: number;
  readonly unreadableRows: number;
}

export const findingsReport = (classified: Classified, previous: ReadonlyMap<string, string>, now: number, counts: ReportCounts): FindingsReport => {
  const live = [...new Set(classified.findings.map((item) => item.id))];
  return {
    classified,
    firstSeen: new Map(live.map((id) => [id, Maybe.fromNullable(previous.get(id)).unwrapOr(dateOf(now))] as const)),
    fresh: sortedTexts(live.filter((id) => !previous.has(id))),
    generatedAt: now,
    ...counts,
  };
};

const firstSeenOf = (report: FindingsReport, item: Finding): string => Maybe.fromNullable(report.firstSeen.get(item.id)).unwrapOr(dateOf(report.generatedAt));

export const findingStateDocument = (report: FindingsReport): Document => Object.fromEntries(report.firstSeen);

export const findingsDocument = (report: FindingsReport): Document => ({
  findings: report.classified.findings.map((item) => ({ id: item.id, class: item.class, scenario: item.scenario, title: item.title, evidence: item.evidence, proposal: item.proposal, first_seen: firstSeenOf(report, item) })),
  gains: report.classified.gains,
  noise_floor: report.classified.noiseFloor,
  not_enough_trials: report.classified.notEnoughTrials,
  failure_reasons: report.classified.failureReasons,
  generated: secondOf(report.generatedAt),
  days: report.days,
  new: report.fresh,
  counts: { trials: report.trialCount, runs: report.runCount, unreadable_rows: report.unreadableRows },
});

const section = (heading: string, rows: readonly string[]): readonly string[] => (rows.length === 0 ? [] : [`## ${heading}`, "", ...rows.map((row) => `- ${row}`), ""]);

export const findingsMarkdown = (report: FindingsReport): string => {
  const { classified } = report;
  const shown = classified.findings.slice(0, SHOWN_IN_FULL);
  const rest = classified.findings.slice(SHOWN_IN_FULL);
  return [
    `# faff e2e findings, ${dateOf(report.generatedAt)}`,
    "",
    `Window: last ${report.days} days of runs against main. ${report.trialCount} trials, ${report.runCount} runs.`,
    "",
    ...(report.unreadableRows > 0 ? [`${report.unreadableRows} row(s) of the record store could not be read and were left out.`, ""] : []),
    ...(shown.length === 0 ? ["No finding met its threshold.", ""] : []),
    ...shown.flatMap((item) => [
      `## ${item.class}: ${item.title}${report.fresh.includes(item.id) ? " (new)" : ""}`,
      "",
      ...item.evidence.filter((line) => line !== "").map((line) => `- ${line}`),
      `- First seen ${firstSeenOf(report, item)}. Default next step: ${item.proposal}`,
      "",
    ]),
    ...section("Also seen", rest.map((item) => `${item.class}: ${item.title}`)),
    ...section("Confirmed gains", classified.gains),
    ...section("Noise floor (same prose in both arms)", classified.noiseFloor),
    ...section("Why trials failed, by the scorer", classified.failureReasons),
    ...section("Not enough trials yet", classified.notEnoughTrials),
  ].join("\n");
};
