// Reads the arguments of each `decision-models` subcommand into the request its use case takes.
// A wrong argument is an error text for the usage message.

import { parseArgs } from "node:util";
import type { CompareArmsRequest } from "../../../application/ports/inbound/compare-arms.ts";
import type { PreparePacketsRequest } from "../../../application/ports/inbound/prepare-packets.ts";
import type { RunArmRequest } from "../../../application/ports/inbound/run-arm.ts";
import { PROVIDERS, parseProvider } from "../../../domain/decision-models/arm.ts";
import { DEFAULT_THRESHOLD, SPLIT_CHOICES, parseSplitChoice } from "../../../domain/decision-models/comparison.ts";
import { DEFAULT_SEED } from "../../../domain/decision-models/prepare.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

type Options = Readonly<Record<string, { readonly type: "string" | "boolean" }>>;

interface Parsed {
  readonly text: (name: string) => Maybe<string>;
  readonly flag: (name: string) => boolean;
  readonly positionals: readonly string[];
}

const parse = (args: readonly string[], options: Options, allowPositionals: boolean): Result<Parsed, string> =>
  Result.attempt(() => parseArgs({ args: [...args], options: { ...options }, allowPositionals, strict: true }))
    .mapErr((thrown) => (thrown instanceof Error ? thrown.message : String(thrown)))
    .map(({ values, positionals }) => {
      const given: Readonly<Record<string, string | boolean | undefined>> = values;
      return {
        text: (name) => Maybe.fromNullable(given[name]).andThen((value) => (typeof value === "string" ? Maybe.some(value) : Maybe.nothing())),
        flag: (name) => given[name] === true,
        positionals,
      };
    });

const required = (parsed: Parsed, names: readonly string[]): Result<Parsed, string> => {
  const missing = names.filter((name) => parsed.text(name).isNothing()).map((name) => `--${name}`);
  return missing.length === 0 ? Result.ok(parsed) : Result.err(`the following arguments are required: ${missing.join(", ")}`);
};

const choice = <T>(name: string, value: string, choices: readonly string[], read: (value: string) => Maybe<T>): Result<T, string> =>
  read(value).toResult(() => `argument --${name}: invalid choice: '${value}' (choose from ${choices.join(", ")})`);

export const prepareArguments = (args: readonly string[]): Result<PreparePacketsRequest, string> =>
  parse(args, { out: { type: "string" }, seed: { type: "string" } }, true)
    .andThen((parsed) => required(parsed, ["out"]))
    .andThen((parsed) =>
      parsed.positionals.length === 0
        ? Result.err("the following arguments are required: corpora")
        : Result.ok({ corpusPaths: parsed.positionals, outFolder: parsed.text("out").unwrapOr(""), seed: parsed.text("seed").unwrapOr(DEFAULT_SEED) }),
    );

const DEFAULT_TIMEOUT_SECONDS = "180";

export const runArguments = (args: readonly string[]): Result<RunArmRequest, string> =>
  parse(
    args,
    {
      packets: { type: "string" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" },
      command: { type: "string" }, "adapter-revision": { type: "string" }, timeout: { type: "string" }, "retry-failed": { type: "boolean" },
    },
    false,
  )
    .andThen((parsed) => required(parsed, ["packets", "out", "provider", "model"]))
    .andThen((parsed) => {
      const timeout = parsed.text("timeout").unwrapOr(DEFAULT_TIMEOUT_SECONDS);
      if (!/^\s*[+-]?\d+\s*$/.test(timeout)) return Result.err(`argument --timeout: invalid int value: '${timeout}'`);
      return choice("provider", parsed.text("provider").unwrapOr(""), PROVIDERS, parseProvider).map((provider) => ({
        packetsPath: parsed.text("packets").unwrapOr(""),
        outPath: parsed.text("out").unwrapOr(""),
        provider,
        model: parsed.text("model").unwrapOr(""),
        command: parsed.text("command").filter((command) => command !== ""),
        adapterRevision: parsed.text("adapter-revision"),
        timeoutSeconds: Number(timeout),
        retryFailed: parsed.flag("retry-failed"),
      }));
    });

const DECIMAL = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i;

export const compareArguments = (args: readonly string[]): Result<CompareArmsRequest, string> =>
  parse(args, { key: { type: "string" }, a: { type: "string" }, b: { type: "string" }, split: { type: "string" }, threshold: { type: "string" } }, false)
    .andThen((parsed) => required(parsed, ["key", "a", "b"]))
    .andThen((parsed) => {
      const threshold = parsed.text("threshold").unwrapOr(String(DEFAULT_THRESHOLD));
      if (!DECIMAL.test(threshold)) return Result.err(`argument --threshold: invalid float value: '${threshold}'`);
      return choice("split", parsed.text("split").unwrapOr("all"), SPLIT_CHOICES, parseSplitChoice).map((split) => ({
        keyPath: parsed.text("key").unwrapOr(""),
        aPath: parsed.text("a").unwrapOr(""),
        bPath: parsed.text("b").unwrapOr(""),
        threshold: Number(threshold),
        split,
      }));
    });

/** The checkout to check against, when one is named. */
export const verifyHistoryArguments = (args: readonly string[]): Result<Maybe<string>, string> => parse(args, { repo: { type: "string" } }, false).map((parsed) => parsed.text("repo"));
