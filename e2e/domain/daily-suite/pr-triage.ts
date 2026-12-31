// Sorts the open pull requests by how much could go wrong if each merged unchecked. Risk comes
// from what a pull request touches, not from its title:
//
//   governance   a CLI module in the governance region, an evidence schema, or a hook
//   prose        skill prose an agent reads at run time (SKILL.md or a skill reference)
//   untested     CLI code changed with no test file in the pull request
//   defaults     the shipped config example or the config reader
//
// Each pull request also gets the checks it needs before merge and the order it can merge in.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import type { JsonObject } from "../json/shapes.ts";
import { aNumber, at, objectsAt, sortedTexts, sum, textAt } from "./loose.ts";

const LIB = "plugin/skills/faff/bin/lib/";
/** Files most pull requests regenerate. They cause conflicts and carry no behaviour of their own. */
const GENERATED: readonly string[] = ["plugin/skills/faff/prose-baseline.json", "plugin/skills/faff/build-manifest.json", "eval/baselines/prompt-size.json"];
/** Prose pull requests change one number in this file, the recorded prose size. That is not a code change. */
const RATCHET = `${LIB}validate-adapters.js`;
export const PROSE = /^plugin\/skills\/[^/]+\/(SKILL\.md|references\/[^/]+\.md)$/;
const GOVERNANCE_PATHS: readonly string[] = ["verification/evidence/", "plugin/skills/faff/contracts/evidence", "plugin/hooks/"];
const DEFAULTS: readonly string[] = [".faff/config.example.yaml", `${LIB}config-core.`];
const GOVERNANCE_MEMBER = /^\s*"([\w-]+)":\s*"governance"/gm;

export const REGIONS_FILE = `${LIB}regions.js`;

export interface ChangedFile {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export type CheckState = "failing" | "passing" | "none";

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly head: string;
  readonly base: string;
  readonly conflicting: boolean;
  readonly checks: CheckState;
  readonly files: readonly ChangedFile[];
}

/** A pull request as the saved data holds it. Nothing when it has no number. */
export const parsePullRequest = (row: JsonObject): Maybe<PullRequest> =>
  at(row, "number", aNumber).map((number) => ({
    number,
    title: textAt(row, "title").unwrapOr(""),
    head: textAt(row, "headRefName").unwrapOr(""),
    base: textAt(row, "baseRefName").unwrapOr(""),
    conflicting: row["mergeable"] === "CONFLICTING",
    checks: textAt(row, "checks").map((checks): CheckState => (checks === "failing" ? "failing" : checks === "none" ? "none" : "passing")).unwrapOr("none"),
    files: objectsAt(row, "files").flatMap((file) =>
      textAt(file, "path").match({ some: (path) => [{ path, additions: at(file, "additions", aNumber).unwrapOr(0), deletions: at(file, "deletions", aNumber).unwrapOr(0) }], nothing: () => [] }),
    ),
  }));

/** The CLI modules the regions file places in the governance region. */
export const governanceModules = (regionsText: string): ReadonlySet<string> => new Set([...regionsText.matchAll(GOVERNANCE_MEMBER)].map((match) => String(match[1])));

/** The prose files among the paths a scenario watches. */
export const watchedProse = (watched: readonly string[]): readonly string[] => watched.filter((path) => PROSE.test(path));

export type Risk = "high" | "medium" | "low";

export interface Assessment {
  readonly number: number;
  readonly title: string;
  readonly risk: Risk;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly needs: readonly string[];
  readonly order: string;
  /** How many open pull requests this one sits on. */
  readonly depth: number;
  readonly conflicting: boolean;
  readonly scenarios: readonly string[];
}

const stackDepth = (pullRequest: PullRequest, byHead: ReadonlyMap<string, PullRequest>): number => {
  const below = (current: PullRequest, seen: readonly number[]): number =>
    Maybe.fromNullable(byHead.get(current.base))
      .filter(() => !seen.includes(current.number))
      .match({ some: (parent) => 1 + below(parent, [...seen, current.number]), nothing: () => 0 });
  return below(pullRequest, []);
};

const moduleName = (path: string): string => String(path.slice(path.lastIndexOf("/") + 1).split(".")[0]);

interface Part {
  readonly score: number;
  readonly reasons: readonly string[];
  readonly needs: readonly string[];
}

const NOTHING: Part = { score: 0, reasons: [], needs: [] };
const part = (score: number, reasons: readonly string[], needs: readonly string[]): Part => ({ score, reasons, needs });

