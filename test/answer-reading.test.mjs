// FAFF-1559 — the answer reader (`plugin/skills/faff/bin/lib/answer-reading.ts`, committed emit
// `answer-reading.js`): table-driven coverage of every row of the spec's heading, field line and
// remediation tables, the guesses that must stay unreadable, the vocabulary wiring and strict mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { FIELD_ROWS, GUESSES, HEADING_ROWS, NOT_FIELD_LINES, NOT_HEADINGS, REMEDIATION_ROWS } from "./helpers/answer-reading-tables.mjs";

const requireLib = createRequire(import.meta.url);
const reading = requireLib("../plugin/skills/faff/bin/lib/answer-reading.js");
const vocab = requireLib("../plugin/skills/faff/bin/lib/review-vocab.js");
const { FINDING_KEYS, REMEDIATION, REVIEW_SEVERITY, boundReviewerText, hasRatedHeadingForm, quoteReviewerText, readFieldLine, readKeyword, readSeverityHeading } = reading;

test("an .mjs file loads the emit with createRequire and gets the nine exports", () => {
  assert.deepEqual(Object.keys(reading).sort(), ["FINDING_KEYS", "REMEDIATION", "REVIEW_SEVERITY", "boundReviewerText", "hasRatedHeadingForm", "quoteReviewerText", "readFieldLine", "readKeyword", "readSeverityHeading"]);
});

test("the vocabularies take their word lists from review-vocab; the only alias is blocker to critical", () => {
  assert.deepEqual(REVIEW_SEVERITY.words, vocab.REVIEW_SEVERITIES);
  assert.deepEqual(REMEDIATION.words, vocab.SPEC_REVIEW_REMEDIATIONS);
  assert.deepEqual(REVIEW_SEVERITY.aliases, { blocker: "critical" });
  assert.deepEqual(REMEDIATION.aliases, {});
  assert.deepEqual(FINDING_KEYS.words, ["claim", "evidence", "predicted_consequence", "spec_anchor", "remediation"]);
});

for (const [line, value, status, reason, title, seen] of HEADING_ROWS) {
  test(`severity heading ${JSON.stringify(line)} (${seen})`, () => {
    const read = readSeverityHeading(line, { anyLevel: false });
    assert.equal(read.severity.status, status);
    assert.equal(read.severity.value, value);
    assert.equal(read.severity.reason, reason);
    assert.equal(read.title, title);
    assert.equal(read.severity.as_written, line.trim());
  });
}

test("a line that is not a three-hash heading is not a heading, and any-level reading accepts one to six hashes", () => {
  for (const line of NOT_HEADINGS) assert.equal(readSeverityHeading(line, { anyLevel: false }), null, JSON.stringify(line));
  assert.equal(readSeverityHeading("## major: t", { anyLevel: true }).severity.value, "major");
  assert.equal(readSeverityHeading("###### major: t", { anyLevel: true }).severity.value, "major");
  assert.equal(readSeverityHeading("####### major: t", { anyLevel: true }), null);
});

for (const [line, key, value, separator, seen] of FIELD_ROWS) {
  test(`field line ${JSON.stringify(line)} (${seen})`, () => {
    const read = readFieldLine(line, FINDING_KEYS);
    assert.ok(read, "is a field line");
    assert.equal(read.key, key);
    assert.equal(read.value, value);
    assert.equal(read.separator, separator);
    assert.equal(read.as_written, line.trim());
  });
}

test("lines that name no key, or have no separator, are not field lines", () => {
  for (const line of NOT_FIELD_LINES) assert.equal(readFieldLine(line, FINDING_KEYS), null, JSON.stringify(line));
});

for (const [text, value, status, reason, rest, seen] of REMEDIATION_ROWS) {
  test(`remediation ${JSON.stringify(text)} (${seen})`, () => {
    const read = readKeyword(text, REMEDIATION, { requireSeparator: false, checkRest: true });
    assert.equal(read.status, status);
    assert.equal(read.value, value);
    assert.equal(read.reason, reason);
    assert.equal(read.rest, rest);
    assert.equal(read.as_written, text.trim());
  });
}

