// === region:factory — holdout-environment, FAFF-1522: tell the operator, before the holdout offer is answered, when nothing can be stood up ===
// Reads the four inputs the default environment provisioner builds from, as states only (never a path), and
// words the notice the offer shows. Every lookup is the one the commands already use: `profileSources`,
// `ENV_COMPOSE_NAMES` and `validateManifest`. The architecture proposal fence is the one parse done here.
// ===========================================================================
const fs: typeof import("node:fs") = require("node:fs");
const path: typeof import("node:path") = require("node:path");
const { dig }: { dig(data: unknown, dotted: string): unknown } = require("./shared-infra");
const { DEFAULTS }: { DEFAULTS: Record<string, string> } = require("./config-core");
const { ENV_COMPOSE_NAMES }: { ENV_COMPOSE_NAMES: string[] } = require("./env");
const { profileSources }: {
  profileSources(root: string, config: unknown): { hasStored: boolean; storedState: string; hasOverride: boolean };
} = require("./profile");
const { validateManifest }: { validateManifest(obj: unknown): string[] } = require("./manifest");

export type SourceState = "present" | "absent" | "unusable" | "unread";
export type EnvironmentState = "none" | "some" | "unknown";
export type SourceName = "architecture_proposal" | "infra_profile" | "compose_file" | "binding_manifest";
export type EnvironmentSources = {
  state: EnvironmentState;
  env_slot: string;
  sources: Record<SourceName, SourceState>;
};

const SOURCE_NAMES: SourceName[] = ["architecture_proposal", "infra_profile", "compose_file", "binding_manifest"];
const SOURCE_LABELS: Record<SourceName, string> = {
  architecture_proposal: "architecture proposal", infra_profile: "infra profile",
  compose_file: "compose file", binding_manifest: "binding manifest",
};
const ENV_SLOT_KEY = "slots.env";
const PROPOSAL_FENCE = /^```faff-contract:architecture-proposal[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/m;

export function classifyEnvironment(
  envSlot: string, defaultSlot: string, sources: Record<SourceName, SourceState>,
): EnvironmentSources {
  const states = SOURCE_NAMES.map((name) => sources[name]);
  let state: EnvironmentState = "unknown";
  if (envSlot !== defaultSlot) state = "unknown";
  else if (states.includes("unread")) state = "unknown";
  else if (states.includes("present")) state = "some";
  else if (states.every((s) => s === "absent")) state = "none";
  return { state, env_slot: envSlot, sources: { ...sources } };
}

function readProposal(specText: string): SourceState {
  const match = PROPOSAL_FENCE.exec(specText);
  if (!match || match[1] === undefined) return "absent";
  try { JSON.parse(match[1]); return "present"; } catch { return "absent"; }
}

function readProfile(root: string, config: unknown): SourceState {
  const found = profileSources(root, config);
  if (found.hasOverride) return "present";
  if (found.storedState === "parsed") return "present";
  // A failed read is not a broken source: throw so the caller records the profile as unread.
  if (found.storedState === "unreadable") throw new Error("infra profile unreadable");
  return found.storedState === "unparseable" ? "unusable" : "absent";
}

function readCompose(root: string): SourceState {
  return ENV_COMPOSE_NAMES.some((name) => fs.existsSync(path.join(root, name))) ? "present" : "absent";
}

function readManifest(root: string): SourceState {
  const file = path.join(root, ".faff", "binding-manifest.json");
  if (!fs.existsSync(file)) return "absent";
  const text = fs.readFileSync(file, "utf8");   // a read failure throws: the caller records the source as unread
  try { return validateManifest(JSON.parse(text)).length === 0 ? "present" : "unusable"; } catch { return "unusable"; }
}

export function readEnvironmentSources(root: string, specText: string, config: unknown): EnvironmentSources {
  const defaultSlot = DEFAULTS[ENV_SLOT_KEY] ?? "";
  const read: Record<SourceName, SourceState> = {
    architecture_proposal: "unread", infra_profile: "unread", compose_file: "unread", binding_manifest: "unread",
  };
  let envSlot = "";
  try {
    const configured = dig(config, ENV_SLOT_KEY);
    // Unset or blank means the default. Any other value, a non-string included, names another occupant.
    // A non-string is kept in its JSON form, so a list holding the default's name is never read as the default.
    const named = configured === undefined || configured === null ? ""
      : typeof configured === "string" ? configured.trim() : JSON.stringify(configured) ?? "non-string";
    envSlot = named !== "" ? named : defaultSlot;
    read.architecture_proposal = readProposal(specText);
    read.infra_profile = readProfile(root, config);
    read.compose_file = readCompose(root);
    read.binding_manifest = readManifest(root);
    return classifyEnvironment(envSlot, defaultSlot, read);
  } catch {
    return { state: "unknown", env_slot: envSlot, sources: read };
  }
}

export function environmentNotice(
  environment: EnvironmentSources, judgedCount: number, withheldCount: number,
): string | null {
  const counts = `criteria to judge: ${judgedCount}; withheld from the builder: ${withheldCount}`;
  const tail = withheldCount > 0
    ? " The withheld ones would be checked by neither the builder nor the holdout. If you decline, they stay in the builder's acceptance checks."
    : "";
  if (environment.state === "none") {
    return "Nothing in this checkout can be stood up for the holdout: the spec has no architecture proposal, and there is no infra profile, compose file or binding manifest. " +
      `If you accept, the holdout is expected to judge nothing (${counts}).${tail}`;
  }
  const values = SOURCE_NAMES.map((name) => environment.sources[name]);
  const defaultSlot = DEFAULTS[ENV_SLOT_KEY] ?? "";
  if (environment.state === "unknown" && environment.env_slot === defaultSlot &&
      !values.includes("present") && !values.includes("unread") && values.includes("unusable")) {
    const names = SOURCE_NAMES.filter((name) => environment.sources[name] === "unusable").map((name) => SOURCE_LABELS[name]);
    return `An environment source was found in this checkout but could not be used (${names.join(", ")}). ` +
      `If you accept, the holdout may judge nothing (${counts}).${tail}`;
  }
  return null;
}
