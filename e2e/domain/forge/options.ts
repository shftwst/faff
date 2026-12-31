// Reads the options of one `gh` command strictly. An option the real gh does not have is refused in
// gh's own words; one gh has and this stand-in does not model is refused by name. Nothing is
// accepted and then ignored.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { ForgeError } from "./forge-error.ts";

export interface OptionSpec {
  /** The long name first, then the short one where gh has one. */
  readonly names: readonly string[];
  readonly takesValue: boolean;
  /** False for an option the real gh has and this stand-in refuses. */
  readonly modelled: boolean;
}

export const flag = (...names: readonly string[]): OptionSpec => ({ names, takesValue: false, modelled: true });
export const valued = (...names: readonly string[]): OptionSpec => ({ names, takesValue: true, modelled: true });
export const notModelled = (...names: readonly string[]): OptionSpec => ({ names, takesValue: false, modelled: false });
export const notModelledValued = (...names: readonly string[]): OptionSpec => ({ names, takesValue: true, modelled: false });

export class Options {
  readonly #given: readonly (readonly [string, string])[];
  /** The arguments that are not options, in order. */
  readonly positionals: readonly string[];

  constructor(given: readonly (readonly [string, string])[], positionals: readonly string[]) {
    this.#given = given;
    this.positionals = positionals;
    Object.freeze(this);
  }

  has(name: string): boolean {
    return this.#given.some(([given, value]) => given === name && value !== "false");
  }

  /** The value of the first use of an option, by its long name. */
  value(name: string): Maybe<string> {
    return Maybe.first(this.values(name));
  }

  values(name: string): readonly string[] {
    return this.#given.filter(([given]) => given === name).map(([, value]) => value);
  }
}

const splitAtEquals = (argument: string): readonly [string, Maybe<string>] => {
  const at = argument.startsWith("--") ? argument.indexOf("=") : -1;
  return at < 0 ? [argument, Maybe.nothing()] : [argument.slice(0, at), Maybe.some(argument.slice(at + 1))];
};

/** `command` is the command's words, such as "pr merge", for the refusal. `args` are the arguments after those words. */
export const readOptions = (command: string, args: readonly string[], specs: readonly OptionSpec[]): Result<Options, ForgeError> => {
  const given: (readonly [string, string])[] = [];
  const positionals: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    const argument = Maybe.fromNullable(args[at]).unwrapOr("");
    if (!argument.startsWith("-") || argument === "-") {
      positionals.push(argument);
      continue;
    }
    const [name, inline] = splitAtEquals(argument);
    const spec = Maybe.fromNullable(specs.find((each) => each.names.includes(name)));
    if (spec.isNothing()) return Result.err({ kind: "unknown-flag", flag: name });
    const long = Maybe.first(spec.value.names).unwrapOr(name);
    if (!spec.value.modelled) return Result.err({ kind: "option-not-modelled", command, option: long });
    if (!spec.value.takesValue) {
      given.push([long, inline.unwrapOr("true")]);
      continue;
    }
    const value = inline.orElse(() => Maybe.fromNullable(args[at + 1]));
    if (value.isNothing()) return Result.err({ kind: "flag-needs-argument", flag: name });
    if (inline.isNothing()) at += 1;
    given.push([long, value.value]);
  }
  return Result.ok(new Options(given, positionals));
};
