// The off-host copy: which of the suite's files are copied into a git repository the operator
// names, and what stops a copy. Only files named here leave the host. A run folder, a home folder,
// the state marks and the settings files are never among them.

import { Maybe } from "../../kernel/maybe.ts";
import { RECORD_STREAMS } from "./records.ts";

/** The clone the copy is committed in, under the suite's root. The host launcher makes it and pushes it. */
export const OFF_HOST_CLONE = "offhost";

/** The comma-separated files at the suite's root. */
export const COPIED_CSV = ["history.csv", "ledger.csv", "usage.csv", "pr-checks.csv"] as const;

/** The folders whose reports are copied: the files directly inside each that end in .md or .json. */
export const COPIED_REPORT_FOLDERS = ["findings", "rollups"] as const;

const REPORT = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:md|json)$/;

/** Whether a path from the suite's root is one of the files the copy takes. */
export const isCopied = (path: string): boolean => {
  const [first, second, ...deeper] = path.split("/");
  if (deeper.length > 0) return false;
  return Maybe.fromNullable(second).match({
    nothing: () => COPIED_CSV.some((name) => name === first),
    some: (name) => (first === "records" ? RECORD_STREAMS.some((stream) => name === `${stream}.jsonl`) : COPIED_REPORT_FOLDERS.some((folder) => folder === first) && REPORT.test(name)),
  });
};

/** The folders the copy lists, and the files it reads without listing. Every path found is still put through `isCopied`. */
export const COPIED_FOLDERS = ["records", ...COPIED_REPORT_FOLDERS] as const;

/** Text that has the shape of a credential. A file that holds one stops the whole copy: nothing is committed, and the file is named. */
const CREDENTIAL_SHAPES: readonly (readonly [string, RegExp])[] = [
  ["an Anthropic key", /sk-ant-[A-Za-z0-9_-]{16,}/],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["a GitHub token", /\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ["an OpenRouter key", /sk-or-[A-Za-z0-9_-]{16,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a bearer token", /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/],
];

/** What a text holds that looks like a credential, in words. Nothing when it holds none. */
export const credentialIn = (text: string): Maybe<string> => Maybe.first(CREDENTIAL_SHAPES.filter(([, shape]) => shape.test(text)).map(([name]) => name));

/** A repository address with a password or a token written into it, which would be kept in the clone's settings. */
export const holdsCredential = (repository: string): boolean => /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/i.test(repository);

export const commitMessage = (run: string, files: number): string => `daily suite: ${files} file(s) after run ${run}`;

/** The identity a copy is committed under. It is the suite's, not a person's, and the commit is not signed whatever the host's git settings say. */
export const COMMIT_IDENTITY: readonly string[] = ["-c", "user.name=faff-e2e", "-c", "user.email=faff-e2e@localhost", "-c", "commit.gpgsign=false"];

export type CopyOutcome =
  | { readonly kind: "not-configured" }
  | { readonly kind: "unchanged"; readonly files: number }
  | { readonly kind: "committed"; readonly files: number; readonly commit: string };

export const describeCopyOutcome = (outcome: CopyOutcome): string => {
  if (outcome.kind === "not-configured") return "off-host copy: skipped: not configured";
  if (outcome.kind === "unchanged") return `off-host copy: ${outcome.files} file(s) copied, nothing new to commit`;
  return `off-host copy: ${outcome.files} file(s) copied and committed as ${outcome.commit.slice(0, 9)}; the launcher pushes it`;
};
