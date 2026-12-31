// Which trials a scenario run makes, and in what order. A run has one arm or two. A single-arm run
// measures the prose at one commit, and its arm is the candidate. A paired run adds a control arm
// at a second commit, and the arm that goes first alternates so neither always runs on a warm cache.

export const ARMS = ["control", "candidate"] as const;
export type Arm = (typeof ARMS)[number];

export interface PlannedTrial {
  readonly model: string;
  readonly arm: Arm;
  readonly case: string;
  /** 1 for the first repeat. */
  readonly repeat: number;
}

export interface ModelRepeats {
  readonly model: string;
  readonly repeats: number;
}

export const MODES = ["single", "paired"] as const;
export type Mode = (typeof MODES)[number];

export const armsOf = (mode: Mode): readonly Arm[] => (mode === "paired" ? ARMS : ["candidate"]);

export const planTrials = (models: readonly ModelRepeats[], cases: readonly string[], mode: Mode): readonly PlannedTrial[] => {
  const most = Math.max(0, ...models.map((each) => each.repeats));
  return Array.from({ length: most }, (_, index) => index + 1).flatMap((repeat) => {
    const due = models.filter((each) => repeat <= each.repeats).map((each) => each.model);
    return cases.flatMap((caseName, index) => {
      const arms: readonly Arm[] = (index + repeat) % 2 === 1 ? armsOf(mode) : armsOf(mode).toReversed();
      return arms.flatMap((arm) => due.map((model) => ({ model, arm, case: caseName, repeat })));
    });
  });
};
