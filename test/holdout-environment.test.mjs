// FAFF-1522: the holdout offer reads what the default environment provisioner can build from.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const lib = "../plugin/skills/faff/bin/lib/";
const { classifyEnvironment, environmentNotice, readEnvironmentSources } = require(lib + "holdout-environment.js");
const { profileSources } = require(lib + "profile.js");
const { ENV_COMPOSE_NAMES } = require(lib + "env.js");
const DEFAULT = "faffter-noon-env-compose";
const OTHER = "some-other-provisioner";
const VALID_MANIFEST = {
  schema: 1, runtime: "python",
  bindings: [{
    name: "Stack", entry: "demo.Stack", construction: { kind: "ctor", arity: { required: 0 } },
    instance_ops: [{ op: "pop", arity: { required: 0 } }], static_ops: [],
  }],
};
const PROPOSAL = (body) => ["# Spec", "", "```faff-contract:architecture-proposal", body, "```", ""].join("\n");

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-holdout-environment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".faff"), { recursive: true });
  return root;
}
const all = (state) => ({ architecture_proposal: state, infra_profile: state, compose_file: state, binding_manifest: state });

test("classifyEnvironment is none only for the default slot with every source absent", () => {
  const cases = [
    [DEFAULT, all("absent"), "none"],
    [DEFAULT, { ...all("absent"), compose_file: "present" }, "some"],
    [DEFAULT, { ...all("absent"), architecture_proposal: "present" }, "some"],
    [OTHER, all("absent"), "unknown"],
    [OTHER, { ...all("absent"), compose_file: "present" }, "unknown"],
    [DEFAULT, { ...all("absent"), compose_file: "present", binding_manifest: "unread" }, "unknown"],
    [DEFAULT, { ...all("absent"), infra_profile: "unusable" }, "unknown"],
    [DEFAULT, { ...all("absent"), infra_profile: "unusable", compose_file: "present" }, "some"],
    [DEFAULT, all("unread"), "unknown"],
  ];
  for (const [slot, sources, state] of cases) {
    assert.deepEqual(classifyEnvironment(slot, DEFAULT, sources), { state, env_slot: slot, sources }, JSON.stringify([slot, sources]));
  }
});

test("profileSources reports a stored profile, an unparseable one, an override and neither", (t) => {
  const root = scratch(t);
  const base = (over) => ({ hasStored: false, storedState: "absent", hasOverride: false, ...over });
  const pick = ({ hasStored, storedState, hasOverride }) => ({ hasStored, storedState, hasOverride });
  assert.deepEqual(pick(profileSources(root, {})), base({}));
  assert.deepEqual(pick(profileSources(root, { infra: {} })), base({}));
  assert.deepEqual(pick(profileSources(root, { infra: { runtimes: ["node"] } })), base({ hasOverride: true }));
  writeFileSync(join(root, ".faff", "infra-profile.json"), "{}");
  assert.deepEqual(pick(profileSources(root, {})), base({ hasStored: true, storedState: "parsed" }));
  writeFileSync(join(root, ".faff", "infra-profile.json"), "{not json");
  assert.deepEqual(pick(profileSources(root, {})), base({ hasStored: true, storedState: "unparseable" }));
});

test("readEnvironmentSources reads each source and never reports a path", (t) => {
  const root = scratch(t);
  const read = (spec = "# Spec\n", config = {}) => readEnvironmentSources(root, spec, config);
  assert.deepEqual(read(), { state: "none", env_slot: DEFAULT, sources: all("absent") });

  assert.equal(read(PROPOSAL('{"a": 1}')).sources.architecture_proposal, "present");
  assert.equal(read(PROPOSAL("{not json")).sources.architecture_proposal, "absent");
  assert.equal(read(PROPOSAL("{not json")).state, "none");

  assert.equal(read("# Spec\n", { infra: { runtimes: ["node"] } }).sources.infra_profile, "present");
  writeFileSync(join(root, ".faff", "infra-profile.json"), "{not json");
  assert.equal(read().sources.infra_profile, "unusable");
  assert.equal(read().state, "unknown");
  assert.equal(read("# Spec\n", { infra: { runtimes: ["node"] } }).sources.infra_profile, "present");
  writeFileSync(join(root, ".faff", "infra-profile.json"), "{}");
  assert.equal(read().sources.infra_profile, "present");
  rmSync(join(root, ".faff", "infra-profile.json"));

  writeFileSync(join(root, ".faff", "binding-manifest.json"), "{not json");
  assert.equal(read().sources.binding_manifest, "unusable");
  writeFileSync(join(root, ".faff", "binding-manifest.json"), JSON.stringify({ schema: 1 }));
  assert.equal(read().sources.binding_manifest, "unusable");
  writeFileSync(join(root, ".faff", "binding-manifest.json"), JSON.stringify(VALID_MANIFEST));
  assert.equal(read().sources.binding_manifest, "present");
  assert.equal(read().state, "some");
  rmSync(join(root, ".faff", "binding-manifest.json"));

  assert.deepEqual(ENV_COMPOSE_NAMES.length, 4);
  for (const name of ENV_COMPOSE_NAMES) {
    writeFileSync(join(root, name), "");
    assert.equal(read().sources.compose_file, "present", name);
    rmSync(join(root, name));
  }
  assert.equal(read().sources.compose_file, "absent");

  assert.equal(read("# Spec\n", { slots: { env: OTHER } }).state, "unknown");
  assert.equal(read("# Spec\n", { slots: { env: OTHER } }).env_slot, OTHER);
  assert.equal(JSON.stringify(read()).includes(root), false);
});

