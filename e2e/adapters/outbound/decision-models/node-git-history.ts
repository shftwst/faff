// Reads git history by running git in the chosen checkout. A blob is read as bytes and must be
// UTF-8, so a file in another encoding is an error and is never quietly repaired.

import { execFile } from "node:child_process";
import type { GitHistory, GitHistoryError } from "../../../application/ports/outbound/git-history.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const MAX_OUTPUT_BYTES = 2 ** 30;

interface Answer {
  readonly stdout: Buffer;
}

const run = (repository: string, query: readonly string[]): Promise<Result<Answer, GitHistoryError>> =>
  new Promise((resolve) => {
    // execFile throws, before it starts anything, at an argument it cannot pass on, such as one that holds a NUL.
    const started = Result.attempt(() =>
      execFile("git", ["-C", repository, ...query], { encoding: "buffer", maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
        if (error === null) resolve(Result.ok({ stdout }));
        else if (typeof error.code === "number") resolve(Result.err({ kind: "git-failed", query: query.join(" "), stderr: stderr.toString("utf8") }));
        else resolve(Result.err({ kind: "git-not-run", detail: error.message }));
      }),
    );
    if (started.isErr()) resolve(Result.err({ kind: "git-not-run", detail: messageOf(started.error) }));
  });

export class NodeGitHistory implements GitHistory {
  constructor() {
    Object.freeze(this);
  }

  async objectType(repository: string, objectId: string): Promise<Result<string, GitHistoryError>> {
    return (await run(repository, ["cat-file", "-t", objectId])).map((answer) => answer.stdout.toString("utf8").trim());
  }

  async blobAt(repository: string, commit: string, path: string): Promise<Result<string, GitHistoryError>> {
    return (await run(repository, ["rev-parse", "--verify", `${commit}:${path}`])).map((answer) => answer.stdout.toString("utf8").trim());
  }

  async blobText(repository: string, blob: string): Promise<Result<string, GitHistoryError>> {
    // ignoreBOM keeps a leading byte-order mark in the text, as Python's decoding did.
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return (await run(repository, ["cat-file", "blob", blob])).andThen((answer) => Result.attempt(() => decoder.decode(answer.stdout)).mapErr((): GitHistoryError => ({ kind: "blob-not-utf8", blob })));
  }
}
