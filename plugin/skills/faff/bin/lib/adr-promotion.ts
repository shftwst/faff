// === region:factory — select the existing ADR promotion channel for graft ===
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { loadConfig, resolveAdrDocsPath } = require("./config");
const { dig, findRoot } = require("./shared-infra");
const { parseArgs, usageError } = require("./argv");

const usage = "usage: faff adr promotion-source [--root DIR] (--tracker-intent | --file SPEC)";
export const promotionSourceSpec = { positionals: {max: 0}, flags: {"--root": {arity: 1}, "--tracker-intent": {arity: 0}, "--file": {arity: 1}} };

export function cmdPromotionSource(args: string[], extract: (body: string) => string | null): number {
  const {values, errors} = parseArgs(args, promotionSourceSpec);
  if (errors.length) return usageError(errors, usage);
  if (Boolean(values["--tracker-intent"]) === Boolean(values["--file"])) {
    process.stderr.write(usage + "\n");
    return 2;
  }
  const root = values["--root"] || findRoot();
  const selected = selectPromotionSource(root, Boolean(values["--tracker-intent"]), () => {
    try { return extract(readFileSync(resolve(root, values["--file"]), "utf8")); }
    catch (error) {
      process.stderr.write("faff adr promotion-source: could not read the committed spec: " +
        (error instanceof Error ? error.message : String(error)) + "\n");
      return null;
    }
  });
  console.log(JSON.stringify(selected));
  return 0;
}

export function selectPromotionSource(root: string, trackerIntent: boolean, readSection: () => string | null) {
  const [config] = loadConfig(root);
  if (dig(config, "adr.mode") === "off") return {source: "off"};
  const adr_docs_path = resolveAdrDocsPath(root, config, false);
  if (trackerIntent) return {source: "tracker", adr_docs_path};
  const section = readSection();
  return section === null ? {source: "absent"} : {source: "spec", adr_docs_path, section};
}
