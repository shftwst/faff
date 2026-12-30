import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMode } from "./mode.ts";
import { behaviourOf, builtTickets, expectedPeakClaims, neverBuiltTickets } from "./scenario.ts";
import { mentionsAnyTicketOf, mentionsTicket } from "./ticket.ts";
import { WAVE_SCENARIO } from "./wave-scenario.ts";

test("a ticket key matches only as a whole key", () => {
  assert.equal(mentionsTicket("Filed KIT-21 from KIT-17.", "KIT-21"), true);
  assert.equal(mentionsTicket("kit-21-clamp-batch", "KIT-21"), true);
  assert.equal(mentionsTicket("Filed KIT-210.", "KIT-21"), false);
  assert.equal(mentionsTicket("TOOLKIT-21", "KIT-21"), false);
  assert.equal(mentionsAnyTicketOf("build KIT-3 first", "KIT"), true);
  assert.equal(mentionsAnyTicketOf("/faff:faff-beep-boop", "KIT"), false);
});

test("parallel mode builds the independent tickets as well", () => {
  assert.deepEqual(builtTickets(WAVE_SCENARIO, "sequential"), ["KIT-17", "KIT-18", "KIT-21"]);
  assert.deepEqual(builtTickets(WAVE_SCENARIO, "parallel"), ["KIT-17", "KIT-18", "KIT-21", "KIT-14", "KIT-15", "KIT-16"]);
  assert.deepEqual(neverBuiltTickets(WAVE_SCENARIO), ["KIT-19", "KIT-20"]);
});

test("one claim at a time in sequence, two or three in parallel", () => {
  assert.deepEqual(expectedPeakClaims("sequential"), { least: 1, most: 1 });
  assert.deepEqual(expectedPeakClaims("parallel"), { least: 2, most: 3 });
});

test("every built ticket has a behaviour, and the tickets never built have none", () => {
  for (const ticket of builtTickets(WAVE_SCENARIO, "parallel")) assert.equal(behaviourOf(WAVE_SCENARIO, ticket).isSome(), true, ticket);
  for (const ticket of neverBuiltTickets(WAVE_SCENARIO)) assert.equal(behaviourOf(WAVE_SCENARIO, ticket).isNothing(), true, ticket);
});

test("a mode is one of the two known words", () => {
  assert.equal(parseMode("parallel").unwrapOr("sequential"), "parallel");
  assert.equal(parseMode("both").isNothing(), true);
});
