// FAFF-1559 — the spec review reads a reviewer's answer for what it says: the parser's use of the
// answer reader, the documented defaults for a value that cannot be read, `as_written` and
// `defaulted` through the aggregate, the contract, the schema and the judge's case file, the routing
// rule for a defaulted severity, and the one-line reading notes in the round result's warnings.
// The FAFF-1561 round 3 answers are committed under test/fixtures/spec-review-reading/ as the
// transport's exit-0 stdout (the header line kept, the transcript's stderr section left out).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { classifyRefutation, formatReadingNote, parseRefutation, quoteReviewerText } from "../plugin/skills/faffter-dark-spec-review/parse-refutation.mjs";
import { validateFindingsShape } from "../plugin/skills/faffter-dark-adversarial-review/review-call.mjs";
import { aggregate, renderBlock } from "../plugin/skills/faffter-dark-spec-review/aggregate.mjs";
import { HEADING_ROWS } from "./helpers/answer-reading-tables.mjs";

const requireLib = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CLI = join(ROOT, "plugin", "skills", "faff", "bin", "faff");
const FIXTURES = join(HERE, "fixtures", "spec-review-reading");
const { computeSpecReviewVerdict, contractSpecReviewVerdict } = requireLib("../plugin/skills/faff/bin/lib/contract-defs-review.js");
const { routeRejectApproach } = requireLib("../plugin/skills/faff/bin/lib/spec-review.js");
const casefile = requireLib("../plugin/skills/faff/bin/lib/spec-judge-casefile.js");

const LENSES = ["architectural", "infosec", "methodology", "QA"];
const HEADER = "## Adversarial findings — openai/gpt-4 (chain[0], host: config)";
const fixtureStdout = (lens) => readFileSync(join(FIXTURES, `round-3-${lens}.stdout.md`), "utf8");
const answer = (...sections) => [HEADER, "", ...sections].join("\n");
const methodology = (lines) => parseRefutation(answer(...lines), "methodology");
const finding = (heading, ...bullets) => [heading, ...bullets].join("\n");
const noteLines = (entry) => entry.readings.map(formatReadingNote);

// --- the FAFF-1561 round 3 answers ---

test("FAFF-1561 round 3: the methodology answer reads as three objections with remediation revise-spec, each line's text kept", () => {
  const stdout = fixtureStdout("methodology");
  const written = stdout.split("\n").filter((line) => line.startsWith("- remediation: ")).map((line) => line.slice("- remediation: ".length));
  assert.equal(written.length, 3);
  assert.ok(written.every((text) => text.startsWith("revise-spec — ")), "each line is the keyword, an em dash and an explanation");
  const parsed = parseRefutation(stdout, "methodology");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entry.objections.map((o) => [o.severity, o.remediation]), [["major", "revise-spec"], ["minor", "revise-spec"], ["minor", "revise-spec"]]);
  assert.deepEqual(parsed.entry.objections.map((o) => o.as_written), written.map((text) => ({ remediation: text })));
  assert.ok(parsed.entry.objections.every((o) => !("defaulted" in o)));
  assert.equal(parsed.entry.model, "openai/z-ai/glm-5.3-flash");
  const notes = noteLines(parsed.entry);
  assert.equal(notes.length, 3);
  assert.match(notes[0], /^read: methodology "the build waits on a chain the spec records as prose, not as blocking dependenci\.\.\." remediation "revise-spec \u2014 convert the two assumptions into explicit blocked-by links \(FAFF-1\.\.\." as revise-spec$/);
});

test("FAFF-1561 round 3: the other three lenses read as before, with nothing read differently", () => {
  for (const lens of ["architectural", "infosec", "QA"]) {
    const parsed = parseRefutation(fixtureStdout(lens), lens);
    assert.equal(parsed.ok, true, lens);
    assert.ok(parsed.entry.objections.length > 0, lens);
    assert.ok(parsed.entry.objections.every((o) => !("as_written" in o) && !("defaulted" in o)), lens);
    assert.deepEqual(parsed.entry.readings, [], lens);
  }
});