test("guessing: a word near a vocabulary word is never read as it", () => {
  for (const [text, field] of GUESSES) {
    const read = field === "severity"
      ? readSeverityHeading(`### ${text}: t`).severity
      : readKeyword(text, REMEDIATION, { requireSeparator: false, checkRest: true });
    assert.equal(read.status, "unreadable", text);
    assert.equal(read.value, null, text);
  }
  assert.equal(readKeyword("High", REVIEW_SEVERITY, {}).value, null);
  assert.equal(readKeyword("blocker", REVIEW_SEVERITY, {}).value, "critical", "the one alias");
});

test("an alias read is a change, and the exact word is exact", () => {
  assert.equal(readKeyword("critical", REVIEW_SEVERITY, {}).status, "exact");
  assert.equal(readKeyword("blocker", REVIEW_SEVERITY, {}).status, "changed");
});

test("a severity heading never reads lower than written: no unreadable reading carries a value", () => {
  for (const [line] of HEADING_ROWS) {
    const read = readSeverityHeading(line);
    if (read.severity.status === "unreadable") assert.equal(read.severity.value, null, line);
    else assert.ok(["critical", "major", "minor", "observation"].includes(read.severity.value), line);
  }
});

test("label and prefix are options of the reader, not of every reading", () => {
  assert.equal(readKeyword("Severity: major", REVIEW_SEVERITY, { label: "Severity" }).value, "major");
  assert.equal(readKeyword("Severity: major", REVIEW_SEVERITY, {}).value, null);
  assert.equal(readKeyword("1. major", REVIEW_SEVERITY, { prefix: true }).value, "major");
  assert.equal(readKeyword("1. major", REVIEW_SEVERITY, {}).value, null);
});

test("comma offers apply only when asked: a remediation explanation may name the other keyword after a comma", () => {
  assert.equal(readKeyword("minor, major: t", REVIEW_SEVERITY, { checkRest: true, commaOffers: true }).reason, "several-words");
  assert.equal(readKeyword("revise-spec, reslice is overkill", REMEDIATION, { checkRest: true, commaOffers: false }).value, "revise-spec");
});

// --- strict mode: exactly today's transport regular expressions, over the existing transport test cases ---

const OLD_HEADING = /^###\s*\[?(critical|major|minor|observation)\]?\s*[:—-]\s*(.*)$/i;
const OLD_HEADING_ANY_LEVEL = /^#{1,6}\s*\[?(critical|major|minor|observation)\]?\s*[:—-]\s*(.*)$/i;
const OLD_BULLET = /^-\s*(?:\*{1,2}|_{1,2})?(claim|evidence|predicted_consequence|spec_anchor)(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?\s*(.*)$/i;

function transportCaseLines() {
  const source = readFileSync(fileURLToPath(new URL("./adversarial-call.test.mjs", import.meta.url)), "utf8");
  const lines = new Set();
  for (const match of source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const text = match[2].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\u2014/g, "—");
    for (const line of text.split("\n")) {
      if (line.includes("#") || /^\s*[-*+_]/.test(line)) {
        lines.add(line);
        lines.add("  " + line);
        lines.add("\t" + line);
      }
    }
  }
  return [...lines];
}

