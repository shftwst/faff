#!/usr/bin/env node
// FAFF-938 — deterministic parser for the spec-review refuter objection triple.
//
// Each spec-review lens's refuter runs as an independent `review-call.mjs` pass and returns
// markdown prose: a `### [severity]` block per objection, carrying `- claim:` / `- evidence:` /
// `- predicted_consequence:` / `- spec_anchor:` bullets (FAFF-935/FAFF-943). Nothing previously
// converted that prose into the `objections[]` JSON `aggregate.mjs` rolls up — the occupant's own
// prose told an LLM to hand-build the JSON, and a lens that omitted or malformed a triple field on
// a GATING objection was silently dropped at three downstream points. This module closes that seam:
// a deterministic parser that extracts the triple and fails loud (non-zero exit,
// never a silent drop) when a gating objection is missing a required field.
//
// Input model — the TRANSPORT's post-normalisation exit-0 stdout, never the raw `refute-*.md`
// prompt output: by the time `review-call.mjs` exits 0, it has already (a) normalised every clean
// refutation to the single canonical token `### observation: no findings` (`normaliseCleanRefutation`
// -> `CANONICAL_NO_FINDINGS`), and (b) downgraded any mechanically-disproved gating section to a
// non-gating `[auto-refuted]` observation (`refuteFindings`). Both the grammar below and this
// module's test fixtures are pinned to those post-normalisation wire bytes.
//
// Reading: every fixed value (severity in a heading, bullet keys, the remediation keyword) goes through
// `answer-reading.js` in faff's library, loaded with createRequire. This module owns the section and
// value-extent grammar and holds no regular expression for a heading or a field line. A value that is
// read differently from how it was written, or that cannot be read, is named in `readings` and keeps the
// reviewer's text in the objection's `as_written`. An unreadable value takes a documented default.
//
// Pure functions carry no I/O and are unit-tested directly; the CLI is a thin stdin->stdout wrapper,
// the same shape as the sibling `aggregate.mjs`.

import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const requireLib = createRequire(import.meta.url);
const { FINDING_KEYS, REMEDIATION, boundReviewerText, hasRatedHeadingForm, quoteReviewerText, readFieldLine, readKeyword, readSeverityHeading } = requireLib("../faff/bin/lib/answer-reading.js");

// The transport's canonical clean-refutation token (review-call.mjs's CANONICAL_NO_FINDINGS,
// duplicated here rather than imported — self-contained by design). A clean refutation crosses the
// exit-0 wire as exactly this single non-gating observation section; there is no
// "No <lens> objection." form on the wire, only pre-normalisation.
export const CANONICAL_NO_FINDINGS = "### observation: no findings";

// Section boundary: a `### ` heading (excludes `####`+ — an h4+ inside a finding body is not a new
// finding boundary). Mirrors review-call.mjs's HEADING_LINE_RE.
const HEADING_LINE_RE = /^###\s(?!#)/;
const GATING_SEVERITIES = new Set(["critical", "major", "minor"]);
// A heading line of any level — stops a bullet-value continuation from swallowing past a section
// boundary. Bodies are already sliced to one section, so this is a defensive guard only.
const ANY_HEADING_RE = /^#{2,}\s(?!#)/;

// The documented defaults for a value that cannot be read: severity never lower than written, the
// remediation that sends the spec back for a revision, and (for the claim) the heading title.
const DEFAULT_SEVERITY = "critical";
const DEFAULT_REMEDIATION = "revise-spec";
const DEFAULT_WHY = "no re-ask in standalone record-results";
const REASK_LINES = 20;

// PURE: split content on `### ` heading lines into an ordered list of sections. Each section spans
// from its heading to (exclusive) the next `### ` heading or EOF.
function splitSections(content) {
  const lines = String(content == null ? "" : content).split("\n");
  const idxs = [];
  for (let i = 0; i < lines.length; i++) if (HEADING_LINE_RE.test(lines[i])) idxs.push(i);
  const sections = [];
  for (let i = 0; i < idxs.length; i++) {
    const start = idxs[i];
    const end = i + 1 < idxs.length ? idxs[i + 1] : lines.length;
    const heading = lines[start];
    const body = lines.slice(start + 1, end).join("\n");
    const reading = readSeverityHeading(heading, { anyLevel: false });
    sections.push({
      index: i,
      heading: heading.trim(),
      severityReading: reading.severity,
      severity: reading.severity.value,
      title: reading.title,
      // The heading has the rated form (`### major -x`) but its severity cannot be read.
      rated: reading.severity.value === null && hasRatedHeadingForm(heading),
      body,
    });
  }
  return sections;
}

