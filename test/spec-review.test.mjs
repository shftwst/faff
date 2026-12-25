// FAFF-1157 — spec-review evidence carry + additive objection enrichment.
// Covers: the `faff spec-review extract-evidence` section-locator + fence-extractor (the git-only
// carry fallback graft's materialise step reads), the extract-evidence, route and unknown-verb
// paths of `cmdSpecReview` run in-process, the extract→`faff contract spec-review-verdict`
// round-trip, and the field-agnostic invariant: the reviewer-blind convergence/churn detectors
// produce byte-identical results whether or not the round records carry the new
// disposition/refutation/disposition_rationale objection fields.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { cmdSpecReview, extractSpecReviewEvidence } from "../plugin/skills/faff/bin/lib/spec-review.js";

const BLOCK = '```faff-contract:spec-review-verdict\n{"verdict":"revise","objections":[{"lens":"architectural","severity":"major","disposition":"fixed"}]}\n```';
const SPEC_WITH_EVIDENCE = `# A spec\n\nBody.\n\n## Spec-review evidence\n\n${BLOCK}\n`;
const EVIDENCE_JSON = '{"verdict":"revise","objections":[{"lens":"architectural","severity":"major","disposition":"fixed"}]}';

// Runs `cmdSpecReview` in-process: `stdin` is written to a temp spec file passed as --file, and
// stdout is captured instead of printed.
function runSpecReview(args, stdin) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-sre-cli-"));
  const spec = join(tmp, "spec.md");
  writeFileSync(spec, stdin);
  const origWrite = process.stdout.write.bind(process.stdout);
  let stdout = "";
  process.stdout.write = (s) => { stdout += String(s); return true; };
  try {
    const code = cmdSpecReview([...args, "--file", spec]);
    return { code, stdout };
  } finally {
    process.stdout.write = origWrite;
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("extract returns the fenced JSON body", () => {
  assert.equal(extractSpecReviewEvidence(SPEC_WITH_EVIDENCE), EVIDENCE_JSON);
});

test("no heading → null", () => {
  assert.equal(extractSpecReviewEvidence("# A spec\n\nBody only.\n"), null);
});

test("heading but no fenced block → null", () => {
  assert.equal(extractSpecReviewEvidence("## Spec-review evidence\n\nprose, no fence\n"), null);
});

test("fenced block outside the section → null", () => {
  // A fenced block AFTER the section (under a later same-level heading) is not extracted.
  const fenceOutside = `## Spec-review evidence\n\nno fence here\n\n## Later\n\n${BLOCK}\n`;
  assert.equal(extractSpecReviewEvidence(fenceOutside), null);
});

test("case-insensitive heading", () => {
  assert.notEqual(extractSpecReviewEvidence(`### SPEC-REVIEW EVIDENCE\n\n${BLOCK}\n`), null);
});

test("CLI extract-evidence hit → exit 0, prints body", () => {
  const cliHit = runSpecReview(["extract-evidence"], SPEC_WITH_EVIDENCE);
  assert.equal(cliHit.code, 0);
  assert.equal(cliHit.stdout.trim(), EVIDENCE_JSON);
});

test("CLI no evidence → exit 1", () => {
  const cliMiss = runSpecReview(["extract-evidence"], "# spec\n\nnothing\n");
  assert.equal(cliMiss.code, 1);
});

test("CLI unknown verb → exit 2", () => {
  const cliBadVerb = runSpecReview(["nope"], SPEC_WITH_EVIDENCE);
  assert.equal(cliBadVerb.code, 2);
});

// --- route: severity-aware reject-approach destination ---
const rv = (objections, extra) => JSON.stringify({ verdict: "reject-approach", objections, ...extra });

test("route: methodology minor + design → prep, nothing carried", () => {
  const prep = runSpecReview(["route"], rv([{ lens: "methodology", severity: "minor" }, { lens: "QA", severity: "minor" }]));
  assert.equal(prep.code, 0);
  const j = JSON.parse(prep.stdout);
  assert.equal(j.destination, "prep");
  assert.equal(j.carried_design_objections.length, 0);
});

test("route: methodology major + design → plot, design carried", () => {
  const plot = runSpecReview(["route"], rv([{ lens: "methodology", severity: "major" }, { lens: "QA", severity: "minor", claim: "x" }]));
  assert.equal(plot.code, 0);
  const j = JSON.parse(plot.stdout);
  assert.equal(j.destination, "plot");
  assert.equal(JSON.stringify(j.carried_design_objections), '[{"lens":"QA","severity":"minor"}]');
});

test("route: non-reject-approach → exit 2, empty stdout", () => {
  const bad = runSpecReview(["route"], JSON.stringify({ verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] }));
  assert.equal(bad.code, 2);
  assert.equal(bad.stdout, "");
});

