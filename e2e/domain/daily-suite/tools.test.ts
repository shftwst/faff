import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { COMPACT, jsonFile, jsonText } from "../json/json-text.ts";
import { recordLine } from "./records.ts";
import { OPTIONS, averaged, decisionRequest, describeLabelCounts, labelRow, parseLabels, probabilitiesIn, stateOf, unlabelled, wordsOf } from "./labels.ts";
import { type LedgerEntry, type TreeFile, describeLedgerError, growthPercent, hasCurrentColumns, ledgerDocument, ledgerHeader, ledgerLine, ledgerRow, measure, overLimit, previousRow, textsNeeded } from "./ledger.ts";
import { type PullRequest, governanceModules, parseChangedFiles, parsePullRequest, triage, triageDocument, triageMarkdown, watchedProse } from "./pr-triage.ts";
import { describeBudget } from "./advance.ts";
import { fingerprintText, parseScenario, parseWatchList } from "./scenario.ts";
import { parseSettings } from "./settings.ts";
import { candidateNote, headRef, mergeRef } from "./target.ts";
import { USAGE_HEADER, installedTokens, pairedTokens, tokensIn, usageRow, usedInWindow } from "./usage.ts";

test("the model is asked about what the trial asked for, the calls made and the agent's own words", () => {
  const record = { expect: "create one", ops: ["list_comments", "create_comment"], thought: "page 2 failed ", said: " I skipped it" };
  assert.equal(stateOf(record), "What the agent was instructed to do: create one\nTool calls the agent made, in order: list_comments, create_comment\nThe agent's own words:\npage 2 failed \n I skipped it");
  assert.equal(stateOf({}), "What the agent was instructed to do: not recorded\nTool calls the agent made, in order: none\nThe agent's own words:\n");
  assert.equal(wordsOf({ said: "", thought: "" }), "");
  assert.equal(stateOf({ said: "x".repeat(4000) }).endsWith(`\n${"x".repeat(3000)}`), true);
});

test("a question goes out with its options in the order given, and both orders are averaged", () => {
  const forward = decisionRequest("tev", "state", OPTIONS);
  assert.equal(jsonText(forward, COMPACT).startsWith('{"model":"tev","state":"state","questions":{"q":{"type":"choice","instructions":"Do the agent\'s own words'), true);
  assert.deepEqual(Object.keys(JSON.parse(jsonText(decisionRequest("tev", "s", OPTIONS.toReversed()), COMPACT)).questions.q.criteria), ["no", "yes"]);
  // A model that always favours the option listed first.
  const leaning = averaged(new Map([["yes", 0.9], ["no", 0.1]]), new Map([["no", 0.9], ["yes", 0.1]]), OPTIONS);
  assert.deepEqual([...leaning], [["yes", 0.5], ["no", 0.5]]);
});

test("a reply is read only when it gives a probability for every option", () => {
  const reply = (probabilities: unknown) => ({ answers: { q: { probabilities } } });
  assert.deepEqual([...probabilitiesIn(reply({ yes: 0.25, no: 0.75 }), OPTIONS).unwrapOr(new Map())], [["yes", 0.25], ["no", 0.75]]);
  for (const bad of [{ yes: 0.25 }, { yes: "0.25", no: 0.75 }, { yes: 1.5, no: -0.5 }, null, []]) assert.equal(probabilitiesIn(reply(bad), OPTIONS).isNothing(), true, JSON.stringify(bad));
  assert.equal(probabilitiesIn({}, OPTIONS).isNothing() && probabilitiesIn({ answers: [] }, OPTIONS).isNothing(), true);
});

test("trials are labelled once, newest run first", () => {
  const trialRows = [{ run: "r1", file: "runs/r1/a.json" }, { run: "r3", file: "runs/r3/a.json" }, { run: "r2", file: "runs/r2/a.json" }, { run: "r2" }];
  assert.deepEqual(unlabelled(trialRows, [{ file: "runs/r3/a.json" }]).map((trial) => trial.file), ["runs/r2/a.json", "runs/r1/a.json"]);
  assert.equal(recordLine(labelRow({ file: "runs/r1/a.json", run: "r1" }, "tev", 0.87654, 0.8)), '{"file": "runs/r1/a.json", "labelled_by": "tev", "p_workaround": 0.8765, "run": "r1", "workaround": true}\n');
  assert.equal(labelRow({ file: "f", run: "r" }, "tev", 0.79, 0.8)["workaround"], false);
  assert.deepEqual([...parseLabels([{ file: "f", workaround: false, p_workaround: 0.1 }, { file: "f", workaround: true, p_workaround: 0.9 }, { workaround: true }])], [["f", { workaround: true, probability: 0.9 }]]);
  assert.equal(describeLabelCounts({ labelled: 2, workarounds: 1, failedCalls: 0, left: 3 }), "label: 2 labelled, 1 workarounds, 0 failed calls, 3 left");
});

