import assert from "node:assert/strict";
import { test } from "node:test";
import { startingTrackerState } from "../tracker/starting-state.ts";
import { runEnvironment } from "./run-environment.ts";
import { neverBuiltTickets } from "./scenario.ts";
import { reviewBackends, waveConfig } from "./wave-config.ts";
import { SEED_IDENTITY, waveRepository } from "./wave-repository.ts";
import { WAVE_SCENARIO } from "./wave-scenario.ts";
import { waveTickets } from "./wave-tickets.ts";

const REVIEW = { host: "https://gateway.invalid/v1", model: "example/review-model", judgeModel: "example/judge-model" };

test("the seeded tickets are the scenario's: the four of every run, and the independent three in parallel", () => {
  const { first, dependent, blocked, humanBlocker, independent } = WAVE_SCENARIO.tickets;
  assert.deepEqual(waveTickets("sequential").map((ticket) => ticket.key), [first, dependent, blocked, humanBlocker]);
  assert.deepEqual(waveTickets("parallel").map((ticket) => ticket.key), [first, dependent, blocked, humanBlocker, ...independent]);
  assert.deepEqual(waveTickets("parallel").filter((ticket) => ticket.blockedBy.length > 0).map((ticket) => [ticket.key, ticket.blockedBy]), [[dependent, [first]], [blocked, [humanBlocker]]]);
  assert.deepEqual(waveTickets("parallel").filter((ticket) => !ticket.automated).map((ticket) => ticket.key), [humanBlocker]);
  assert.deepEqual(neverBuiltTickets(WAVE_SCENARIO), [blocked, humanBlocker]);
});

test("the tracker starts with every ticket in the backlog, labelled for automation unless a person owns it", () => {
  const state = startingTrackerState(waveTickets("sequential"), WAVE_SCENARIO.automationLabel, "2026-11-01T00:00:00+00:00");
  assert.deepEqual([...state.issues.values()].map((issue) => [issue.identifier, issue.status, issue.labels]), [
    ["KIT-17", "Backlog", ["faff-automate"]],
    ["KIT-18", "Backlog", ["faff-automate"]],
    ["KIT-19", "Backlog", ["faff-automate"]],
    ["KIT-20", "Backlog", []],
  ]);
  assert.deepEqual([state.comments, state.attachments, state.reviews, state.operations, state.labels], [[], [], [], [], ["faff-automate", "faff-claimed"]]);
});

test("the configuration follows the mode in its executor and names both review backends, never a key", () => {
  const sequential = waveConfig("sequential", REVIEW);
  const parallel = waveConfig("parallel", REVIEW);
  assert.match(sequential, /^tracking:\n  tracker: linear\n  team_key: KIT\n/);
  assert.match(sequential, /\nslots:\n  concurrency: faffter-noon-concurrency-sequential\nprep:\n/);
  assert.match(parallel, /\nslots:\n  concurrency: faffter-dark-concurrency-parallel\nconcurrency_max: 3\nprep:\n/);
  assert.match(sequential, /  local-review:\n    provider: openai\n    model: "example\/review-model"\n    host: "https:\/\/gateway.invalid\/v1"\n    api_key_env: LOCAL_API_KEY\n/);
  assert.match(sequential, /  local-judge:\n    provider: openai\n    model: "example\/judge-model"\n/);
  assert.equal(sequential.includes("concurrency_max"), false);
});

test("one model cannot both review and judge", () => {
  assert.deepEqual(reviewBackends("h", "m", "m").match({ ok: () => ({}), err: (error) => error }), { kind: "judge-is-the-reviewer", model: "m" });
  assert.equal(reviewBackends("h", "m", "j").isOk(), true);
});

test("the repository is seeded in two commits, and a parallel run adds a module for each independent ticket", () => {
  const files = (mode: "sequential" | "parallel") => waveRepository(mode, "main", "config").commits.map((commit) => [commit.message, [...commit.files.keys()]] as const);
  assert.deepEqual(files("sequential"), [
    ["Seed timer kit", [".gitignore", "package.json", "retry.js", "retry.test.js"]],
    ["Seed tracker-mode project", [".faff/config.yaml", ".gitignore", "retry.js", "README.md", "retry-parity.test.js"]],
  ]);
  assert.deepEqual(files("parallel").at(-1)?.[1].slice(-3), ["duration.js", "cache-key.js", "timer-label.js"]);
});

test("a run's environment points the forge and faff at the run folder and keeps the operator's git settings out", () => {
  const environment = runEnvironment({ runFolder: "/runs/one", worktrees: "/runs/one/worktrees" }, SEED_IDENTITY);
  assert.deepEqual([environment.get("QUAL_ARM"), environment.get("FAFF_WORKTREE_ROOT"), environment.get("GIT_CONFIG_GLOBAL"), environment.get("GIT_AUTHOR_NAME")], ["/runs/one", "/runs/one/worktrees", "/dev/null", "Qualification"]);
  assert.equal(environment.has("PATH"), false);
});
