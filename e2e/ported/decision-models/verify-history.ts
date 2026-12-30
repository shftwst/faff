// Verify the historical evidence against objects in a full local Git checkout.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { splitlines, ValueError } from "./python.ts";
import type { Dict } from "./python.ts";

/** The study's data files stay beside the Python they were built with. */
export const DATA_DIRECTORY = fileURLToPath(new URL("../../../verification/decision-models", import.meta.url));

export class GitError extends Error {
  stderr: string;

  constructor(stderr: string) {
    super("git failed");
    this.stderr = stderr;
  }
}

/** Refuse a JSON text in which one object names the same field twice. `JSON.parse` keeps the last and says nothing. */
export function unique_fields(text: string): void {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]/g) ?? [];
  const open: (Set<string> | null)[] = [];
  tokens.forEach((token, index) => {
    if (token === "{") open.push(new Set());
    else if (token === "[") open.push(null);
    else if (token === "}" || token === "]") open.pop();
    else if (token.startsWith('"') && tokens[index + 1] === ":" && open.at(-1)) {
      const fields = open.at(-1)!;
      const key = JSON.parse(token) as string;
      if (fields.has(key)) throw new ValueError(`duplicate field '${key}'`);
      fields.add(key);
    }
  });
}

export function read_json(path: string): any {
  const text = readFileSync(path, "utf8");
  const value = JSON.parse(text);
  unique_fields(text);
  return value;
}

export function verify(directory: string, repo: string): [number, number, number] {
  const cases: Dict[] = read_json(join(directory, "history-cases.json"));
  const sources: Dict = read_json(join(directory, "history-sources.json"));
  const ids = cases.map((entry) => entry.id as string);
  const known = new Set(Object.keys(sources));
  if (!ids.length || ids.length !== new Set(ids).size || ids.length !== known.size || !ids.every((id) => known.has(id))) {
    throw new ValueError("case IDs must be unique and match source IDs");
  }

  const answers = new Map<string, Buffer>();
  const git = (...args: string[]): Buffer => {
    const asked = args.join("\0");
    if (!answers.has(asked)) {
      const child = spawnSync("git", ["-C", repo, ...args], { maxBuffer: 2 ** 30 });
      if (child.error) throw child.error;
      if (child.status !== 0) throw new GitError(child.stderr.toString("utf8"));
      answers.set(asked, child.stdout);
    }
    return answers.get(asked)!;
  };
  const decoder = new TextDecoder("utf-8", { fatal: true });

  const commits = new Set<string>();
  let count = 0;
  for (const entry of cases) {
    const case_id = entry.id;
    const source = sources[case_id];
    const commit = source.commit;
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) {
      throw new ValueError(`${case_id}: expected a full Git commit ID`);
    }
    if (git("cat-file", "-t", commit).toString().trim() !== "commit") {
      throw new ValueError(`${case_id}: ${commit} is not a commit`);
    }
    commits.add(commit);
    const ranges: Dict[] = source.excerpts;
    if (!ranges.length || ranges.length !== entry.evidence.length) {
      throw new ValueError(`${case_id}: evidence count differs from source ranges`);
    }
    ranges.forEach((span, position) => {
      const index = position + 1;
      const evidence = entry.evidence[position];
      const name = span.path;
      const blob = git("rev-parse", "--verify", `${commit}:${name}`).toString().trim();
      if (blob !== span.blob) throw new ValueError(`${case_id} E${index}: wrong blob for ${name}`);
      const lines = splitlines(decoder.decode(git("cat-file", "blob", blob)));
      const { first, last } = span;
      if (!Number.isInteger(first) || !Number.isInteger(last) || !(1 <= first && first <= last && last <= lines.length)) {
        throw new ValueError(`${case_id} E${index}: invalid line range for ${name}`);
      }
      const exact = name + "\n" + lines.slice(first - 1, last).join("\n");
      if (evidence.id !== `E${index}` || evidence.text !== exact) {
        throw new ValueError(`${case_id} E${index}: evidence differs from ${name}:${first}-${last}`);
      }
      count += 1;
    });
  }
  return [ids.length, count, commits.size];
}

export function main(argv: string[] = process.argv.slice(2)): number {
  let repo: string;
  try {
    repo = parseArgs({ args: argv, options: { repo: { type: "string", default: DATA_DIRECTORY } } }).values.repo as string;
  } catch (failure) {
    console.error(`verify-history.ts: error: ${failure instanceof Error ? failure.message : failure}`);
    return 2;
  }
  try {
    const [cases, excerpts, commits] = verify(DATA_DIRECTORY, repo);
    console.log(`Verified ${excerpts} source excerpts for ${cases} cases at ${commits} commits.`);
    return 0;
  } catch (failure) {
    if (failure instanceof GitError) {
      console.error("Git could not resolve the source in the selected checkout.");
      console.error(failure.stderr.trim());
    } else {
      console.error(`Historical evidence check failed: ${failure instanceof Error ? failure.message : failure}`);
    }
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
