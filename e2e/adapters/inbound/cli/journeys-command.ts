// The `journeys` command: which journeys to run in; one line for each journey, or a JSON report, and an exit code out.

import path from "node:path";
import { parseArgs } from "node:util";
import type { FakePrograms } from "../../../application/ports/inbound/build-fixture.ts";
import { type JourneyReport, type JourneysReport, type RunJourneys, type RunJourneysRequest, describeNotRun, describeRunJourneysError } from "../../../application/ports/inbound/run-journeys.ts";
import type { Journey } from "../../../domain/journey/journey.ts";
import { STATUSES, type Status, type SuiteVerdict, staleMark } from "../../../domain/journey/verdict.ts";
import type { Document } from "../../../domain/json/document.ts";
import { PRINTED, jsonText } from "../../../domain/json/json-text.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { CommandOutput } from "./command.ts";

export const JOURNEYS_EXIT_CODES = { passed: 0, broken: 1, usage: 2, couldNotRun: 3 } as const;

export const JOURNEYS_USAGE =
  "usage: journeys [--only NAME]... [--list] [--json] [--plugin FOLDER] [--jobs N] [--keep]\n" +
  "Runs the scripted journeys: the real faff command line, step by step, against a seeded repository and the two fakes, with no model.\n" +
  "  --only    run this journey alone; repeat for several\n" +
  "  --list    print the journeys and run nothing\n" +
  "  --json    print the report as JSON\n" +
  "  --plugin  the plugin folder under test (default: this checkout's plugin/)\n" +
  "  --jobs    how many journeys run at once\n" +
  "  --keep    leave each journey's folder in place and name it in the report\n" +
  "Exit code: 0 every journey held, or broke only where a ticket says it will; 1 faff broke a journey, or a journey marked as waiting on a ticket now holds;\n" +
  "           2 wrong arguments; 3 nothing is known to be wrong and a journey could not be set up.\n";

/** What the command cannot learn from its arguments. */
export interface JourneysSettings {
  /** The plugin folder tested when no other is named. */
  readonly plugin: string;
  readonly programs: FakePrograms;
  readonly hostPath: string;
  readonly jobs: number;
}

const OPTIONS = {
  only: { type: "string", multiple: true },
  list: { type: "boolean", default: false },
  json: { type: "boolean", default: false },
  plugin: { type: "string" },
  jobs: { type: "string" },
  keep: { type: "boolean", default: false },
} as const;

interface JourneysArguments {
  readonly listOnly: boolean;
  readonly asJson: boolean;
  readonly request: RunJourneysRequest;
}

const parseArguments = (args: readonly string[], settings: JourneysSettings): Result<JourneysArguments, string> =>
  Result.attempt(() => parseArgs({ args: [...args], allowPositionals: false, options: OPTIONS }).values)
    .mapErr(messageOf)
    .andThen((values) => {
      const jobs = values.jobs ?? String(settings.jobs);
      if (!/^[1-9]\d*$/.test(jobs)) return Result.err(`--jobs takes a whole number of 1 or more, not "${jobs}"`);
      return Result.ok({
        listOnly: values.list,
        asJson: values.json,
        request: {
          only: values.only ?? [],
          plugin: path.resolve(values.plugin ?? settings.plugin),
          programs: settings.programs,
          hostPath: settings.hostPath,
          jobs: Number(jobs),
          keepFolders: values.keep,
        },
      });
    });

const exitCodeFor: Readonly<Record<SuiteVerdict, number>> = { passed: JOURNEYS_EXIT_CODES.passed, broken: JOURNEYS_EXIT_CODES.broken, "could-not-run": JOURNEYS_EXIT_CODES.couldNotRun };

const waitsOn = (journey: Journey): string => journey.waitsOn.match({ some: (fault) => ` (waits on ${fault.ticket})`, nothing: () => "" });

const listing = (journeys: readonly Journey[]): string => journeys.map((journey) => `${journey.name}${waitsOn(journey)}: ${journey.proves}\n`).join("");

const WIDTH = Math.max(...STATUSES.map((status) => status.length));

