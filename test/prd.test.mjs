// FAFF-252 — the `faff prd` subcommand: the PRODUCT-axis counterpart to `faff adr`.
// Deterministic mechanics over docs/prd/<container-slug>.md (path / new / link / list /
// validate). One PRD per container, slug-keyed; lean/format-flexible validate (presence,
// never section shape). The CLI writes + emits the link line; the caller commits + applies it.
// The last section calls prdSlug, prdTemplate, listPrds, prdValidate, resolvePrdDocsPath,
// acceptanceSection and classifyAcceptanceCriteria in process, over temp folders and strings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { listPrds, prdSlug, prdTemplate, prdValidate } from "../plugin/skills/faff/bin/lib/prd.js";
import { resolvePrdDocsPath } from "../plugin/skills/faff/bin/lib/config.js";
import { acceptanceSection, classifyAcceptanceCriteria } from "../plugin/skills/faff/bin/lib/admissibility.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");

const run = (args, cwd = REPO) => spawnSync(process.execPath, [BIN, "prd", ...args], { cwd, encoding: "utf8" });

// A temp repo root with a docs/ dir (so the default resolver lands on docs/prd) + optional fixtures.
function tmpRepo(prds = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-prd-it-"));
  const dir = join(root, "docs", "prd");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(prds)) writeFileSync(join(dir, name), body);
  return root;
}
const validPrd = (container, status = "Draft") =>
  `# PRD — ${container}\n\n- **Container:** ${container}\n- **Status:** ${status}\n- **Date:** 2026-06-26\n- **Mode:** authored\n\n## Problem / objective\nx\n`;

test("path: resolves <docs/prd>/<container-slug>.md", () => {
  const root = tmpRepo();
  const r = run(["path", "Alpha Project", "--root", root]);
  assert.equal(r.status, 0);
  assert.match(r.stdout.trim(), /docs\/prd\/alpha-project\.md$/);
  rmSync(root, { recursive: true, force: true });
});

test("new: scaffolds the lean template, prints path + link line, refuses overwrite", () => {
  const root = tmpRepo();
  const r = run(["new", "Immutable Ends — the human PRD", "--date", "2026-06-26", "--root", root]);
  assert.equal(r.status, 0, r.stderr);
  const p = r.stdout.trim();                       // stdout = the path ONLY (clean for `p=$(faff prd new …)`)
  assert.match(p, /docs\/prd\/immutable-ends-the-human-prd\.md$/);
  assert.doesNotMatch(r.stdout, /\*\*PRD:\*\*/);   // the link hint is NOT on stdout
  assert.match(r.stderr, /^\*\*PRD:\*\* docs\/prd\/immutable-ends-the-human-prd\.md$/m);  // …it's on stderr
  const body = readFileSync(p, "utf8");
  assert.match(body, /# PRD — Immutable Ends/);
  assert.match(body, /\*\*Status:\*\* Draft/);
  assert.match(body, /\*\*Mode:\*\* authored/);
  for (const s of ["## Problem / objective", "## Acceptance criteria", "## Open questions"]) assert.ok(body.includes(s), s);
  // append-only: re-running the SAME container errors and never clobbers (one PRD per container)
  const r2 = run(["new", "Immutable Ends — the human PRD", "--root", root]);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /already exists — never overwrite/);
  assert.ok(existsSync(p), "the first PRD is untouched");
  rmSync(root, { recursive: true, force: true });
});

test("new: missing container is a usage error (exit 2)", () => {
  const root = tmpRepo();
  const r = run(["new", "--root", root]);
  assert.equal(r.status, 2);
  rmSync(root, { recursive: true, force: true });
});

test("link: prints the **PRD:** line, makes no tracker call, exit 0", () => {
  const root = tmpRepo();
  const r = run(["link", "Some Initiative", "--url", "https://notion.so/prd-x", "--root", root]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), "**PRD:** https://notion.so/prd-x");
  // link never writes a file
  assert.equal(run(["list", "--json", "--root", root]).stdout.trim(), "[]");
  rmSync(root, { recursive: true, force: true });
});