test("strict mode decides every line of the existing transport test cases exactly as the old regular expressions did", () => {
  const lines = transportCaseLines();
  assert.ok(lines.length > 400, `the corpus is real (${lines.length} lines)`);
  let headings = 0;
  let bullets = 0;
  for (const line of lines) {
    for (const [anyLevel, pattern] of [[false, OLD_HEADING], [true, OLD_HEADING_ANY_LEVEL]]) {
      const old = pattern.exec(line);
      const read = readSeverityHeading(line, { anyLevel, strict: true });
      const got = read !== null && read.severity.value !== null;
      assert.equal(got, old !== null, JSON.stringify([line, anyLevel]));
      if (old !== null) {
        headings += 1;
        assert.equal(read.severity.value, old[1].toLowerCase(), line);
        assert.equal(read.title, old[2].trim(), line);
      }
    }
    const oldBullet = OLD_BULLET.exec(line);
    const field = readFieldLine(line, FINDING_KEYS, { strict: true });
    assert.equal(field !== null, oldBullet !== null, JSON.stringify(line));
    if (oldBullet !== null) {
      bullets += 1;
      assert.equal(field.key, oldBullet[1].toLowerCase(), line);
      assert.equal(field.value, oldBullet[2], line);
    }
  }
  assert.ok(headings > 50 && bullets > 10, `both readers decided real cases (${headings} headings, ${bullets} bullets)`);
});

test("strict mode reads no prefix, label, alias, dash separator or indentation, and remediation is not a key", () => {
  for (const line of ["### 1. major: t", "### Severity: major: t", "### blocker: t", "### **major**: t", "### major t", "### major. t"]) {
    assert.equal(readSeverityHeading(line, { strict: true }).severity.value, null, line);
  }
  for (const line of ["  - claim: x", "* claim: x", "- claim = x", "- Claim — x", "- remediation: revise-spec", "- spec anchor: x"]) {
    assert.equal(readFieldLine(line, FINDING_KEYS, { strict: true }), null, line);
  }
  assert.equal(readSeverityHeading("### [Major]: t", { strict: true }).severity.value, "major");
  assert.equal(readFieldLine("- **Claim:** x", FINDING_KEYS, { strict: true }).key, "claim");
});

test("quoteReviewerText flattens control characters, cuts at the limit and returns one JSON string", () => {
  assert.equal(quoteReviewerText('a "b"\nc\td'), '"a \\"b\\" c d"');
  assert.equal(quoteReviewerText("x".repeat(81)), JSON.stringify(`${"x".repeat(80)}...`));
  assert.equal(quoteReviewerText("x".repeat(81), 200), JSON.stringify("x".repeat(81)));
  assert.equal(quoteReviewerText(null), '""');
});

test("boundReviewerText keeps a short value, flattens control characters and cuts at 500 with the cut mark", () => {
  assert.equal(boundReviewerText("revise-spec"), "revise-spec");
  assert.equal(boundReviewerText(null), "");
  assert.equal(boundReviewerText("a\tb\nc\u0085d\u2028e\u2029f\u007fg"), "a b c d e f g");
  assert.equal(boundReviewerText("x".repeat(500)), "x".repeat(500));
  assert.equal(boundReviewerText("x".repeat(501)), `${"x".repeat(497)}...`);
  assert.equal(boundReviewerText('a "b"'), 'a "b"', "quotes are left alone, the text is not JSON encoded");
});

test("boundReviewerText counts code points and string length and never splits a surrogate pair", () => {
  const astral = "\u{1F600}";
  const straddle = boundReviewerText(`${"x".repeat(496)}${astral}tail`);
  assert.equal(straddle, `${"x".repeat(496)}...`);
  const wide = boundReviewerText(astral.repeat(300));
  assert.ok(wide.length <= 500 && [...wide].length <= 500 && wide.isWellFormed());
  assert.equal(wide, `${astral.repeat(248)}...`);
  assert.equal(boundReviewerText(astral.repeat(250)), astral.repeat(250), "250 code points of length 2 is exactly 500 and is kept");
});