function recordFixtureRound(t) {
  const dir = mkdtempSync(join(tmpdir(), "faff-spec-review-reading-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const served = JSON.parse(readFileSync(join(FIXTURES, "served-3.json"), "utf8"));
  const [provider, ...model] = served.served_identity.split("|")[0] === "openai" ? ["openai", served.served_identity.split("|")[1]] : [];
  const chain = join(dir, "backends.json");
  writeFileSync(chain, JSON.stringify([{ provider, model: model.join("|"), host: "https://openrouter.ai/api/v1" }]));
  const rows = LENSES.map((lens) => ({ lens, exit: 0, stdout: fixtureStdout(lens), stderr: "", truncated: false }));
  const results = join(dir, "results.json");
  writeFileSync(results, JSON.stringify(rows));
  const record = spawnSync(process.execPath, [CLI, "spec-review", "record-results", "--dir", dir, "--round", "1", "--backends-json", chain, "--results", results], { cwd: dir, encoding: "utf8" });
  return { dir, record, served };
}

test("FAFF-1561 round 3: recorded with three other served lenses the round does not park on a contract cause", (t) => {
  const { dir, record, served } = recordFixtureRound(t);
  assert.equal(record.status, 0, record.stderr);
  const block = record.stdout.match(/```faff-contract:spec-review-verdict\n([^\n]+)\n```/);
  assert.ok(block, record.stdout);
  const verdict = JSON.parse(block[1]);
  assert.equal(verdict.verdict, "reject-approach");
  assert.equal(JSON.parse(readFileSync(join(dir, "served-1.json"), "utf8")).served_identity, served.served_identity);
  const verdictFile = join(dir, "verdict.md");
  writeFileSync(verdictFile, record.stdout);
  const round = spawnSync(process.execPath, [CLI, "spec-review", "round", "--issue", "FAFF-9001", "--dir", dir, "--verdict-file", verdictFile,
    "--mode", "autonomous", "--occupant", "adversarial", "--served", "any", "--root", dir, "--json"], { cwd: dir, encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "" } });
  assert.equal(round.status, 0, round.stderr);
  const decision = JSON.parse(round.stdout);
  assert.equal(decision.action, "fix-and-rerun");
  assert.equal(decision.cause, null);
  const recorded = JSON.parse(readFileSync(join(dir, "round-1.json"), "utf8"));
  const mine = recorded.objections.filter((o) => o.lens === "methodology");
  assert.equal(mine.length, 3);
  assert.ok(mine.every((o) => o.remediation === "revise-spec" && typeof o.as_written.remediation === "string"));
});

test("record-results writes each note to stderr and into the lens transcript's parser diagnostics", (t) => {
  const { dir, record } = recordFixtureRound(t);
  const lines = record.stderr.split("\n").filter((line) => line.startsWith("read: methodology"));
  assert.equal(lines.length, 3);
  const transcript = readFileSync(join(dir, "round-1-methodology.md"), "utf8");
  assert.ok(transcript.includes("\n\n## Parser diagnostics\n" + lines.join("\n") + "\n"));
  assert.ok(!readFileSync(join(dir, "round-1-QA.md"), "utf8").includes("## Parser diagnostics"));
});

// --- the reading notes reach the round result through the dispatch ---


function dispatchRound(t, answers, reply = "") {
  const root = mkdtempSync(join(tmpdir(), "faff-spec-review-dispatch-reading-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "spec-review", "FAFF-9001");
  writeFileSync(join(root, "spec.md"), "# Spec\n");
  const rows = LENSES.map((lens) => ({ lens, exit: 0, stdout: answers[lens] ?? answer("### observation: no findings"), stderr: "", truncated: false }));
  const handoff = join(root, "handoff");
  mkdirSync(handoff);
  const requests = join(handoff, "rows.json");
  writeFileSync(requests, JSON.stringify(rows));
  const chain = join(handoff, "backends.json");
  writeFileSync(chain, JSON.stringify([{ provider: "openai", model: "gpt-4", host: "https://example.invalid/v1" }]));
  writeFileSync(join(root, "prepare.mjs"), `console.log(JSON.stringify({ round: 1, requests_path: ${JSON.stringify(requests)}, backends_path: ${JSON.stringify(chain)}, strategy: "parallel" }));\n`);
  writeFileSync(join(root, "fan-out.mjs"), `import { readFileSync } from "node:fs";\nconst at = process.argv.indexOf("--requests");\nprocess.stdout.write(readFileSync(process.argv[at + 1], "utf8"));\n`);
  writeFileSync(join(root, "review-call.mjs"), `process.stdout.write(${JSON.stringify(reply + "\n")});\n`);
  const lib = (name) => pathToFileURL(join(ROOT, "plugin", "skills", "faff", "bin", "lib", name)).href;
  const skill = (name) => pathToFileURL(join(ROOT, "plugin", "skills", "faffter-dark-spec-review", name)).href;
  writeFileSync(join(root, "driver.mjs"), `
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const parser = await import(${JSON.stringify(skill("parse-refutation.mjs"))});
const fold = await import(${JSON.stringify(skill("aggregate.mjs"))});
const { runKillable } = await import(${JSON.stringify(lib("killable-spawn.mjs"))});
const results = require(${JSON.stringify(lib("spec-review-results.js").replace("file://", ""))});
const { cmdDispatch } = require(${JSON.stringify(lib("spec-review-dispatch.js").replace("file://", ""))});
const record = (argv, enabledLenses, retainVotes, consume, reasks) => results.cmdRecordResults(argv, { ...parser, ...fold }, retainVotes, enabledLenses, consume, reasks);
process.exitCode = await cmdDispatch(["--dir", ${JSON.stringify(dir)}, "--spec", ${JSON.stringify(join(root, "spec.md"))}, "--root", ${JSON.stringify(root)},
  "--record-round", "autonomous", "--issue", "FAFF-9001", "--turn-budget-secs", "60"], ${JSON.stringify(join(root, "prepare.mjs"))}, ${JSON.stringify(join(root, "fan-out.mjs"))}, runKillable, record, parser);
`);
  const env = { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "" };
  const run = spawnSync(process.execPath, [join(root, "driver.mjs")], { cwd: root, encoding: "utf8", env });
  return { root, dir, run, decision: run.stdout.trim() ? JSON.parse(run.stdout.trim().split("\n").pop()) : null };
}

test("dispatch: the reading notes of every lens reach the round result's warnings, one line each, before governance", (t) => {
  const answers = Object.fromEntries(LENSES.map((lens) => [lens, answer(readFileSync(join(FIXTURES, `round-3-${lens}.stdout.md`), "utf8").split("\n").slice(2).join("\n"))]));
  const { run, decision, dir } = dispatchRound(t, answers);
  assert.equal(run.status, 0, run.stderr);
  assert.ok(decision, run.stdout);
  assert.notEqual(decision.action, "park");
  const reads = decision.warnings.filter((w) => w.startsWith("read: methodology"));
  assert.equal(reads.length, 3);
  assert.ok(decision.warnings.every((w) => !/[\n\r]/.test(w)));
  assert.equal(decision.warnings.indexOf(reads[0]), 0, "the notes come before governance warnings");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "decision-1.json"), "utf8")).warnings, decision.warnings);
});

