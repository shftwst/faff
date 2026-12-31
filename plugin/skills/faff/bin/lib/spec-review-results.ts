// === region:factory — record an already-returned batch of spec-review lens results ===
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { parseArgs, usageError } = require("./argv");
const { withFileLock } = require("./fs-lock");
const { SPEC_REVIEW_LENSES } = require("./review-vocab");
const { captureNoLensServed, capturePin, captureReadFailure } = require("./spec-review-pin");

const usage = "usage: faff spec-review record-results --dir DIR --round N [--lenses CSV] [--receipts-only] [--strategy NAME] (--results FILE --backends-json FILE | --no-results [--no-results-cause preparation-failed|fan-out-failed|fan-out-empty])";
const argumentSpec = {
  positionals: { min: 0, max: 0 },
  flags: {
    "--dir": { arity: 1 }, "--round": { arity: 1 }, "--lenses": { arity: 1 },
    "--results": { arity: 1 }, "--backends-json": { arity: 1 }, "--no-results": { arity: 0 },
    "--receipts-only": { arity: 0 }, "--strategy": { arity: 1 },
    "--no-results-cause": { arity: 1, enum: ["preparation-failed", "fan-out-failed", "fan-out-empty"] },
  },
};

type LensResult = { lens: string; exit: number; stdout: string; stderr: string; truncated: boolean; ttftMs?: number | null };
type ReadingNote = {
  kind: "read" | "unread" | "re-ask" | "default";
  lens: string;
  title: string;
  field: string;
  as_written: string;
  value?: string;
  reason?: string;
  reply?: string;
  why?: string;
};
export type ReAskField = "severity" | "remediation" | "claim";
export type UnreadValue = {
  lens: string;
  section: number;
  title: string;
  field: ReAskField;
  as_written: string;
  heading: string;
  excerpt: string;
};
// The outcome of one unread value: a value read from the re-ask reply (`via: "re-ask"`), or the
// documented default with the reason it applies (`via: "default"`, `why`).
export type Resolution = {
  lens: string;
  section: number;
  field: ReAskField;
  via: "re-ask" | "default";
  value?: string;
  reply?: string;
  why?: string;
};
// One re-ask that was sent: what was asked, what came back and how it ended.
export type ReAskAttempt = { lens: string; k: number; request: string; reply: string; status: string };
export type ReAsks = { resolutions: Resolution[]; attempts: ReAskAttempt[] };

type Tools = {
  classifyRefutation: (stdout: string, lens: string, truncated: boolean, resolutions?: Resolution[]) => { entry: unknown; readings: ReadingNote[]; diagnostic?: string };
  formatReadingNote: (note: ReadingNote) => string;
  servingAttribution: (stdout: string) => { model: string; index: number } | null;
  aggregate: (entries: unknown[], enabled: number) => unknown;
  renderBlock: (verdict: unknown) => string;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLensResult(value: unknown): value is LensResult {
  return record(value) && typeof value.lens === "string" && typeof value.exit === "number" &&
    Number.isInteger(value.exit) && value.exit >= 0 &&
    typeof value.stdout === "string" && typeof value.stderr === "string" && typeof value.truncated === "boolean";
}

export function cacheAdvisory(strategy: string, timings: { ttftMs?: number | null }[]): string | null {
  if (strategy !== "prime-then-parallel") return null;
  const times = timings.map(row => row.ttftMs);
  if (times.length < 2 || !times.every((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0) || !times[0]) {
    return "prefill-cache: not-computed";
  }
  const ratio = Math.max(...times.slice(1)) / times[0];
  return ratio >= 1 / 5
    ? `prime-then-parallel showed no prefill-cache benefit on this backend (post-prime/prime TTFT ratio ≥ 1/5); consider adversarial.spec_review.dispatch_strategy: parallel (ratio ${ratio})`
    : null;
}

function readBatch(file: string, lenses: string[]): LensResult[] {
  const rows: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows) || rows.length !== lenses.length ||
      !rows.every((row, index) => isLensResult(row) && row.lens === lenses[index])) {
    throw new Error("expected exactly one ordered result per enabled lens");
  }
  return rows;
}

function unavailable(lens: string, kind = "config-fault") {
  return { lens, outcome: "unavailable", kind, objections: [] };
}

function writeUnique(base: string, text: string, label: string): void {
  for (let attempt = 0; attempt <= 1000; attempt++) {
    const path = (attempt === 0 ? base : `${base}.retry-${attempt}`) + ".md";
    try {
      writeFileSync(path, text, { flag: "wx", mode: 0o600 });
      return;
    } catch (error) {
      if (!record(error) || error.code !== "EEXIST") throw error;
    }
  }
  throw new Error("too many transcript retries for " + label);
}

function writeTranscript(dir: string, round: number, lens: LensResult, diagnostic: string | undefined, notes: string[]): void {
  const diagnostics = [...(diagnostic ? [diagnostic] : []), ...notes];
  const full = lens.stdout + (lens.exit !== 0 ? `\n\n## Transport outcome\nexit: ${lens.exit}\n` : "") + (lens.stderr ? "\n\n## Transport stderr\n" + lens.stderr : "") +
    (diagnostics.length > 0 ? "\n\n## Parser diagnostics\n" + diagnostics.join("\n") + "\n" : "");
  writeUnique(join(dir, `round-${round}-${lens.lens}`), full, lens.lens);
}

function writeReAsk(dir: string, round: number, attempt: ReAskAttempt): void {
  const text = `## Re-ask request\n\n${attempt.request}\n\n## Re-ask reply\n\n${attempt.reply}\n\n## Re-ask outcome\n\n${attempt.status}\n`;
  writeUnique(join(dir, `round-${round}-${attempt.lens}.reask-${attempt.k}`), text, `${attempt.lens} re-ask ${attempt.k}`);
}

