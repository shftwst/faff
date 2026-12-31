// A week's roll-up as it is kept: <week>.md for a person and <week>.json for a program. Neither
// holds the time it was written, so a week whose rows have not changed is written the same again.

import type { Document } from "../json/document.ts";
import { type Compared, LEDGER_SHOWN, type Move, TREND_ALPHA, TREND_MIN, TREND_WEEKS, type WeekRollup } from "./rollup.ts";
import { signed } from "./summary.ts";

/** Rows of the noise table shown in the markdown. The JSON holds them all. */
export const NOISE_ROWS_SHOWN = 20;

const percent = (good: number, of: number): string => (of === 0 ? "none" : `${Math.round((100 * good) / of)}%`);

const shareText = (good: number, of: number): string => `${good}/${of} (${percent(good, of)})`;

const MOVES: Readonly<Record<Move, string>> = {
  down: "down",
  up: "up",
  steady: "no move the counts can bear",
  "too-few": `too few to say (${TREND_MIN} needed on each side)`,
};

const verdict = (row: Compared): string => row.chance.match({ some: (chance) => `${MOVES[row.move]} (chance ${chance.toFixed(3)})`, nothing: () => MOVES[row.move] });

const table = (header: readonly string[], rows: readonly (readonly (string | number)[])[]): readonly string[] => [
  `| ${header.join(" | ")} |`,
  `|${header.map(() => "---").join("|")}|`,
  ...rows.map((row) => `| ${row.map((cell) => String(cell).replaceAll("|", "/")).join(" | ")} |`),
  "",
];

const short = (commit: string): string => commit.slice(0, 9);

export const RULE = `A move is stated only when this week and the ${TREND_WEEKS} weeks before each hold at least ${TREND_MIN} outcomes and a one-sided Fisher exact test puts the chance of the gap below ${TREND_ALPHA / 2} in that direction. Pass rates are compared within one scorer version.`;

const comparedRow = (row: Compared): readonly string[] => [row.subject, shareText(row.now.good, row.now.of), shareText(row.before.good, row.before.of), verdict(row)];

export const rollupMarkdown = (rollup: WeekRollup): string => {
  const { runs, trend, noise } = rollup;
  const leftOut = trend.passRates.filter((row) => row.otherScorer > 0);
  const shown = noise.passRates.slice(0, NOISE_ROWS_SHOWN);
  return [
    `# faff e2e roll-up, ${rollup.week}`,
    "",
    `${rollup.from} to ${rollup.to} (UTC), runs against main. Read from the record store; a pull request's runs are left out.`,
    "",
    "## Runs",
    "",
    ...table(["Runs", "Daily", "Local tier", "Red", "Red on a deterministic cause", "Red on a pass rate alone"], [[runs.total, runs.daily, runs.local, runs.red, runs.deterministicRed, runs.passRateOnlyRed]]),
    ...table(["Cause", "Red runs"], runs.byCause),
    ...(runs.fromSteps > 0 ? [`${runs.fromSteps} run(s) are from before runs.jsonl was kept. Their only known cause is a failed step, and they are counted as daily.`, ""] : []),
    "## Pass rate by scenario and model",
    "",
    ...(rollup.passRates.length === 0
      ? ["No trial ran.", ""]
      : table(["Scenario", "Model", "Passed", "Trials", "Pass rate", "Errors and timeouts"], rollup.passRates.map((row) => [row.scenario, row.model, row.passed, row.trials, percent(row.passed, row.trials), row.errors]))),
    "## Installed runs",
    "",
    ...(rollup.installed.length === 0 ? ["No installed run judged anything.", ""] : table(["Run", "Step", "Result", "Gates passed", "Failed", "Unscorable"], rollup.installed.map((row) => [row.run, row.step, row.status, row.pass, row.fail, row.unscorable]))),
    ...(rollup.gates.length === 0 ? [] : table(["Gate", "Step", "Pass", "Fail", "Unscorable"], rollup.gates.map((gate) => [gate.check, gate.step, gate.pass, gate.fail, gate.unscorable]))),
    "## Tokens",
    "",
    `${rollup.tokens} tokens were recorded for runs that began in the week.`,
    "",
    ...(rollup.tokensByStep.length === 0 ? [] : table(["Step", "Tokens"], rollup.tokensByStep)),
    "## Size ledger",
    "",
    ...(rollup.ledger.length === 0
      ? ["No commit was measured.", ""]
      : [
          `${rollup.ledgerCommits} commit(s) were measured.`,
          "",
          ...table(["Counter", "Before the week", "End of the week", "Change"], rollup.ledger.map((row) => [row.counter, row.before.map(String).unwrapOr("not measured"), row.after, row.before.map((before) => signed(row.after - before, 0)).unwrapOr("")])),
        ]),
    `## Trend against the previous ${TREND_WEEKS} weeks`,
    "",
    RULE,
    "",
    ...table(["What", "This week", `Previous ${TREND_WEEKS} weeks`, "Verdict"], [comparedRow(trend.runs), ...trend.passRates.map(comparedRow), ...trend.gates.map(comparedRow)]),
    ...(trend.gatesWithTooFew > 0 ? [`${trend.gatesWithTooFew} installed-run gate(s) have too few outcomes to compare.`, ""] : []),
    ...leftOut.map((row) => `${row.subject}: ${row.otherScorer} trial(s) judged by another scorer version are left out.`),
    ...(leftOut.length > 0 ? [""] : []),
    `Tokens: ${trend.tokensNow} this week; ${trend.tokensBefore.join(", ")} in the ${TREND_WEEKS} weeks before, oldest first.`,
    "",
    "## Noise on identical commits",
    "",
    `This week and the ${TREND_WEEKS} before it. A row is one scenario and model at one commit that more than one run tried.`,
    "",
    ...(shown.length === 0
      ? ["No commit was tried by more than one run.", ""]
      : table(["Scenario", "Model", "Commit", "Runs", "Passed", "Lowest run", "Highest run"], shown.map((row) => [row.scenario, row.model, short(row.commit), row.runs, shareText(row.passed, row.trials), percent(row.lowest, 1), percent(row.highest, 1)]))),
    ...(noise.passRates.length > shown.length ? [`${noise.passRates.length - shown.length} more row(s) are in the JSON file.`, ""] : []),
    `Installed-run gates judged more than once on one commit: ${noise.gatesRepeated}. Of these, ${noise.gatesFlipped.length} both passed and failed.`,
    "",
    ...(noise.gatesFlipped.length === 0 ? [] : table(["Gate", "Step", "Commit", "Pass", "Fail"], noise.gatesFlipped.map((gate) => [gate.check, gate.step, short(gate.commit), gate.pass, gate.fail]))),
  ].join("\n");
};