test("link: missing --url is a usage error (exit 2)", () => {
  const root = tmpRepo();
  assert.equal(run(["link", "X", "--root", root]).status, 2);
  rmSync(root, { recursive: true, force: true });
});

test("list --json: one entry per file with the parsed metadata", () => {
  const root = tmpRepo({ "alpha-project.md": validPrd("Alpha Project") });
  const r = run(["list", "--json", "--root", root]);
  assert.equal(r.status, 0);
  const got = JSON.parse(r.stdout);
  assert.equal(got.length, 1);
  assert.equal(got[0].slug, "alpha-project");
  assert.equal(got[0].container, "Alpha Project");
  assert.equal(got[0].status, "Draft");
  assert.equal(got[0].mode, "authored");
  rmSync(root, { recursive: true, force: true });
});

test("validate: clean fixtures pass", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha") });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK — 1 PRD\(s\)/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: missing Status flagged (lenient — never checks section shape)", () => {
  const root = tmpRepo({ "beta.md": "# PRD — Beta\n\n- **Container:** Beta\n- **Date:** 2026-06-26\n\n## Anything\nx\n" });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /beta\.md: missing Status field/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: linked-and-authored collision flagged", () => {
  const root = tmpRepo({ "delta.md": "# PRD — Delta\n\n- **Container:** Delta\n- **Status:** Draft\n- **Date:** 2026-06-26\n- **PRD:** https://x/y\n\n## Problem\nx\n" });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /delta\.md: both a \*\*PRD:\*\* link line and/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: a body line starting 'PRD:' does NOT false-trigger the collision (F1 regression)", () => {
  const root = tmpRepo({ "zeta.md": "# PRD — Zeta\n\n- **Container:** Zeta\n- **Status:** Draft\n- **Date:** 2026-06-26\n\n## Requirements\nPRD: this prose line is under a section, not a header link line\n" });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0, r.stdout);
  // and it is NOT mistaken for a linked URL in `list`
  assert.equal(JSON.parse(run(["list", "--json", "--root", root]).stdout)[0].url, null);
  rmSync(root, { recursive: true, force: true });
});

// FAFF-1156 — validate a single specified PRD via an optional <container> positional.
test("validate <container>: a valid target exits 0 and names just that PRD, ignoring an invalid sibling", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha"), "beta.md": "# PRD — Beta\n\n- **Container:** Beta\n- **Date:** 2026-06-26\n\n## Problem\nx\n" });
  const r = run(["validate", "alpha", "--root", root]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK — PRD alpha valid\./);
  assert.doesNotMatch(r.stdout, /beta/, "the invalid sibling must not appear");
  rmSync(root, { recursive: true, force: true });
});

test("validate <container>: an invalid target exits 1 with only that PRD's problems", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha"), "beta.md": "# PRD — Beta\n\n- **Container:** Beta\n- **Date:** 2026-06-26\n\n## Problem\nx\n" });
  const r = run(["validate", "beta", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /beta\.md: missing Status field/);
  assert.doesNotMatch(r.stdout, /alpha/, "the valid sibling must not appear");
  rmSync(root, { recursive: true, force: true });
});

test("validate <unknown-container>: exits 2 with a fail-loud stderr message", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha") });
  const r = run(["validate", "ghost", "--root", root]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /faff prd validate: no PRD found for ghost/);
  rmSync(root, { recursive: true, force: true });
});

test("validate <container> --strict: applies the born-verifiable form-check to that one PRD", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha") });   // Draft, loose prose body — no ## Acceptance criteria
  assert.equal(run(["validate", "alpha", "--root", root]).status, 0, "lenient single-target passes");
  const r = run(["validate", "alpha", "--strict", "--root", root]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /alpha\.md:/);
  rmSync(root, { recursive: true, force: true });
});