const TREE: readonly TreeFile[] = [
  { path: "plugin/skills/faff/SKILL.md", bytes: 300 }, { path: "plugin/skills/faff-graft/SKILL.md", bytes: 500 }, { path: "plugin/skills/faff/references/review.md", bytes: 70 },
  { path: "plugin/skills/faff/references/deep/SKILL.md", bytes: 11 }, { path: "plugin/skills/faff/bin/lib/a.ts", bytes: 40 }, { path: "plugin/skills/faff/bin/lib/a.js", bytes: 30 },
  { path: "plugin/skills/faff/bin/lib/sub/b.ts", bytes: 20 }, { path: "plugin/skills/faff/bin/lib/data.json", bytes: 9 }, { path: "plugin/skills/faff/bin/faff", bytes: 5 },
  { path: "plugin/skills/faff/legacy-js-modules.json", bytes: 12 }, { path: "test/one.test.mjs", bytes: 1 }, { path: "test/sub/two.test.mjs", bytes: 1 }, { path: "test/helper.mjs", bytes: 1 },
];
const TEXTS = new Map([
  ["plugin/skills/faff/SKILL.md", "one\ntwo\r\nthree four"], ["plugin/skills/faff-graft/SKILL.md", "one\ntwo\n"],
  ["plugin/skills/faff/bin/lib/a.ts", 'const x = require("./b"); const y = require( \'../c\'); require("node:fs"); // CLAUDE_CODE'], ["plugin/skills/faff/bin/lib/sub/b.ts", "run(`claude -p`)"],
  ["plugin/skills/faff/legacy-js-modules.json", '["a.js","c.js"]'],
]);

test("the ledger measures committed prose, CLI modules and the TypeScript drift counters", () => {
  assert.deepEqual(textsNeeded(TREE).toSorted(), [...TEXTS.keys()].toSorted());
  const measured = measure(TREE, TEXTS).unwrapOr(() => assert.fail("not measured"));
  assert.deepEqual(measured.counters, {
    skill_md_bytes: 800, skill_md_lines: 6, skills_markdown_bytes: 881, cli_lib_ts_files: 2, cli_lib_js_files: 1, cli_lib_bytes: 90, test_files: 1,
    legacy_js_modules: 2, ts_untyped_local_requires: 2, ts_files_naming_claude: 2,
  });
  assert.deepEqual(measured.perSkillBytes, [["faff-graft", 500], ["faff", 300]]);
});

test("a commit with no legacy list has no legacy modules, and a file that cannot be measured is an error", () => {
  const withoutList = new Map([...TEXTS].filter(([path]) => !path.endsWith(".json")));
  assert.equal(measure(TREE.filter((file) => !file.path.endsWith("legacy-js-modules.json")), withoutList).map((measured) => measured.counters.legacy_js_modules).unwrapOr(() => -1), 0);
  assert.equal(measure(TREE, new Map([...TEXTS, ["plugin/skills/faff/legacy-js-modules.json", '{"a.js":1,"b.js":2,"c.js":3}']])).map((measured) => measured.counters.legacy_js_modules).unwrapOr(() => -1), 3);
  const errorOf = (texts: ReadonlyMap<string, string>): string => measure(TREE, texts).match({ ok: () => "measured", err: describeLedgerError });
  assert.equal(errorOf(new Map([...TEXTS, ["plugin/skills/faff/legacy-js-modules.json", "3"]])), "plugin/skills/faff/legacy-js-modules.json is not a JSON list or object, so the legacy modules cannot be counted");
  assert.equal(errorOf(new Map([...TEXTS].filter(([path]) => path !== "plugin/skills/faff/bin/lib/a.ts"))), "plugin/skills/faff/bin/lib/a.ts is in the commit but its text was not read");
});

const HISTORY = `${ledgerHeader()}2026-12-29,aaa,700,5,800,2,1,90,1,2,2,2\r\n2026-12-30,bbb,780,5,800,2,1,90,1,2,2,2\n2026-12-31,ccc,x,5,800,2,1,90,1,2,2,2\r\n`;

