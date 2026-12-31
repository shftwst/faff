// A command to the forge, parsed from the arguments of one call: one variant for each thing the
// stand-in answers.

import type { Maybe } from "../../kernel/maybe.ts";
import type { SelectedField } from "./graphql-selection.ts";

/** Where the body of a new pull request comes from. */
export type BodySource =
  | { readonly kind: "inline"; readonly text: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "standard-input" };

/** The fixture repository allows a squash and a merge commit. It does not allow a rebase. */
export type MergeStrategy = "squash" | "merge";

export type ListedState = "OPEN" | "CLOSED" | "MERGED" | "ALL";

export type ForgeCommand =
  | { readonly kind: "auth-status" }
  | { readonly kind: "repository-view" }
  | { readonly kind: "viewer" }
  | { readonly kind: "branch-rules" }
  | { readonly kind: "commit-status"; readonly revision: string }
  | { readonly kind: "check-runs"; readonly revision: string }
  | { readonly kind: "compare"; readonly base: string; readonly head: string }
  /** `path` is "" for the root of the tree. */
  | { readonly kind: "contents"; readonly path: string; readonly ref: string }
  | { readonly kind: "landing-query"; readonly number: string; readonly selection: readonly SelectedField[] }
  | { readonly kind: "merge-route"; readonly number: string }
  | { readonly kind: "pr-create"; readonly head: Maybe<string>; readonly base: string; readonly title: Maybe<string>; readonly body: BodySource; readonly isDraft: boolean }
  /** `titleWords` is the text of a `--search "<text> in:title"`. At most `limit` are listed. */
  | { readonly kind: "pr-list"; readonly state: ListedState; readonly head: Maybe<string>; readonly base: Maybe<string>; readonly titleWords: Maybe<string>; readonly limit: number }
  /** A selector is a number, a URL or a head branch. Nothing means the branch the command was run on. */
  | { readonly kind: "pr-view"; readonly selector: Maybe<string> }
  | { readonly kind: "pr-ready"; readonly selector: Maybe<string> }
  | { readonly kind: "pr-checks"; readonly selector: Maybe<string>; readonly asJson: boolean }
  | { readonly kind: "pr-merge"; readonly selector: Maybe<string>; readonly matchHeadCommit: Maybe<string>; readonly strategy: MergeStrategy; readonly deleteBranch: boolean };

export type CommandOf<Kind extends ForgeCommand["kind"]> = Extract<ForgeCommand, { readonly kind: Kind }>;

/** What the call log records about a call, whether or not the forge has a command for it. */
export interface Invocation {
  readonly operation: readonly string[];
  readonly endpoint: Maybe<string>;
}