test("extractSpecReviewEvidence returns the fenced JSON body under the heading", () => {
  assert.equal(extractSpecReviewEvidence(SPEC_WITH_EVIDENCE), EVIDENCE_JSON);
});

test("extractSpecReviewEvidence returns null with no heading or no fenced block", () => {
  assert.equal(extractSpecReviewEvidence("# spec\n\nbody only\n"), null);
  assert.equal(extractSpecReviewEvidence("## Spec-review evidence\n\nprose, no fence\n"), null);
});

test("extractSpecReviewEvidence ignores a fenced block outside the section", () => {
  const outside = `## Spec-review evidence\n\nno fence\n\n## Later\n\n${BLOCK}\n`;
  assert.equal(extractSpecReviewEvidence(outside), null);
});

test("CLI extract-evidence hit → exit 0 prints the body; miss → exit 1; read error → exit 2", () => {
  const hit = runCli(["spec-review", "extract-evidence", "--file", "-"], { input: SPEC_WITH_EVIDENCE });
  assert.equal(hit.code, 0);
  assert.equal(hit.stdout.trim(), EVIDENCE_JSON);

  const miss = runCli(["spec-review", "extract-evidence", "--file", "-"], { input: "# spec\n\nnothing\n" });
  assert.equal(miss.code, 1);

  const unreadable = runCli(["spec-review", "extract-evidence", "--file", "/no/such/spec.md"]);
  assert.equal(unreadable.code, 2);
});

test("extract-evidence output pipes conformant to `faff contract spec-review-verdict`", () => {
  const extracted = runCli(["spec-review", "extract-evidence", "--file", "-"], { input: SPEC_WITH_EVIDENCE });
  assert.equal(extracted.code, 0);
  const validated = runCli(["contract", "spec-review-verdict"], { input: extracted.stdout });
  assert.equal(validated.code, 0);
});

// The reviewer-blind convergence/churn detectors read only {verdict, objections[].lens/severity}.
// The FAFF-1157 objection enrichment must be inert to them: identical results with and without it.
test("convergence + churn are byte-identical with and without the new objection fields", () => {
  const bare = (n, lens, sev) => ({ verdict: n, objections: [{ lens, severity: sev }] });
  const enriched = (n, lens, sev) => ({ verdict: n, objections: [{ lens, severity: sev, disposition: "fixed", refutation: "r", disposition_rationale: "why" }] });

  const write = (records) => {
    const dir = mkdtempSync(join(tmpdir(), "faff-1157-conv-"));
    records.forEach((rec, i) => writeFileSync(join(dir, `round-${i + 1}.json`), JSON.stringify(rec)));
    return dir;
  };

  const r1bare = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }, { lens: "QA", severity: "minor" }] };
  const r2bare = { verdict: "approve", objections: [] };
  const r1rich = { verdict: "revise", objections: [{ lens: "architectural", severity: "major", disposition: "fixed", refutation: "r" }, { lens: "QA", severity: "minor", disposition: "fixed" }] };
  const r2rich = { verdict: "approve", objections: [] };

  const bareDir = write([r1bare, r2bare]);
  const richDir = write([r1rich, r2rich]);
  try {
    const convBare = runCli(["spec-review-convergence", "--dir", bareDir]);
    const convRich = runCli(["spec-review-convergence", "--dir", richDir]);
    assert.equal(convBare.code, convRich.code);
    assert.equal(convBare.stdout, convRich.stdout);

    const churnBare = runCli(["spec-review-churn", "--prev", join(bareDir, "round-1.json"), "--curr", join(bareDir, "round-2.json")]);
    const churnRich = runCli(["spec-review-churn", "--prev", join(richDir, "round-1.json"), "--curr", join(richDir, "round-2.json")]);
    assert.equal(churnBare.code, churnRich.code);
    assert.equal(churnBare.stdout, churnRich.stdout);
  } finally {
    rmSync(bareDir, { recursive: true, force: true });
    rmSync(richDir, { recursive: true, force: true });
  }
});
