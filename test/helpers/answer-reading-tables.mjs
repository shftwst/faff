// FAFF-1559: the rows the answer reader and the spec review parser are tested over. The last entry of
// each row is a sighting (ticket, round and lens of a stored reviewer answer), a pattern named in an
// earlier ticket, or the word for an anticipated form that no stored answer shows. A citation names
// the form only. The sample's own text is not copied.

const ROUND_3 = "FAFF-1561 round 3 methodology answer";
const TABLE = "anticipated form, not observed";
const HEADING_SEEN = "FAFF-1545 round 1 architectural answer";
const CLAIM_SEEN = "FAFF-1545 round 1 architectural answer";
const REVISE_SEEN = "FAFF-1546 round 1 methodology answer";
const RESLICE_SEEN = "FAFF-1561 round 1 methodology answer";

// [line, severity value or null, status, reason, title]
export const HEADING_ROWS = [
  ["### major: t", "major", "exact", null, "t", HEADING_SEEN],
  ["### Major: t", "major", "changed", null, "t", "FAFF-1559 round 6 QA answer"],
  ["### MAJOR — t", "major", "changed", null, "t", TABLE],
  ["### [major]: t", "major", "changed", null, "t", "FAFF-1559 round 6 infosec answer"],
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
  ["### major: minor typo in the table", "major", "exact", null, "minor typo in the table", "FAFF-1500 round 1 infosec answer"],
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
  ["- spec-anchor: x", "spec_anchor", "x", "colon", "FAFF-1556 round 2 infosec answer"],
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
  ["`revise-spec`", "revise-spec", "changed", null, null, "FAFF-1560 round 4 methodology answer"],
  ["**revise-spec**", "revise-spec", "changed", null, null, TABLE],
  ["\"revise-spec\"", "revise-spec", "changed", null, null, TABLE],
  ["Revise-Spec", "revise-spec", "changed", null, null, TABLE],
  ["revise spec", "revise-spec", "changed", null, null, TABLE],
  ["revise_spec", "revise-spec", "changed", null, null, TABLE],
  ["re-slice", "reslice", "changed", null, null, TABLE],
  ["re slice", "reslice", "changed", null, null, TABLE],
  ["revise-spec — convert the two assumptions into explicit blocked-by links", "revise-spec", "changed", null, "convert the two assumptions into explicit blocked-by links", ROUND_3],
  ["revise-spec (add the blocking link)", "revise-spec", "changed", null, "add the blocking link)", TABLE],
  ["revise-spec, reslice is overkill here", "revise-spec", "changed", null, "reslice is overkill here", TABLE],
  ["revise-spec — the scope is sound, so no reslice is needed", "revise-spec", "changed", null, "the scope is sound, so no reslice is needed", "FAFF-1556 round 2 methodology answer"],
  ["revise-spec or reslice", null, "unreadable", "several-words", null, TABLE],
  ["revise-spec/reslice", null, "unreadable", "several-words", null, TABLE],
  ["revise-spec | reslice", null, "unreadable", "several-words", null, TABLE],
  ["either revise-spec or reslice", null, "unreadable", "no-word-at-start", null, TABLE],
  ["not reslice", null, "unreadable", "negated", null, TABLE],
  ["none", null, "unreadable", "unknown-word", null, TABLE],
  ["n/a", null, "unreadable", "unknown-word", null, TABLE],
  ["none (advisory)", null, "unreadable", "unknown-word", null, "FAFF-1556 round 2 methodology answer"],
  ["", null, "unreadable", "empty", null, TABLE],
  ["revise-specification", null, "unreadable", "unknown-word", null, TABLE],
];

// A value faff must never read as a vocabulary word: guessing.
export const GUESSES = [
  ["High", "severity"], ["severe", "severity"], ["important", "severity"], ["fix", "remediation"],
  ["rework", "remediation"], ["split", "remediation"], ["revise", "remediation"], ["spec", "remediation"],
];