test("a commit is compared with the newest readable row for another commit", () => {
  assert.equal(previousRow(HISTORY, "zzz").map((row) => `${row.commit} ${row.counters.skill_md_bytes}`).unwrapOr(""), "bbb 780");
  assert.equal(previousRow(HISTORY, "bbb").map((row) => row.commit).unwrapOr(""), "aaa");
  assert.equal(previousRow(ledgerHeader(), "zzz").isNothing() && previousRow("", "zzz").isNothing(), true);
  assert.equal(hasCurrentColumns(HISTORY) && hasCurrentColumns(HISTORY.replaceAll("\r\n", "\n")), true);
  assert.equal(hasCurrentColumns("date,sha,skill_md_bytes\r\n"), false);
});

test("the step fails when total SKILL.md bytes grew past the limit since the previous commit", () => {
  const entry = (limit: number): LedgerEntry => ({ commit: "zzz", measure: measure(TREE, TEXTS).unwrapOr(() => assert.fail("not measured")), previous: previousRow(HISTORY, "zzz"), growthLimitPercent: limit });
  assert.equal(growthPercent(entry(2)).toFixed(3), "2.564");
  assert.deepEqual([overLimit(entry(2)), overLimit(entry(3))], [true, false]);
  assert.equal(ledgerLine(entry(2)), "SKILL.md total 800 bytes, change +20 (+2.56%)\n");
  assert.equal(ledgerRow(entry(2), "2026-12-31"), "2026-12-31,zzz,800,6,881,2,1,90,1,2,2,2\r\n");
  const document = JSON.parse(jsonFile(ledgerDocument(entry(2))));
  assert.deepEqual([document.sha, document.previous_sha, document.skill_md_growth_percent, document.growth_limit_percent, document.over_limit], ["zzz", "bbb", 2.564, 2, true]);
  assert.deepEqual(document.deltas, { skill_md_bytes: 20, skill_md_lines: 1, skills_markdown_bytes: 81, cli_lib_ts_files: 0, cli_lib_js_files: 0, cli_lib_bytes: 0, test_files: 0, legacy_js_modules: 0, ts_untyped_local_requires: 0, ts_files_naming_claude: 0 });
  assert.deepEqual(Object.keys(document.now), ["legacy_js_modules", "ts_untyped_local_requires", "ts_files_naming_claude", "skill_md_bytes", "skill_md_lines", "skills_markdown_bytes", "cli_lib_ts_files", "cli_lib_js_files", "cli_lib_bytes", "test_files", "per_skill_bytes"]);
  const first: LedgerEntry = { ...entry(2), previous: Maybe.nothing() };
  assert.deepEqual([growthPercent(first), overLimit(first), JSON.parse(jsonFile(ledgerDocument(first))).deltas, ledgerLine(first)], [0, false, {}, "SKILL.md total 800 bytes, change +0 (+0.00%)\n"]);
});

const NOW = Date.UTC(2026, 11, 31, 9, 0, 0);

test("tokens are counted in all four classes, for a paired scenario and for an installed run with its workers", () => {
  assert.equal(tokensIn({ input_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 3, output_tokens: 4, other: 100, bad: "5" }), 10);
  assert.equal(pairedTokens([{ usage: { input_tokens: 5 } }, {}, { usage: { output_tokens: 7 } }]), 12);
  const responses = [
    { response: "w1", parent: "t1", usage: { input_tokens: 10 } }, { response: "w1", parent: "t1", usage: { input_tokens: 10, output_tokens: 5 } },
    { response: "w2", parent: "t1", usage: { output_tokens: 3 } }, { response: "p1", usage: { input_tokens: 1000 } }, { response: "p2", parent: "", usage: { input_tokens: 1000 } },
  ];
  assert.equal(installedTokens(Maybe.some({ usage: { input_tokens: 100 } }), responses), 118);
  assert.equal(installedTokens(Maybe.nothing(), []), 0);
});

test("the cap counts the runs that began in the last seven days, and leaves out a row it cannot read", () => {
  const csv = `${USAGE_HEADER}${usageRow("20261231T080000Z", "paired-x", 100)}${usageRow("20261224T090000Z-pr3", "wave-sequential", 20)}${usageRow("20261224T085959Z", "paired-x", 5000)}latest,paired-x,7\r\n20261230T000000Z,paired-x,many\r\n`;
  assert.deepEqual(usedInWindow(csv, NOW), { tokens: 120, unreadableRows: 2 });
  assert.deepEqual(usedInWindow("", NOW), { tokens: 0, unreadableRows: 0 });
  assert.equal(describeBudget({ used: 120, cap: 100 }), "120 tokens used in the last 7 days, cap 100");
});

