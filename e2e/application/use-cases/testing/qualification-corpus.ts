// Test support: loads a run of the qualification corpus (domain/scoring/testing/corpus/) into
// in-memory adapters and scores it through the use case. The corpus holds the records of real runs
// and the git facts recorded from them once, so scoring it reads no repository and runs no code.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryGitRepository } from "../../../adapters/outbound/memory/memory-git-repository.ts";
import { type MemoryFiles, MemoryRunStore } from "../../../adapters/outbound/memory/memory-run-store.ts";
import { type ProbeScript, ScriptedBehaviourProbe } from "../../../adapters/outbound/memory/scripted-behaviour-probe.ts";
import { NodeHashes } from "../../../adapters/outbound/node/node-hashes.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { Defect } from "../../../kernel/defect.ts";
import { Result } from "../../../kernel/result.ts";
import { ScoreInstalledRun } from "../score-installed-run.ts";
import { IN_A_TEST_CONTAINER } from "../../../domain/untrusted-code/testing/placements.ts";

const CORPUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../domain/scoring/testing/corpus");
const GIT_FACTS = "git-facts.json";
const FOLDER = "/corpus/run";

/** What was recorded from the run's origin.git: see git-facts.json in each corpus run. */
export interface RecordedGit {
  readonly main: string;
  readonly commits: readonly string[];
  readonly onMain: readonly string[];
  /** By revision, then by ticket. */
  readonly behaviours: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface CorpusRun {
  readonly mode: Mode;
  readonly files: MemoryFiles;
  readonly git: RecordedGit;
}

const filesUnder = (folder: string, prefix: string = ""): readonly string[] =>
  readdirSync(path.join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? filesUnder(folder, relative) : [relative];
  });

export const loadCorpusRun = (mode: Mode): CorpusRun => {
  const folder = path.join(CORPUS, mode);
  const all = new Map(filesUnder(folder).map((file) => [file, readFileSync(path.join(folder, file), "utf8")] as const));
  const git = JSON.parse(all.get(GIT_FACTS) ?? "{}") as RecordedGit;
  return { mode, files: new Map([...all].filter(([file]) => file !== GIT_FACTS)), git };
};

const OBSERVATIONS: readonly BehaviourObservation[] = ["present", "absent", "module-broken"];

const probeFrom = (git: RecordedGit): ProbeScript => (revision, behaviour) => {
  const ticket = [...WAVE_SCENARIO.behaviours].find(([, each]) => each === behaviour)?.[0] ?? "";
  const recorded = OBSERVATIONS.find((observation) => observation === git.behaviours[revision]?.[ticket]);
  return recorded === undefined ? Result.err({ kind: "script-crashed", revision, exitCode: 1, stderr: `the corpus records nothing for ${ticket} at this revision` }) : Result.ok(recorded);
};

export interface CorpusScore {
  readonly verdict: string;
  /** The gates that did not pass, as "name: failed" or "name: unscorable", in report order. */
  readonly gatesNotPassed: readonly string[];
  /** The release of faff the report names and the record it was read from, or "not recorded". */
  readonly faffVersion: string;
  /** The named check's outcome and reason, as one line. */
  readonly reasonFor: (name: string) => string;
}

export const scoreCorpusRun = async (run: CorpusRun): Promise<CorpusScore> => {
  const main = "refs/heads/main";
  const scored = await new ScoreInstalledRun({
    scenario: WAVE_SCENARIO,
    store: new MemoryRunStore(FOLDER, run.files),
    git: new MemoryGitRepository({ refs: new Map([[main, run.git.main]]), commits: new Set(run.git.commits), reachable: new Map([[main, new Set(run.git.onMain)]]) }),
    probe: new ScriptedBehaviourProbe(probeFrom(run.git)),
    digest: new NodeHashes(),
    untrustedCode: IN_A_TEST_CONTAINER,
  }).execute({ mode: run.mode, runFolder: FOLDER });
  if (scored.isErr()) throw new Defect(`the corpus run could not be scored: ${scored.error.kind}`);
  const { verdict, results } = scored.value.score;
  return {
    verdict,
    faffVersion: scored.value.faff.version.map((version) => `${version.release} from ${version.readFrom}`).unwrapOr("not recorded"),
    gatesNotPassed: results.filter((result) => result.role === "gate" && result.outcome.kind !== "passed").map((result) => `${result.name}: ${result.outcome.kind}`),
    reasonFor: (name) => {
      const outcome = results.find((result) => result.name === name)?.outcome;
      if (outcome === undefined) return `no check is named ${name}`;
      return outcome.kind === "passed" ? "passed" : `${outcome.kind}: ${outcome.reason}`;
    },
  };
};

type Json = Record<string, unknown>;

/** The run with one JSON record changed by `change`, which is handed a parsed copy to alter in place. */
export const withRecord = (run: CorpusRun, file: string, change: (record: Json) => void): CorpusRun => {
  const text = run.files.get(file);
  if (text === undefined) throw new Defect(`the corpus has no ${file}`);
  const record = JSON.parse(text) as Json;
  change(record);
  return { ...run, files: new Map([...run.files, [file, JSON.stringify(record)]]) };
};

/** The run with its event log's rows changed: each row is a parsed object, and `change` returns the new rows. */
export const withEvents = (run: CorpusRun, file: string, change: (rows: readonly Json[]) => readonly Json[]): CorpusRun => {
  const rows = (run.files.get(file) ?? "").split("\n").filter((row) => row.trim() !== "").map((row) => JSON.parse(row) as Json);
  return { ...run, files: new Map([...run.files, [file, change(rows).map((row) => `${JSON.stringify(row)}\n`).join("")]]) };
};

export const withoutFile = (run: CorpusRun, file: string): CorpusRun => ({ ...run, files: new Map([...run.files].filter(([each]) => each !== file)) });

export const withGit = (run: CorpusRun, change: (git: RecordedGit) => RecordedGit): CorpusRun => ({ ...run, git: change(run.git) });
