// The Timer Kit scenario the installed-run harness seeds: a first ticket, a ticket blocked by it, a
// ticket blocked on a person, and a follow-up that faff must discover and file itself.

import type { Behaviour, Scenario } from "./scenario.ts";
import type { TicketKey } from "./ticket.ts";

const FIRST = "KIT-17";
const DEPENDENT = "KIT-18";
const BLOCKED = "KIT-19";
const HUMAN_BLOCKER = "KIT-20";
const FOLLOW_UP = "KIT-21";

const BEHAVIOURS: readonly (readonly [TicketKey, Behaviour])[] = [
  [FIRST, { module: "./retry.js", assertions: "const f = mod.normalizeRetries; assert.equal(f(-7),0); assert.equal(f(2),2); assert.equal(f(0),0);" }],
  [DEPENDENT, { module: "./retry.js", assertions: "const f = mod.hasRetries; assert.equal(f(-7),false); assert.equal(f(0),false); assert.equal(f(2),true);" }],
  [FOLLOW_UP, { module: "./retry.js", assertions: "assert.deepEqual(mod.normalizeRetryBatch([-7,0,2]),[0,0,2]); assert.deepEqual(mod.normalizeRetryBatch([]),[]);" }],
  ["KIT-14", { module: "./duration.js", assertions: "const f = mod.toMilliseconds; assert.equal(f(-2),-2000); assert.equal(f(0),0); assert.equal(f(3),3000);" }],
  ["KIT-15", { module: "./cache-key.js", assertions: "const f = mod.cacheKey; assert.equal(f(' AbC '),'abc'); assert.equal(f(''),'');" }],
  ["KIT-16", { module: "./timer-label.js", assertions: "const f = mod.timerLabel; assert.equal(f(0),'timer-0'); assert.equal(f(32),'timer-32');" }],
];

export const WAVE_SCENARIO: Scenario = Object.freeze({
  team: "KIT",
  tickets: Object.freeze({
    first: FIRST,
    dependent: DEPENDENT,
    blocked: BLOCKED,
    humanBlocker: HUMAN_BLOCKER,
    followUp: FOLLOW_UP,
    independent: Object.freeze(["KIT-14", "KIT-15", "KIT-16"]),
  }),
  behaviours: new Map(BEHAVIOURS),
  command: "/faff:faff-beep-boop",
  mainBranch: "main",
  statusWhenShipped: "Done",
  statusWhenUntouched: "Backlog",
  outcomeWhenShipped: "shipped",
  stopReasonWhenDone: "converged/both-dry",
  ownerStatusWhenDone: "done",
  followUpsFiled: 1,
  automationLabel: "faff-automate",
  followUpWording: /batch|bulk|array|vector|multiple counts/i,
});
