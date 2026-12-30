import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInstant } from "../evidence/instant.ts";
import { timestampOf } from "./timestamp.ts";

test("a timestamp is ISO 8601 in UTC to the microsecond, as Python's isoformat writes it", () => {
  assert.equal(timestampOf(Date.UTC(2026, 11, 30, 10, 0, 0) + 123.456), "2026-12-30T10:00:00.123456+00:00");
  assert.equal(timestampOf(Date.UTC(2026, 11, 30, 10, 0, 0) + 7), "2026-12-30T10:00:00.007000+00:00");
});

test("a whole second is written without a fraction", () => {
  assert.equal(timestampOf(Date.UTC(2026, 11, 30, 10, 0, 0)), "2026-12-30T10:00:00+00:00");
});

test("the scorer reads a timestamp back as the same instant", () => {
  const epochMs = Date.UTC(2026, 11, 30, 10, 0, 0) + 250;
  assert.equal(parseInstant(timestampOf(epochMs)).unwrapOr(0), epochMs / 1000);
});
