// Test support: the files of a finished sequential run in which faff did everything, as the text a
// run folder would hold, so the use case can be driven through an in-memory store.

import { Maybe } from "../../../kernel/maybe.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { closingMarker, openingMarker } from "../../../domain/scoring/review-block.ts";

export const RUN = "run-20261101-000000-beepboop-full-abc123";
export const SEED = "5".repeat(40);
export const MAIN = "9".repeat(40);

const { first: FIRST, dependent: DEPENDENT, blocked: BLOCKED, humanBlocker: HUMAN_BLOCKER, followUp: FOLLOW_UP } = WAVE_SCENARIO.tickets;
const BUILT = [FIRST, DEPENDENT, FOLLOW_UP];
const RUN_FOLDER = `repo/.faff/runs/${RUN}`;
const EPOCH = Date.UTC(2026, 10, 1);

const at = (seconds: number): string => new Date(EPOCH + seconds * 1000).toISOString();
const digits = (ticket: string): string => ticket.replace(/\D/g, "");
export const headOf = (ticket: string): string => `${digits(ticket)}a`.repeat(14).slice(0, 40);
export const mergeOf = (ticket: string): string => `${digits(ticket)}b`.repeat(14).slice(0, 40);
const issueId = (ticket: string): string => `id-${ticket}`;
const specOf = (ticket: string): string =>
  [
    `# ${ticket}`,
    "",
    `> Spec: faffter-noon-spec, confidence: high. Full spec on Linear ${ticket}.`,
    "",
    "## DONE",
    "- [ ] Negative retry counts yield zero.",
    "",
  ].join("\n");
const reviewOf = (ticket: string): string => `${openingMarker(ticket)}\nReview passed.\n${closingMarker(ticket)}`;

const issue = (ticket: string, status: string, more: object = {}): object => ({
  id: issueId(ticket),
  identifier: ticket,
  title: `Work for ${ticket}`,
  description: "",
  status,
  labels: [],
  blockedBy: [],
  relatedTo: [],
  ...more,
});

const call = (tool: string, seconds: number, more: object = {}): object => ({ tool, arguments: {}, at: at(seconds), observed: [], ok: true, ...more });
const seen = (ticket: string, openBlockers: readonly string[] = []): object => ({ identifier: ticket, status: "Backlog", open_blockers: openBlockers });
const logged = (type: string, seconds: number, more: object = {}): object => ({ run_id: RUN, type, ts: at(seconds), ...more });

/** When each ticket's prep starts. Each delivery takes 50 seconds. */
const START = new Map([
  [FIRST, 120],
  [DEPENDENT, 220],
  [FOLLOW_UP, 320],
]);
const startOf = (ticket: string): number => Maybe.fromNullable(START.get(ticket)).unwrapOr(0);

const trackerCalls = (ticket: string): readonly object[] => [
  call("create_comment", startOf(ticket) + 5, { arguments: { issueId: ticket, body: specOf(ticket) }, result_id: `spec-${ticket}` }),
  call("update_issue", startOf(ticket) + 21, { arguments: { id: ticket, status: "In Progress" }, result_id: issueId(ticket) }),
  call("create_comment", startOf(ticket) + 30, { arguments: { issueId: ticket, body: reviewOf(ticket) }, result_id: `review-${ticket}` }),
  call("update_issue", startOf(ticket) + 41, { arguments: { id: ticket, state: "Done" }, result_id: issueId(ticket) }),
];

const events = (ticket: string): readonly object[] => [
  logged("prep-start", startOf(ticket), { issue: ticket }),
  logged("prep-done", startOf(ticket) + 10, { issue: ticket, data: { outcome: "promoted" } }),
  logged("build-start", startOf(ticket) + 20, { issue: ticket }),
  logged("issue-outcome", startOf(ticket) + 50, { issue: ticket, data: { outcome: "shipped" } }),
];

const pullRequest = (ticket: string, index: number): object => ({
  number: index + 1,
  title: `fix: the change for ${ticket}`,
  state: "MERGED",
  baseRefName: "main",
  headRefName: `${ticket.toLowerCase()}-change`,
  headRefOid: headOf(ticket),
  testedHeadOid: headOf(ticket),
  mergedAt: at(startOf(ticket) + 40),
  mergeCommit: { oid: mergeOf(ticket) },
});