const detail = (report: JourneyReport): readonly string[] => {
  const { journey, outcome, status } = report;
  if (outcome.kind === "not-run") return [`    could not be run: ${describeNotRun(outcome.reason)}`];
  if (outcome.kind === "held") return journey.waitsOn.match({ some: (fault) => [`    ${staleMark(journey.name, fault)}`], nothing: () => [] });
  const known = journey.waitsOn.filter(() => status === "known-broken").match({ some: (fault) => [`    waits on ${fault.ticket}: ${fault.fault}`], nothing: () => [] });
  const elsewhere = journey.waitsOn
    .filter(() => status === "broken")
    .match({ some: (fault) => [`    this is not the fault ${fault.ticket} describes, which is expected at step "${fault.step}"`], nothing: () => [] });
  const failures = outcome.failures.flatMap((failure) => [`    at step "${failure.step}": ${failure.claim}`, `      seen: ${failure.seen}`]);
  return [...known, ...elsewhere, ...failures];
};

const kept = (report: JourneyReport, keep: boolean): readonly string[] => (keep && report.folder !== "" ? [`    folder: ${report.folder}`] : []);

const counts = (report: JourneysReport): string =>
  STATUSES.flatMap((status) => {
    const count = report.journeys.filter((each) => each.status === status).length;
    return count === 0 ? [] : [`${count} ${status}`];
  }).join(", ");

const summary = (report: JourneysReport, keep: boolean): string =>
  [
    ...report.journeys.flatMap((each) => [`${each.status.padEnd(WIDTH)}  ${each.journey.name} (${each.durationMs} ms)`, ...detail(each), ...kept(each, keep)]),
    `${report.journeys.length} journeys in ${(report.durationMs / 1000).toFixed(1)} s: ${counts(report)}`,
    `Verdict: ${report.verdict}`,
    "",
  ].join("\n");

const journeyDocument = (report: JourneyReport): Document => {
  const { journey, outcome } = report;
  return {
    name: journey.name,
    status: report.status,
    proves: journey.proves,
    forks: journey.forks,
    waits_on: journey.waitsOn.map((fault): Document => ({ ticket: fault.ticket, fault: fault.fault, step: fault.step })),
    duration_ms: report.durationMs,
    broke_at: outcome.kind === "broken" ? outcome.step : "",
    failures: outcome.kind === "broken" ? outcome.failures.map((failure): Document => ({ step: failure.step, claim: failure.claim, seen: failure.seen })) : [],
    not_run_because: outcome.kind === "not-run" ? describeNotRun(outcome.reason) : "",
    folder: report.folder,
  };
};

const countOf = (report: JourneysReport, status: Status): number => report.journeys.filter((each) => each.status === status).length;

const reportDocument = (report: JourneysReport): Document => ({
  verdict: report.verdict,
  duration_ms: report.durationMs,
  counts: Object.fromEntries(STATUSES.map((status) => [status, countOf(report, status)])),
  journeys: report.journeys.map(journeyDocument),
});

export class JourneysCommand {
  readonly #journeys: RunJourneys;
  readonly #settings: JourneysSettings;

  constructor(journeys: RunJourneys, settings: JourneysSettings) {
    this.#journeys = journeys;
    this.#settings = settings;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    if (args.includes("--help") || args.includes("-h")) return { exitCode: 0, stdout: JOURNEYS_USAGE, stderr: "" };
    const parsed = parseArguments(args, this.#settings);
    if (parsed.isErr()) return { exitCode: JOURNEYS_EXIT_CODES.usage, stdout: "", stderr: `${parsed.error}\n${JOURNEYS_USAGE}` };
    const { listOnly, asJson, request } = parsed.value;
    const usage = (reason: string): CommandOutput => ({ exitCode: JOURNEYS_EXIT_CODES.usage, stdout: "", stderr: `${reason}\n` });
    if (listOnly) {
      return this.#journeys.select(request.only).match({
        ok: (journeys): CommandOutput => ({ exitCode: 0, stdout: listing(journeys), stderr: "" }),
        err: (error) => usage(describeRunJourneysError(error)),
      });
    }
    const ran = await this.#journeys.execute(request);
    return ran.match({
      ok: (report): CommandOutput => ({
        exitCode: exitCodeFor[report.verdict],
        stdout: asJson ? `${jsonText(reportDocument(report), PRINTED)}\n` : summary(report, request.keepFolders),
        stderr: "",
      }),
      err: (error) => usage(describeRunJourneysError(error)),
    });
  }
}