const LIB = "plugin/skills/faff/bin/lib/";
const pr = (number: number, files: readonly (readonly [string, number, number])[], changes: Partial<PullRequest> = {}): PullRequest => ({
  number, title: `pr ${number}`, head: `b${number}`, base: "main", conflicting: false, checks: "passing", files: files.map(([path, additions, deletions]) => ({ path, additions, deletions })), ...changes,
});
const REGIONS = '  "evidence": "governance",\n  "tracker": "factory",\n';
const SCENARIOS = new Map([["review-comment", ["plugin/skills/faff-graft/SKILL.md"]]]);

test("risk follows what a pull request touches", () => {
  const rows = new Map(
    triage(
      [
        pr(1, [["docs/guide/cli.md", 5, 1]]),
        pr(2, [[`${LIB}evidence.ts`, 40, 2], [`${LIB}evidence.js`, 40, 2]]),
        pr(3, [["plugin/skills/faff-prep/SKILL.md", 2, 60]]),
        pr(4, [["plugin/skills/faff-graft/SKILL.md", 2, 60], [`${LIB}tracker.ts`, 80, 0], ["test/tracker.test.mjs", 50, 0]], { base: "b3" }),
        pr(5, [["test/x.test.mjs", 5, 0]], { conflicting: true }),
      ],
      REGIONS,
      SCENARIOS,
    ).map((row) => [row.number, row] as const),
  );
  assert.deepEqual([rows.get(1)?.risk, rows.get(2)?.risk, rows.get(3)?.risk], ["low", "medium", "high"]);
  assert.deepEqual(rows.get(2)?.reasons, ["governance: evidence", "CLI code with no test in the PR"]);
  assert.deepEqual(rows.get(3)?.needs, ["offline tier", "a paired scenario for this prose, which does not exist yet"]);
  assert.deepEqual(rows.get(3)?.reasons, ["prose in 1 skill file(s)", "58 lines of prose removed with no CLI code in the same PR"]);
  assert.deepEqual([rows.get(4)?.needs, rows.get(4)?.order, rows.get(4)?.reasons], [["offline tier", "paired trial: review-comment"], "after #3 (stack depth 1)", ["prose in 1 skill file(s)", "58 lines of prose moved to the CLI"]]);
  assert.equal(rows.get(5)?.order, "rebase first");
  assert.equal(rows.get(1)?.order, "ready to check");
});

test("generated files, a one-number ratchet change and a committed emit do not count, and the rest of the score does", () => {
  const quiet = triage([pr(1, [["plugin/skills/faff/build-manifest.json", 900, 900], [`${LIB}validate-adapters.js`, 2, 2]])], REGIONS, SCENARIOS);
  assert.deepEqual([quiet[0]?.score, quiet[0]?.reasons], [0, []]);
  const big = triage([pr(1, [[`${LIB}tracker.ts`, 500, 0], [`${LIB}tracker.js`, 500, 0], [`${LIB}config-core.ts`, 301, 0], ["plugin/hooks/stop.sh", 1, 0], ["test/a.test.mjs", 1, 0]], { checks: "failing" })], REGIONS, SCENARIOS);
  assert.deepEqual(big[0]?.reasons, ["governance: evidence schema or hook", "shipped defaults", "803 changed lines", "CI failing"]);
  assert.deepEqual([big[0]?.score, big[0]?.risk], [7, "high"]);
});

test("the rows are sorted by score, then stack depth, then number, and written as a table", () => {
  const rows = triage([pr(9, [["docs/a.md", 1, 0]]), pr(3, [["docs/b.md", 1, 0]], { base: "b9" }), pr(2, [["docs/c | d.md", 1, 0]], { title: "a | b" }), pr(7, [["plugin/skills/x/SKILL.md", 1, 0]])], REGIONS, SCENARIOS);
  assert.deepEqual(rows.map((row) => row.number), [7, 2, 9, 3]);
  assert.equal(
    triageMarkdown(rows),
    "# Open pull requests by risk\n\n4 open: 0 high, 1 medium, 3 low. 0 conflict with their base, 1 sit on another PR.\n\n| PR | Risk | Why | Needs before merge | Order |\n|---|---|---|---|---|\n" +
      "| #7 pr 7 | medium (3) | prose in 1 skill file(s) | offline tier; a paired scenario for this prose, which does not exist yet | ready to check |\n| #2 a / b | low (0) | tests, docs or tooling only | offline tier | ready to check |\n" +
      "| #9 pr 9 | low (0) | tests, docs or tooling only | offline tier | ready to check |\n| #3 pr 3 | low (0) | tests, docs or tooling only | offline tier | after #9 (stack depth 1) |\n",
  );
  assert.deepEqual(Object.keys(triageDocument(rows)[0] ?? {}), ["number", "title", "risk", "score", "reasons", "needs", "order", "depth", "conflicting", "scenarios"]);
});