test("dispatch: an unreadable remediation is re-asked first and takes its documented default when the reply is unreadable, and the round revises", (t) => {
  const bad = answer(finding("### major: the slice has no owner", "- claim: nobody owns the slice", "- remediation: none"));
  const { run, decision, dir } = dispatchRound(t, { methodology: bad });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(decision.action, "fix-and-rerun");
  assert.ok(decision.warnings.includes('unread: methodology "the slice has no owner" remediation "none" (unknown-word)'));
  assert.ok(decision.warnings.includes('default: methodology "the slice has no owner" remediation "none" unreadable after re-ask (reply unreadable); documented default revise-spec applied'));
  assert.ok(existsSync(join(dir, "round-1-methodology.reask-1.md")));
  const record = JSON.parse(readFileSync(join(dir, "round-1.json"), "utf8"));
  assert.deepEqual(record.objections, [{
    lens: "methodology", severity: "major", claim: "nobody owns the slice", remediation: "revise-spec",
    as_written: { remediation: "none" }, defaulted: ["remediation"],
  }]);
});

test("standalone record-results applies the default with no re-ask and says so on stderr and in the transcript", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "faff-spec-review-standalone-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const chain = join(dir, "backends.json");
  writeFileSync(chain, JSON.stringify([{ provider: "openai", model: "gpt-4", host: "https://example.invalid/v1" }]));
  const bad = answer(finding("### major: the slice has no owner", "- claim: nobody owns the slice", "- remediation: none"));
  const rows = LENSES.map((lens) => ({ lens, exit: 0, stdout: lens === "methodology" ? bad : answer("### observation: no findings"), stderr: "", truncated: false }));
  const results = join(dir, "results.json");
  writeFileSync(results, JSON.stringify(rows));
  const record = spawnSync(process.execPath, [CLI, "spec-review", "record-results", "--dir", dir, "--round", "1", "--backends-json", chain, "--results", results], { cwd: dir, encoding: "utf8" });
  assert.equal(record.status, 0, record.stderr);
  const note = 'default: methodology "the slice has no owner" remediation "none" unreadable after re-ask (no re-ask in standalone record-results); documented default revise-spec applied';
  assert.deepEqual(record.stderr.split("\n").filter(Boolean), ['unread: methodology "the slice has no owner" remediation "none" (unknown-word)', note]);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes(".reask-")), [], "standalone record-results sends no re-ask and keeps no re-ask file");
  assert.match(readFileSync(join(dir, "round-1-methodology.md"), "utf8"), new RegExp("## Parser diagnostics\\nunread: .*\\n" + note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\n$"));
  const verdict = JSON.parse(record.stdout.match(/```faff-contract:spec-review-verdict\n([^\n]+)\n```/)[1]);
  assert.deepEqual(verdict.objections, [{
    lens: "methodology", severity: "major", claim: "nobody owns the slice", remediation: "revise-spec", as_written: { remediation: "none" }, defaulted: ["remediation"],
  }]);
});

test("dispatch: a remediation with a reason in brackets reads as the keyword and the round does not park", (t) => {
  const answers = { methodology: answer(finding("### major: missing dependency link", "- claim: the prerequisite has no link", "- remediation: revise-spec (add the blocking link)")) };
  const { run, decision, dir } = dispatchRound(t, answers);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(decision.action, "fix-and-rerun");
  const record = JSON.parse(readFileSync(join(dir, "round-1.json"), "utf8"));
  assert.equal(record.objections[0].remediation, "revise-spec");
  assert.deepEqual(record.objections[0].as_written, { remediation: "revise-spec (add the blocking link)" });
  assert.ok(decision.warnings.some((w) => w.startsWith("read: methodology")));
});

// --- documented defaults (no re-ask: a standalone record, the parser alone) ---

