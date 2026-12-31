// Copies the suite's named files into a clone of the repository the operator names, and commits
// them there. The clone is made, and the commit pushed, by the host launcher, which has the host's
// git credential; this code is given none and starts no network call. Only the files the rule in
// domain/daily-suite/off-host.ts names are read, and a file that holds what looks like a
// credential stops the copy before anything is written.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { COMMIT_IDENTITY, COPIED_CSV, COPIED_FOLDERS, type CopyOutcome, OFF_HOST_CLONE, commitMessage, credentialIn, holdsCredential, isCopied } from "../../domain/daily-suite/off-host.ts";
import type { GitFault } from "../../domain/failure/git-command.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { Git } from "./git.ts";
import { filesError, nameOf } from "./run-files.ts";

export interface CopyOffHostRequest {
  readonly root: string;
  /** The run that has just finished, for the commit's message. */
  readonly run: string;
  /** The repository's address. Nothing makes no copy. */
  readonly repository: Maybe<string>;
  /** The folder inside the repository the files are kept in. */
  readonly path: string;
}

const gitError = (cause: GitFault): DailyRunError => ({ kind: "git", cause });

interface Copied {
  readonly path: string;
  readonly text: string;
}

export class CopyOffHost {
  readonly #files: SuiteFiles;
  readonly #git: Git;

  constructor(files: SuiteFiles, processes: ProcessRunner) {
    this.#files = files;
    this.#git = new Git(processes);
    Object.freeze(this);
  }

  async execute(request: CopyOffHostRequest): Promise<Result<CopyOutcome, DailyRunError>> {
    if (request.repository.isNothing()) return Result.ok({ kind: "not-configured" });
    const repository = request.repository.value;
    if (holdsCredential(repository) || credentialIn(repository).isSome()) return Result.err({ kind: "off-host-address-holds-credential" });
    const clone = `${request.root}/${OFF_HOST_CLONE}`;
    const origin = await this.#origin(clone);
    if (origin.isErr()) return Result.err(origin.error);
    if (origin.value !== repository) return Result.err({ kind: "off-host-clone-elsewhere", clone, wanted: repository, found: origin.value });
    const read = await this.#read(request.root);
    if (read.isErr()) return Result.err(read.error);
    for (const file of read.value) {
      const written = await this.#files.writeText(`${clone}/${request.path}/${file.path}`, file.text);
      if (written.isErr()) return Result.err(filesError(written.error));
    }
    return this.#commit(clone, request, read.value.length);
  }

  /** The address the clone's origin has. A clone that is not there is the launcher's to make. */
  async #origin(clone: string): Promise<Result<string, DailyRunError>> {
    if ((await this.#files.list(`${clone}/.git`)).isErr()) return Result.err({ kind: "off-host-clone-missing", clone });
    return (await this.#git.output(clone, ["remote", "get-url", "origin"])).map((printed) => printed.trim()).mapErr(gitError);
  }

  /** Every file the copy takes, read whole. One that holds what looks like a credential is an error that names it. */
  async #read(root: string): Promise<Result<readonly Copied[], DailyRunError>> {
    const listed: string[] = [...COPIED_CSV];
    for (const folder of COPIED_FOLDERS) {
      const below = await this.#files.filesBelow(`${root}/${folder}`);
      if (below.isErr()) return Result.err(filesError(below.error));
      listed.push(...below.value.map((name) => `${folder}/${name}`));
    }
    const copied: Copied[] = [];
    for (const path of listed.filter(isCopied)) {
      const text = await this.#files.readText(`${root}/${path}`);
      // A file of the list that the suite has not written yet is not copied.
      if (text.isErr() && text.error.kind === "not-found") continue;
      if (text.isErr()) return Result.err(filesError(text.error));
      const credential = credentialIn(text.value);
      if (credential.isSome()) return Result.err({ kind: "off-host-file-holds-credential", path, what: credential.value });
      copied.push({ path, text: text.value });
    }
    return Result.ok(copied);
  }

  async #commit(clone: string, request: CopyOffHostRequest, files: number): Promise<Result<CopyOutcome, DailyRunError>> {
    const staged = await this.#git.output(clone, ["add", "--", request.path]);
    const changed = await staged.andThenAsync(() => this.#git.output(clone, ["status", "--porcelain", "--", request.path]));
    if (changed.isErr()) return Result.err(gitError(changed.error));
    if (changed.value.trim() === "") return Result.ok({ kind: "unchanged", files });
    const committed = await this.#git.output(clone, [...COMMIT_IDENTITY, "commit", "--quiet", "--no-verify", "--message", commitMessage(nameOf(request.run), files), "--", request.path]);
    const commit = await committed.andThenAsync(() => this.#git.output(clone, ["rev-parse", "HEAD"]));
    return commit.map((printed): CopyOutcome => ({ kind: "committed", files, commit: printed.trim() })).mapErr(gitError);
  }
}
