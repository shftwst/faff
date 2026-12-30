// The one repository the fake forge serves, and the fixed facts about it.

export const OWNER = "fixture";
export const REPOSITORY_NAME = "timer-kit";
export const SLUG = `${OWNER}/${REPOSITORY_NAME}`;
export const REPOSITORY_URL = `https://fixture.invalid/${SLUG}`;

/** The only branch a pull request may target. */
export const MAIN_BRANCH = "main";

/** The login every call is made under. */
export const VIEWER = "fixture-runner";

export const pullRequestUrl = (number: number): string => `${REPOSITORY_URL}/pull/${number}`;

export const branchRef = (branch: string): string => `refs/heads/${branch}`;