// PURE: extract the triple/anchor bullets from a section body. FAFF-1240 value extent: a
// `spec_anchor` value is its bullet line only (it is a single slug by the prompt grammar). A
// `claim`, `evidence` or `predicted_consequence` value is its bullet line plus following non-blank
// lines (a naturally wrapped value stays whole), ending at the first blank line after content;
// blank lines before any content are skipped, so a bare "- claim:" followed by a blank line and then
// the text still yields that text. A closed field ignores lines until the next recognised bullet or
// any heading line, so a refuter's closing prose is not stored in the last field. A non-bullet,
// non-heading line before any bullet has been seen is discarded (narrative lead-in, not a field).
// A repeated key: last one wins. An indented field line (one to three spaces) counts only in a
// section with no field line at column zero, so a quoted `  - claim:` inside an evidence value
// cannot start a new field. `reads` keeps the field line behind each key, for its separator.
function parseBullets(body) {
  const lines = String(body == null ? "" : body).split("\n");
  const read = lines.map((line) => readFieldLine(line, FINDING_KEYS));
  const hasColumnZero = lines.some((line, i) => read[i] !== null && !line.startsWith(" "));
  const fields = {};
  const reads = {};
  let key = null;
  let buf = [];
  let closed = false;
  const flush = () => {
    if (key) fields[key] = buf.join("\n").trim();
    key = null;
    buf = [];
    closed = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const field = read[i] !== null && (!line.startsWith(" ") || !hasColumnZero) ? read[i] : null;
    if (field) {
      flush();
      key = field.key;
      reads[key] = field;
      buf = [field.value];
      closed = key === "spec_anchor" || key === "remediation";
      continue;
    }
    if (ANY_HEADING_RE.test(line)) {
      flush();
      continue;
    }
    if (key === null || closed) continue;
    if (/^\s*$/.test(line)) {
      if (buf.join("").trim() !== "") closed = true;
      continue;
    }
    buf.push(line);
  }
  flush();
  return { fields, reads };
}

// PURE: the harness-authored header line is `## Adversarial findings — <provider>/<model> (chain[<i>],
// host: <source>)`, unconditionally prepended by the transport (ensureHeader). Read `provider/model`
// verbatim from it — scanning the PREAMBLE only (before the first `### ` finding heading), mirroring
// review-call.mjs's own preamble-scoped header search (findHeaderLineIdx) so a finding body that
// happens to quote a header-shaped line is never mistaken for the document's own provenance line.
const HEADER_RE = /^##\s*Adversarial findings\s*(?:—|-{1,2})\s*(\S+)/i;
function headerLine(content) {
  for (const line of String(content ?? "").split("\n")) {
    if (HEADING_LINE_RE.test(line)) break;
    if (HEADER_RE.test(line)) return line;
  }
  return undefined;
}

function headerModel(content) {
  return headerLine(content)?.match(HEADER_RE)?.[1];
}

