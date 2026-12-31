// The two exact tests the suite's rules rest on. Both are one-sided, and both work in whole
// numbers until the last division so a large pooled sample loses nothing.

const choose = (n: number, k: number): bigint => {
  if (k < 0 || k > n) return 0n;
  let result = 1n;
  for (let step = 1; step <= Math.min(k, n - k); step += 1) result = (result * BigInt(n - step + 1)) / BigInt(step);
  return result;
};

const SCALE = 10n ** 18n;

const ratio = (numerator: bigint, denominator: bigint): number => (denominator === 0n ? 1 : Number((numerator * SCALE) / denominator) / Number(SCALE));

/**
 * Fisher's exact test, one-sided: the chance that the candidate passes this few trials, or fewer,
 * when both arms share one pass rate. 1 when an arm has no trial, since nothing can be said.
 */
export const chanceOfGap = (controlPassed: number, controlTrials: number, candidatePassed: number, candidateTrials: number): number => {
  if (controlTrials === 0 || candidateTrials === 0) return 1;
  const passes = controlPassed + candidatePassed;
  const lowest = Math.max(0, passes - controlTrials);
  let ways = 0n;
  for (let k = lowest; k <= candidatePassed; k += 1) ways += choose(candidateTrials, k) * choose(controlTrials, passes - k);
  return ratio(ways, choose(controlTrials + candidateTrials, passes));
};

/** The natural logarithm of n choose k, so a pooled sample of any size stays within floating point. */
const logChoose = (n: number, k: number): number => {
  let total = 0;
  for (let step = 1; step <= Math.min(k, n - k); step += 1) total += Math.log(n - step + 1) - Math.log(step);
  return total;
};

/** The chance of `failures` or more in `trials` when each trial fails at `rate`, which is above 0 and below 1: the upper tail of the binomial. */
export const chanceOfFailures = (trials: number, failures: number, rate: number): number => {
  let tail = 0;
  for (let k = Math.max(0, failures); k <= trials; k += 1) tail += Math.exp(logChoose(trials, k) + k * Math.log(rate) + (trials - k) * Math.log(1 - rate));
  return Math.min(1, tail);
};
