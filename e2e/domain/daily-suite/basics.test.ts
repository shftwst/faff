import assert from "node:assert/strict";
import { test } from "node:test";
import { csvRow, parseCsv, parseCsvRecords } from "./csv.ts";
import { objectIn, objectsInLines, truthy } from "./loose.ts";
import { dateOf, isoWeekOf, pullRequestOf, runNameOf, secondOf, stampOf, startOf, timeOfDay, weekdayOf } from "./run-stamp.ts";
import { chanceOfFailures, chanceOfGap } from "./statistics.ts";
import { parseStepLog, statusOfExit, stepLine } from "./step.ts";
import { Maybe } from "../../kernel/maybe.ts";

const NEW_YEARS_EVE = Date.UTC(2026, 11, 31, 9, 0, 5);

test("a run's name carries when it began and the pull request it checked", () => {
  assert.equal(stampOf(NEW_YEARS_EVE), "20261231T090005Z");
  assert.equal(startOf("20261231T090005Z-pr12").unwrapOr(0), NEW_YEARS_EVE);
  assert.equal(pullRequestOf("20261231T090005Z-pr12").unwrapOr(""), "12");
  assert.equal(pullRequestOf("20261231T090005Z").isNothing(), true);
  assert.equal(runNameOf("20261231T090005Z", Maybe.some("7")), "20261231T090005Z-pr7");
  assert.equal(runNameOf("20261231T090005Z", Maybe.nothing()), "20261231T090005Z");
});

test("a name that does not start with a real time has no start", () => {
  for (const name of ["latest", "20261331T090005Z", "20261231T250005Z", "2026-12-31", ""]) assert.equal(startOf(name).isNothing(), true, name);
});

test("dates, weekdays and ISO weeks are read in UTC", () => {
  assert.equal(dateOf(NEW_YEARS_EVE), "2026-12-31");
  assert.equal(secondOf(NEW_YEARS_EVE + 999), "2026-12-31T09:00:05+00:00");
  assert.equal(timeOfDay(NEW_YEARS_EVE), "09:00:05");
  assert.equal(weekdayOf(NEW_YEARS_EVE), 4);
  assert.equal(weekdayOf(Date.UTC(2026, 11, 27)), 7);
  assert.equal(isoWeekOf(NEW_YEARS_EVE), "2026-W53");
  assert.equal(isoWeekOf(Date.UTC(2027, 0, 3)), "2026-W53");
  assert.equal(isoWeekOf(Date.UTC(2027, 0, 4)), "2027-W01");
  assert.equal(isoWeekOf(Date.UTC(2024, 11, 30)), "2025-W01");
});

test("a csv row is written as Python's csv module wrote it, and read back", () => {
  assert.equal(csvRow(["run", 3, "a b"]), "run,3,a b\r\n");
  assert.equal(csvRow(['say "hi"', "a,b", "two\nlines"]), '"say ""hi""","a,b","two\nlines"\r\n');
  assert.deepEqual(parseCsv('"say ""hi""","a,b","two\nlines"\r\nplain,,x\n\n'), [['say "hi"', "a,b", "two\nlines"], ["plain", "", "x"]]);
  const { header, records } = parseCsvRecords("run,step,tokens\r\nr1,paired-x,10\nr2,short\n");
  assert.deepEqual(header, ["run", "step", "tokens"]);
  assert.deepEqual(records.map((record) => Object.fromEntries(record)), [{ run: "r1", step: "paired-x", tokens: "10" }, { run: "r2", step: "short" }]);
  assert.deepEqual(parseCsvRecords(""), { header: [], records: [] });
});

test("an exit code becomes a status by the step's rule", () => {
  assert.equal(statusOfExit(0, "plain", false), "pass");
  assert.equal(statusOfExit(1, "plain", false), "fail");
  assert.equal(statusOfExit(1, "plain", true), "warn");
  assert.equal(statusOfExit(124, "plain", true), "timeout");
  assert.equal(statusOfExit(137, "scenario", false), "timeout");
  assert.equal(statusOfExit(3, "scenario", false), "skipped");
  assert.equal(statusOfExit(4, "scenario", false), "stale");
  assert.equal(statusOfExit(3, "plain", false), "fail");
  assert.equal(statusOfExit(4, "installed", true), "warn");
});

test("an installed run whose folder holds a secret fails the run even when the step is advisory", () => {
  assert.equal(statusOfExit(5, "installed", true), "fail");
  assert.equal(statusOfExit(5, "plain", true), "warn");
});

test("the step log is read back, and a line that is not a step is kept apart", () => {
  const text = stepLine({ tier: "offline", name: "unit", status: "pass", exit: 0, seconds: 12 }) + "offline\tbroken\tmaybe\t0\t1\ngarbage\nsetup\tfetch\tfail\t1\t0\textra\n" + stepLine({ tier: "waves", name: "wave-sequential", status: "warn", exit: 1, seconds: 9000 });
  const log = parseStepLog(text);
  assert.deepEqual(log.steps, [{ tier: "offline", name: "unit", status: "pass", exit: 0, seconds: 12 }, { tier: "waves", name: "wave-sequential", status: "warn", exit: 1, seconds: 9000 }]);
  assert.deepEqual(log.unreadable, ["offline\tbroken\tmaybe\t0\t1", "garbage", "setup\tfetch\tfail\t1\t0\textra"]);
  assert.deepEqual(parseStepLog(""), { steps: [], unreadable: [] });
});

test("equal arms are not a gap, a large gap is beyond chance, and one trial apart is within it", () => {
  assert.ok(chanceOfGap(16, 18, 16, 18) > 0.5);
  assert.ok(chanceOfGap(18, 18, 9, 18) < 0.05);
  assert.ok(chanceOfGap(3, 3, 2, 3) > 0.05);
  assert.equal(chanceOfGap(3, 3, 2, 3), 0.5);
  assert.equal(chanceOfGap(0, 0, 0, 5), 1);
  assert.equal(chanceOfGap(5, 5, 0, 0), 1);
});

test("the exact test holds for a pooled sample too large for floating point factorials", () => {
  const chance = chanceOfGap(900, 1000, 850, 1000);
  assert.ok(chance > 0.0003 && chance < 0.001, String(chance));
});

test("the binomial tail is the chance of that many failures or more", () => {
  assert.ok(Math.abs(chanceOfFailures(2, 1, 0.5) - 0.75) < 1e-12);
  assert.ok(Math.abs(chanceOfFailures(12, 6, 0.2) - 0.0194) < 0.0001);
  assert.ok(Math.abs(chanceOfFailures(10, 0, 0.2) - 1) < 1e-9);
  const pooled = chanceOfFailures(3000, 700, 0.2);
  assert.ok(pooled > 0 && pooled < 0.001, String(pooled));
});

test("truth is counted as the Python suite counted it", () => {
  assert.deepEqual([true, 1, "x", [0], { a: 0 }].map(truthy), [true, true, true, true, true]);
  assert.deepEqual([false, 0, "", [], {}, null, undefined].map(truthy), [false, false, false, false, false, false, false]);
});

test("a line that is not a JSON object is left out and counted", () => {
  assert.deepEqual(objectsInLines('{"a":1}\n\nnot json\n[1]\n{"b":2}\n'), { rows: [{ a: 1 }, { b: 2 }], unreadable: 2 });
  assert.equal(objectIn("[]").isNothing() && objectIn("null").isNothing() && objectIn("{").isNothing(), true);
});
