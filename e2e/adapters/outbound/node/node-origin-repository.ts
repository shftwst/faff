// Reads and writes the bare origin repository on the local disk by running git.

import type { GitError } from "../../../application/ports/outbound/git-repository.ts";
import type { MergeCommitRequest, OriginRepository, TreeEntry } from "../../../application/ports/outbound/origin-repository.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { RefUpdate } from "../../../domain/forge/merge.ts";
import type { GitIdentity } from "../../../domain/scenario/seed.ts";
import type { Comparison, ObjectKind } from "../../../domain/forge/output.ts";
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

const failed = (args: readonly string[], exit: Exit): GitError => ({ kind: "git-failed", query: args.join(" "), exitCode: exit.code, stderr: exit.stderr });

/** What git prints when an object or a path in a tree is not there. */
const ABSENT = /Not a valid object name|does not exist in|exists on disk, but not in/;
const NO_REPOSITORY = /not a git repository/i;

const OBJECT_KINDS: readonly ObjectKind[] = ["commit", "tree", "blob", "tag"];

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
    const tree = await this.#find(origin, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{tree}`]);
    return tree.andThenAsync(async (found): Promise<Result<Maybe<TreeEntry>, GitError>> => {
      if (found.isNothing()) return Result.ok(Maybe.nothing());
      if (path === "") return Result.ok(Maybe.some({ kind: "root" }));
      const object = `${found.value.stdout.trim()}:${path}`;
      const kind = await this.#find(origin, ["cat-file", "-t", object]);
      return kind.andThenAsync(async (named): Promise<Result<Maybe<TreeEntry>, GitError>> => {
        // A folder below the root, a submodule or nothing at all: none is a file the forge can give back.
        if (named.map((exit) => exit.stdout.trim()).filter((type) => type === "blob").isNothing()) return Result.ok(Maybe.nothing());
        return (await this.#git(origin, ["cat-file", "blob", object])).map((exit) => Maybe.some<TreeEntry>({ kind: "file", bytes: new TextEncoder().encode(exit.stdout) }));
      });
    });
  }

  /**
   * `cat-file --batch-check` answers for a missing object with a line ending in "missing" and exit 0,
   * which is told apart from a repository that cannot be read, and it takes the name from standard
   * input, so no name is read as an option. Any other word is not something the forge can describe: a failure, not absence.
   */
  async kindAt(origin: RunFile, revision: string, path: string): Promise<Result<Maybe<ObjectKind>, GitError>> {
    const object = path === "" ? revision : `${revision}:${path}`;
    // A name with a line break would be read as two names. The forge models no path that has one.
    if (/[\r\n]/.test(object)) return Result.ok(Maybe.nothing());
    const args = ["cat-file", "--batch-check=%(objecttype)"];
    const named = await this.#git(origin, args, `${object}\n`);
    return named.andThen((exit): Result<Maybe<ObjectKind>, GitError> => {
      const answer = exit.stdout.trim();
      if (answer.endsWith(" missing")) return Result.ok(Maybe.nothing());
      return Maybe.fromNullable(OBJECT_KINDS.find((kind) => kind === answer)).match({
        some: (kind) => Result.ok(Maybe.some(kind)),
        nothing: () => Result.err(failed(args, exit)),
      });
    });
  }

  /**
   * git merge-tree exits with 0 for a clean merge and with 1 for a conflict, when it still prints the
   * tree it wrote. It also exits with 1, printing no tree, for a commit it cannot find: that is a failure.
   */
  async mergesCleanly(origin: RunFile, base: string, head: string): Promise<Result<boolean, GitError>> {
    const args = ["merge-tree", "--write-tree", base, head];
    return (await this.#run(origin, args, "")).andThen((exit) => {
      if (exit.code === 0) return Result.ok(true);
      return exit.code === 1 && /^[a-f0-9]{40,64}\n/.test(exit.stdout) ? Result.ok(false) : Result.err(failed(args, exit));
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
    return (await this.#run(origin, args, stdin)).andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err(failed(args, exit))));
  }

  /**
   * Asks git whether a thing exists. git says "no such thing" in two ways, and only those are
   * Nothing: `rev-parse --verify --quiet` exits with 1 and prints nothing, and `cat-file` exits with
   * 128 and names the object as missing or not valid. Every other failure (a repository that is not
   * there, a corrupt object, a git that could not start) is an error, never absence.
   */
  async #find(origin: RunFile, args: readonly string[]): Promise<Result<Maybe<Exit>, GitError>> {
    return (await this.#run(origin, args, "")).andThen((exit): Result<Maybe<Exit>, GitError> => {
      if (exit.code === 0) return Result.ok(Maybe.some(exit));
      const quietNo = exit.code === 1 && exit.stderr.trim() === "";
      const namedMissing = exit.code === 128 && ABSENT.test(exit.stderr) && !NO_REPOSITORY.test(exit.stderr);
      return quietNo || namedMissing ? Result.ok(Maybe.nothing()) : Result.err(failed(args, exit));
    });
  }

  async #run(origin: RunFile, args: readonly string[], stdin: string): Promise<Result<Exit, GitError>> {
    const ran = await this.#processes.run({ program: "git", args: ["--git-dir", pathOf(origin), ...args], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.some(stdin), timeoutMs: TIMEOUT_MS });
    return ran.mapErr((cause): GitError => ({ kind: "git-not-run", cause }));
  }
}