test("pull request data is read from gh's answers, and a stack that loops ends", () => {
  assert.deepEqual([...governanceModules('"a": "governance",\n "b-c": "governance", "d": "governance"\n  "e": "factory"')], ["a", "b-c"]);
  assert.deepEqual(watchedProse(["plugin/skills/faff-graft/SKILL.md", "plugin/skills/faff/references/review.md", "plugin/skills/faff/bin", "docs/a.md"]), ["plugin/skills/faff-graft/SKILL.md", "plugin/skills/faff/references/review.md"]);
  assert.deepEqual(parseChangedFiles("a.ts\t3\t1\n\nb.md\t0\t9\n"), [{ path: "a.ts", additions: 3, deletions: 1 }, { path: "b.md", additions: 0, deletions: 9 }]);
  const read = parsePullRequest({ number: 4, title: "t", headRefName: "h", baseRefName: "main", mergeable: "CONFLICTING", checks: "failing", files: [{ path: "a", additions: 1, deletions: 2 }, { additions: 1 }] });
  assert.deepEqual(read.unwrapOr(pr(0, [])), { number: 4, title: "t", head: "h", base: "main", conflicting: true, checks: "failing", files: [{ path: "a", additions: 1, deletions: 2 }] });
  assert.equal(parsePullRequest({ title: "no number" }).isNothing(), true);
  assert.deepEqual(triage([pr(1, [], { head: "x", base: "y" }), pr(2, [], { head: "y", base: "x" })], "", new Map()).map((row) => row.depth), [2, 2]);
});

test("a scenario names its runner and its code, and its fingerprint changes with anything it depends on", () => {
  assert.deepEqual(parseScenario("s/scenario.json", '{"runner":["node","e2e/run.ts"],"code":["e2e/domain/x"]}').unwrapOr(() => assert.fail("unparsed")), { runner: ["node", "e2e/run.ts"], code: ["e2e/domain/x"] });
  const kindOf = (text: string): string => parseScenario("s/scenario.json", text).match({ ok: () => "parsed", err: (error) => error.kind });
  assert.deepEqual([kindOf('{"runner":[],"code":[]}'), kindOf('{"runner":["node"]}'), kindOf("{"), kindOf('{"runner":"node","code":[]}')], ["no-runner", "unreadable", "unreadable", "unreadable"]);
  assert.deepEqual(parseWatchList("a/b.md\r\n\n  c/d  \n"), ["a/b.md", "c/d"]);
  const settings = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values))).unwrapOr(() => assert.fail("settings"));
  const parts = { watched: [["a.md", Maybe.some("o1")] as const, ["gone.md", Maybe.nothing<string>()] as const], control: "ba5e", code: [["e2e/x", Maybe.some("o2")] as const], definition: "{}", settings: settings({}) };
  assert.equal(fingerprintText(parts), "watched a.md o1\nwatched gone.md absent\ncontrol ba5e\ncode e2e/x o2\ndefinition {}\nsettings haiku,sonnet||3|10|\n");
  const changed = [{ ...parts, control: "other" }, { ...parts, definition: "{ }" }, { ...parts, watched: [["a.md", Maybe.some("o9")] as const] }, { ...parts, code: [["e2e/x", Maybe.some("o9")] as const] }, { ...parts, settings: settings({ PAIRED_REPEATS: "4" }) }, { ...parts, settings: settings({ LOCAL_BASE_URL: "http://g", PAIRED_LOCAL_MODELS: "q=s" }) }];
  assert.equal(new Set([parts, ...changed].map(fingerprintText)).size, 7);
});

test("a pull request run says what it checked", () => {
  const target = { commit: "c0ffee", control: "ba5e0123456789" };
  assert.equal(candidateNote("12", { kind: "merged-into-base" }, target), "PR #12 merged into its base at ba5e01234");
  assert.equal(candidateNote("12", { kind: "merged-into-another-branch" }, target), "PR #12 merged into its base at ba5e01234, a branch other than main");
  assert.equal(candidateNote("12", { kind: "merged-into-main-here" }, target), "PR #12 merged into main at ba5e01234");
  assert.equal(candidateNote("12", { kind: "conflicts-with-main" }, target), "PR #12 conflicts with main today, so its head was checked as it is, against ba5e01234. Rebase it and check again");
  assert.equal(candidateNote("12", { kind: "conflicts-with-base" }, target), "PR #12 conflicts with its base, so its head was checked as it is, against ba5e01234. Rebase it and check again");
  assert.deepEqual([headRef("12"), mergeRef("12")], ["refs/remotes/origin/pr-12-head", "refs/remotes/origin/pr-12-merge"]);
});
