// Which trials a paired run makes, and in what order. Each cell (model, arm, case) is repeated,
// and the arm that goes first alternates so neither arm always runs on a warm cache.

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

export const planTrials = (models: readonly ModelRepeats[], cases: readonly string[]): readonly PlannedTrial[] => {
  const most = Math.max(0, ...models.map((each) => each.repeats));
  return Array.from({ length: most }, (_, index) => index + 1).flatMap((repeat) => {
    const due = models.filter((each) => repeat <= each.repeats).map((each) => each.model);
    return cases.flatMap((caseName, index) => {
      const arms: readonly Arm[] = (index + repeat) % 2 === 1 ? ARMS : ARMS.toReversed();
      return arms.flatMap((arm) => due.map((model) => ({ model, arm, case: caseName, repeat })));
    });
  });
};