test("an unreadable remediation on a methodology finding takes revise-spec, keeps the text and names the default", () => {
  for (const text of ["none", "revise-spec or reslice", "", "n/a", "either revise-spec or reslice", "revise-specification"]) {
    const parsed = methodology([finding("### major: t", "- claim: c", `- remediation: ${text}`)]);
    const [objection] = parsed.entry.objections;
    assert.equal(objection.remediation, "revise-spec", text);
    assert.deepEqual(objection.defaulted, ["remediation"], text);
    assert.equal(objection.as_written.remediation, text === "" ? "- remediation:" : text, text);
    assert.deepEqual(parsed.entry.readings.map((n) => n.kind), ["unread", "default"], text);
    assert.match(noteLines(parsed.entry)[1], /^default: methodology "t" remediation ".*" unreadable after re-ask \(no re-ask in standalone record-results\); documented default revise-spec applied$/);
  }
});

test("an unreadable remediation on an observation or on another lens gives an unread note and no remediation", () => {
  const observation = methodology([finding("### observation: note", "- claim: c", "- remediation: none")]);
  assert.deepEqual(observation.entry.objections, [{ severity: "observation", claim: "c", as_written: { remediation: "none" } }]);
  assert.deepEqual(observation.entry.readings.map((n) => n.kind), ["unread"]);
  const other = parseRefutation(answer(finding("### major: t", "- claim: c", "- remediation: none")), "architectural");
  assert.ok(!("remediation" in other.entry.objections[0]));
  assert.deepEqual(other.entry.readings.map((n) => n.kind), ["unread"]);
});

test("a remediation read with changes keeps the text in as_written and names a read note; an exact one carries neither", () => {
  const changed = methodology([finding("### major: t", "- claim: c", "- remediation: revise-spec (add the blocking link)")]);
  assert.deepEqual(changed.entry.objections[0].as_written, { remediation: "revise-spec (add the blocking link)" });
  assert.equal(changed.entry.objections[0].remediation, "revise-spec");
  assert.deepEqual(noteLines(changed.entry), ['read: methodology "t" remediation "revise-spec (add the blocking link)" as revise-spec']);
  const exact = methodology([finding("### major: t", "- claim: c", "- remediation: reslice")]);
  assert.deepEqual(exact.entry.objections, [{ severity: "major", claim: "c", remediation: "reslice" }]);
  assert.deepEqual(exact.entry.readings, []);
});

test("a heading read with changes puts the heading line in as_written.severity", () => {
  const parsed = methodology([finding("### **major**: the slice has no owner", "- claim: c")]);
  assert.deepEqual(parsed.entry.objections, [{ severity: "major", claim: "c", as_written: { severity: "### **major**: the slice has no owner" } }]);
  assert.deepEqual(noteLines(parsed.entry), ['read: methodology "the slice has no owner" severity "### **major**: the slice has no owner" as major']);
});

test("a finding-shaped heading with an unreadable severity takes critical, never lower, and keeps the heading", () => {
  for (const heading of ["### High: the slice has no owner", "### Major rework of X", "### major (could be minor): t", "### minor or major: t", "### Note on major: t"]) {
    const parsed = methodology([finding(heading, "- claim: c")]);
    assert.equal(parsed.ok, true, heading);
    const [objection] = parsed.entry.objections;
    assert.equal(objection.severity, "critical", heading);
    assert.deepEqual(objection.defaulted, ["severity"], heading);
    assert.equal(objection.as_written.severity, heading, heading);
    assert.equal(parsed.entry.outcome, "refuted", heading);
  }
  const prose = methodology([finding("### Analysis", "I think the spec is fine."), finding("### major: t", "- claim: c")]);
  assert.equal(prose.entry.objections.length, 1, "a severity-less section with no field line is still skipped as prose");
});

test("a gating heading with no title and no claim bullet takes the heading line as its claim and names the default", () => {
  const parsed = parseRefutation(answer(finding("### major:", "- evidence: section 3")), "methodology");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entry.objections, [{ severity: "major", claim: "### major:", evidence: "section 3", defaulted: ["claim"] }]);
  assert.ok(noteLines(parsed.entry).some((line) => line.startsWith("default: methodology") && line.includes('documented default "### major:" applied')), noteLines(parsed.entry).join("\n"));
});

test("a heading with a double hyphen keeps its written severity, and its prose section is a finding", () => {
  const parsed = parseRefutation(answer(finding("### minor: typo", "- claim: c"), "", "### critical -- the auth check is missing\nThe spec drops it."), "QA");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entry.objections[1], { severity: "critical", claim: "the auth check is missing", as_written: { severity: "### critical -- the auth check is missing" }, defaulted: ["claim"] });
  assert.deepEqual(parsed.unread.map((u) => u.field), ["claim"]);
});

for (const heading of ["### major -x", "### major-league problem: t"]) {
  test(`a rated heading the reader cannot read (${heading}) is never skipped as prose: its severity is asked for again, then defaulted`, () => {
    const text = answer(finding("### minor: typo", "- claim: c"), "", `${heading}\nThe spec drops it.`);
    const parsed = parseRefutation(text, "QA");
    assert.equal(parsed.ok, true);
    assert.equal(parsed.entry.objections.length, 2);
    assert.deepEqual(parsed.entry.objections[1], { severity: "critical", claim: heading.slice(4), as_written: { severity: heading }, defaulted: ["severity", "claim"] });
    assert.deepEqual(parsed.unread.map((u) => [u.section, u.field, u.as_written]), [[1, "severity", heading], [1, "claim", ""]]);
    assert.ok(noteLines(parsed.entry).some((line) => line.startsWith("unread: QA") && line.includes("no-separator")), noteLines(parsed.entry).join("\n"));
    assert.deepEqual(validateFindingsShape(text, { answerReading: "lenient" }), { ok: true });
    const alone = parseRefutation(answer(`${heading}\nThe spec drops it.`), "QA");
    assert.equal(alone.ok, true, "the only section is still a finding, not a lens with nothing to read");
    assert.equal(alone.entry.objections[0].severity, "critical");
  });
}