test("validate with no positional is unchanged — whole-dir sweep still catches an invalid PRD (regression)", () => {
  const root = tmpRepo({ "alpha.md": validPrd("Alpha"), "beta.md": "# PRD — Beta\n\n- **Container:** Beta\n- **Date:** 2026-06-26\n\n## Problem\nx\n" });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /beta\.md: missing Status field/);
  rmSync(root, { recursive: true, force: true });
});

test("the real repo tree validates clean (or has no docs/prd yet)", () => {
  const r = run(["validate"]);
  assert.equal(r.status, 0, r.stdout);
});

// --- FAFF-254: born-verifiable strict form-check ---------------------------
const bornVerifiable = (container, status = "Draft") =>
  `# PRD — ${container}\n\n- **Container:** ${container}\n- **Status:** ${status}\n- **Date:** 2026-06-26\n- **Mode:** authored\n\n` +
  "## Acceptance criteria\n\n- [ac-1] Given a run, When the PRD is admissible, Then the run starts\n- [ac-2] The p99 latency MUST be < 200ms\n\n" +
  "## Requirements\n\n- anything goes here, totally loose open prose\n";
const prosePrd = (container, status = "Draft") =>
  `# PRD — ${container}\n\n- **Container:** ${container}\n- **Status:** ${status}\n- **Date:** 2026-06-26\n- **Mode:** authored\n\n` +
  "## Acceptance criteria\n\n- [ac-1] the dashboard should look nice\n";

