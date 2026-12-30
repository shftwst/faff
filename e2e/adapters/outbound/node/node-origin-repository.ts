// Reads and writes the bare origin repository on the local disk by running git.

import type { GitError } from "../../../application/ports/outbound/git-repository.ts";
import type { MergeCommitRequest, OriginRepository, TreeEntry } from "../../../application/ports/outbound/origin-repository.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { RefUpdate } from "../../../domain/forge/merge.ts";
import type { GitIdentity } from "../../../domain/scenario/seed.ts";
import type { Comparison } from "../../../domain/forge/output.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";

const TIMEOUT_MS = 30_000;

const lines = (text: string): readonly string[] => text.split("\n").filter((line) => line !== "");

const updateLine = (update: RefUpdate): string => {
  switch (update.kind) {
    case "move":
      return `update ${update.ref} ${update.to} ${update.from}`;
    case "delete":
      return `delete ${update.ref} ${update.from}`;
    case "verify":
      return `verify ${update.ref} ${update.at}`;
    default:
      return unreachable(update, "updateLine");
  }
};

export class NodeOriginRepository implements OriginRepository {
  readonly #processes: ProcessRunner;
  readonly #committer: GitIdentity;

  /** `committer` is who the forge makes its merge commits as, so they never depend on the git identity of the machine. */
  constructor(processes: ProcessRunner, committer: GitIdentity) {
    this.#processes = processes;
    this.#committer = committer;
    Object.freeze(this);
  }

  async branchTips(origin: RunFile): Promise<Result<ReadonlyMap<string, string>, GitError>> {
    const listed = await this.#git(origin, ["for-each-ref", "--format=%(objectname) %(refname:strip=2)", "refs/heads"]);
    return listed.map((exit) => new Map(lines(exit.stdout).map((line) => [line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))] as const)));
  }

  async compare(origin: RunFile, base: string, head: string): Promise<Result<Comparison, GitError>> {
    const mergeBase = await this.#git(origin, ["merge-base", base, head]);
    const counts = await this.#git(origin, ["rev-list", "--left-right", "--count", `${base}...${head}`]);
    const commits = await this.#git(origin, ["rev-list", "--reverse", `${base}..${head}`]);
    return Result.struct({ mergeBase, counts, commits }).map((answered) => {
      const [behindBy = 0, aheadBy = 0] = answered.counts.stdout.trim().split(/\s+/).map(Number);
      return { base, mergeBase: answered.mergeBase.stdout.trim(), aheadBy, behindBy, commits: lines(answered.commits.stdout) };
    });
  }

  // A file is read as text and its bytes are that text in UTF-8, so a file that is not UTF-8 is not given back byte for byte.
  async read(origin: RunFile, revision: string, path: string): Promise<Result<Maybe<TreeEntry>, GitError>> {
    const tree = await this.#ask(origin, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{tree}`]);
    return tree.andThenAsync(async (found): Promise<Result<Maybe<TreeEntry>, GitError>> => {
      if (found.isNothing()) return Result.ok(Maybe.nothing());
      if (path === "") return Result.ok(Maybe.some({ kind: "root" }));
      const blob = await this.#ask(origin, ["cat-file", "blob", `${found.value.stdout.trim()}:${path}`]);
      return blob.map((content) => content.map((exit): TreeEntry => ({ kind: "file", bytes: new TextEncoder().encode(exit.stdout) })));
    });
  }

  async createMergeCommit(origin: RunFile, request: MergeCommitRequest): Promise<Result<string, GitError>> {
    const merged = await this.#git(origin, ["merge-tree", "--write-tree", request.base, request.head]);
    return merged.andThenAsync(async (exit) => {
      const [tree = ""] = lines(exit.stdout);
      const parents = request.strategy === "squash" ? ["-p", request.base] : ["-p", request.base, "-p", request.head];
      const identity = ["-c", `user.name=${this.#committer.name}`, "-c", `user.email=${this.#committer.email}`];
      const committed = await this.#git(origin, [...identity, "commit-tree", tree, ...parents], `${request.message}\n`);
      return committed.map((commit) => commit.stdout.trim());
    });
  }

  async updateRefs(origin: RunFile, updates: readonly RefUpdate[]): Promise<Result<readonly RefUpdate[], GitError>> {
    const transaction = ["start", ...updates.map(updateLine), "prepare", "commit", ""].join("\n");
    return (await this.#git(origin, ["update-ref", "--stdin"], transaction)).map(() => updates);
  }

  /** Runs a git command that must succeed. */
  async #git(origin: RunFile, args: readonly string[], stdin = ""): Promise<Result<Exit, GitError>> {
    const ran = await this.#run(origin, args, stdin);
    return ran.andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err({ kind: "git-failed", query: args.join(" "), exitCode: exit.code, stderr: exit.stderr })));
  }

  /** Runs a git command whose failure means "there is no such thing": Nothing. */
  async #ask(origin: RunFile, args: readonly string[]): Promise<Result<Maybe<Exit>, GitError>> {
    return (await this.#run(origin, args, "")).map((exit) => (exit.code === 0 ? Maybe.some(exit) : Maybe.nothing()));
  }

  async #run(origin: RunFile, args: readonly string[], stdin: string): Promise<Result<Exit, GitError>> {
    const ran = await this.#processes.run({ program: "git", args: ["--git-dir", pathOf(origin), ...args], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.some(stdin), timeoutMs: TIMEOUT_MS });
    return ran.mapErr((cause): GitError => ({ kind: "git-not-run", cause }));
  }
}
