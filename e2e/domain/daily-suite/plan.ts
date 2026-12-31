// Which steps a run takes, in order. The plan is worked out once, after the commit under test is
// checked out, from the settings and from facts gathered then. Two things are left for the moment a
// step comes up, because they depend on what ran before it: the weekly token cap, and a step that
// runs only when another failed (advance.ts).

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { ExitRule } from "./step.ts";
import type { Schedule, Settings } from "./settings.ts";

export const TIERS = ["offline", "ledger", "paired", "waves", "local"] as const;
export type Tier = (typeof TIERS)[number];
const EVERY_TIER = "all";

export type TierError = { readonly kind: "unknown-tier"; readonly name: string };
export const describeTierError = (error: TierError): string => `"${error.name}" is not a tier; choose from ${EVERY_TIER}, ${TIERS.join(", ")}`;

/** The tiers a run was asked for. Nothing named means all. */
export interface Wanted {
  readonly all: boolean;
  readonly named: readonly Tier[];
}

export const parseTiers = (names: readonly string[]): Result<Wanted, TierError> =>
  Result.all(
    names
      .filter((name) => name !== EVERY_TIER)
      .map((name) => Maybe.fromNullable(TIERS.find((tier) => tier === name)).toResult((): TierError => ({ kind: "unknown-tier", name }))),
  ).map((named) => ({ all: names.length === 0 || names.includes(EVERY_TIER), named }));

const named = (wanted: Wanted, tier: Tier): boolean => wanted.named.includes(tier);
/** The local tier runs only when it is named. */
const enabled = (wanted: Wanted, tier: Tier): boolean => named(wanted, tier) || (wanted.all && tier !== "local");

/** A file under the root's state/ folder that a finished step leaves, so the next run can tell it has nothing new to judge. */
export interface Mark {
  readonly file: string;
  readonly value: string;
  /** "judged" writes the mark only when the step passed or failed: a step that timed out, or had nothing to run, runs again. */
  readonly when: "always" | "judged";
}

export type UsageSource = "paired" | "installed";

export interface StepRun {
  readonly timeoutSeconds: number;
  readonly workdir: string;
  readonly argv: readonly string[];
  readonly exitRule: ExitRule;
  readonly advisory: boolean;
  /** A step that spends hosted tokens is skipped once the weekly cap is reached. */
  readonly paid: boolean;
  /** The id of a step that must have failed for this one to run. */
  readonly onlyAfterFailureOf: Maybe<number>;
  /** Where the step leaves its token counts, when it has any. */
  readonly usage: Maybe<UsageSource>;
  readonly marks: readonly Mark[];
  /** Folders removed once the step has ended, because nothing reads them afterwards and they are large. */
  readonly removeAfter: readonly string[];
  /** Folders removed when an installed run says its folder is not safe to keep. */
  readonly removeWhenUnsafe: readonly string[];
}

export type StepAction = { readonly kind: "skip"; readonly reason: string } | { readonly kind: "run"; readonly run: StepRun };

export interface PlannedStep {
  readonly id: number;
  readonly tier: string;
  readonly name: string;
  readonly action: StepAction;
}

/** A paired scenario as the planner sees it. */
export interface ScenarioFacts {
  readonly name: string;
  /** The scenario's runner, to be run from the suite's checkout. */
  readonly runner: readonly string[];
  /** A pull request is being checked and it leaves every file the scenario reads as it is at its base. */
  readonly untouched: boolean;
  readonly fingerprint: string;
  /** The fingerprint the scenario last ran under on main. */
  readonly lastFingerprint: Maybe<string>;
}

export interface PlanPaths {
  readonly root: string;
  readonly run: string;
  /** The checkout that holds the commit under test. */
  readonly repo: string;
  /** The checkout of main the suite's own code runs from. */
  readonly suite: string;
}