test("validate --strict: a placeholder-only fresh template FAILs (exit 1)", () => {
  const root = tmpRepo();
  run(["new", "Smoke", "--date", "2026-06-26", "--root", root]);
  assert.equal(run(["validate", "--root", root]).status, 0, "fresh template passes lenient");
  const r = run(["validate", "--strict", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /placeholder-only — no born-verifiable criterion/);
  rmSync(root, { recursive: true, force: true });
});

test("validate --strict: a GWT scenario + MUST assertion passes (Requirements stay loose)", () => {
  const root = tmpRepo({ "bv.md": bornVerifiable("BV") });
  const r = run(["validate", "--strict", "--root", root]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /strict: born-verifiable/);
  rmSync(root, { recursive: true, force: true });
});

test("validate --strict: a loose-prose criterion FAILs naming it", () => {
  const root = tmpRepo({ "p.md": prosePrd("P") });
  assert.equal(run(["validate", "--root", root]).status, 0, "loose prose passes lenient for Draft");
  const r = run(["validate", "--strict", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not born-verifiable \(loose prose.*the dashboard should look nice/);
  rmSync(root, { recursive: true, force: true });
});

test("Frozen freeze precondition: lenient validate FAILs a Frozen prose PRD (no --strict)", () => {
  const root = tmpRepo({ "f.md": prosePrd("F", "Frozen") });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not born-verifiable/);
  rmSync(root, { recursive: true, force: true });
});

test("Frozen freeze precondition: a born-verifiable Frozen PRD passes lenient validate", () => {
  const root = tmpRepo({ "f.md": bornVerifiable("F", "Frozen") });
  assert.equal(run(["validate", "--root", root]).status, 0);
  rmSync(root, { recursive: true, force: true });
});

test("validate --strict: missing '## Acceptance criteria' section FAILs", () => {
  const root = tmpRepo({ "n.md": "# PRD — N\n\n- **Container:** N\n- **Status:** Draft\n- **Date:** 2026-06-26\n\n## Problem\nx\n" });
  const r = run(["validate", "--strict", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no '## Acceptance criteria' section/);
  rmSync(root, { recursive: true, force: true });
});

// --- Library functions, called in process ---

// A folder per test holding <tmp>/docs/prd, removed when the test ends.
function newTree(t) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-prd-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, "docs", "prd");
  mkdirSync(dir, { recursive: true });
  return { tmp, dir };
}

function writeAlpha(dir) {
  writeFileSync(join(dir, prdSlug("Alpha Project") + ".md"),
    prdTemplate({ container: "Alpha Project", date: "2026-06-26", status: "Draft" }));
}

function treeWithAlpha(t) {
  const tree = newTree(t);
  writeAlpha(tree.dir);
  return tree;
}

test("slug kebabs + trims", () => {
  assert.equal(prdSlug("My Project — Foo!"), "my-project-foo");
});

test("slug fallback", () => {
  assert.equal(prdSlug("***"), "prd");
});

test("resolver default docs/prd", (t) => {
  const { tmp } = newTree(t);
  assert.equal(resolvePrdDocsPath(tmp, {}, false), "docs/prd");
});

test("resolver honours config", (t) => {
  const { tmp } = newTree(t);
  assert.equal(resolvePrdDocsPath(tmp, { tracking: { prd_docs_path: "x/y/" } }, false), "x/y");
});

test("new file listed", (t) => {
  const { dir } = newTree(t);
  writeAlpha(dir);
  const list1 = listPrds(dir);
  assert.equal(list1.length, 1);
  assert.equal(list1[0].slug, "alpha-project");
});

test("template metadata parsed", (t) => {
  const { dir } = newTree(t);
  writeAlpha(dir);
  const list1 = listPrds(dir);
  assert.equal(list1[0].container, "Alpha Project");
  assert.equal(list1[0].status, "Draft");
  assert.equal(list1[0].mode, "authored");
});

test("validate clean", (t) => {
  const { dir } = treeWithAlpha(t);
  assert.equal(prdValidate(dir).length, 0);
});

// FAFF-1156: the `only` slug filter isolates one PRD's problems from the whole-dir sweep.
function writeOnlyBad(dir) {
  writeFileSync(join(dir, "only-bad.md"), "# PRD — OnlyBad\n\n- **Container:** OnlyBad\n- **Date:** 2026-06-26\n\n## Problem\nx\n"); // missing Status
}

test("only filter: whole-dir sees the invalid sibling", (t) => {
  const { dir } = treeWithAlpha(t);
  writeOnlyBad(dir);
  assert.ok(prdValidate(dir).some((p) => /^only-bad\.md: missing Status/.test(p)));
});

test("only filter: valid target reports no problems, ignoring the invalid sibling", (t) => {
  const { dir } = treeWithAlpha(t);
  writeOnlyBad(dir);
  assert.equal(prdValidate(dir, { only: "alpha-project" }).length, 0);
});

test("only filter: invalid target reports only its own problems", (t) => {
  const { dir } = treeWithAlpha(t);
  writeOnlyBad(dir);
  const onlyBadProblems = prdValidate(dir, { only: "only-bad" });
  assert.ok(onlyBadProblems.length > 0);
  assert.ok(onlyBadProblems.every((p) => /^only-bad\.md/.test(p)));
});

test("missing Status flagged", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "beta.md"), "# PRD — Beta\n\n- **Container:** Beta\n- **Date:** 2026-06-26\n\n## Problem\nx\n");
  assert.ok(prdValidate(dir).some((p) => /^beta\.md: missing Status/.test(p)));
});

test("no-body flagged", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "gamma.md"), "# PRD — Gamma\n\n- **Container:** Gamma\n- **Status:** Draft\n- **Date:** 2026-06-26\n");
  assert.ok(prdValidate(dir).some((p) => /^gamma\.md: no body/.test(p)));
});

test("collision flagged", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "delta.md"), "# PRD — Delta\n\n- **Container:** Delta\n- **Status:** Draft\n- **Date:** 2026-06-26\n- **PRD:** https://x/y\n\n## Problem\nx\n");
  assert.ok(prdValidate(dir).some((p) => /^delta\.md: both/.test(p)));
});

// linked-as-file (PRD line, no sections) is valid; url parsed
function writeEpsilon(dir) {
  writeFileSync(join(dir, "epsilon.md"), "# PRD — Epsilon\n\n- **Container:** Epsilon\n- **Status:** Active\n- **Date:** 2026-06-26\n- **Mode:** linked\n- **PRD:** https://x/y\n");
}

