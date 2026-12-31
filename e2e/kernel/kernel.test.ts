import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "./maybe.ts";
import { Result } from "./result.ts";

type ParseError = { readonly kind: "not-a-number"; readonly text: string };

const parse = (text: string): Result<number, ParseError> =>
  Number.isInteger(Number(text)) ? Result.ok(Number(text)) : Result.err({ kind: "not-a-number", text });

test("a Result chain stops at the first error and keeps its detail", () => {
  assert.equal(parse("12").map((n) => n + 1).unwrapOr(() => 0), 13);
  const failed = parse("x").andThen((n) => parse(String(n)));
  assert.equal(failed.match({ ok: () => "", err: (e) => `${e.kind}:${e.text}` }), "not-a-number:x");
  assert.equal(parse("x").orElse(() => parse("7")).unwrapOr(() => 0), 7);
  assert.deepEqual(Result.all([Result.ok(1), Result.err("second"), Result.err("third")]).mapErr((e) => e.length).unwrapOr((n) => [n]), [6]);
  assert.deepEqual(Result.partition([Result.ok(1), Result.err("a"), Result.ok(2)]), { values: [1, 2], errors: ["a"] });
});

test("an asynchronous step joins the same chain", async () => {
  const step = async (n: number): Promise<Result<number, ParseError>> => Result.ok(n * 2);
  assert.equal((await parse("4").andThenAsync(step)).unwrapOr(() => 0), 8);
  assert.equal((await parse("x").andThenAsync(step)).isErr(), true);
});

test("a Maybe turns absence into a case, and into an error when one is wanted", () => {
  assert.equal(Maybe.fromNullable<number>(undefined).isNothing(), true);
  assert.equal(Maybe.fromNullable(2).map((n) => n * 2).unwrapOr(0), 4);
  assert.equal(Maybe.some(3).filter((n) => n > 5).match({ some: () => "kept", nothing: () => "dropped" }), "dropped");
  assert.equal(Maybe.nothing<number>().toResult(() => "missing").match({ ok: () => "", err: (e) => e }), "missing");
  assert.deepEqual(Maybe.values([Maybe.some(1), Maybe.nothing(), Maybe.some(3)]), [1, 3]);
  assert.equal(Maybe.first<number>([]).orElse(() => Maybe.some(9)).unwrapOr(0), 9);
});

test("an object of results succeeds as a whole or fails with its first error", () => {
  const whole = Result.struct({ count: parse("3"), label: Result.ok<string, ParseError>("three") });
  assert.deepEqual(whole.unwrapOr(() => ({ count: 0, label: "" })), { count: 3, label: "three" });
  assert.equal(whole.map((value) => Object.isFrozen(value)).unwrapOr(() => false), true);
  const broken = Result.struct({ first: parse("x"), second: parse("y") });
  assert.equal(broken.match({ ok: () => "", err: (e) => e.text }), "x");
});

test("a call that throws becomes an error value", async () => {
  assert.equal(Result.attempt(() => JSON.parse("[1]")).isOk(), true);
  assert.equal(Result.attempt(() => JSON.parse("{")).match({ ok: () => "", err: (thrown) => (thrown instanceof SyntaxError ? "syntax" : "other") }), "syntax");
  assert.equal((await Result.attemptAsync(async () => 5)).unwrapOr(() => 0), 5);
  assert.equal((await Result.attemptAsync(() => Promise.reject(new Error("refused")))).isErr(), true);
});

test("Result and Maybe values cannot be changed after they are made", () => {
  assert.equal(Object.isFrozen(Result.ok(1)), true);
  assert.equal(Object.isFrozen(Maybe.some(1)), true);
});
