// The result of an operation that can fail in an expected way. A failure is a value the caller
// must handle, and its error type can carry what the caller needs to recover. Nothing here throws.

import { Maybe } from "./maybe.ts";

interface ResultCases<T, E, R> {
  readonly ok: (value: T) => R;
  readonly err: (error: E) => R;
}

export class Ok<T, E = never> {
  readonly ok = true;
  readonly value: T;

  constructor(value: T) {
    this.value = value;
    Object.freeze(this);
  }

  isOk(): this is Ok<T, E> {
    return true;
  }

  isErr(): this is Err<T, E> {
    return false;
  }

  map<U>(f: (value: T) => U): Result<U, E> {
    return new Ok(f(this.value));
  }

  mapErr<F>(_f: (error: E) => F): Result<T, F> {
    return new Ok(this.value);
  }

  /** Continue with another step that can fail. The first error stops the chain. */
  andThen<U, F>(f: (value: T) => Result<U, F>): Result<U, E | F> {
    return f(this.value);
  }

  /** `andThen` for a step that does input or output. */
  andThenAsync<U, F>(f: (value: T) => Promise<Result<U, F>>): Promise<Result<U, E | F>> {
    return f(this.value);
  }

  /** Recover from an error with another attempt. A success passes through. */
  orElse<F>(_f: (error: E) => Result<T, F>): Result<T, F> {
    return new Ok(this.value);
  }

  match<R>(cases: ResultCases<T, E, R>): R {
    return cases.ok(this.value);
  }

  unwrapOr(_fallback: (error: E) => T): T {
    return this.value;
  }

  toMaybe(): Maybe<T> {
    return Maybe.some(this.value);
  }
}

export class Err<T, E> {
  readonly ok = false;
  readonly error: E;

  constructor(error: E) {
    this.error = error;
    Object.freeze(this);
  }

  isOk(): this is Ok<T, E> {
    return false;
  }

  isErr(): this is Err<T, E> {
    return true;
  }

  map<U>(_f: (value: T) => U): Result<U, E> {
    return new Err(this.error);
  }

  mapErr<F>(f: (error: E) => F): Result<T, F> {
    return new Err(f(this.error));
  }

  andThen<U, F>(_f: (value: T) => Result<U, F>): Result<U, E | F> {
    return new Err(this.error);
  }

  andThenAsync<U, F>(_f: (value: T) => Promise<Result<U, F>>): Promise<Result<U, E | F>> {
    return Promise.resolve(new Err(this.error));
  }

  orElse<F>(f: (error: E) => Result<T, F>): Result<T, F> {
    return f(this.error);
  }

  match<R>(cases: ResultCases<T, E, R>): R {
    return cases.err(this.error);
  }

  unwrapOr(fallback: (error: E) => T): T {
    return fallback(this.error);
  }

  toMaybe(): Maybe<T> {
    return Maybe.nothing();
  }
}

export type Result<T, E> = Ok<T, E> | Err<T, E>;

type ValueOf<R> = R extends { readonly ok: true; readonly value: infer T } ? T : never;
type ErrorOf<R> = R extends { readonly ok: false; readonly error: infer E } ? E : never;

export const Result = Object.freeze({
  ok: <T, E = never>(value: T): Result<T, E> => new Ok(value),

  err: <E, T = never>(error: E): Result<T, E> => new Err(error),

  /** Every value if all succeeded, else the first error. */
  all: <T, E>(results: readonly Result<T, E>[]): Result<readonly T[], E> => {
    const values: T[] = [];
    for (const result of results) {
      if (result.isErr()) return new Err(result.error);
      values.push(result.value);
    }
    return new Ok(values);
  },

  /** An object of results becomes a result of an object: every field if all succeeded, else the first error. */
  struct: <Fields extends Readonly<Record<string, Result<unknown, unknown>>>>(
    fields: Fields,
  ): Result<{ readonly [Key in keyof Fields]: ValueOf<Fields[Key]> }, ErrorOf<Fields[keyof Fields]>> => {
    const values: Record<string, unknown> = {};
    for (const [key, result] of Object.entries(fields)) {
      if (result.isErr()) return new Err(result.error as ErrorOf<Fields[keyof Fields]>);
      values[key] = result.value;
    }
    return new Ok(Object.freeze(values) as { readonly [Key in keyof Fields]: ValueOf<Fields[Key]> });
  },

  /** The doorway for an API that throws: what it threw comes back as an error value. */
  attempt: <T>(call: () => T): Result<T, unknown> => {
    try {
      return new Ok(call());
    } catch (thrown) {
      return new Err(thrown);
    }
  },

  /** `attempt` for a call that does input or output. */
  attemptAsync: async <T>(call: () => Promise<T>): Promise<Result<T, unknown>> => {
    try {
      return new Ok(await call());
    } catch (thrown) {
      return new Err(thrown);
    }
  },

  /** Values and errors side by side, for callers that report every failure and not only the first. */
  partition: <T, E>(results: readonly Result<T, E>[]): { readonly values: readonly T[]; readonly errors: readonly E[] } => ({
    values: results.flatMap((r) => (r.isOk() ? [r.value] : [])),
    errors: results.flatMap((r) => (r.isErr() ? [r.error] : [])),
  }),
});