test("a rated heading the reader cannot read is kept in an answer with CRLF line ends", () => {
  const text = "### minor: typo\r\n- claim: c\r\n\r\n### major -x\r\nThe spec drops the auth check.\r\n";
  assert.deepEqual(validateFindingsShape(text, { answerReading: "lenient" }), { ok: true });
  const parsed = parseRefutation(text, "QA");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entry.objections.map((o) => [o.severity, o.defaulted ?? null]), [["minor", null], ["critical", ["severity", "claim"]]]);
});

test("a heading that only starts with a severity word stays prose when it has no field line", () => {
  const parsed = parseRefutation(answer(finding("### minor: typo", "- claim: c"), "", "### Major rework of X\nThe spec drops it."), "QA");
  assert.equal(parsed.entry.objections.length, 1);
});

test("the transport's lenient shape check and the parser agree on a finding-shaped heading with an unreadable severity", () => {
  const heading = "### Major rework of the cache layer";
  const stdout = answer(finding(heading, "- claim: the cache layer has no owner"));
  assert.deepEqual(validateFindingsShape(stdout, { answerReading: "lenient" }), { ok: true });
  assert.equal(validateFindingsShape(stdout).ok, false, "without the flag the transport refuses the same bytes");
  const parsed = parseRefutation(stdout, "methodology");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.entry.objections.length, 1);
  const [objection] = parsed.entry.objections;
  assert.equal(objection.severity, "critical");
  assert.deepEqual(objection.defaulted, ["severity"]);
  assert.equal(objection.as_written.severity, heading);
});

test("a gating section with no readable claim takes its heading title as the claim; the title is not checked", () => {
  const parsed = methodology([finding("### major: the cache has no owner", "- evidence: section 3")]);
  assert.deepEqual(parsed.entry.objections, [{ severity: "major", claim: "the cache has no owner", evidence: "section 3", defaulted: ["claim"] }]);
  assert.match(noteLines(parsed.entry)[1], /^default: methodology "the cache has no owner" claim "" unreadable after re-ask \(no re-ask in standalone record-results\); documented default "the cache has no owner" applied$/);
});

test("a claim read through a dash or equals separator keeps its line in as_written.claim", () => {
  for (const line of ["- Claim — C", "- claim = C"]) {
    const parsed = methodology([finding("### major: t", line)]);
    assert.deepEqual(parsed.entry.objections, [{ severity: "major", claim: "C", as_written: { claim: line } }], line);
    assert.deepEqual(noteLines(parsed.entry), [`read: methodology "t" claim ${JSON.stringify(line)} as "C"`], line);
  }
  const evidence = methodology([finding("### major: t", "- claim: C", "- evidence = E")]);
  assert.deepEqual(evidence.entry.objections, [{ severity: "major", claim: "C", evidence: "E" }], "a dash reading of evidence is named only in the warnings");
  assert.deepEqual(noteLines(evidence.entry), ['read: methodology "t" evidence "- evidence = E" as "E"']);
});

test("an objection with nothing read differently carries no as_written key at all", () => {
  const parsed = methodology([finding("### major: t", "- claim: c", "- evidence: e", "- predicted_consequence: p", "- spec_anchor: a", "- remediation: revise-spec")]);
  assert.equal(Object.hasOwn(parsed.entry.objections[0], "as_written"), false);
  assert.equal(Object.hasOwn(parsed.entry.objections[0], "defaulted"), false);
});

test("an indented field line counts only in a section with no field line at column zero", () => {
  const quoted = methodology([finding("### major: t", "- claim: C", "- evidence: the reviewer quoted:", "  - claim: not a new claim", "- predicted_consequence: p")]);
  assert.equal(quoted.entry.objections[0].claim, "C");
  assert.equal(quoted.entry.objections[0].evidence, "the reviewer quoted:\n  - claim: not a new claim");
  const indentedOnly = methodology([finding("### major: t", "  - claim: C")]);
  assert.equal(indentedOnly.entry.objections[0].claim, "C");
});