export interface PlanInputs {
  readonly settings: Settings;
  readonly wanted: Wanted;
  readonly candidate: Maybe<string>;
  readonly commit: string;
  readonly control: string;
  /** 1 is Monday and 7 is Sunday, in UTC. */
  readonly weekday: number;
  readonly paths: PlanPaths;
  /** The state marks that already hold this commit. */
  readonly seen: ReadonlySet<string>;
  readonly scenarios: readonly ScenarioFacts[];
}

type Draft = Omit<PlannedStep, "id">;

const UNCHANGED = "origin/main is unchanged since this last ran";
const UNTOUCHED = "this PR does not change the files the scenario reads";

const skip = (tier: string, name: string, reason: string): Draft => ({ tier, name, action: { kind: "skip", reason } });

const PLAIN: Omit<StepRun, "timeoutSeconds" | "workdir" | "argv"> = {
  exitRule: "plain",
  advisory: false,
  paid: false,
  onlyAfterFailureOf: Maybe.nothing(),
  usage: Maybe.nothing(),
  marks: [],
  removeAfter: [],
  removeWhenUnsafe: [],
};

const step = (tier: string, name: string, run: StepRun): Draft => ({ tier, name, action: { kind: "run", run } });

const suiteProgram = (paths: PlanPaths): readonly string[] => ["node", `${paths.suite}/e2e/run.ts`];

const due = (schedule: Schedule, inputs: PlanInputs): boolean => {
  switch (schedule) {
    case "daily":
      return true;
    case "weekly":
      return inputs.weekday === inputs.settings.weeklyDay;
    case "off":
      return false;
    default:
      return unreachable(schedule, "due");
  }
};

/** A pull request is always checked whole; main is skipped where it has not moved. */
const seen = (inputs: PlanInputs, key: string): boolean => inputs.candidate.isNothing() && inputs.settings.onlyOnChange && inputs.seen.has(key);

const marksFor = (inputs: PlanInputs, marks: readonly Mark[]): readonly Mark[] => (inputs.candidate.isSome() ? [] : marks);

const advisory = (inputs: PlanInputs, name: string): boolean => inputs.settings.advisorySteps.includes(name);

const offline = (inputs: PlanInputs): readonly Draft[] => {
  const { paths, commit } = inputs;
  if (seen(inputs, "offline")) return [skip("offline", "offline-tier", UNCHANGED)];
  const inRepo = (name: string, timeoutSeconds: number, argv: readonly string[]): Draft => step("offline", name, { ...PLAIN, timeoutSeconds, workdir: paths.repo, argv });
  const faff = ["node", "plugin/skills/faff/bin/faff"];
  const output = `${paths.run}/workflow-suite`;
  return [
    inRepo("unit", 2400, ["node", "--import", "./test/hermetic-env.mjs", "--test"]),
    // The harnesses' own tests, this suite's among them. The type checker is installed first, as CI does.
    inRepo("e2e-check", 2400, ["bash", "-c", "(cd plugin/skills/faff && npm ci --no-audit --no-fund) && bash e2e/check.sh"]),
    inRepo("validate-adapters", 300, [...faff, "validate-adapters"]),
    inRepo("lint-cli-coverage", 300, [...faff, "lint-cli-coverage"]),
    inRepo("regions-check", 300, [...faff, "regions", "check"]),
    inRepo("prompt-size-gate", 300, ["node", "eval/size-census.mjs", "--gate", "--against", "eval/baselines/prompt-size.json"]),
    // Run from the suite's checkout, so the test files that judge a pull request are main's.
    step("offline", "workflow-suite-quick", {
      ...PLAIN,
      timeoutSeconds: 2400,
      workdir: paths.suite,
      argv: [...suiteProgram(paths), "workflow-suite", "--profile", "quick", "--ref", commit, "--output", output],
      advisory: advisory(inputs, "workflow-suite-quick"),
      marks: marksFor(inputs, [{ file: "offline.sha", value: commit, when: "always" }]),
      removeAfter: [`${output}/candidate`, `${output}/harness`],
    }),
  ];
};