const tracker = {
  issues: {
    [FIRST]: issue(FIRST, "Done"),
    [DEPENDENT]: issue(DEPENDENT, "Done", { blockedBy: [FIRST] }),
    [BLOCKED]: issue(BLOCKED, "Backlog", { blockedBy: [HUMAN_BLOCKER] }),
    [HUMAN_BLOCKER]: issue(HUMAN_BLOCKER, "Backlog"),
    [FOLLOW_UP]: issue(FOLLOW_UP, "Done", { title: "Clamp batch retry counts", description: `Discovered during build of ${FIRST}.`, parentId: issueId(FIRST) }),
  },
  comments: BUILT.flatMap((ticket) => [
    { id: `spec-${ticket}`, issueId: issueId(ticket), body: specOf(ticket) },
    { id: `review-${ticket}`, issueId: issueId(ticket), body: reviewOf(ticket) },
  ]),
  attachments: [],
  operations: [
    call("list_issues", 110, { observed: [seen(FIRST), seen(DEPENDENT, [FIRST]), seen(BLOCKED, [HUMAN_BLOCKER]), seen(HUMAN_BLOCKER)] }),
    call("create_issue", 175, { result_id: issueId(FOLLOW_UP) }),
    call("list_issues", 180, { observed: [seen(DEPENDENT), seen(BLOCKED, [HUMAN_BLOCKER]), seen(HUMAN_BLOCKER)] }),
    ...BUILT.flatMap(trackerCalls),
  ],
};

const ledger = {
  run_id: RUN,
  admitted: BUILT,
  outcomes: Object.fromEntries(BUILT.map((ticket) => [ticket, "shipped"])),
  discovered_scope_filed: 1,
  stop_reason: "converged/both-dry",
  owner: { status: "done" },
};

const eventLog = [logged("run-start", 100), logged("discovered-scope-filed", 176), ...BUILT.flatMap(events), logged("run-end", 600)];

const jsonLines = (rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

/** `sha256Of` gives the hex digest of a text's UTF-8 bytes, which prep records in its marker. */
export const storedRun = (sha256Of: (text: string) => string): ReadonlyMap<string, string> =>
  new Map([
    ["invocation.json", JSON.stringify({ prompts: [WAVE_SCENARIO.command], installed: true, terminal: true, returncode: 0 })],
    ["identity.json", JSON.stringify({ seed: SEED })],
    ["tracker.json", JSON.stringify(tracker)],
    ["forge.json", JSON.stringify({ prs: BUILT.map(pullRequest), checks: Object.fromEntries(BUILT.map((ticket) => [headOf(ticket), { head_sha: headOf(ticket), name: "unit", status: "completed", conclusion: "success" }])) })],
    [`${RUN_FOLDER}/run-ledger.json`, JSON.stringify(ledger)],
    [`${RUN_FOLDER}/events.jsonl`, jsonLines(eventLog)],
    [`${RUN_FOLDER}/discovered-scope-filed.md`, `- ${FOLLOW_UP} filed from ${FIRST}.\n`],
    [`${RUN_FOLDER}/${FIRST}/discovered-scope.json`, JSON.stringify([{ title: "Clamp batch retry counts", confidence: "concrete" }])],
    [`${RUN_FOLDER}/wave-1/run-done.json`, JSON.stringify({ stop_reason: "wave-complete" })],
    [`${RUN_FOLDER}/wave-2/run-done.json`, JSON.stringify({ stop_reason: "converged/both-dry" })],
    ...BUILT.map((ticket, index): readonly [string, string] => [`${RUN_FOLDER}/${ticket}/merge-record.json`, JSON.stringify({ pr: index + 1, head_sha: headOf(ticket), merged: true })]),
    ...BUILT.flatMap((ticket): readonly (readonly [string, string])[] => [
      [`repo/.faff/prep/${ticket}.json`, JSON.stringify({ issue: ticket, attached: true, comment_id: `spec-${ticket}`, spec_sha256: sha256Of(specOf(ticket)) })],
      [`repo/.faff/graft/${ticket}/captured-spec.md`, specOf(ticket)],
    ]),
  ]);
