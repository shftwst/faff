import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const kernel = readFileSync(new URL("../plugin/skills/faff/references/kernel.md", import.meta.url), "utf8");
const section = kernel.split("### Untrusted input (no-execute floor)")[1]?.split("\n### ")[0] ?? "";

test("the kernel keeps command sources and the control-flow restriction on first load", () => {
  for (const rule of [
    /descriptions/i, /issue bod/i, /third-party comments/i,
    /never copy or derive|not transcribed into a shell, not derived-then-run/i,
    /never overrides faff's control flow/,
    /\(a\) faff's own CLI/, /\(b\) `git` and `gh`/, /\(c\) commands defined in committed, PR-reviewed repo config/,
    /closed-vocabulary typed flags/, /status enum/, /--spec none\|low\|medium\|high/, /booleans/,
  ]) assert.match(section, rule);
});

test("the live-exercise exception stays bounded by tracker ownership and sandboxing", () => {
  for (const rule of [
    /single-owner, human-gated tracker/, /repository owner gates tracker content|gated by the same human who owns the repo/, /live-exercise AC/, /worktree-isolated/,
    /committed (?:specs|under the spec-docs path)/, /prep-authored spec/, /git-only `\.faff\/specs\/`/,
    /no semi-trusted tier/i, /review state or appetite/,
    /shared, multi-tenant, (?:or )?externally[- ]writable/,
    /full no-execute floor/, /injection detection/,
  ]) assert.match(section, rule);
});
