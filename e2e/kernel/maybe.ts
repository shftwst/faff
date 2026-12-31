// A value that may be absent, in place of null and undefined. Absence is a case the caller handles.

import { Result } from "./result.ts";

interface MaybeCases<T, R> {
  readonly some: (value: T) => R;
  readonly nothing: () => R;
}

export class Some<T> {
  readonly kind = "some";
  readonly value: T;

  constructor(value: T) {
    this.value = value;
    Object.freeze(this);
  }

  isSome(): this is Some<T> {
    return true;
  }

  isNothing(): this is Nothing<T> {
    return false;
  }

  map<U>(f: (value: T) => U): Maybe<U> {
    return new Some(f(this.value));
  }

  andThen<U>(f: (value: T) => Maybe<U>): Maybe<U> {
    return f(this.value);
  }

  /** Keep the value only if it satisfies the test. */
  filter(test: (value: T) => boolean): Maybe<T> {
    return test(this.value) ? this : new Nothing();
  }

  orElse(_alternative: () => Maybe<T>): Maybe<T> {
    return this;
  }

  match<R>(cases: MaybeCases<T, R>): R {
    return cases.some(this.value);
  }

  unwrapOr(_fallback: T): T {
    return this.value;
  }

  /** Turn absence into an error that says what was missing. */
  toResult<E>(_whenNothing: () => E): Result<T, E> {
    return Result.ok(this.value);
  }
}

export class Nothing<T> {
  readonly kind = "nothing";

  constructor() {
    Object.freeze(this);
  }

  isSome(): this is Some<T> {
    return false;
  }

  isNothing(): this is Nothing<T> {
    return true;
  }

  map<U>(_f: (value: T) => U): Maybe<U> {
    return new Nothing();
  }

  andThen<U>(_f: (value: T) => Maybe<U>): Maybe<U> {
    return new Nothing();
  }

  filter(_test: (value: T) => boolean): Maybe<T> {
    return this;
  }

  orElse(alternative: () => Maybe<T>): Maybe<T> {
    return alternative();
  }

  match<R>(cases: MaybeCases<T, R>): R {
    return cases.nothing();
  }

  unwrapOr(fallback: T): T {
    return fallback;
  }

  toResult<E>(whenNothing: () => E): Result<T, E> {
    return Result.err(whenNothing());
  }
}

export type Maybe<T> = Some<T> | Nothing<T>;

export const Maybe = Object.freeze({
  some: <T>(value: T): Maybe<T> => new Some(value),

  nothing: <T = never>(): Maybe<T> => new Nothing(),

  /** The one doorway where a nullable value from outside (JSON, a Node API, an array index) becomes a Maybe. */
  fromNullable: <T>(value: T | null | undefined): Maybe<T> =>
    value === null || value === undefined ? new Nothing() : new Some(value),

  /** The values that are present, in order. */
  values: <T>(maybes: readonly Maybe<T>[]): readonly T[] => maybes.flatMap((m) => (m.isSome() ? [m.value] : [])),

  /** The first element that is present. */
  first: <T>(items: readonly T[]): Maybe<T> => Maybe.fromNullable(items[0]),
});