test("linked file valid", (t) => {
  const { dir } = treeWithAlpha(t);
  writeEpsilon(dir);
  assert.ok(!prdValidate(dir).some((p) => /^epsilon/.test(p)));
});

test("linked url parsed", (t) => {
  const { dir } = treeWithAlpha(t);
  writeEpsilon(dir);
  assert.equal(listPrds(dir).find((p) => p.slug === "epsilon").url, "https://x/y");
});

// FAFF-850: a PRESENT-BUT-BLANK metadata field reads back null, never the following line's text.
function writeZetaAndFind(dir) {
  writeFileSync(join(dir, "zeta.md"), "# PRD — Zeta\n\n- **Container:** Zeta\n- **Status:** \n\n## Problem\nx\n");
  return listPrds(dir).find((p) => p.slug === "zeta");
}

test("FAFF-850: blank Status reads back null, not the following heading", (t) => {
  const { dir } = treeWithAlpha(t);
  const z = writeZetaAndFind(dir);
  assert.equal(z.status, null);
});

test("FAFF-850: blank Status is not captured as '## Problem'", (t) => {
  const { dir } = treeWithAlpha(t);
  const z = writeZetaAndFind(dir);
  assert.notEqual(z.status, "## Problem");
});

// FAFF-254: born-verifiable form-check.
// Classifier (pure): scenario by Then, assertion by MUST/comparator, else prose.
const cls = (s) => classifyAcceptanceCriteria(s).map((c) => c.kind);

test("classify scenario by Then", () => {
  assert.equal(cls("- Given a queue, When a job lands, Then it is picked up")[0], "scenario");
});

test("classify assertion by MUST", () => {
  assert.equal(cls("- The API MUST return JSON")[0], "assertion");
});

test("classify assertion by comparator", () => {
  assert.equal(cls("- Response p99 < 200ms")[0], "assertion");
});

test("classify loose prose", () => {
  assert.equal(cls("- the feature should work well")[0], "prose");
});

test("placeholder + blanks stripped", () => {
  assert.equal(classifyAcceptanceCriteria("\n_TODO._\n").length, 0);
});

test("two criteria split", () => {
  assert.equal(cls("- Given x, When y, Then z\n- The p99 MUST be < 200ms").join(","), "scenario,assertion");
});

test("multiline GWT block is one scenario", () => {
  assert.equal(cls("Given x\nWhen y\nThen z").join(","), "scenario");
});

test("capitalised-Then only; lowercase prose 'then' stays prose", () => {
  assert.equal(cls("- run it and then it works")[0], "prose");
});

// Section extraction: case-insensitive prefix; null when absent.
test("acceptanceSection prefix-matches variant heading", () => {
  assert.equal(acceptanceSection("## Acceptance Criteria (release)\n- The x MUST be y\n").trim(), "- The x MUST be y");
});

test("acceptanceSection stops at next section", () => {
  assert.ok(acceptanceSection("## Acceptance criteria\n- a MUST b\n\n## Open questions\n- The x MUST be y\n").includes("a MUST b"));
  assert.ok(!acceptanceSection("## Acceptance criteria\n- a MUST b\n\n## Open questions\n- The x MUST be y\n").includes("Open"));
});

test("acceptanceSection null when absent", () => {
  assert.equal(acceptanceSection("## Problem\nx\n"), null);
});

// FAFF-923: acceptanceSection reads its body with the shared sectionBody scanner, which is fence-aware and
// stops at the first heading of equal or higher level. Two edge inputs:
test("acceptanceSection (a) stops at a post-section h1", () => {
  // a "# Appendix" heading after the section ends the body
  const withAppendix = "## Acceptance criteria\n- a MUST b\n\n# Appendix\n- loose prose here\n";
  const bodyA = acceptanceSection(withAppendix);
  assert.ok(bodyA.includes("a MUST b"));
  assert.ok(!bodyA.includes("loose prose here"));
});