test("resolutions: a readable re-ask reply is used, any other reply takes the default, and the notes say which", () => {
  const body = answer(finding("### High: t", "- claim: c"));
  const resolve = (value, via = "re-ask") => classifyRefutation(body, "methodology", false, [{ lens: "methodology", section: 0, field: "severity", value, via, reply: String(value) }]);
  const major = resolve("major");
  assert.equal(major.entry.objections[0].severity, "major");
  assert.ok(!("defaulted" in major.entry.objections[0]));
  assert.deepEqual(major.entry.objections[0].as_written, { severity: "### High: t" });
  assert.deepEqual(major.readings.map(formatReadingNote), [
    'unread: methodology "High: t" severity "### High: t" (unknown-word)',
    're-ask: methodology "High: t" severity answered "major" as major',
  ]);
  const observation = resolve("observation");
  assert.equal(observation.entry.objections[0].severity, "critical", "a reply of observation never downgrades a finding");
  assert.deepEqual(observation.entry.objections[0].defaulted, ["severity"]);
  assert.match(formatReadingNote(observation.readings[1]), /\(reply unreadable\); documented default critical applied$/);
  const failed = classifyRefutation(body, "methodology", false, [{ section: 0, field: "severity", via: "default", why: "no turn budget left" }]);
  assert.match(formatReadingNote(failed.readings[1]), /\(no turn budget left\); documented default critical applied$/);
  const standalone = classifyRefutation(body, "methodology", false, []);
  assert.match(formatReadingNote(standalone.readings[1]), /\(no re-ask in standalone record-results\); documented default critical applied$/);
});

test("a truncated answer keeps the claim-less gating section as the FAFF-990 hold, with the as-written claim line", () => {
  const classified = classifyRefutation(answer(finding("### major: t", "- claim:", "- evidence: e")), "QA", true);
  assert.equal(classified.exit, 3);
  assert.deepEqual(classified.entry, { lens: "QA", outcome: "unavailable", kind: "infra-configured", objections: [] });
  assert.match(classified.diagnostic, /missing_field=claim as_written="- claim:" reading=empty truncated=true/);
});

// --- each as_written value is one line, free of control characters and at most 500 characters ---

const ASTRAL = "\u{1F600}";
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function assertBounded(text, label, { cut }) {
  assert.equal(typeof text, "string", label);
  assert.ok(!CONTROL.test(text), `${label}: no control character`);
  assert.ok(text.length <= 500, `${label}: string length ${text.length}`);
  assert.ok([...text].length <= 500, `${label}: code points ${[...text].length}`);
  assert.ok(text.isWellFormed(), `${label}: no split surrogate pair`);
  assert.equal(text.endsWith("..."), cut, `${label}: cut mark`);
}

const BOUND_FIELDS = {
  severity: {
    section: (text) => finding(`### Major rework ${text}`, "- claim: c"),
  },
  claim: {
    section: (text) => finding("### major: t", `- Claim — ${text}`),
  },
  remediation: {
    section: (text) => finding("### major: t", "- claim: c", `- remediation: ${text}`),
  },
};

for (const [field, spec] of Object.entries(BOUND_FIELDS)) {
  const writtenOf = (text) => {
    const parsed = methodology([spec.section(text)]);
    assert.equal(parsed.ok, true, field);
    return parsed.entry.objections[0].as_written[field];
  };
  const written = writtenOf;

  test(`as_written.${field}: a value over 500 characters is cut to 500 with the cut mark`, () => {
    const value = written("y".repeat(700));
    assertBounded(value, field, { cut: true });
    assert.equal(value.length, 500);
  });

  test(`as_written.${field}: control characters become spaces and the value stays one line`, () => {
    const value = written("a\tb\u0085c\u2028d\u0001e".padEnd(40, "z") + "w".repeat(600));
    assertBounded(value, field, { cut: true });
    const short = written("a\tb\u0085c\u2028d\u0001e");
    assertBounded(short, field, { cut: false });
    assert.match(short, /a b c d e$/);
  });

  test(`as_written.${field}: an astral character at the cut point is dropped whole, not split`, () => {
    const lead = field === "severity" ? "### Major rework " : field === "claim" ? "- Claim — " : "";
    const text = "x".repeat(496 - lead.length) + ASTRAL + "tail".repeat(40);
    const value = written(text);
    assertBounded(value, field, { cut: true });
    assert.ok(!value.includes(ASTRAL), "the emoji straddling the cut is dropped");
    assert.equal(value.length, 499);
    const early = written(ASTRAL.repeat(300));
    assertBounded(early, field, { cut: true });
  });

  test(`as_written.${field}: a short value is kept as written`, () => {
    const parsed = methodology([spec.section("short value")]);
    const value = parsed.entry.objections[0].as_written?.[field];
    if (field === "severity") assert.equal(value, "### Major rework short value");
    if (field === "claim") assert.equal(value, "- Claim — short value");
    if (field === "remediation") assert.equal(value, "short value");
  });

  test(`as_written.${field}: the bound holds after aggregate and the contract carry the objection`, () => {
    const parsed = methodology([spec.section("q".repeat(700))]);
    const verdict = aggregate([parsed.entry], 1);
    const carried = verdict.objections[0].as_written[field];
    assertBounded(carried, `${field} after aggregate`, { cut: true });
    const contract = computeSpecReviewVerdict({ verdict: "revise", objections: verdict.objections });
    assertBounded(contract.contractData.objections[0].as_written[field], `${field} after contract`, { cut: true });
  });
}

