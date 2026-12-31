// FAFF-1559: the rows the answer reader and the spec review parser are tested over. The last entry of
// each row says where its form was seen: a real reviewer answer (ticket, round and lens), a pattern
// named in an earlier ticket, or "FAFF-1559 spec table" when the form comes from the spec's own tables
// and no sample of it was found. A citation names the form only. The sample's own text is not copied.

const ROUND_3 = "FAFF-1561 round 3 methodology answer";
const ROUND_1 = "FAFF-1544 round 1 case";
const TABLE = "FAFF-1559 spec table";
const HEADING_SEEN = "FAFF-1545 round 1 architectural answer";
const CLAIM_SEEN = "FAFF-1545 round 1 architectural answer";
const REVISE_SEEN = "FAFF-1546 round 1 methodology answer";
const RESLICE_SEEN = "FAFF-1561 round 1 methodology answer";
const ADVISORY_SEEN = "FAFF-1545 round 1 methodology answer";

// [line, severity value or null, status, reason, title]
export const HEADING_ROWS = [
  ["### major: t", "major", "exact", null, "t", HEADING_SEEN],
  ["### Major: t", "major", "changed", null, "t", TABLE],
  ["### MAJOR — t", "major", "changed", null, "t", TABLE],
  ["### [major]: t", "major", "changed", null, "t", TABLE],
  ["### **major**: t", "major", "changed", null, "t", TABLE],
  ["### **major:** t", "major", "changed", null, "t", TABLE],
  ["### `major`: t", "major", "changed", null, "t", TABLE],
  ["### major (sequencing): t", "major", "changed", null, "t", TABLE],
  ["### Severity: major — t", "major", "changed", null, "t", TABLE],
  ["### blocker: t", "critical", "changed", null, "t", TABLE],
  ["### major. t", "major", "changed", null, "t", TABLE],
  ["### Major rework of X", null, "unreadable", "no-separator", "Major rework of X", "FAFF-1222 near-miss formats"],
  ["### major t", null, "unreadable", "no-separator", "major t", "FAFF-1222 near-miss formats"],
  ["### 1. major: t", "major", "changed", null, "t", TABLE],
  ["### Finding 1 — major: t", "major", "changed", null, "t", TABLE],
  ["### Note on major: t", null, "unreadable", "no-word-at-start", "Note on major: t", "FAFF-1056 reasoning headings"],
  ["### High: t", null, "unreadable", "unknown-word", "High: t", TABLE],
  ["### major (could be minor): t", null, "unreadable", "several-words", "major (could be minor): t", TABLE],
  ["### observation (could be major): t", null, "unreadable", "several-words", "observation (could be major): t", TABLE],
  ["### minor, major: t", null, "unreadable", "several-words", "minor, major: t", TABLE],
  ["### minor or major: t", null, "unreadable", "several-words", "minor or major: t", TABLE],
  ["### minor / major: t", null, "unreadable", "several-words", "minor / major: t", TABLE],
  ["### major (also blocks the minor cleanup): t", "major", "changed", null, "t", TABLE],
  ["### major: minor typo in the table", "major", "exact", null, "minor typo in the table", TABLE],
  ["### observation: no findings", "observation", "exact", null, "no findings", "the transport's clean token"],
  ["### Analysis", null, "unreadable", "unknown-word", "Analysis", "FAFF-1056 reasoning headings"],
];

// Lines that are not a `### ` heading at all.
export const NOT_HEADINGS = ["## major: t", "#### major: t", "major: t", "- major: t", ""];

// [line, key, value, separator]
export const FIELD_ROWS = [
  ["- claim: C", "claim", "C", "colon", CLAIM_SEEN],
  ["- **claim:** C", "claim", "C", "colon", TABLE],
  ["- **claim**: C", "claim", "C", "colon", TABLE],
  ["- _claim_: C", "claim", "C", "colon", TABLE],
  ["- `claim`: C", "claim", "C", "colon", TABLE],
  ["* claim: C", "claim", "C", "colon", TABLE],
  ["+ claim: C", "claim", "C", "colon", TABLE],
  ["1. claim: C", "claim", "C", "colon", TABLE],
  ["  - claim: C", "claim", "C", "colon", TABLE],
  ["- Claim : C", "claim", "C", "colon", TABLE],
  ["- claim:C", "claim", "C", "colon", TABLE],
  ["- spec anchor: x", "spec_anchor", "x", "colon", TABLE],
  ["- spec-anchor: x", "spec_anchor", "x", "colon", TABLE],
  ["- Claim — C", "claim", "C", "dash", TABLE],
  ["- claim = C", "claim", "C", "equals", TABLE],
  ["- remediation - revise-spec", "remediation", "revise-spec", "dash", TABLE],
  ["- spec_anchor:", "spec_anchor", "", "colon", "FAFF-1223 empty anchor"],
];

export const NOT_FIELD_LINES = ["- remedy: revise-spec", "- claims are weak", "The claim: mid-line", "    - claim: four spaces", "- claim x"];

// [text, value or null, status, reason, rest]
export const REMEDIATION_ROWS = [
  ["revise-spec", "revise-spec", "exact", null, null, REVISE_SEEN],
  ["reslice", "reslice", "exact", null, null, RESLICE_SEEN],
  ["`revise-spec`", "revise-spec", "changed", null, null, TABLE],
  ["**revise-spec**", "revise-spec", "changed", null, null, TABLE],
  ["\"revise-spec\"", "revise-spec", "changed", null, null, TABLE],
  ["Revise-Spec", "revise-spec", "changed", null, null, TABLE],
  ["revise spec", "revise-spec", "changed", null, null, TABLE],
  ["revise_spec", "revise-spec", "changed", null, null, TABLE],
  ["re-slice", "reslice", "changed", null, null, TABLE],
  ["re slice", "reslice", "changed", null, null, TABLE],
  ["revise-spec — convert the two assumptions into explicit blocked-by links", "revise-spec", "changed", null, "convert the two assumptions into explicit blocked-by links", ROUND_3],
  ["revise-spec (add the blocking link)", "revise-spec", "changed", null, "add the blocking link)", ROUND_1],
  ["revise-spec, reslice is overkill here", "revise-spec", "changed", null, "reslice is overkill here", TABLE],
  ["revise-spec — the scope is sound, so no reslice is needed", "revise-spec", "changed", null, "the scope is sound, so no reslice is needed", TABLE],
  ["revise-spec or reslice", null, "unreadable", "several-words", null, TABLE],
  ["revise-spec/reslice", null, "unreadable", "several-words", null, TABLE],
  ["revise-spec | reslice", null, "unreadable", "several-words", null, TABLE],
  ["either revise-spec or reslice", null, "unreadable", "no-word-at-start", null, TABLE],
  ["not reslice", null, "unreadable", "negated", null, TABLE],
  ["none", null, "unreadable", "unknown-word", null, TABLE],
  ["n/a", null, "unreadable", "unknown-word", null, TABLE],
  ["none (advisory)", null, "unreadable", "unknown-word", null, ADVISORY_SEEN],
  ["", null, "unreadable", "empty", null, TABLE],
  ["revise-specification", null, "unreadable", "unknown-word", null, TABLE],
];

// A value faff must never read as a vocabulary word: guessing.
export const GUESSES = [
  ["High", "severity"], ["severe", "severity"], ["important", "severity"], ["fix", "remediation"],
  ["rework", "remediation"], ["split", "remediation"], ["revise", "remediation"], ["spec", "remediation"],
];