export function servingAttribution(content) {
  const header = headerLine(content);
  const matched = header?.match(/^## Adversarial findings — (.+) \(chain\[(\d+)\], host: config\)\r?$/);
  if (!matched) return null;
  const index = Number(matched[2]);
  return Number.isSafeInteger(index) ? { model: matched[1], index } : null;
}

export { quoteReviewerText };

// PURE: one reading note as the one-line warning the round result carries. Severity and remediation
// values are faff's own vocabulary words; any other value is reviewer text and is quoted.
export function formatReadingNote(note) {
  const shown = note.field === "severity" || note.field === "remediation" ? String(note.value) : quoteReviewerText(note.value);
  const head = `${note.kind}: ${note.lens} ${quoteReviewerText(note.title)} ${note.field}`;
  if (note.kind === "read") return `${head} ${quoteReviewerText(note.as_written)} as ${shown}`;
  if (note.kind === "unread") return `${head} ${quoteReviewerText(note.as_written)} (${note.reason})`;
  if (note.kind === "re-ask") return `${head} answered ${quoteReviewerText(note.reply)} as ${shown}`;
  return `${head} ${quoteReviewerText(note.as_written)} unreadable after re-ask (${note.why}); documented default ${shown} applied`;
}

// PURE: parseRefutation(content, lens, options) -> { ok: true, entry: RefutationEntry }
//                                                 | { ok: false, fault: ParseFault }
//
// options: { truncated, resolutions }. `resolutions` are the answers to a re-ask of one unread value
// ({ lens, section, field, value, via: "re-ask" | "default", reply?, why? }, `section` the position among
// the `### ` sections, `why` the reason a `default` resolution gives). An unread value with no resolution
// takes its documented default, with the standalone reason.
//
// RefutationEntry: { lens, outcome: "refuted"|"clear", objections: [Objection], model?: string, readings: [ReadingNote] }
// Objection:       { severity, claim, evidence, predicted_consequence, spec_anchor?, remediation?, as_written?, defaulted? }  (gating)
//                   { severity, claim?, evidence?, predicted_consequence?, spec_anchor? }  (observation)
// ReadingNote:      { kind: "read"|"unread"|"re-ask"|"default", lens, title, field, as_written, value?, reason?, reply?, why? }
// UnreadValue:      { lens, section, title, field, as_written, heading, excerpt }  (a re-askable unread value)
// ParseFault:       { lens, severity, title, missing_field: "claim"|null, reason?, readings, as_written?, reading? }
//                   FAFF-1559: the only faults are a body with no finding section at all and, on a truncated
//                   answer, a gating section with no claim (the FAFF-990 hold).
export function parseRefutation(content, lens, options = {}) {
  const { truncated = false, resolutions = [] } = options;
  const text = String(content == null ? "" : content);
  const sections = splitSections(text).map((s) => ({ ...s, ...parseBullets(s.body) }));
  const model = headerModel(text);

  // FAFF-1056: a severity-less `### ` section with no field line is non-finding prose (a reasoning
  // model's leaked `### Analysis` heading, a narrative preamble) and is skipped. FAFF-1559: a section
  // whose severity cannot be read but which carries a field line is a finding; its severity is an
  // unread value (re-asked, then the documented default) rather than a fault of the lens. So is a
  // section whose heading has the rated form but cannot be read, with or without a field line: it is
  // never skipped as prose.
  const findings = sections.filter((s) => s.severity != null || s.rated || Object.keys(s.fields).length > 0);
  if (findings.length === 0) {
    return {
      ok: false,
      fault: { lens, severity: "unknown", title: "(none)", missing_field: null, reason: "no recognised finding section (### <severity>: ...)", readings: [] },
      unread: [],
    };
  }

  // Clean refutation: the transport's canonical single-observation token as the ONLY finding section.
  if (findings.length === 1 && findings[0].heading === CANONICAL_NO_FINDINGS) {
    const entry = { lens, outcome: "clear", objections: [] };
    if (model) entry.model = model;
    entry.readings = [];
    return { ok: true, entry, unread: [] };
  }

  const readings = [];
  const unread = [];
  const objections = [];
  for (const s of findings) {
    // The `### observation: no findings` sentinel is the clean marker and is NEVER pushed as an
    // objection — that is what makes a clean lens's objections == []. A mixed body carrying it
    // alongside real findings drops it here, matching the clean fast-path's exclusion above.
    if (s.heading === CANONICAL_NO_FINDINGS) continue;
    const note = (extra) => readings.push({ lens, title: s.title, ...extra });
    const settle = (field, written, accept, fallback) => {
      const claimText = typeof s.fields.claim === "string" ? s.fields.claim.trim() : "";
      unread.push({
        lens, section: s.index, title: s.title, field, as_written: written, heading: s.heading,
        excerpt: claimText !== "" ? claimText : s.body.split("\n").slice(0, REASK_LINES).join("\n").trim(),
      });
      const resolution = resolutions.find((r) => r && r.section === s.index && r.field === field && (r.lens === undefined || r.lens === lens));
      let why = DEFAULT_WHY;
      if (resolution && resolution.via === "re-ask") {
        const accepted = accept(resolution.value);
        if (accepted !== null) {
          note({ kind: "re-ask", field, as_written: written, reply: resolution.reply ?? "", value: accepted });
          return { value: accepted, defaulted: false };
        }
        why = "reply unreadable";
      } else if (resolution && typeof resolution.why === "string") {
        why = resolution.why;
      }
      note({ kind: "default", field, as_written: written, why, value: fallback });
      return { value: fallback, defaulted: true };
    };
    const asWritten = {};
    const defaulted = [];

    let severity = s.severity;
    if (severity != null) {
      if (s.severityReading.status === "changed") {
        asWritten.severity = s.heading;
        note({ kind: "read", field: "severity", as_written: s.heading, value: severity });
      }
    } else {
      asWritten.severity = s.heading;
      note({ kind: "unread", field: "severity", as_written: s.heading, reason: s.severityReading.reason });
      const settled = settle("severity", s.heading, (v) => (GATING_SEVERITIES.has(v) ? v : null), DEFAULT_SEVERITY);
      severity = settled.value;
      if (settled.defaulted) defaulted.push("severity");
    }
    const gating = GATING_SEVERITIES.has(severity);

    // FAFF-990: `claim` is the ONLY identifying field a gating objection must carry. `evidence` and
    // `predicted_consequence` are enrichment, carried when present and non-empty, never a fault.
    // FAFF-1559: a gating section with no readable claim is an unread value, not a fault, except on a
    // truncated answer, where a clipped objection stays the FAFF-990 hold.
    const claimLine = s.reads.claim;
    let claim = typeof s.fields.claim === "string" ? s.fields.claim.trim() : "";
    if (claim !== "" && claimLine.separator !== "colon") {
      asWritten.claim = claimLine.as_written;
      note({ kind: "read", field: "claim", as_written: claimLine.as_written, value: claim });
    } else if (claim === "" && gating) {
      const written = claimLine ? claimLine.as_written : "";
      if (truncated) {
        const fault = { lens, severity, title: s.title, missing_field: "claim", readings };
        if (claimLine) Object.assign(fault, { as_written: boundReviewerText(written), reading: "empty" });
        return { ok: false, fault, unread: [] };
      }
      if (claimLine) asWritten.claim = written;
      note({ kind: "unread", field: "claim", as_written: written, reason: "empty" });
      // A heading with no title (`### major:`) leaves nothing to default to, so the heading line as
      // written is the claim: a gating objection always carries one (FAFF-990).
      const fallback = s.title.trim() !== "" ? s.title : s.heading;
      const settled = settle("claim", written, (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), fallback);
      claim = settled.value;
      if (settled.defaulted && claim !== "") defaulted.push("claim");
    }

    const obj = { severity };
    if (claim !== "") obj.claim = claim;
    for (const field of ["evidence", "predicted_consequence"]) {
      if (typeof s.fields[field] === "string" && s.fields[field].trim() !== "") {
        obj[field] = s.fields[field].trim();
        if (s.reads[field].separator !== "colon") note({ kind: "read", field, as_written: s.reads[field].as_written, value: obj[field] });
      }
    }
    if (typeof s.fields.spec_anchor === "string" && s.fields.spec_anchor.trim() !== "") {
      obj.spec_anchor = s.fields.spec_anchor.trim();
      if (s.reads.spec_anchor.separator !== "colon") note({ kind: "read", field: "spec_anchor", as_written: s.reads.spec_anchor.as_written, value: obj.spec_anchor });
    }
    if (Object.hasOwn(s.fields, "remediation")) {
      const line = s.reads.remediation;
      const value = s.fields.remediation.trim();
      const viaOther = line.separator !== "colon";
      const written = viaOther || value === "" ? line.as_written : value;
      const read = readKeyword(value, REMEDIATION, { requireSeparator: false, label: null, checkRest: true });
      if (read.status !== "unreadable") {
        obj.remediation = read.value;
        if (read.status === "changed" || viaOther) {
          asWritten.remediation = written;
          note({ kind: "read", field: "remediation", as_written: written, value: read.value });
        }
      } else {
        asWritten.remediation = written;
        note({ kind: "unread", field: "remediation", as_written: written, reason: read.reason });
        if (gating && lens === "methodology") {
          const settled = settle("remediation", written, (v) => (REMEDIATION.words.includes(v) ? v : null), DEFAULT_REMEDIATION);
          obj.remediation = settled.value;
          if (settled.defaulted) defaulted.push("remediation");
        }
      }
    }
    if (Object.keys(asWritten).length > 0) {
      obj.as_written = Object.fromEntries(Object.entries(asWritten).map(([field, text]) => [field, boundReviewerText(text)]));
    }
    if (defaulted.length > 0) obj.defaulted = defaulted;
    objections.push(obj);
  }

  const outcome = objections.some((o) => GATING_SEVERITIES.has(o.severity)) ? "refuted" : "clear";
  const entry = { lens, outcome, objections };
  if (model) entry.model = model;
  entry.readings = readings;
  return { ok: true, entry, unread };
}

// PURE: the values of one served answer that the reader could not read and that a re-ask can settle, in
// section order: the severity of a finding-shaped section, the claim of a gating section with none, and
// the remediation of a gating methodology finding. Each carries the heading and the claim (or the first
// lines of the section) that the re-ask sends back to the reviewer. `truncated` is the transport's flag:
// a clipped answer that holds a claim-less gating section is the FAFF-990 hold and has no unread values.
export function unreadValues(content, lens, truncated = false) {
  const result = parseRefutation(content, lens, { truncated: !!truncated });
  return result.ok ? result.unread : [];
}

// ---- CLI ------------------------------------------------------------------------------------
// `parse-refutation.mjs --lens <lens> [--truncated]` reads one refuter's raw exit-0 stdout on stdin.
//   exit 0      -> the RefutationEntry JSON on stdout (objections may be degraded — claim-only).
//   exit 1      -> a RESIDUAL parse fault, a body with no finding section (FAFF-1559 reads every other unread
//                  value as a documented default), WITHOUT --truncated:
//                  `{lens, outcome:"unavailable", kind:"model-transient", objections:[]}` on stdout, a
//                  human diagnostic on stderr. FAFF-1056: a parser-stage residual fault is NEVER a
//                  config fault — `parseRefutation` only ever sees a body the transport served and the
//                  shape-gate passed, so the config demonstrably worked; the off-grammar content is a
//                  model-quality transient a re-run is likely to clear. `model-transient` is
//                  swing-capable -> the `unavailable` verdict + a resumable hold, never a park.
//   exit 3      -> the same residual fault, or a gating section with no usable `claim`, WITH --truncated
//                  (the served response carried a truncation signal): `{lens, outcome:"unavailable", kind:"infra-configured", objections:[]}` on
//                  stdout. `infra-configured` is swing-capable -> the `unavailable` verdict + a
//                  resumable `faff-awaiting-spec-review` hold (FAFF-900), never a park.
//   exit 2      -> usage (missing --lens, unreadable stdin) — a real fault, empty stdout; the occupant
//                  records `config-fault` for this (a genuine parser plumbing fault).
// FAFF-990/FAFF-1056: the kind decision is deterministic, so the parser NAMES the `kind` on stdout
// (chosen from --truncated) and the occupant records that stdout verbatim — the exit code and the
// stdout `kind` are one decision surfaced twice, both code-emitted and both fixture-testable. The
// occupant performs no exit-to-kind judgement of its own. `config-fault` is retained for its genuine
// sources (a review-call transport/config outage, an unconfigured chain, parser usage exit 2), never a
// parser residual fault.
function faultMessage(f, truncated) {
  const parts = [`lens=${f.lens}`, `severity=${f.severity}`, `title=${JSON.stringify(f.title)}`];
  if (f.missing_field) parts.push(`missing_field=${f.missing_field}`);
  if (f.reason) parts.push(`reason=${f.reason}`);
  if (typeof f.as_written === "string") parts.push(`as_written=${quoteReviewerText(f.as_written)}`);
  if (f.reading) parts.push(`reading=${f.reading}`);
  parts.push(`truncated=${!!truncated}`);
  return `parse-refutation: parse fault — ${parts.join(" ")}`;
}

// classifyRefutation(content, lens, truncated, resolutions) -> { entry, readings, diagnostic?, exit }.
// `readings` are the reading notes (entry's on success, the fault's on a fault); the entry itself
// stays the shape `aggregate.mjs` and the retry votes already carry.
export function classifyRefutation(content, lens, truncated, resolutions) {
  const result = parseRefutation(content, lens, { truncated: !!truncated, resolutions: resolutions ?? [] });
  if (result.ok) {
    const { readings, ...entry } = result.entry;
    return { entry, readings, exit: 0 };
  }
  const kind = truncated ? "infra-configured" : "model-transient";
  return {
    entry: { lens, outcome: "unavailable", kind, objections: [] },
    readings: result.fault.readings,
    diagnostic: faultMessage(result.fault, truncated),
    exit: truncated ? 3 : 1,
  };
}

function main(argv) {
  const args = argv.slice(2);
  const li = args.indexOf("--lens");
  const lens = li !== -1 ? args[li + 1] : undefined;
  const truncated = args.includes("--truncated");   // FAFF-990: a transport property, applied at the CLI seam
  if (!lens) {
    process.stderr.write("parse-refutation: --lens <lens> is required\n");
    return 2;
  }
  let content;
  try {
    content = readFileSync(0, "utf8");
  } catch (e) {
    process.stderr.write(`parse-refutation: cannot read stdin — ${e.message}\n`);
    return 2;
  }
  const result = classifyRefutation(content, lens, truncated);
  process.stdout.write(JSON.stringify(result.entry) + "\n");
  if (result.diagnostic) process.stderr.write(result.diagnostic + "\n");
  return result.exit;
}

// Run as CLI only when invoked directly (not when imported by the test). Canonicalise argv[1]
// through realpathSync before comparing so a symlinked install path (FAFF-813) still matches —
// mirrors aggregate.mjs's entrypoint_href exactly.
export function entrypoint_href(argv1) {
  if (!argv1) return null;
  try {
    return pathToFileURL(realpathSync(argv1)).href;
  } catch {
    return pathToFileURL(argv1).href;
  }
}

if (import.meta.url === entrypoint_href(process.argv[1])) {
  process.exitCode = main(process.argv);
}