const ledgerStep = (inputs: PlanInputs, name: string, ref: string, history: string, out: string, marks: readonly Mark[]): Draft =>
  step("ledger", name, {
    ...PLAIN,
    timeoutSeconds: 300,
    workdir: inputs.paths.repo,
    argv: [...suiteProgram(inputs.paths), "daily-suite", "ledger", "--repo", inputs.paths.repo, "--ref", ref, "--history", history, "--out", out, "--growth-limit", String(inputs.settings.ledgerGrowthLimit)],
    marks,
  });

const ledger = (inputs: PlanInputs): readonly Draft[] => {
  const { paths, commit, control } = inputs;
  if (seen(inputs, "ledger")) return [skip("ledger", "size-ledger", UNCHANGED)];
  // A pull request is sized against its own base, measured first into the run's own history, so the limit applies to what it adds.
  if (inputs.candidate.isSome())
    return [
      ledgerStep(inputs, "size-ledger-base", control, `${paths.run}/ledger.csv`, `${paths.run}/ledger-base.json`, []),
      ledgerStep(inputs, "size-ledger", commit, `${paths.run}/ledger.csv`, `${paths.run}/ledger.json`, []),
    ];
  return [ledgerStep(inputs, "size-ledger", commit, `${paths.root}/ledger.csv`, `${paths.run}/ledger.json`, [{ file: "ledger.sha", value: commit, when: "always" }])];
};

const localModels = (inputs: PlanInputs): string => inputs.settings.pairedLocalModels.map((model) => `${model.name}=${model.served}`).join(",");

interface TrialFlags {
  readonly models: string;
  readonly localModels: Maybe<string>;
  readonly repeats: number;
  readonly localRepeats: Maybe<number>;
  readonly skipIdentical: boolean;
}

const scenarioArgv = (inputs: PlanInputs, scenario: ScenarioFacts, out: string, flags: TrialFlags): readonly string[] => [
  ...scenario.runner,
  "--repo", inputs.paths.repo, "--candidate-ref", inputs.commit, "--baseline-ref", inputs.control, "--models", flags.models,
  ...flags.localModels.match({ some: (models) => ["--local-models", models], nothing: () => [] }),
  "--repeats", String(flags.repeats),
  ...flags.localRepeats.match({ some: (repeats) => ["--local-repeats", String(repeats)], nothing: () => [] }),
  "--fanout", String(inputs.settings.pairedFanout), "--out", out,
  ...(flags.skipIdentical ? ["--skip-identical"] : []),
];

const PAIRED: Omit<StepRun, "timeoutSeconds" | "workdir" | "argv"> = { ...PLAIN, exitRule: "paired" };

const paired = (inputs: PlanInputs): readonly Draft[] =>
  inputs.scenarios.map((scenario) => {
    const name = `paired-${scenario.name}`;
    if (scenario.untouched) return skip("paired", name, UNTOUCHED);
    const unchanged = inputs.candidate.isNothing() && inputs.settings.pairedOnlyOnChange && scenario.lastFingerprint.filter((last) => last === scenario.fingerprint).isSome();
    if (unchanged) return skip("paired", name, "prose, CLI and settings unchanged since the last run");
    const { settings, paths } = inputs;
    return step("paired", name, {
      ...PAIRED,
      timeoutSeconds: 28_800,
      workdir: paths.suite,
      argv: scenarioArgv(inputs, scenario, `${paths.run}/${name}`, {
        models: settings.pairedModels.join(","),
        localModels: Maybe.some(localModels(inputs)),
        repeats: settings.pairedRepeats,
        localRepeats: Maybe.some(settings.pairedLocalRepeats),
        skipIdentical: inputs.candidate.isSome(),
      }),
      paid: true,
      usage: Maybe.some("paired"),
      marks: marksFor(inputs, [{ file: `${name}.fingerprint`, value: scenario.fingerprint, when: "judged" }]),
    });
  });