test("every row of the reader tables cites a stored answer, a named pattern, or says anticipated", () => {
  const ANTICIPATED = "anticipated form, not observed";
  const NAMED = ["FAFF-1222 near-miss formats", "FAFF-1056 reasoning headings", "FAFF-1223 empty anchor", "the transport's clean token"];
  const sighting = /^FAFF-\d+ round \d+ \S+ answer$/;
  const counts = { anticipated: 0, sighting: 0, named: 0 };
  for (const rows of [HEADING_ROWS, FIELD_ROWS, REMEDIATION_ROWS]) {
    for (const row of rows) {
      const cite = row[row.length - 1];
      if (cite === ANTICIPATED) counts.anticipated += 1;
      else if (sighting.test(cite)) counts.sighting += 1;
      else if (NAMED.includes(cite)) counts.named += 1;
      else assert.fail(`row ${JSON.stringify(row[0])} cites ${JSON.stringify(cite)}`);
    }
  }
  const total = HEADING_ROWS.length + FIELD_ROWS.length + REMEDIATION_ROWS.length;
  assert.equal(counts.anticipated + counts.sighting + counts.named, total, `counted ${JSON.stringify(counts)} over ${total} rows`);
  assert.ok(counts.anticipated > 0 && counts.sighting > 0 && counts.named > 0, JSON.stringify(counts));
});

// Forms the expressions this reader replaced took as a rated heading. None is in the spec's heading
// table; all are anticipated forms, not observed ones.
const OLD_FORM_READ = [
  ["### critical -- the auth check is missing", "critical", "the auth check is missing"],
  ["### critical --- x", "critical", "x"],
  ["### major-- x", "major", "x"],
  ["###major: x", "major", "x"],
  ["##Critical: x", "critical", "x"],
];
const OLD_FORM_UNREAD = ["### major -x", "### major-league problem: t", "### critical -the check"];

test("a run of hyphens before whitespace separates the severity from the title, and whitespace after the hashes is optional", () => {
  for (const [line, value, title] of OLD_FORM_READ) {
    const read = readSeverityHeading(line, { anyLevel: true });
    assert.deepEqual([read.severity.status, read.severity.value, read.severity.as_written, read.title], ["changed", value, line, title], line);
  }
  assert.equal(readSeverityHeading("###major: x", { anyLevel: false }).severity.value, "major");
  assert.equal(readSeverityHeading("####major: x", { anyLevel: false }), null);
});

test("a hyphen with no whitespace after it is still no separator, and the heading is marked as having the rated form", () => {
  for (const line of OLD_FORM_UNREAD) {
    const read = readSeverityHeading(line, { anyLevel: false });
    assert.deepEqual([read.severity.status, read.severity.value, read.severity.reason], ["unreadable", null, "no-separator"], line);
    assert.equal(hasRatedHeadingForm(line), true, line);
    assert.equal(hasRatedHeadingForm(`${line}\r`), true, `${line} with a carriage return`);
    assert.equal(hasRatedHeadingForm(line.replace("###", "##"), { anyLevel: true }), true, line);
    assert.equal(hasRatedHeadingForm(line.replace("###", "##")), false, line);
  }
  for (const line of ["### Major rework of X", "### major t", "### Analysis", "### Note on major: t", "### High: t"]) assert.equal(hasRatedHeadingForm(line, { anyLevel: true }), false, line);
});

test("every heading the strict reading rates is read as the same severity in lenient mode, or is unreadable and has the rated form", () => {
  const separators = [":", " :", "\u2014", " \u2014 ", "-", " - ", " -", "--", " -- ", " --- ", "-x"];
  for (const hashes of ["#", "##", "###", "######"]) for (const gap of ["", " ", "  "]) for (const open of ["", "["]) {
    for (const word of ["critical", "Major", "MINOR", "observation"]) for (const separator of separators) {
      const line = `${hashes}${gap}${open}${word}${open === "" ? "" : "]"}${separator}the title`;
      const strict = readSeverityHeading(line, { anyLevel: true, strict: true });
      if (strict === null || strict.severity.value === null) continue;
      const lenient = readSeverityHeading(line, { anyLevel: true });
      assert.notEqual(lenient, null, line);
      if (lenient.severity.value === null) assert.equal(hasRatedHeadingForm(line, { anyLevel: true }), true, line);
      else assert.equal(lenient.severity.value, strict.severity.value, line);
    }
  }
});
