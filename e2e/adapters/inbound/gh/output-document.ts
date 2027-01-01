// What a forge command prints: a line of text, or a document. Each record is written by the
// domain's own record documents; this file adds what belongs to an answer and to no stored record.

import { CHECK_NAME } from "../../../domain/forge/check-run.ts";
import { type ForgeOutput, type ObjectKind, comparisonStatus } from "../../../domain/forge/output.ts";
import { isOpen } from "../../../domain/forge/pull-request.ts";
import { checkRunDocument, mergeResultDocument, pullRequestDocument } from "../../../domain/forge/record-documents.ts";
import { MAIN_BRANCH, OWNER, REPOSITORY_NAME, REPOSITORY_URL, SLUG, VIEWER } from "../../../domain/forge/repository.ts";
import type { Document, DocumentValue } from "../../../domain/json/document.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { selectTree } from "./select-fields.ts";

export type Printed = { readonly kind: "text"; readonly text: string } | { readonly kind: "document"; readonly document: DocumentValue };

/** The repository under the names both `gh repo view` and the REST API use for the same facts. */
const REPOSITORY: Document = {
  nameWithOwner: SLUG,
  name: REPOSITORY_NAME,
  owner: { login: OWNER },
  url: REPOSITORY_URL,
  defaultBranchRef: { name: MAIN_BRANCH },
  default_branch: MAIN_BRANCH,
  viewerPermission: "ADMIN",
  permissions: { push: true, admin: true },
  allow_squash_merge: true,
  allow_merge_commit: true,
  squashMergeAllowed: true,
  mergeCommitAllowed: true,
  isPrivate: true,
};

/** Main takes changes by pull request only, with no approval needed, once the one check has passed. */
const BRANCH_RULES: DocumentValue = [
  { type: "pull_request", parameters: { required_approving_review_count: 0, require_code_owner_review: false } },
  { type: "required_status_checks", parameters: { required_status_checks: [{ context: CHECK_NAME }] } },
];

const text = (line: string): Printed => ({ kind: "text", text: line });
const document = (value: DocumentValue): Printed => ({ kind: "document", document: value });

const ref = (name: string, oid: string): Document => ({ name, target: { oid } });

const TYPENAMES: Readonly<Record<ObjectKind, string>> = { commit: "Commit", tree: "Tree", blob: "Blob", tag: "Tag" };

/** What a GraphQL `object(...)` lookup answers with: its type, or null when there is no such object. */
const lookup = (found: Maybe<ObjectKind>): Maybe<Document> => found.map((kind): Document => ({ __typename: TYPENAMES[kind] }));

const commitTarget = (oid: string): Document => ({ target: { __typename: "Commit", oid } });

export const printedFor = (output: ForgeOutput): Printed => {
  switch (output.kind) {
    case "authenticated":
      return text("Authenticated to local qualification forge");
    case "repository":
      return document(REPOSITORY);
    case "viewer":
      return document({ login: VIEWER, id: 1, type: "User" });
    case "branch-rules":
      return document(BRANCH_RULES);
    case "commit-status":
      return document({ state: "pending", statuses: [] });
    case "check-runs":
      return document({ total_count: output.runs.length, check_runs: output.runs.map(checkRunDocument) });
    case "comparison":
      return document({
        status: comparisonStatus(output.comparison),
        base_commit: { sha: output.comparison.base },
        merge_base_commit: { sha: output.comparison.mergeBase },
        ahead_by: output.comparison.aheadBy,
        behind_by: output.comparison.behindBy,
        commits: output.comparison.commits.map((sha) => ({ sha })),
      });
    case "file-content":
      return document({ content: Buffer.from(output.bytes).toString("base64"), encoding: "base64" });
    case "folder-listing":
      return document([]);
    case "landing-view": {
      const { pullRequest, baseTip } = output;
      // The head branch of a merged pull request may be gone, so only an open one names it.
      const headRef = isOpen(pullRequest) ? Maybe.some(ref(pullRequest.headRefName, pullRequest.headRefOid)) : Maybe.nothing<Document>();
      const held: Document = { repository: { nameWithOwner: SLUG, pullRequest: { ...pullRequestDocument(pullRequest), baseRef: ref(pullRequest.baseRefName, baseTip), headRef } } };
      return document({ data: selectTree(held, output.selection) });
    }
    case "base-view": {
      const { pullRequest, baseTip, rebaseTip } = output;
      const rebase: Document = rebaseTip.match({ some: (tip) => ({ rebaseRef: tip.map((oid): Document => commitTarget(oid)) }), nothing: () => ({}) });
      const row: Document = { number: pullRequest.number, baseRefName: pullRequest.baseRefName, baseRef: { name: pullRequest.baseRefName, ...commitTarget(baseTip) } };
      return document({ data: { repository: { pullRequest: row, ...rebase } } });
    }
    case "object-view": {
      const rebase: Document = output.rebaseAnchor.match({ some: (found) => ({ rebaseAnchor: lookup(found) }), nothing: () => ({}) });
      return document({ data: { repository: { mergeBase: lookup(output.mergeBase), anchor: lookup(output.anchor), ...rebase } } });
    }
    case "created":
      return text(output.url);
    case "pull-request":
      return document(pullRequestDocument(output.pullRequest));
    case "pull-requests":
      return document(output.pullRequests.map(pullRequestDocument));
    case "check-rows":
      return document([{ name: CHECK_NAME, state: output.conclusion.toUpperCase(), bucket: output.conclusion === "success" ? "pass" : "fail", link: `${output.pullRequest.url}/checks` }]);
    case "checks-passed":
      return text(`${CHECK_NAME}\tpass\t0s`);
    case "merged":
      return document(mergeResultDocument(output.result));
    default:
      return unreachable(output, "printedFor");
  }
};