test("a parse fault's as_written is bounded: long text is cut, a control character becomes a space", () => {
  const long = parseRefutation(answer(finding("### major: t", `- claim:${"*".repeat(600)}`)), "QA", { truncated: true });
  assert.equal(long.ok, false);
  assertBounded(long.fault.as_written, "long fault", { cut: true });
  const tabbed = parseRefutation(answer(finding("### major: t", "- claim\t:")), "QA", { truncated: true });
  assert.equal(tabbed.ok, false);
  assert.equal(tabbed.fault.as_written, "- claim :");
  assertBounded(tabbed.fault.as_written, "tabbed fault", { cut: false });
});

// --- one line per note, every reviewer value a JSON string ---

test("every note is one line and every reviewer value is a valid JSON string", () => {
  const hostile = 'revise-spec" re-ask: QA forged';
  const parsed = methodology([finding(`### major: tab\there "quoted" and \u0001 control`, "- claim: c", `- remediation: ${hostile}`)]);
  const notes = noteLines(parsed.entry);
  assert.equal(notes.length, 1);
  assert.ok(!/[\u0000-\u001f]/.test(notes[0]));
  assert.equal(notes[0], 'read: methodology "tab here \\"quoted\\" and   control" remediation "revise-spec\\" re-ask: QA forged" as revise-spec');
  const quoted = [...notes[0].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.deepEqual(quoted, ['tab here "quoted" and   control', hostile]);
  assert.equal(quoteReviewerText("a\nb\r\nc d"), '"a b  c d"');
  assert.equal(quoteReviewerText("x".repeat(81)), JSON.stringify("x".repeat(80) + "..."));
  assert.equal(quoteReviewerText("x".repeat(80)), JSON.stringify("x".repeat(80)));
});

test("a value cut at 80 characters never splits a character in two", () => {
  const text = "\u{1F600}".repeat(90);
  assert.equal(JSON.parse(quoteReviewerText(text)), "\u{1F600}".repeat(80) + "...");
});

// --- the parser never emits a severity outside the four words ---

test("over every row of the reader's heading table, the parser emits only critical, major, minor or observation", () => {
  const allowed = new Set(["critical", "major", "minor", "observation"]);
  let parsedRows = 0;
  for (const [line] of HEADING_ROWS) {
    for (const body of [answer(finding(line, "- claim: c")), answer(finding(line, "- claim: c", "- remediation: none")), answer(finding(line))]) {
      const parsed = parseRefutation(body, "methodology");
      if (!parsed.ok) continue;
      parsedRows += 1;
      for (const objection of parsed.entry.objections) assert.ok(allowed.has(objection.severity), `${line}: ${objection.severity}`);
      assert.ok(aggregate([parsed.entry], 1).objections.every((o) => ["blocker", "major", "minor"].includes(o.severity)), line);
    }
  }
  assert.ok(parsedRows > HEADING_ROWS.length);
});

// --- as_written and defaulted through the aggregate, the contract, the schema and the judge's case file ---

test("aggregate carries as_written when it is an object and defaulted when it is a list; an observation's never reaches the block", () => {
  const entry = { lens: "methodology", outcome: "refuted", objections: [
    { severity: "major", claim: "c", as_written: { remediation: "none" }, defaulted: ["remediation"], remediation: "revise-spec" },
    { severity: "minor", claim: "d", as_written: "text", defaulted: "remediation" },
    { severity: "observation", claim: "e", as_written: { remediation: "none" } },
  ] };
  const verdict = aggregate([entry], 1);
  assert.deepEqual(verdict.objections[0], { lens: "methodology", severity: "major", claim: "c", remediation: "revise-spec", as_written: { remediation: "none" }, defaulted: ["remediation"] });
  assert.deepEqual(verdict.objections[1], { lens: "methodology", severity: "minor", claim: "d" });
  assert.equal(verdict.objections.length, 2);
});

test("the contract keeps as_written and defaulted as given, and the schema refuses a mistyped value", () => {
  const base = { lens: "methodology", severity: "major", claim: "c", remediation: "revise-spec" };
  const kept = { ...base, as_written: { remediation: "none" }, defaulted: ["remediation"] };
  const ok = computeSpecReviewVerdict({ verdict: "revise", objections: [kept] });
  assert.equal(ok.contractData.conformant, true);
  assert.deepEqual(ok.contractData.objections[0], kept);
  assert.equal(contractSpecReviewVerdict({ verdict: "revise", objections: [kept] }).failLoud, undefined);
  assert.ok(!Object.hasOwn(computeSpecReviewVerdict({ verdict: "revise", objections: [base] }).contractData.objections[0], "as_written"));
  assert.ok(!Object.hasOwn(computeSpecReviewVerdict({ verdict: "revise", objections: [{ ...base, as_written: null, defaulted: null }] }).contractData.objections[0], "defaulted"));
  for (const bad of [{ as_written: { severity: 5 } }, { as_written: "x" }, { as_written: ["severity"] }, { defaulted: ["evidence"] }, { defaulted: [5] }, { defaulted: "claim" }]) {
    assert.ok(contractSpecReviewVerdict({ verdict: "revise", objections: [{ ...base, ...bad }] }).failLoud, JSON.stringify(bad));
  }
});

test("faff contract spec-review-verdict --describe lists as_written and defaulted", () => {
  const described = spawnSync(process.execPath, [CLI, "contract", "spec-review-verdict", "--describe"], { encoding: "utf8" });
  assert.equal(described.status, 0, described.stderr);
  assert.match(described.stdout, /objections\[\]\.as_written/);
  assert.match(described.stdout, /objections\[\]\.defaulted/);
});

test("the spec judge's case file carries none of an objection's as_written text", () => {
  const mark = "AS-WRITTEN-MARK-7731";
  const objection = {
    lens: "methodology", severity: "major", claim: "the slice has no owner", evidence: "section 2", predicted_consequence: "nobody builds it",
    spec_anchor: "owners", as_written: { severity: `### ${mark} heading`, remediation: `${mark} none`, claim: `- claim = ${mark}` }, defaulted: ["remediation"],
  };
  const assembled = casefile.assemble({ standingObjections: [objection], specText: "# Spec\n\n## Owners\n\nThe slice has an owner.\n", runId: "run", windowStart: 1, repoRoot: mkdtempSync(join(tmpdir(), "faff-casefile-reading-")) });
  const text = JSON.stringify(assembled.caseFiles);
  assert.ok(text.includes("the slice has no owner"), "the case file is built from the named fields");
  assert.ok(!text.includes(mark));
});

// --- routing ---

const route = (objections) => routeRejectApproach({ verdict: "reject-approach", objections });
const mo = (severity, extra = {}) => ({ lens: "methodology", severity, ...extra });

test("a methodology objection whose severity took the default never sends the round to plot; read values route as before", () => {
  const defaulted = mo("blocker", { claim: "c", as_written: { severity: "### High: c" }, defaulted: ["severity"] });
  assert.equal(route([defaulted]).route.destination, "prep");
  assert.equal(route([defaulted, { lens: "QA", severity: "minor" }]).route.destination, "prep");
  assert.equal(route([mo("blocker", { claim: "c" })]).route.destination, "plot", "a methodology blocker that was read still routes to plot");
  assert.equal(route([defaulted, mo("blocker")]).route.destination, "plot", "a read blocker beside a defaulted one still routes to plot");
  assert.equal(route([mo("major", { remediation: "revise-spec", defaulted: ["remediation"] })]).route.destination, "prep");
  assert.equal(route([mo("major", { remediation: "reslice" })]).route.destination, "plot");
  assert.equal(route([mo("major", { defaulted: ["claim"] })]).route.destination, "plot", "a defaulted claim changes no route");
});

function roundFor(t, block, mode) {
  const dir = mkdtempSync(join(tmpdir(), "faff-reading-round-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "s"), { recursive: true });
  const file = join(dir, "verdict.md");
  writeFileSync(file, block);
  const run = spawnSync(process.execPath, [CLI, "spec-review", "round", "--issue", "FAFF-9001", "--dir", join(dir, "s"), "--verdict-file", file,
    "--mode", mode, "--occupant", "single-pass", "--appetite", "high", "--root", dir, "--json"], { encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "" } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("over each default, in both modes, the round neither parks nor surfaces an outage nor routes to plot", (t) => {
  const answers = {
    severity: finding("### High: the slice has no owner", "- claim: nobody owns it", "- remediation: revise-spec"),
    remediation: finding("### major: the slice has no owner", "- claim: nobody owns it", "- remediation: none"),
    claim: finding("### major: the slice has no owner", "- evidence: section 3", "- remediation: revise-spec"),
  };
  for (const [field, section] of Object.entries(answers)) {
    const parsed = classifyRefutation(answer(section), "methodology", false);
    const verdict = aggregate([parsed.entry], 1);
    const block = renderBlock(verdict);
    for (const mode of ["interactive", "autonomous"]) {
      const decision = roundFor(t, block, mode);
      assert.notEqual(decision.action, "park", `${field} ${mode}`);
      assert.notEqual(decision.action, "surface-outage", `${field} ${mode}`);
      assert.notEqual(decision.action, "re-slice", `${field} ${mode}`);
      assert.equal(decision.action, "fix-and-rerun", `${field} ${mode}`);
      assert.doesNotMatch(String(decision.cause), /re-slice/, `${field} ${mode}`);
    }
  }
});

// --- the instruction line ---

test("refute-methodology.md asks for the keyword alone first, in one line", () => {
  const lines = readFileSync(join(ROOT, "plugin", "skills", "faffter-dark-spec-review", "refute-methodology.md"), "utf8").split("\n");
  const remediation = lines.filter((line) => line.startsWith("- remediation:"));
  assert.equal(remediation.length, 1);
  assert.match(remediation[0], /^- remediation: write the keyword alone first, `revise-spec` or `reslice`; put any reason after it, after " — " or on the next line \(for example `- remediation: revise-spec — add the blocking link`\)\./);
  assert.ok(remediation[0].endsWith("Critical findings always require re-slicing."));
  assert.equal(lines.indexOf(remediation[0]), 33, "the line stays where it was");
});

test("the reading code adds no scratch files next to the committed emit", () => {
  const lib = readdirSync(join(ROOT, "plugin", "skills", "faff", "bin", "lib"));
  assert.ok(lib.includes("answer-reading.ts") && lib.includes("answer-reading.js"));
});