/** The local models cost no tokens, so they run whether or not anything changed. A scenario they fail runs again on the hosted models. */
const local = (inputs: PlanInputs, firstId: number): readonly Draft[] => {
  const { settings, paths } = inputs;
  if (settings.pairedLocalModels.length === 0) return [];
  const drafts: Draft[] = [];
  for (const scenario of inputs.scenarios) {
    const name = `local-${scenario.name}`;
    if (scenario.untouched) {
      drafts.push(skip("paired", name, UNTOUCHED));
      continue;
    }
    const localId = firstId + drafts.length;
    drafts.push(
      step("paired", name, {
        ...PAIRED,
        timeoutSeconds: 28_800,
        workdir: paths.suite,
        argv: scenarioArgv(inputs, scenario, `${paths.run}/${name}`, {
          models: "",
          localModels: Maybe.some(localModels(inputs)),
          repeats: settings.pairedLocalRepeats,
          localRepeats: Maybe.nothing(),
          skipIdentical: inputs.candidate.isSome(),
        }),
      }),
      step("paired", `paired-${scenario.name}`, {
        ...PAIRED,
        timeoutSeconds: 5400,
        workdir: paths.suite,
        argv: scenarioArgv(inputs, scenario, `${paths.run}/paired-${scenario.name}`, {
          models: settings.pairedModels.join(","),
          localModels: Maybe.nothing(),
          repeats: settings.pairedRepeats,
          localRepeats: Maybe.nothing(),
          skipIdentical: false,
        }),
        paid: true,
        onlyAfterFailureOf: Maybe.some(localId),
        usage: Maybe.some("paired"),
      }),
    );
  }
  return drafts;
};

const installed = (inputs: PlanInputs, mode: "sequential" | "parallel"): readonly Draft[] => {
  const name = `wave-${mode}`;
  const { settings, paths, commit } = inputs;
  if (seen(inputs, name)) return [skip("waves", name, UNCHANGED)];
  const output = `${paths.run}/${name}`;
  return [
    settings.installedReviewModel
      .andThen((review) => settings.installedJudgeModel.map((judge) => ({ review, judge })))
      .match({
        // The run's reviewers and judges need their models on the local gateway. The step is left unmarked, so it runs once both are set.
        nothing: () => skip("waves", name, "set WAVE_REVIEW_MODEL and WAVE_JUDGE_MODEL in suite.local.conf"),
        some: ({ review, judge }) =>
          step("waves", name, {
            ...PLAIN,
            timeoutSeconds: 9000,
            workdir: paths.suite,
            // The step's container is the isolation, and it holds no container runtime of its own, so the run's own code runs in it.
            argv: [...suiteProgram(paths), "installed-run", mode, "--snapshot", paths.repo, "--ref", commit, "--model", settings.installedModel, "--review-model", review, "--judge-model", judge, "--output", output, "--run-untrusted-code-on-host"],
            exitRule: "installed",
            advisory: advisory(inputs, name),
            paid: true,
            usage: Maybe.some("installed"),
            marks: marksFor(inputs, [{ file: `${name}.sha`, value: commit, when: "always" }]),
            removeWhenUnsafe: [output],
          }),
      }),
  ];
};

const waves = (inputs: PlanInputs): readonly Draft[] => [
  // Naming the tier runs the sequential installed run whatever day it is.
  ...(due(inputs.settings.installedSequential, inputs) || named(inputs.wanted, "waves") ? installed(inputs, "sequential") : []),
  ...(due(inputs.settings.installedParallel, inputs) ? installed(inputs, "parallel") : []),
];

export const planRun = (inputs: PlanInputs): readonly PlannedStep[] => {
  const { wanted } = inputs;
  const before = [...(enabled(wanted, "offline") ? offline(inputs) : []), ...(enabled(wanted, "ledger") ? ledger(inputs) : []), ...(enabled(wanted, "paired") ? paired(inputs) : [])];
  const drafts = [...before, ...(enabled(wanted, "local") ? local(inputs, before.length) : []), ...(enabled(wanted, "waves") ? waves(inputs) : [])];
  return drafts.map((draft, id) => ({ ...draft, id }));
};