function captureServed(dir: string, round: number, rows: LensResult[], file: string, tools: Tools): void {
  const chain: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(chain) || !chain.length) throw new Error("prepared chain must contain at least one backend");
  let winner = Infinity;
  for (const row of rows) {
    const attribution = tools.servingAttribution(row.stdout);
    const backend: unknown = attribution === null ? undefined : chain[attribution.index];
    if (!attribution || !record(backend) ||
        typeof backend.provider !== "string" || typeof backend.model !== "string" || typeof backend.host !== "string" ||
        attribution.model !== `${backend.provider}/${backend.model}`) {
      throw new Error(row.lens + " serving attribution does not match the prepared chain");
    }
    winner = Math.min(winner, attribution.index);
  }
  const capture = capturePin(dir, chain, winner, round);
  if (capture.error) throw new Error(capture.detail);
}

export function validLensSet(lenses: string[]): boolean {
  return lenses.length > 0 && new Set(lenses).size === lenses.length && lenses.every(lens => SPEC_REVIEW_LENSES.includes(lens));
}

export type ReviewOutput = (text: string, served: number, notes: string[]) => void;

export function cmdRecordResults(argv: string[], tools: Tools, retainVotes?: (entries: unknown[]) => void, enabledLenses?: string[], consume?: ReviewOutput, reasks?: ReAsks): number {
  const { values, errors } = parseArgs(argv, argumentSpec);
  if (errors.length) return usageError(errors, usage);
  const dir: string | undefined = values["--dir"];
  const round = Number(values["--round"]);
  const resultsFile: string | undefined = values["--results"];
  const chainFile: string | undefined = values["--backends-json"];
  const noResults = Boolean(values["--no-results"]);
  const receiptsOnly = Boolean(values["--receipts-only"]);
  const noResultsCause: string | undefined = values["--no-results-cause"];
  if (!dir || !/^\d+$/.test(values["--round"] ?? "") || !Number.isSafeInteger(round) || round < 1 ||
      (noResults ? (resultsFile || chainFile) : (!resultsFile || !chainFile || noResultsCause !== undefined))) {
    return usageError([{ code: "missing-value", detail: "a round, directory and exactly one batch source are required" }], usage);
  }
  const lenses: string[] = enabledLenses ?? (values["--lenses"] === undefined
    ? SPEC_REVIEW_LENSES
    : values["--lenses"].split(",").map((lens: string) => lens.trim()).filter(Boolean));
  if (!validLensSet(lenses)) {
    return usageError([{ code: "bad-value", detail: "--lenses must list distinct enabled lenses" }], usage);
  }

  // Only dispatch owns the full upstream selection. A standalone subset may be a retry.
  if (!enabledLenses && lenses.length !== SPEC_REVIEW_LENSES.length && !receiptsOnly) {
    return usageError([{ code: "bad-value", detail: "partial lens sets require --receipts-only" }], usage);
  }

  try {
    const results = resultsFile ? readBatch(resultsFile, lenses) : [];
    const noReadings: ReadingNote[] = [];
    const refutations = results.map(row => row.exit === 0
      ? tools.classifyRefutation(row.stdout, row.lens, row.truncated, (reasks?.resolutions ?? []).filter(item => item.lens === row.lens))
      : { entry: unavailable(row.lens, [5, 8, 12].includes(row.exit) ? "infra-configured" : "config-fault"), readings: noReadings });
    const laneNotes = refutations.map(item => item.readings.map(note => tools.formatReadingNote(note)));
    const noResultsKind = noResultsCause === "fan-out-failed" || noResultsCause === "fan-out-empty"
      ? "infra-configured" : "config-fault";
    const entries = noResults ? lenses.map(lens => unavailable(lens, noResultsKind)) : refutations.map(item => item.entry);
    const verdict = receiptsOnly ? undefined : tools.aggregate(entries, lenses.length);
    const output = receiptsOnly ? JSON.stringify(entries) + "\n" : tools.renderBlock(verdict);
    const served = results.filter(row => row.exit === 0);

    mkdirSync(dir, { recursive: true });
    for (const [index, row] of results.entries()) {
      const parsed = refutations[index];
      writeTranscript(dir, round, row, parsed && "diagnostic" in parsed ? parsed.diagnostic : undefined, laneNotes[index] ?? []);
    }
    for (const attempt of reasks?.attempts ?? []) writeReAsk(dir, round, attempt);
    withFileLock(join(dir, "spec-review-capture.lock"), () => {
      if (served.length === 0) {
        captureNoLensServed(dir, round);
      } else if (chainFile) {
        try {
          captureServed(dir, round, served, chainFile, tools);
        } catch (error) {
          captureReadFailure(dir, round, error instanceof Error ? error.message : String(error));
          throw error;
        }
      }
    });
    if (retainVotes && record(verdict) && verdict.verdict === "unavailable") retainVotes(entries);
    if (values["--strategy"] !== undefined) {
      const message = cacheAdvisory(values["--strategy"], results);
      if (message) process.stderr.write(message + "\n");
      process.stderr.write("spec-review: served " + served.length + "/" + lenses.length + " lenses\n");
    }
    const notes = laneNotes.flat();
    if (consume) consume(output, served.length, notes);
    else {
      for (const note of notes) process.stderr.write(note + "\n");
      process.stdout.write(output);
    }
    return 0;
  } catch (error) {
    process.stderr.write("faff spec-review record-results: " + (error instanceof Error ? error.message : String(error)) + "\n");
    return 2;
  }
}
