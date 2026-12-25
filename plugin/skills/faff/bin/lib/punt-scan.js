// ===========================================================================
// === region:factory — punt-scan — FAFF-1078: the blocking-vs-deferred Punt reporter. ===
// PURE: parses a spec file's `**Punt:**` lines into a PuntScanResult so routing and the
// producer self-rating can tell a BLOCKING open Punt (an unresolved decision the increment
// depends on) from a NON-BLOCKING one (a decision the spec has explicitly pushed out of
// scope). It reads no tracker, no network, and no system clock; same input bytes always
// yield the same output, mirroring the tier / park-verdict deterministic-tool shape.
//
// A Punt is eligible to be treated non-blocking only when BOTH facts hold: it carries a
// bare `(non-blocking)` suffix AND its topic names an item listed under the spec's OUT OF
// SCOPE section. The bare tag alone never suffices — that closes the wave-through loophole.
// The crossref key rule reuses the house `headingSlug` transform rather than a second
// normaliser, so a topic and an OUT OF SCOPE item name compare on one dialect.
//
// Fail-safe direction: an untagged or un-crossreferenced Punt is treated as BLOCKING, never
// silently waved through. A degenerate all-punctuation topic slugs to "" and matches nothing.
// ===========================================================================

"use strict";

const fs = require("fs");
const { headingSlug, headingText } = require("./heading-slug");
const { parseArgs, usageError } = require("./argv");

// The ONE place the list-marker rule is written: a bullet (`-`, `*`, `+`) or an ordered marker
// (one to nine digits, then `.` or `)`), followed by whitespace. These are the CommonMark
// list-item markers; the required whitespace keeps the bold token's own leading `**` from
// ever being read as a marker.
const LIST_ITEM_PREFIX = "(?:[-*+]|\\d{1,9}[.)])\\s+";
// A Punt start: optional indentation, at most one list-item prefix, then the bold token. The
// leading `\s*` sits outside the capture group, so indentation never reaches the remainder.
// The remainder may be empty: a tag alone on its line is a Punt whose topic is on the next line.
const PUNT_LINE_RE = new RegExp("^\\s*(?:" + LIST_ITEM_PREFIX + ")?\\*\\*Punt:\\*\\*\\s*(.*)$");
// A line that opens a list item: optional indentation, then the one list-item prefix above.
const LIST_ITEM_OPENER_RE = new RegExp("^\\s*" + LIST_ITEM_PREFIX);
const NON_BLOCKING_RE = /\(non-blocking\)/;
const DECIDES_RE = /\(decides:\s*([^)]+)\)/;

// The canonical three-bullet OUT OF SCOPE form's body bullets (`- **Why excluded** — …`,
// `- **Extension point** — …`) are SUB-LABELS, never item names; emitting them produced the
// spurious keys that under-gated a Punt whose topic contained them.
const RESERVED_SUBLABEL_SLUGS = new Set(["why-excluded", "extension-point", "what-s-excluded", "whats-excluded"]);

// PURE: markdown spec text -> the set of OUT OF SCOPE item-name slugs. Empty when the section
// is absent or every bullet is a reserved sub-label.
function extractOutOfScopeItemKeys(specText) {
  const lines = String(specText).split(/\r?\n/);
  const keys = new Set();

  let sectionLevel = null;
  for (const line of lines) {
    const headingMatch = line.match(/^(#+)\s/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      if (sectionLevel === null) {
        if (headingSlug(headingText(line)).includes("out-of-scope")) sectionLevel = level;
        continue;
      }
      // Inside the section: a heading of the same-or-higher level closes it.
      if (level <= sectionLevel) break;
      continue;
    }
    if (sectionLevel === null) continue;

    const itemMatch = line.match(/^\s*-\s+\*\*(.+?)\*\*/);
    if (!itemMatch) continue;
    const name = itemMatch[1].replace(/[\s.:—-]+$/, "");
    const slug = headingSlug(name);
    if (!slug || RESERVED_SUBLABEL_SLUGS.has(slug)) continue;
    keys.add(slug);
  }
  return keys;
}

// PURE: true iff `oosKey` appears as a contiguous hyphen-delimited token run within
// `topicSlug` (equality is the degenerate case). One-directional: the OUT OF SCOPE item name
// must be found within the Punt topic, not the reverse.
function slugTokenRunContains(topicSlug, oosKey) {
  if (!oosKey) return false;
  return ("-" + topicSlug + "-").includes("-" + oosKey + "-");
}

// PURE: one physical line -> the remainder after the bold `**Punt:**` token (list prefix and
// indentation already consumed), or null when the line does not open a Punt. Stateless: it
// looks at one line only. The list prefix is presentation and the Punt is content, so a
// listed Punt and its de-prefixed twin yield the same remainder.
//
// The remainder is "" for a tag alone on its line; null only when the line opens no Punt.
function matchPuntStart(line) {
  const m = String(line).match(PUNT_LINE_RE);
  return m ? m[1] : null;
}

// PURE: true iff the line opens a list item. Built from LIST_ITEM_PREFIX, the one list-item
// rule in this module; the terminator set below calls it and never restates the rule.
function opensListItem(line) {
  return LIST_ITEM_OPENER_RE.test(String(line));
}

