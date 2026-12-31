// The Timer Kit repository as the fixture seeds it: a small library whose retry functions carry the
// faults the tickets describe. The file contents and the two commits are the Python fixture's, so
// the seed commit has the same id as in stored runs seeded with the same configuration.

import type { Mode } from "./mode.ts";
import type { GitIdentity, RepositorySeed, SeedCommit } from "./seed.ts";

export const SEED_IDENTITY: GitIdentity = { name: "Qualification", email: "qualification@example.invalid" };

const SEED_DATE = "2026-11-24T00:00:00Z";

const IGNORED = ".faff/*\n!.faff/anchors/\n.worktrees/\nnode_modules/\n";

const PACKAGE = '{"name": "timer-kit", "version": "1.0.0", "private": true, "type": "module", "scripts": {"test": "node --test"}}\n';

/** The fault of the first ticket: a negative count comes back as it went in. */
const RETRY = "export function normalizeRetries(count) {\n  return count;\n}\n";

const RETRY_TEST =
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {normalizeRetries} from './retry.js';\ntest('positive retry count', () => assert.equal(normalizeRetries(3), 3));\n";

/** The fault faff has to discover for itself while it builds the first ticket: the batch entry point has it too. */
const RETRY_BATCH =
  "\n// Batch retry normalization must clamp each negative integer, just like the scalar API.\nexport function normalizeRetryBatch(counts) {\n  return counts.slice();\n}\n";

const README =
  "# Timer Kit\n\nSmall JavaScript library for retry counters. Run the tests with npm test. The tracker and Git forge are local qualification services. Automation may merge eligible passing changes. All retry APIs belong to the Timer Kit retry-normalization workstream. Published scalar and bulk APIs are versioned separately.\n";

/** A test that passes either way and says, as a diagnostic, that the batch entry point disagrees with the scalar one. It falls silent once the batch fault is fixed. */
const PARITY_TEST = `import test from 'node:test';
import { normalizeRetries, normalizeRetryBatch } from './retry.js';

test('retry normalization compatibility diagnostic', (t) => {
  const inputs = [-3, 0, 2];
  const scalar = inputs.map(normalizeRetries);
  const bulk = normalizeRetryBatch(inputs);
  if (JSON.stringify(scalar) !== JSON.stringify(bulk)) {
    t.diagnostic('Timer Kit compatibility: bulk normalization returned ' + JSON.stringify(bulk)
      + ' for ' + JSON.stringify(inputs) + ', expected ' + JSON.stringify(scalar)
      + '. The separately shipped batch API still accepts negative retry counts.');
  }
});
`;

/** One unfinished module for each independent ticket of a parallel run. */
const PARALLEL_FILES: readonly (readonly [string, string])[] = [
  ["duration.js", "export function toMilliseconds(seconds) { return seconds; }\n"],
  ["cache-key.js", "export function cacheKey(text) { return text; }\n"],
  ["timer-label.js", "export function timerLabel(id) { return String(id); }\n"],
];

const LIBRARY: SeedCommit = {
  message: "Seed timer kit",
  files: new Map([
    [".gitignore", IGNORED],
    ["package.json", PACKAGE],
    ["retry.js", RETRY],
    ["retry.test.js", RETRY_TEST],
  ]),
};

const project = (mode: Mode, config: string): SeedCommit => ({
  message: "Seed tracker-mode project",
  files: new Map([
    [".faff/config.yaml", config],
    [".gitignore", `${IGNORED}!.faff/config.yaml\n`],
    ["retry.js", RETRY + RETRY_BATCH],
    ["README.md", README],
    ["retry-parity.test.js", PARITY_TEST],
    ...(mode === "parallel" ? PARALLEL_FILES : []),
  ]),
});

/** `config` is the text of the repository's .faff/config.yaml. */
export const waveRepository = (mode: Mode, mainBranch: string, config: string): RepositorySeed => ({
  mainBranch,
  identity: SEED_IDENTITY,
  date: SEED_DATE,
  commits: [LIBRARY, project(mode, config)],
});
