// The fields the real gh offers under `--json` for each command the stand-in prints as JSON, as
// gh 2.104.0 lists them. A field outside the list is refused in gh's own words; a field in the list
// that the stand-in does not hold is refused as not supported.

import type { Document } from "../../../domain/json/document.ts";
import { NOT_MODELLED } from "../../../domain/forge/forge-error.ts";
import { Result } from "../../../kernel/result.ts";

export const PULL_REQUEST_FIELDS: readonly string[] = [
  "additions", "assignees", "author", "autoMergeRequest", "baseRefName", "baseRefOid", "body", "changedFiles", "closed", "closedAt",
  "closingIssuesReferences", "comments", "commits", "createdAt", "deletions", "files", "fullDatabaseId", "headRefName", "headRefOid",
  "headRepository", "headRepositoryOwner", "id", "isCrossRepository", "isDraft", "labels", "latestReviews", "maintainerCanModify", "mergeCommit",
  "mergeStateStatus", "mergeable", "mergedAt", "mergedBy", "milestone", "number", "potentialMergeCommit", "projectCards", "projectItems",
  "reactionGroups", "reviewDecision", "reviewRequests", "reviews", "state", "statusCheckRollup", "title", "updatedAt", "url",
];

export const CHECK_FIELDS: readonly string[] = [
  "bucket", "completedAt", "description", "event", "link", "name", "startedAt", "state", "workflow",
];

export const REPOSITORY_FIELDS: readonly string[] = [
  "archivedAt", "assignableUsers", "codeOfConduct", "contactLinks", "createdAt", "defaultBranchRef", "deleteBranchOnMerge", "description",
  "diskUsage", "forkCount", "fundingLinks", "hasDiscussionsEnabled", "hasIssuesEnabled", "hasProjectsEnabled", "hasWikiEnabled", "homepageUrl", "id",
  "isArchived", "isBlankIssuesEnabled", "isEmpty", "isFork", "isInOrganization", "isMirror", "isPrivate", "isSecurityPolicyEnabled", "isTemplate",
  "isUserConfigurationRepository", "issueTemplates", "issues", "labels", "languages", "latestRelease", "licenseInfo", "mentionableUsers",
  "mergeCommitAllowed", "milestones", "mirrorUrl", "name", "nameWithOwner", "openGraphImageUrl", "owner", "parent", "primaryLanguage", "projects",
  "projectsV2", "pullRequestTemplates", "pullRequests", "pushedAt", "rebaseMergeAllowed", "repositoryTopics", "securityPolicyUrl",
  "squashMergeAllowed", "sshUrl", "stargazerCount", "templateRepository", "updatedAt", "url", "usesCustomOpenGraphImage", "viewerCanAdminister",
  "viewerDefaultCommitEmail", "viewerDefaultMergeMethod", "viewerHasStarred", "viewerPermission", "viewerPossibleCommitEmails", "viewerSubscription",
  "visibility", "watchers",
];

/**
 * The fields asked for, checked against what gh offers and what the document holds. `document` is
 * one object of the answer; an empty list has none to check against, so only gh's list is checked.
 */
export const checkedFields = (asked: readonly string[], offered: readonly string[], held: readonly Document[]): Result<readonly string[], string> => {
  const unknown = asked.find((field) => !offered.includes(field));
  if (unknown !== undefined) return Result.err(`Unknown JSON field: ${JSON.stringify(unknown)}\nAvailable fields:\n${offered.map((field) => `  ${field}`).join("\n")}`);
  const missing = asked.find((field) => held.some((document) => !Object.hasOwn(document, field)));
  return missing === undefined ? Result.ok(asked) : Result.err(`${NOT_MODELLED} the JSON field ${missing}`);
};
