// Gathers one thing for each ticket, all at once, and keeps each under its ticket's key.

import type { TicketKey } from "../../domain/scenario/ticket.ts";

export const everyTicket = async <T>(tickets: readonly TicketKey[], gather: (ticket: TicketKey) => Promise<T>): Promise<ReadonlyMap<TicketKey, T>> =>
  new Map(await Promise.all(tickets.map(async (ticket) => [ticket, await gather(ticket)] as const)));