const assess = (pullRequest: PullRequest, governance: ReadonlySet<string>, scenarios: ReadonlyMap<string, readonly string[]>, byHead: ReadonlyMap<string, PullRequest>): Assessment => {
  const files = pullRequest.files.filter((file) => !GENERATED.includes(file.path) && !(file.path === RATCHET && file.additions + file.deletions <= 4));
  const paths = files.map((file) => file.path);
  const lib = paths.filter((path) => path.startsWith(LIB));
  const prose = files.filter((file) => PROSE.test(file.path));
  const cut = sum(prose.map((file) => file.deletions - file.additions));
  const hasTests = paths.some((path) => path.startsWith("test/"));
  const covered = sortedTexts([...scenarios].filter(([, watched]) => paths.some((path) => watched.includes(path))).map(([name]) => name));
  const depth = stackDepth(pullRequest, byHead);
  // A committed emit beside its TypeScript source is the same change twice.
  const size = sum(files.filter((file) => !(file.path.endsWith(".js") && paths.includes(`${file.path.slice(0, -3)}.ts`))).map((file) => file.additions + file.deletions));
  const touched = sortedTexts(lib.map(moduleName).filter((name) => governance.has(name)));

  const parts: readonly Part[] = [
    part(0, [], ["offline tier"]),
    touched.length > 0 || paths.some((path) => GOVERNANCE_PATHS.some((prefix) => path.startsWith(prefix)))
      ? part(3, [`governance: ${touched.length > 0 ? touched.slice(0, 4).join(", ") : "evidence schema or hook"}`], ["line-by-line review by the operator"])
      : NOTHING,
    prose.length > 0 ? part(2, [`prose in ${prose.length} skill file(s)`], []) : NOTHING,
    prose.length > 0 && cut >= 20 ? (lib.length === 0 ? part(3, [`${cut} lines of prose removed with no CLI code in the same PR`], []) : part(1, [`${cut} lines of prose moved to the CLI`], [])) : NOTHING,
    prose.length === 0 ? NOTHING : covered.length > 0 ? part(0, [], [`paired trial: ${covered.join(", ")}`]) : part(1, [], ["a paired scenario for this prose, which does not exist yet"]),
    lib.length > 0 && !hasTests ? part(2, ["CLI code with no test in the PR"], []) : NOTHING,
    paths.some((path) => DEFAULTS.some((prefix) => path.startsWith(prefix))) ? part(2, ["shipped defaults"], []) : NOTHING,
    size > 800 ? part(1, [`${size} changed lines`], []) : NOTHING,
    pullRequest.checks === "failing" ? part(1, ["CI failing"], []) : NOTHING,
  ];
  const score = sum(parts.map((each) => each.score));
  const order = pullRequest.conflicting
    ? "rebase first"
    : Maybe.fromNullable(byHead.get(pullRequest.base)).filter(() => depth > 0).match({ some: (parent) => `after #${parent.number} (stack depth ${depth})`, nothing: () => "ready to check" });
  return {
    number: pullRequest.number,
    title: pullRequest.title,
    risk: score >= 6 ? "high" : score >= 3 ? "medium" : "low",
    score,
    reasons: parts.flatMap((each) => each.reasons),
    needs: parts.flatMap((each) => each.needs),
    order,
    depth,
    conflicting: pullRequest.conflicting,
    scenarios: covered,
  };
};

/** Every pull request assessed, highest score first, then the ones lower in a stack, then by number. `scenarios` holds the prose each paired scenario watches. */
export const triage = (pullRequests: readonly PullRequest[], regionsText: string, scenarios: ReadonlyMap<string, readonly string[]>): readonly Assessment[] => {
  const byHead = new Map(pullRequests.map((pullRequest) => [pullRequest.head, pullRequest] as const));
  const governance = governanceModules(regionsText);
  return pullRequests.map((pullRequest) => assess(pullRequest, governance, scenarios, byHead)).toSorted((left, right) => right.score - left.score || left.depth - right.depth || left.number - right.number);
};

export const triageMarkdown = (rows: readonly Assessment[]): string => {
  const count = (risk: Risk): number => rows.filter((row) => row.risk === risk).length;
  return `${[
    "# Open pull requests by risk",
    "",
    `${rows.length} open: ${count("high")} high, ${count("medium")} medium, ${count("low")} low. ${rows.filter((row) => row.conflicting).length} conflict with their base, ${rows.filter((row) => row.depth > 0).length} sit on another PR.`,
    "",
    "| PR | Risk | Why | Needs before merge | Order |",
    "|---|---|---|---|---|",
    ...rows.map((row) => `| #${row.number} ${row.title.slice(0, 70).replaceAll("|", "/")} | ${row.risk} (${row.score}) | ${row.reasons.length > 0 ? row.reasons.join("; ") : "tests, docs or tooling only"} | ${row.needs.join("; ")} | ${row.order} |`),
  ].join("\n")}\n`;
};

export const triageDocument = (rows: readonly Assessment[]): readonly Document[] =>
  rows.map((row) => ({ number: row.number, title: row.title, risk: row.risk, score: row.score, reasons: row.reasons, needs: row.needs, order: row.order, depth: row.depth, conflicting: row.conflicting, scenarios: row.scenarios }));

/** One row of `gh api .../pulls/N/files` as `path<TAB>additions<TAB>deletions`. */
export const parseChangedFiles = (tsv: string): readonly ChangedFile[] =>
  tsv.split("\n").flatMap((line) => {
    const [path, additions, deletions] = line.split("\t");
    return Maybe.fromNullable(path)
      .filter((present) => present !== "")
      .match({ some: (present) => [{ path: present, additions: Number(Maybe.fromNullable(additions).unwrapOr("0")), deletions: Number(Maybe.fromNullable(deletions).unwrapOr("0")) }], nothing: () => [] });
  });
