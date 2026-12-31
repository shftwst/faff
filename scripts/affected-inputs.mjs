// File and process dependencies outside the JavaScript module system.
export const bin = "plugin/skills/faff/bin/";
export const lib = bin + "lib/";
export const command = name => "faff " + name;

export function eligible(file) {
  return /^test\/helpers\/.*\.mjs$/.test(file) ||
    /^plugin\/skills\/faff\/bin\/lib\/(?!lint-cli-coverage\.|regions\.|shared-infra\.)[\w-]+\.(js|ts)$/.test(file) ||
    /^plugin\/skills\/[^/]+\/(?:SKILL|references\/[^/]+)\.md$/.test(file) ||
    /^eval\/control-parity\//.test(file) ||
    file === "plugin/skills/faff/build-manifest.json" ||
    file === "docs/guide/cli.md" || file === "scripts/coverage-aggregate.mjs";
}

const scans = new Set(["library scans", "skill prose", "skill prompts", "skill references", "TypeScript sources"]);

export const broad = name => scans.has(name) || name.startsWith("all calls to ");

// These imports use paths computed inside the product. Add their known
// targets explicitly and stop narrowing if a new loader needs review.
export const runtimeImports = new Map([
  [lib + "spec-review.js", [
    "plugin/skills/faffter-dark-spec-review/build-lens-requests.mjs",
    "plugin/skills/faffter-dark-spec-review/parse-refutation.mjs",
    "plugin/skills/faffter-dark-spec-review/aggregate.mjs",
    lib + "killable-spawn.mjs",
  ]],
  [lib + "build-judge-evidence.js", ["plugin/skills/faffter-dark-adversarial-review/review-call.mjs"]],
  ["eval/live-driver.mjs", []], // faffLib() callers name the file literally.
  [lib + "harness.js", []], // Declared by the driver registry.
  [bin + "faff-bridge-node.mjs", []], // Loads the adopter's module.
]);

// Inputs consumed via directory scans, CLI children and copied fixtures.
// Keep these relationships next to the selector, independent of run history.
export function addFileInputs(files, edge) {
  function suite(input, ...names) {
    for (const name of names) {
      const file = "test/" + name + ".test.mjs";
      if (!files.has(file)) throw new Error("Review the test selection rule for " + file);
      edge(input, file);
    }
  }
  for (const file of files) {
    if (file.startsWith("eval/control-parity/")) edge(file, "control parity");
    if (/^test\/control-parity-.*\.test\.mjs$/.test(file)) edge("control parity", file);
    if (/^plugin\/skills\/.*\.md$/.test(file)) edge(file, "skill prose");
    if (file.endsWith("/SKILL.md")) edge(file, "skill prompts");
    if (file.includes("/references/") && file.endsWith(".md")) {
      edge(file, "skill references");
      const prompt = file.split("/references/")[0] + "/SKILL.md";
      if (files.has(prompt)) edge(file, prompt);
    }
  }
  for (const name of ["validate-adapters", "lint-refs", "prose-size"]) edge("skill prose", command(name));
  suite("skill prose", "commissaire-status-skill-sites", "eval-size-census");
  edge("skill prompts", "eval/cli-driver.mjs");
  edge("skill prompts", "eval/format-check.mjs");
  suite("skill prompts", "eval-affected");
  edge("library scans", command("validate-adapters"));
  edge("library scans", command("regions"));
  suite("TypeScript sources", "check-no-boundary-cast");
  suite("library scans", "argv");
  suite("library scans", "build-manifest", "commissaire-standalone", "commissaire-status-skill-sites",
    "config-two-file", "emit-coverage", "faff-1395-faff-version", "holdout-delegation", "ledger-concurrency",
    "no-live-process-exit", "run-ledger-writer-inventory", "source-control-bytes", "ts-conversion-exports", "ts-first");
  suite("plugin/skills/faff/build-manifest.json", "build-manifest");
  suite("scripts/coverage-aggregate.mjs", "lint-cli-coverage");
  edge("docs/guide/cli.md", command("lint-cli-doc"));
  edge("docs/guide/cli.md", command("lint-refs"));
}