test("acceptanceSection (b) fenced '## ' line does not truncate the body", () => {
  // a fenced "## ..." line inside the body does not end it, so the later criterion is kept
  const withFence = "## Acceptance criteria\n- a MUST b\n\n```\n## fenced not-a-heading\n```\n- c MUST d\n";
  const bodyB = acceptanceSection(withFence);
  assert.ok(bodyB.includes("a MUST b"));
  assert.ok(bodyB.includes("c MUST d"));
});

// prdStrictCheck through prdValidate: placeholder-only fails; born-verifiable passes; prose fails; Requirements ignored.
const bvCriteria = "## Acceptance criteria\n\n- [ac-1] Given a run, When the PRD is admissible, Then the run starts\n- [ac-2] The p99 latency MUST be < 200ms\n";
const prosey = "## Acceptance criteria\n\n- [ac-1] the dashboard should look nice\n";
const mkPrd = (status, body) => `# PRD — Z\n\n- **Container:** Z\n- **Status:** ${status}\n- **Date:** 2026-06-26\n- **Mode:** authored\n\n${body}`;

// fresh template: Draft passes lenient, FAILs --strict (placeholder-only)
test("template lenient-valid", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "tmpl.md"), prdTemplate({ container: "Tmpl", date: "2026-06-26", status: "Draft" }));
  assert.ok(!prdValidate(dir).some((p) => /^tmpl\.md/.test(p)));
});

test("template fails --strict (placeholder-only)", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "tmpl.md"), prdTemplate({ container: "Tmpl", date: "2026-06-26", status: "Draft" }));
  assert.ok(prdValidate(dir, { strict: true }).some((p) => /^tmpl\.md:.*placeholder-only/.test(p)));
});

test("born-verifiable passes --strict (Requirements ignored)", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "bv.md"), mkPrd("Draft", bvCriteria + "\n## Requirements\n\n- anything goes here, totally loose prose\n"));
  assert.ok(!prdValidate(dir, { strict: true }).some((p) => /^bv\.md/.test(p)));
});

test("prose Draft passes lenient", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "prose.md"), mkPrd("Draft", prosey));
  assert.ok(!prdValidate(dir).some((p) => /^prose\.md/.test(p)));
});

test("prose fails --strict", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "prose.md"), mkPrd("Draft", prosey));
  assert.ok(prdValidate(dir, { strict: true }).some((p) => /^prose\.md:.*not born-verifiable/.test(p)));
});

// Frozen freeze precondition: lenient (no --strict) FAILs a Frozen prose PRD; born-verifiable Frozen passes.
test("Frozen prose fails lenient validate (freeze precondition)", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "frozen-bad.md"), mkPrd("Frozen", prosey));
  assert.ok(prdValidate(dir).some((p) => /^frozen-bad\.md:.*not born-verifiable/.test(p)));
});

test("Frozen born-verifiable passes lenient validate", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "frozen-ok.md"), mkPrd("Frozen", bvCriteria));
  assert.ok(!prdValidate(dir).some((p) => /^frozen-ok\.md/.test(p)));
});

test("missing acceptance-criteria section fails --strict", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "nosec.md"), mkPrd("Draft", "## Problem\nx\n"));
  assert.ok(prdValidate(dir, { strict: true }).some((p) => /^nosec\.md:.*no '## Acceptance criteria'/.test(p)));
});

// FAFF-923: a loose-prose line under a "# Appendix" heading after the acceptance section is not an
// acceptance criterion, so strict validation does not report it.
test("gate: --strict ignores prose under a post-acceptance h1 (boundary fix)", (t) => {
  const { dir } = treeWithAlpha(t);
  writeFileSync(join(dir, "appendix.md"), mkPrd("Draft",
    bvCriteria + "\n# Appendix\n\n- this loose prose lives after the acceptance section, not in it\n"));
  assert.ok(!prdValidate(dir, { strict: true }).some((p) => /^appendix\.md/.test(p)));
});
