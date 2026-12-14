// === region:factory — partition a build wave and capture the first reported sibling states ===
import * as path from "node:path";
import { partitionBuildQueue } from "./build-queue-partition";
import { captureSiblingStates } from "./run-sibling-snapshot";
const { parseArgs, usageError } = require("./argv");
const { readValidateInput } = require("./ratified-scope");

export function cmdPrepareWave(args: string[]): number {
  const usage = "usage: faff run prepare-wave --run-dir DIR --facts FILE|-";
  const { values, errors } = parseArgs(args, {
    flags: { "--run-dir": { arity: 1 }, "--facts": { arity: 1 } }, positionals: { min: 0, max: 0 },
  });
  if (errors.length) return usageError(errors, usage);
  const dir = values["--run-dir"];
  const file = values["--facts"];
  if (!dir || !file) return usageError([{ code: "missing-flag", detail: "--run-dir and --facts are required" }], usage);
  try {
    const facts = readValidateInput(file === "-" ? null : file);
    if (!facts.ok) throw new Error("facts exceed one MiB");
    const input: unknown = JSON.parse(facts.text);
    const plan = partitionBuildQueue(input);
    if (input === null || typeof input !== "object" || !("sibling_states" in input)) {
      throw new Error("missing sibling_states");
    }
    captureSiblingStates(path.resolve(dir), [...plan.independents, ...plan.groups.flat()], input.sibling_states);
    process.stdout.write(JSON.stringify(plan) + "\n");
    return 0;
  } catch (error) {
    const detail = error instanceof SyntaxError ? "invalid JSON" : error instanceof Error ? error.message : "invalid wave";
    process.stderr.write("faff run prepare-wave: " + detail + "\n");
    return 2;
  }
}
