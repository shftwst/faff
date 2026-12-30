// The one team and project the fake tracker holds, and the workflow its issues move through.

import { Maybe } from "../../kernel/maybe.ts";
import type { TicketKey } from "../scenario/ticket.ts";

export const TEAM = "KIT";

export const PROJECT = { id: "timer-kit", name: "Timer Kit" } as const;

export const ISSUE_STATUSES = ["Backlog", "Todo", "In Progress", "In Review", "Done"] as const;

export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export type StatusType = "backlog" | "unstarted" | "started" | "completed";

const TYPE_OF: Readonly<Record<IssueStatus, StatusType>> = {
  Backlog: "backlog",
  Todo: "unstarted",
  "In Progress": "started",
  "In Review": "started",
  Done: "completed",
};

export const STATUS_WHEN_CREATED: IssueStatus = "Backlog";

/** An issue in this status no longer blocks the issues that wait on it. */
export const STATUS_WHEN_FINISHED: IssueStatus = "Done";

export const statusTypeOf = (status: IssueStatus): StatusType => TYPE_OF[status];

export const parseStatus = (text: string): Maybe<IssueStatus> => Maybe.fromNullable(ISSUE_STATUSES.find((status) => status === text));

export const isThisTeam = (team: string): boolean => team === TEAM;

/** A project is named by its id or by its name. */
export const isThisProject = (project: string): boolean => project === PROJECT.id || project === PROJECT.name;

export const issueKey = (number: number): TicketKey => `${TEAM}-${number}`;

export const issueUrl = (key: TicketKey): string => `https://fixture.invalid/issue/${key}`;

/** The labels the team has before any issue carries one. */
export const TEAM_LABELS: readonly string[] = ["faff-automate", "faff-claimed"];

/** Every comment is written by the same author: the agent under test. */
export const COMMENT_AUTHOR = { id: "fixture-agent", name: "Qualification worker" } as const;