const comparedDocument = (row: Compared): Document => ({ subject: row.subject, now: { good: row.now.good, of: row.now.of }, before: { good: row.before.good, of: row.before.of }, move: row.move, chance: row.chance });

export const rollupDocument = (rollup: WeekRollup): Document => ({
  week: rollup.week,
  from: rollup.from,
  to: rollup.to,
  runs: {
    total: rollup.runs.total, daily: rollup.runs.daily, local: rollup.runs.local, red: rollup.runs.red,
    red_deterministic: rollup.runs.deterministicRed, red_pass_rate_only: rollup.runs.passRateOnlyRed,
    red_by_cause: Object.fromEntries(rollup.runs.byCause), from_steps: rollup.runs.fromSteps,
  },
  pass_rates: rollup.passRates.map((row) => ({ scenario: row.scenario, model: row.model, trials: row.trials, passed: row.passed, errors: row.errors })),
  installed_runs: rollup.installed.map((row) => ({ run: row.run, step: row.step, status: row.status, pass: row.pass, fail: row.fail, unscorable: row.unscorable })),
  gates: rollup.gates.map((gate) => ({ step: gate.step, check: gate.check, pass: gate.pass, fail: gate.fail, unscorable: gate.unscorable })),
  tokens: { total: rollup.tokens, by_step: Object.fromEntries(rollup.tokensByStep) },
  ledger: { commits: rollup.ledgerCommits, counters: Object.fromEntries(rollup.ledger.map((row) => [row.counter, { before: row.before, after: row.after }])), shown: [...LEDGER_SHOWN] },
  trend: {
    rule: { weeks: TREND_WEEKS, min_outcomes: TREND_MIN, alpha: TREND_ALPHA },
    runs: comparedDocument(rollup.trend.runs),
    pass_rates: rollup.trend.passRates.map((row) => ({ ...comparedDocument(row), other_scorer: row.otherScorer })),
    gates: rollup.trend.gates.map(comparedDocument),
    gates_with_too_few: rollup.trend.gatesWithTooFew,
    tokens: { now: rollup.trend.tokensNow, before: rollup.trend.tokensBefore },
  },
  noise: {
    pass_rates: rollup.noise.passRates.map((row) => ({ scenario: row.scenario, model: row.model, commit: row.commit, runs: row.runs, trials: row.trials, passed: row.passed, lowest: row.lowest, highest: row.highest })),
    gates_repeated: rollup.noise.gatesRepeated,
    gates_flipped: rollup.noise.gatesFlipped.map((gate) => ({ step: gate.step, check: gate.check, commit: gate.commit, pass: gate.pass, fail: gate.fail })),
  },
});
