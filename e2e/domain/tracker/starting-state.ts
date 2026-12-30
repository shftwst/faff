// The tracker's state before the first call: the seeded tickets in the backlog, and nothing else.

import { Maybe } from "../../kernel/maybe.ts";
import type { SeededTicket } from "../scenario/seed.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { IssueRecord, TrackerState } from "./state.ts";
import { STATUS_WHEN_CREATED, TEAM_LABELS } from "./workspace.ts";

const seeded = (ticket: SeededTicket, automationLabel: string, at: Timestamp): IssueRecord => ({
  id: ticket.id,
  identifier: ticket.key,
  title: ticket.title,
  description: ticket.description,
  status: STATUS_WHEN_CREATED,
  labels: ticket.automated ? [automationLabel] : [],
  priority: Maybe.nothing(),
  parentId: Maybe.nothing(),
  blockedBy: ticket.blockedBy,
  relatedTo: [],
  createdAt: at,
  updatedAt: at,
});

export const startingTrackerState = (tickets: readonly SeededTicket[], automationLabel: string, at: Timestamp): TrackerState => ({
  issues: new Map(tickets.map((ticket) => [ticket.key, seeded(ticket, automationLabel, at)] as const)),
  comments: [],
  reviews: [],
  attachments: [],
  labels: TEAM_LABELS,
  operations: [],
});