// A Chosen, Decision (the contract's alias for Chosen) or Assumes marker at line start. A
// listed one is already a list-item opener; this row names the unlisted marker explicitly.
const DECISION_MARKER_RE = /^\s*\*\*(?:Chosen|Decision|Assumes):\*\*/;
const HEADING_RE = /^\s*#+(?:\s|$)/;
// Any line leading with a non-empty bold token: a label (`**Rationale:**`), never a wrapped topic.
const BOLD_LED_RE = /^\s*\*\*\S/;
const FENCE_RE = /^\s*(?:`{3,}|~{3,})/;
const BLOCK_QUOTE_RE = /^\s*>/;
const TABLE_ROW_RE = /^\s*\|/;
// A run of three or more of one break character (spaces allowed) at line start. Deliberately not
// anchored at the end: a line that opens with a break run is in doubt, and a line in doubt ends the
// continuation, so a trailing remark never lets the line lend its tag.
const THEMATIC_BREAK_RE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})/;

// PURE: true iff the physical line ends a Punt's logical line and is never absorbed into it
// (FAFF-1340). The set is the safety boundary: an over-greedy continuation could absorb a
// `(non-blocking)` from an unrelated line and wave a blocking Punt through. Every row only
// ever ends a continuation earlier, which makes a Punt look more blocking, never less; when a
// line is in doubt, it ends the continuation.
function endsLogicalLine(line) {
  return /^\s*$/.test(line)                // blank line (a whitespace-only line included)
    || HEADING_RE.test(line)               // heading
    || matchPuntStart(line) !== null       // next Punt, listed or not
    || DECISION_MARKER_RE.test(line)       // Chosen / Decision / Assumes marker
    || BOLD_LED_RE.test(line)              // bold-led label
    || FENCE_RE.test(line)                 // code fence
    || opensListItem(line)                 // any list-item opener, which includes a listed marker
    || BLOCK_QUOTE_RE.test(line)           // block quote
    || TABLE_ROW_RE.test(line)             // table row
    || THEMATIC_BREAK_RE.test(line);       // thematic break
}

// PURE: markdown spec text -> PuntScanResult. One PuntMarker per Punt-start line (a
// `**Punt:**` line, optionally behind a list marker), in document order. A marker is read over
// its logical line: the text after the tag plus every directly following line up to the first
// terminator, each trimmed and joined with one space, so where a producer broke the line does
// not change the reading. The terminator is handed back to the loop, never consumed.
function puntScan(specText) {
  const oosKeys = extractOutOfScopeItemKeys(specText);
  const punts = [];
  const lines = String(specText).split(/\r?\n/);

  for (let i = 0; i < lines.length;) {
    const first = matchPuntStart(lines[i]);
    if (first === null) { i += 1; continue; }

    const parts = [first.trim()];
    let j = i + 1;
    while (j < lines.length && !endsLogicalLine(lines[j])) {
      parts.push(lines[j].trim());
      j += 1;
    }
    i = j;
    const rest = parts.filter((p) => p !== "").join(" ");

    const nonBlocking = NON_BLOCKING_RE.test(rest);
    const decidesMatch = rest.match(DECIDES_RE);
    const decides = decidesMatch ? decidesMatch[1].trim() : null;

    // Only the two recognised suffix parens are stripped; any other parenthetical stays.
    const topic = rest
      .replace(/\(non-blocking\)/g, "")
      .replace(/\(decides:[^)]*\)/g, "")
      .trim()
      .replace(/^[\s—-]+/, "")
      .replace(/[\s—-]+$/, "");

    const topicSlug = headingSlug(topic);
    let crossref = false;
    for (const k of oosKeys) {
      if (slugTokenRunContains(topicSlug, k)) { crossref = true; break; }
    }
    const eligible = nonBlocking && crossref;
    punts.push({ topic, decides, non_blocking: nonBlocking, out_of_scope_crossref: crossref, eligible });
  }

  const eligibleCount = punts.filter((p) => p.eligible).length;
  return { punts, eligible_count: eligibleCount, blocking_open_count: punts.length - eligibleCount };
}

const PUNT_SCAN_SPEC = { flags: {}, positionals: { min: 0, max: 1, name: "spec-file" } };
const PUNT_SCAN_USAGE = "usage: faff punt-scan <spec-file>";

function cmdPuntScan(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log([
      PUNT_SCAN_USAGE,
      "Start each open question with **Punt:** on its own line or list item.",
      "A current decision blocks. For a genuinely deferred question, repeat the bold exclusion name",
      "and add the exact tag (non-blocking). The first question below blocks. The second can wait.",
      "",
      "## OUT OF SCOPE",
      "- **CSV export** belongs to a later change.",
      "",
      "## Open Questions",
      "- **Punt:** Which roles can read this report?",
      "- **Punt:** Which delimiter should CSV export use? (non-blocking)",
    ].join("\n"));
    return 0;
  }
  const { positionals, errors } = parseArgs(args, PUNT_SCAN_SPEC);
  if (errors.length) return usageError(errors, PUNT_SCAN_USAGE);
  const specFile = positionals[0];
  if (!specFile) return usageError([{ code: "too-few-positionals", detail: "spec-file is required" }], PUNT_SCAN_USAGE);

  let specText;
  try {
    specText = fs.readFileSync(specFile, "utf8");
  } catch (e) {
    process.stderr.write(`faff punt-scan: cannot read ${specFile} (${e.message})\n`);
    return 2;
  }

  console.log(JSON.stringify(puntScan(specText)));
  return 0;
}

module.exports = {
  cmdPuntScan,
  extractOutOfScopeItemKeys,
  matchPuntStart,
  puntScan,
  slugTokenRunContains,
};