test("readEnvironmentSources returns unknown with unread sources when a read fails", (t) => {
  const root = scratch(t);
  // A directory in place of the manifest file makes the read throw after the earlier sources were read.
  mkdirSync(join(root, ".faff", "binding-manifest.json"));
  const result = readEnvironmentSources(root, "# Spec\n", {});
  assert.deepEqual(result, {
    state: "unknown", env_slot: DEFAULT,
    sources: { architecture_proposal: "absent", infra_profile: "absent", compose_file: "absent", binding_manifest: "unread" },
  });
  // A config that throws on first use leaves every source unread.
  const thrower = { get slots() { throw new Error("boom"); } };
  const failed = readEnvironmentSources(root, "# Spec\n", thrower);
  assert.deepEqual(failed, { state: "unknown", env_slot: "", sources: all("unread") });
});

test("a failed infra profile read is unread, not unusable, and brings no notice", (t) => {
  const root = scratch(t);
  mkdirSync(join(root, ".faff", "infra-profile.json"));
  assert.equal(profileSources(root, {}).storedState, "unreadable");
  const result = readEnvironmentSources(root, "# Spec\n", {});
  assert.deepEqual(result, {
    state: "unknown", env_slot: DEFAULT,
    sources: { architecture_proposal: "absent", infra_profile: "unread", compose_file: "unread", binding_manifest: "unread" },
  });
  assert.equal(environmentNotice(result, 3, 1), null);
});

test("a slots.env value that is not a string names another occupant, so the state is unknown", (t) => {
  const root = scratch(t);
  const withSlot = (env) => readEnvironmentSources(root, "# Spec\n", { slots: { env } });
  assert.equal(withSlot(["some-other"]).state, "unknown");
  assert.equal(environmentNotice(withSlot(["some-other"]), 3, 1), null);
  assert.equal(withSlot({ name: "x" }).state, "unknown");
  assert.equal(withSlot([DEFAULT]).state, "unknown");
  assert.equal(environmentNotice(withSlot([DEFAULT]), 3, 1), null);
  for (const blank of [undefined, null, "", "  "]) assert.equal(withSlot(blank).state, "none");
});

test("environmentNotice returns whole strings and stays quiet when it has not established the fact", () => {
  const none = classifyEnvironment(DEFAULT, DEFAULT, all("absent"));
  const nothing = "Nothing in this checkout can be stood up for the holdout: the spec has no architecture proposal, and there is no infra profile, compose file or binding manifest. ";
  const withheld = " The withheld ones would be checked by neither the builder nor the holdout. If you decline, they stay in the builder's acceptance checks.";
  assert.equal(environmentNotice(none, 3, 0), `${nothing}If you accept, the holdout is expected to judge nothing (criteria to judge: 3; withheld from the builder: 0).`);
  assert.equal(environmentNotice(none, 3, 1), `${nothing}If you accept, the holdout is expected to judge nothing (criteria to judge: 3; withheld from the builder: 1).${withheld}`);

  const broken = (...names) => classifyEnvironment(DEFAULT, DEFAULT, { ...all("absent"), ...Object.fromEntries(names.map((n) => [n, "unusable"])) });
  assert.equal(environmentNotice(broken("binding_manifest"), 2, 0),
    "An environment source was found in this checkout but could not be used (binding manifest). If you accept, the holdout may judge nothing (criteria to judge: 2; withheld from the builder: 0).");
  assert.equal(environmentNotice(broken("infra_profile", "binding_manifest"), 2, 4),
    `An environment source was found in this checkout but could not be used (infra profile, binding manifest). If you accept, the holdout may judge nothing (criteria to judge: 2; withheld from the builder: 4).${withheld}`);

  assert.equal(environmentNotice(classifyEnvironment(DEFAULT, DEFAULT, { ...all("absent"), compose_file: "present" }), 3, 1), null);
  assert.equal(environmentNotice(classifyEnvironment(OTHER, DEFAULT, all("absent")), 3, 1), null);
  assert.equal(environmentNotice(classifyEnvironment(OTHER, DEFAULT, { ...all("absent"), binding_manifest: "unusable" }), 3, 1), null);
  assert.equal(environmentNotice(classifyEnvironment(DEFAULT, DEFAULT, { ...all("absent"), binding_manifest: "unread" }), 3, 1), null);
  assert.equal(environmentNotice(classifyEnvironment(DEFAULT, DEFAULT, { ...all("absent"), binding_manifest: "unusable", compose_file: "present" }), 3, 1), null);
});

test("the compose file names are listed once, in lib/env.js, and not in the new module", async () => {
  const { readFileSync } = await import("node:fs");
  const env = readFileSync(new URL(lib + "env.js", import.meta.url), "utf8");
  const mod = readFileSync(new URL(lib + "holdout-environment.ts", import.meta.url), "utf8");
  const literal = `[${ENV_COMPOSE_NAMES.map((name) => `"${name}"`).join(", ")}]`;
  assert.equal(env.split(literal).length - 1, 1);
  for (const name of ENV_COMPOSE_NAMES) assert.equal(mod.includes(name), false, name);
});
