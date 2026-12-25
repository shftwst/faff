// FAFF-1078 — the pure blocking-vs-deferred Punt reporter (bin/lib/punt-scan.js) + its CLI.
// Exercises the two-fact eligibility rule, order-independent suffix parsing, the OUT OF SCOPE
// crossref key extraction (including the reserved sub-label skip), the fail-safe direction,
// the PuntScanResult shape/invariant, and the CLI's missing-file exit.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const mod = require(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "plugin", "skills", "faff", "bin", "lib", "punt-scan.js",
));
const { puntScan, extractOutOfScopeItemKeys, slugTokenRunContains, matchPuntStart } = mod;

// --- the case table: one test per row, named by the row's label ---
// Cases: [name, spec_text, checks(result, extractedKeys)]. The table exercises every branch
// the spec's HOW names, keyed to the DoD boundary rows.
// The ticket's repro Punt (FAFF-1340) and the OUT OF SCOPE section it crossrefs.
const WRAP_OOS = "## OUT OF SCOPE\n\n- **Scrub asymmetry** — deferred to its own ticket.\n\n## Open Questions\n\n";
const WRAP_TEXT = "scrub asymmetry in the window comparison, left to its own ticket (decides: architecture) (non-blocking)";
const WRAP_SINGLE = WRAP_OOS + "**Punt:** " + WRAP_TEXT + "\n";
const assertSameReading = (specA, specB) => assert.equal(JSON.stringify(puntScan(specA)), JSON.stringify(puntScan(specB)));

// One row per terminator kind: an untagged Punt directly followed (no blank line) by a line of
// that kind carrying `(non-blocking)`. The Punt must stay blocking and never absorb the tag.
const TERMINATOR_LINES = [
  ["heading", "## Next section (non-blocking)"],
  ["next Punt", "**Punt:** another decision (non-blocking)"],
  ["Chosen marker", "**Chosen:** pino (non-blocking)"],
  ["Decision marker", "**Decision:** pino (non-blocking)"],
  ["Assumes marker", "**Assumes:** the store is local (non-blocking)"],
  ["indented Chosen marker", "   **Chosen:** pino (non-blocking)"],
  ["bold-led label", "**Rationale:** a label (non-blocking)"],
  ["backtick fence", "```js (non-blocking)"],
  ["tilde fence", "~~~ (non-blocking)"],
  ["dash list item", "- a neighbour (non-blocking)"],
  ["ordered list item", "3. a neighbour (non-blocking)"],
  ["block quote", "> a quote (non-blocking)"],
  ["table row", "| a | b (non-blocking) |"],
  ["thematic break", "---\n(non-blocking)"],
  ["thematic break carrying the tag on its own line", "--- (non-blocking)"],
  ["asterisk break carrying the tag on its own line", "*** see below (non-blocking)"],
  ["spaced thematic break", "* * *\n(non-blocking)"],
  ["blank line then paragraph", "\n(non-blocking) a separate paragraph"],
  ["whitespace-only line then paragraph", "   \n(non-blocking) a separate paragraph"],
];
const TERMINATOR_CASES = TERMINATOR_LINES.map(([kind, line]) => [
  `terminator: ${kind} is not absorbed`,
  `**Punt:** cron vs queue — needs human\n${line}\n`,
  (r) => {
    assert.equal(r.punts[0].non_blocking, false);
    assert.equal(r.punts[0].eligible, false);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.ok(r.blocking_open_count >= 1);
  },
]);

const PUNT_SCAN_CASES = [
  ["bare tag + crossref → eligible", `## OUT OF SCOPE

- **Repeat-park collapse** — deferred to a future ticket.

## Open Questions

**Punt:** repeat-park collapse — needs human (non-blocking)
`, (r) => {
    assert.equal(r.punts[0].eligible, true);
    assert.equal(r.eligible_count, 1);
    assert.equal(r.blocking_open_count, 0);
  }],

  ["order-independent suffixes → identical markers", `**Punt:** cron vs queue — needs human (decides: architecture) (non-blocking)
**Punt:** cron vs queue — needs human (non-blocking) (decides: architecture)
`, (r) => {
    assert.equal(JSON.stringify(r.punts[0]), JSON.stringify(r.punts[1]));
    assert.equal(r.punts[0].decides, "architecture");
    assert.equal(r.punts[0].non_blocking, true);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
  }],

  ["tag without crossref → eligible false", `## OUT OF SCOPE

- **Something else** — unrelated.

**Punt:** totally unrelated thing (non-blocking)
`, (r) => {
    assert.equal(r.punts[0].non_blocking, true);
    assert.equal(r.punts[0].out_of_scope_crossref, false);
    assert.equal(r.punts[0].eligible, false);
    assert.equal(r.blocking_open_count, 1);
  }],

  ["crossref without tag → eligible false", `## OUT OF SCOPE

- **Repeat-park collapse** — deferred.

**Punt:** repeat-park collapse — needs human
`, (r) => {
    assert.equal(r.punts[0].non_blocking, false);
    assert.equal(r.punts[0].out_of_scope_crossref, true);
    assert.equal(r.punts[0].eligible, false);
    assert.equal(r.blocking_open_count, 1);
  }],

  ["no OUT OF SCOPE section → all blocking", `**Punt:** anything at all (non-blocking)
`, (r) => {
    assert.equal(r.punts[0].out_of_scope_crossref, false);
    assert.equal(r.punts[0].eligible, false);
    assert.equal(r.blocking_open_count, 1);
  }],

  ["degenerate empty-slug topic never false-matches", `## OUT OF SCOPE

- **Repeat-park collapse** — deferred.

**Punt:** — (non-blocking)
`, (r) => {
    assert.equal(r.punts[0].topic, "");
    assert.equal(r.punts[0].non_blocking, true);
    assert.equal(r.punts[0].out_of_scope_crossref, false);
    assert.equal(r.punts[0].eligible, false);
  }],

  ["multiple mixed Punts", `## OUT OF SCOPE

- **Repeat-park collapse** — deferred.
- **Schema versioning** — out of scope.

**Punt:** repeat-park collapse handling — needs human (non-blocking)
**Punt:** cron vs queue — needs human
**Punt:** schema versioning approach (decides: architecture)
`, (r) => {
    assert.equal(r.punts.length, 3);
    assert.equal(r.punts[0].eligible, true);
    assert.equal(r.punts[1].eligible, false);
    assert.equal(r.punts[2].eligible, false);
    assert.equal(r.punts[2].decides, "architecture");
    assert.equal(r.eligible_count, 1);
    assert.equal(r.blocking_open_count, 2);
  }],

  ["canonical three-bullet item → sub-labels not emitted", `## OUT OF SCOPE

- **Repeat-park collapse** — the per-reason mechanism.
- **Why excluded** — root cause (b) is dropped.
- **Extension point** — a future ticket.

**Punt:** why excluded consideration (non-blocking)
`, (r, keys) => {
    assert.ok(keys.has("repeat-park-collapse"));
    assert.ok(!keys.has("why-excluded"));
    assert.ok(!keys.has("extension-point"));
    assert.equal(keys.size, 1);
    assert.equal(r.punts[0].eligible, false);
  }],

  ["flat trailing-period item → one name key", `## OUT OF SCOPE

- **Standing-park collapse.** What's excluded: any per-reason mechanism. Why excluded: dropped. Extension point: a future ticket.

**Punt:** standing-park collapse — needs human (non-blocking)
`, (r, keys) => {
    assert.ok(keys.has("standing-park-collapse"));
    assert.equal(keys.size, 1);
    assert.equal(r.punts[0].eligible, true);
    assert.equal(r.eligible_count, 1);
  }],

  // --- a Punt written as a list item (FAFF-1351): the prefix is presentation, the Punt is content ---
  ["dash bullet → one blocking Punt", `- **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.blocking_open_count, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
  }],

  ["star bullet → identical marker", `* **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["plus bullet → identical marker", `+ **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["ordered dot → identical marker", `1. **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["ordered paren → identical marker", `2) **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["nested dash → identical marker", `    - **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["nested ordered → identical marker", `  1. **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    assert.equal(r.punts[0].eligible, false);
  }],

  ["ten-digit ordered marker → no Punt", `1234567890. **Punt:** cron vs queue — needs human
`, (r) => {
    assert.equal(r.punts.length, 0);
    assert.equal(r.blocking_open_count, 0);
  }],

  ["listed and eligible → non-blocking with crossref", `## OUT OF SCOPE

- **Repeat-park collapse** — deferred.

## Open Questions

- **Punt:** repeat-park collapse — needs human (non-blocking)
`, (r) => {
    assert.equal(r.punts.length, 1);
    assert.equal(r.punts[0].eligible, true);
    assert.equal(r.eligible_count, 1);
    assert.equal(r.blocking_open_count, 0);
  }],

  ["listed, tag order → identical markers", `- **Punt:** cron vs queue — needs human (decides: architecture) (non-blocking)
- **Punt:** cron vs queue — needs human (non-blocking) (decides: architecture)
`, (r) => {
    assert.equal(r.punts.length, 2);
    assert.equal(JSON.stringify(r.punts[0]), JSON.stringify(r.punts[1]));
    assert.equal(r.punts[0].decides, "architecture");
    assert.equal(r.punts[0].non_blocking, true);
  }],

  ["the ticket repro → two listed untagged Punts block", `- **Punt:** first open decision
- **Punt:** second open decision
`, (r) => {
    assert.equal(r.punts.length, 2);
    assert.equal(r.blocking_open_count, 2);
    assert.equal(r.eligible_count, 0);
  }],

  ["inline mention on a listed Chosen line → no Punt", `- **Chosen:** pino — the earlier **Punt:** is closed
`, (r) => {
    assert.equal(r.punts.length, 0);
  }],

  ["backticked token → no Punt", `- \`**Punt:**\` marks an open decision
`, (r) => {
    assert.equal(r.punts.length, 0);
  }],

  ["listed Chosen marker → no Punt", `- **Chosen:** pino
`, (r) => {
    assert.equal(r.punts.length, 0);
  }],

  // --- a wrapped Punt reads as its logical line (FAFF-1340): the line break is presentation ---
  ["wrapped tags (the ticket repro) → identical to single-line",
    WRAP_OOS + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\n(decides: architecture) (non-blocking)\n",
    (r) => {
      assertSameReading(WRAP_SINGLE, WRAP_OOS + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\n(decides: architecture) (non-blocking)\n");
      assert.equal(r.punts[0].decides, "architecture");
      assert.equal(r.punts[0].non_blocking, true);
      assert.equal(r.punts[0].out_of_scope_crossref, true);
      assert.equal(r.punts[0].eligible, true);
      assert.equal(r.punts[0].topic, "scrub asymmetry in the window comparison, left to its own ticket");
      assert.equal(r.eligible_count, 1);
      assert.equal(r.blocking_open_count, 0);
    }],

  ["wrapped topic: OUT OF SCOPE name split across the wrap → crossref and eligible",
    WRAP_OOS + "**Punt:** the scrub\nasymmetry in the window comparison (non-blocking)\n",
    (r) => {
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].out_of_scope_crossref, true);
      assert.equal(r.punts[0].eligible, true);
      assertSameReading(WRAP_OOS + "**Punt:** the scrub asymmetry in the window comparison (non-blocking)\n", WRAP_OOS + "**Punt:** the scrub\nasymmetry in the window comparison (non-blocking)\n");
    }],

  ["three-line span → identical to single-line",
    WRAP_OOS + "**Punt:** scrub asymmetry in the window\ncomparison, left to its own ticket\n(decides: architecture) (non-blocking)\n",
    (r) => {
      assertSameReading(WRAP_SINGLE, WRAP_OOS + "**Punt:** scrub asymmetry in the window\ncomparison, left to its own ticket\n(decides: architecture) (non-blocking)\n");
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].eligible, true);
    }],

  ["wrapped untagged Punt → still blocking",
    WRAP_OOS + "**Punt:** scrub asymmetry in the window\ncomparison, left to its own ticket\n",
    (r) => {
      assert.equal(r.punts[0].out_of_scope_crossref, true);
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.punts[0].eligible, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["wrapped tag without crossref → still blocking",
    "## OUT OF SCOPE\n\n- **Something else** — unrelated.\n\n**Punt:** an unrelated\ndecision (non-blocking)\n",
    (r) => {
      assert.equal(r.punts[0].non_blocking, true);
      assert.equal(r.punts[0].out_of_scope_crossref, false);
      assert.equal(r.punts[0].eligible, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["wrapped decides value: split `(decides:` still parses",
    "**Punt:** cron vs queue (decides:\narchitecture)\n",
    (r) => {
      assert.equal(r.punts[0].decides, "architecture");
      assert.equal(r.punts[0].topic, "cron vs queue");
    }],

  ["following paragraph after a blank line is not absorbed",
    "**Punt:** cron vs queue — needs human\n\nA separate paragraph (non-blocking) about something else.\n",
    (r) => {
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.blocking_open_count, 1);
      assert.equal(r.punts[0].topic, "cron vs queue — needs human");
    }],

  ["Chosen marker carrying the tag, no blank line → not absorbed",
    "**Punt:** cron vs queue — needs human\n**Chosen:** pino (non-blocking)\n",
    (r) => {
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["two adjacent Punts, no blank line → two markers",
    WRAP_OOS + "**Punt:** scrub asymmetry in the window\ncomparison (non-blocking)\n**Punt:** cron vs queue — needs human\n",
    (r) => {
      assert.equal(r.punts.length, 2);
      assert.equal(r.punts[0].eligible, true);
      assert.equal(r.punts[1].eligible, false);
      assert.equal(r.punts[1].topic, "cron vs queue — needs human");
      assert.equal(r.eligible_count, 1);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["bare tag, topic and tag on the next line → one marker",
    WRAP_OOS + "**Punt:**\nscrub asymmetry in the window comparison (non-blocking)\n",
    (r) => {
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].topic, "scrub asymmetry in the window comparison");
      assert.equal(r.punts[0].eligible, true);
    }],

  ["bare tag with nothing after → one blocking empty-topic marker",
    WRAP_OOS + "**Punt:**\n\nA paragraph (non-blocking).\n",
    (r) => {
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].topic, "");
      assert.equal(r.punts[0].eligible, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["CRLF wrapped Punt → identical to the LF form",
    WRAP_OOS.replace(/\n/g, "\r\n") + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\r\n(decides: architecture) (non-blocking)\r\n",
    (r) => {
      assertSameReading(WRAP_SINGLE, WRAP_OOS.replace(/\n/g, "\r\n") + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\r\n(decides: architecture) (non-blocking)\r\n");
      assert.equal(r.punts[0].eligible, true);
    }],

  ["continuation starting with a hyphen-dash ends the logical line (known safe price)",
    WRAP_OOS + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\n- (non-blocking)\n",
    (r) => {
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.punts[0].eligible, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  // --- the terminator table: an untagged Punt followed by each kind of line carrying the tag ---
  ...TERMINATOR_CASES,

  // --- composed with the list-item half (FAFF-1351): listed and wrapped ---
  ["listed Punt wrapped, tags on line two → identical to the single-line form",
    WRAP_OOS + "- **Punt:** scrub asymmetry in the window comparison, left to its own ticket\n  (decides: architecture) (non-blocking)\n",
    (r) => {
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].eligible, true);
      assert.equal(r.punts[0].decides, "architecture");
      assert.equal(JSON.stringify(r), JSON.stringify(puntScan(WRAP_SINGLE)));
    }],

  ["listed Punt followed by a listed Chosen carrying the tag → not absorbed",
    "- **Punt:** cron vs queue — needs human\n- **Chosen:** pino (non-blocking)\n",
    (r) => {
      assert.equal(r.punts.length, 1);
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.blocking_open_count, 1);
    }],

  ["two adjacent listed Punts → two markers",
    "- **Punt:** first open decision\n- **Punt:** second open decision (non-blocking)\n",
    (r) => {
      assert.equal(r.punts.length, 2);
      assert.equal(r.punts[0].non_blocking, false);
      assert.equal(r.punts[1].non_blocking, true);
      assert.equal(r.punts[0].topic, "first open decision");
      assert.equal(r.punts[1].topic, "second open decision");
    }],
];

for (const [name, spec, checks] of PUNT_SCAN_CASES) {
  test(name, () => {
    const result = puntScan(spec);
    const keys = extractOutOfScopeItemKeys(spec);
    // Structural invariant every row must hold.
    assert.equal(result.eligible_count + result.blocking_open_count, result.punts.length);
    checks(result, keys);
  });
}

// --- eligibility is two deterministic facts ---
test("bare tag AND out-of-scope crossref → eligible", () => {
  const r = puntScan("## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n**Punt:** repeat-park collapse — needs human (non-blocking)\n");
  assert.equal(r.punts[0].eligible, true);
  assert.equal(r.eligible_count, 1);
  assert.equal(r.blocking_open_count, 0);
});

test("the bare tag alone (no crossref) is not eligible", () => {
  const r = puntScan("## OUT OF SCOPE\n\n- **Something else** — unrelated.\n\n**Punt:** an unrelated decision (non-blocking)\n");
  assert.equal(r.punts[0].non_blocking, true);
  assert.equal(r.punts[0].out_of_scope_crossref, false);
  assert.equal(r.punts[0].eligible, false);
});

test("a crossref without the tag is not eligible", () => {
  const r = puntScan("## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n**Punt:** repeat-park collapse — needs human\n");
  assert.equal(r.punts[0].non_blocking, false);
  assert.equal(r.punts[0].out_of_scope_crossref, true);
  assert.equal(r.punts[0].eligible, false);
});

// --- order-independent suffix parsing ---
test("(decides:)(non-blocking) and (non-blocking)(decides:) yield identical markers", () => {
  const r = puntScan("**Punt:** cron vs queue — needs human (decides: architecture) (non-blocking)\n**Punt:** cron vs queue — needs human (non-blocking) (decides: architecture)\n");
  assert.deepEqual(r.punts[0], r.punts[1]);
  assert.equal(r.punts[0].decides, "architecture");
  assert.equal(r.punts[0].non_blocking, true);
  assert.equal(r.punts[0].topic, "cron vs queue — needs human");
});

test("an unrecognised parenthetical is retained in the topic", () => {
  const r = puntScan("**Punt:** cron (or a queue) vs batch (non-blocking)\n");
  assert.equal(r.punts[0].topic, "cron (or a queue) vs batch");
});

// --- fail-safe direction ---
test("no OUT OF SCOPE section → every Punt is blocking", () => {
  const r = puntScan("**Punt:** anything at all (non-blocking)\n");
  assert.equal(r.punts[0].out_of_scope_crossref, false);
  assert.equal(r.blocking_open_count, 1);
});

test("degenerate empty-slug topic never false-matches a crossref key", () => {
  const r = puntScan("## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n**Punt:** — (non-blocking)\n");
  assert.equal(r.punts[0].topic, "");
  assert.equal(r.punts[0].out_of_scope_crossref, false);
  assert.equal(r.punts[0].eligible, false);
});

// --- mixed Punts counted independently, invariant holds ---
test("mixed Punts: blocking_open_count counts only the non-eligible ones", () => {
  const r = puntScan("## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n- **Schema versioning** — out of scope.\n\n**Punt:** repeat-park collapse handling (non-blocking)\n**Punt:** cron vs queue — needs human\n**Punt:** schema versioning approach (decides: architecture)\n");
  assert.equal(r.punts.length, 3);
  assert.equal(r.eligible_count, 1);
  assert.equal(r.blocking_open_count, 2);
  assert.equal(r.eligible_count + r.blocking_open_count, r.punts.length);
});

// --- OUT OF SCOPE key extraction: both producer formats, sub-labels skipped ---
test("canonical three-bullet item emits only the name key, never the sub-labels", () => {
  const keys = extractOutOfScopeItemKeys("## OUT OF SCOPE\n\n- **Repeat-park collapse** — the mechanism.\n- **Why excluded** — root cause dropped.\n- **Extension point** — a future ticket.\n");
  assert.ok(keys.has("repeat-park-collapse"));
  assert.ok(!keys.has("why-excluded"));
  assert.ok(!keys.has("extension-point"));
  assert.equal(keys.size, 1);
});

test("flat trailing-period item emits exactly its one name key", () => {
  const keys = extractOutOfScopeItemKeys("## OUT OF SCOPE\n\n- **Standing-park collapse.** What's excluded: the mechanism. Why excluded: dropped.\n");
  assert.deepEqual([...keys], ["standing-park-collapse"]);
});

test("a section-numbered heading (### 2. OUT OF SCOPE) is still located", () => {
  const keys = extractOutOfScopeItemKeys("### 2. OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n");
  assert.ok(keys.has("repeat-park-collapse"));
});

// --- the token-run matcher is one-directional and boundary-safe ---
test("slugTokenRunContains matches a contiguous token run, not a substring", () => {
  assert.equal(slugTokenRunContains("repeat-park-collapse-handling", "repeat-park-collapse"), true);
  assert.equal(slugTokenRunContains("repeat-park-collapsed", "repeat-park-collapse"), false);
  assert.equal(slugTokenRunContains("", "repeat-park-collapse"), false);
  assert.equal(slugTokenRunContains("anything", ""), false);
});

// --- determinism ---
test("same spec bytes always produce the same PuntScanResult", () => {
  const spec = "## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n**Punt:** repeat-park collapse (non-blocking)\n";
  assert.equal(JSON.stringify(puntScan(spec)), JSON.stringify(puntScan(spec)));
});

// --- the CLI seam ---
test("CLI emits PuntScanResult JSON on stdout for a spec file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "punt-scan-"));
  const specFile = path.join(dir, "spec.md");
  fs.writeFileSync(specFile, "## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n**Punt:** repeat-park collapse (non-blocking)\n");
  const r = runCli(["punt-scan", specFile]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.eligible_count, 1);
  assert.equal(out.blocking_open_count, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("CLI exits 2 on a missing/unreadable spec file", () => {
  assert.equal(runCli(["punt-scan", path.join(os.tmpdir(), "no-such-punt-scan-spec.md")]).code, 2);
});

// --- FAFF-1351: a Punt written as a list item is the same Punt ---
// The seven accepted forms, enumerated once: the text placed before the bold token.
const LIST_FORMS = [
  ["dash", "- "],
  ["star", "* "],
  ["plus", "+ "],
  ["ordered dot", "1. "],
  ["ordered paren", "2) "],
  ["nested dash", "    - "],
  ["nested ordered", "  1. "],
];

const OOS_PREFIX = "## OUT OF SCOPE\n\n- **Repeat-park collapse** — deferred.\n\n## Open Questions\n\n";
const PUNT_BODIES = [
  "**Punt:** repeat-park collapse — needs human (decides: architecture) (non-blocking)\n",
  "**Punt:** cron vs queue — needs human\n",
];

for (const [name, form] of LIST_FORMS) {
  for (const body of PUNT_BODIES) {
    test(`${name}: a listed Punt equals its flush-left twin (${body.slice(0, 24).trim()}…)`, () => {
      // The twin is the same body with everything before the bold token removed.
      assert.deepEqual(puntScan(OOS_PREFIX + form + body), puntScan(OOS_PREFIX + body));
      assert.equal(puntScan(OOS_PREFIX + form + body).punts.length, 1);
    });
  }
}

test("matchPuntStart returns the remainder without the prefix or the indentation", () => {
  for (const [, form] of LIST_FORMS) {
    assert.equal(matchPuntStart(`${form}**Punt:** cron vs queue (non-blocking)`), "cron vs queue (non-blocking)");
  }
  assert.equal(matchPuntStart("**Punt:** bare"), "bare");
  assert.equal(matchPuntStart("   **Punt:** indented"), "indented");
});

test("matchPuntStart rejects non-Punt-start lines", () => {
  assert.equal(matchPuntStart("- **Chosen:** pino"), null);
  assert.equal(matchPuntStart("- **Chosen:** pino — an earlier **Punt:** is closed"), null);
  assert.equal(matchPuntStart("- `**Punt:**` marks an open decision"), null);
  assert.equal(matchPuntStart("1234567890. **Punt:** ten digits is not a marker"), null);
  assert.equal(matchPuntStart("-**Punt:** fused dash is not a marker, as before"), null);
  assert.equal(matchPuntStart(""), null);
});

test("a listed Punt tagged non-blocking with an OUT OF SCOPE crossref is eligible", () => {
  const r = puntScan(OOS_PREFIX + "- **Punt:** repeat-park collapse — needs human (non-blocking)\n");
  assert.equal(r.punts[0].eligible, true);
  assert.equal(r.eligible_count, 1);
  assert.equal(r.blocking_open_count, 0);
});

test("CLI: two listed untagged Punts report blocking_open_count 2 (the ticket repro)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "punt-scan-listed-"));
  try {
    const specFile = path.join(dir, "spec.md");
    fs.writeFileSync(specFile, "- **Punt:** first open decision\n- **Punt:** second open decision\n");
    const r = runCli(["punt-scan", specFile]);
    assert.equal(r.code, 0);
    const out = JSON.parse(r.stdout);
    assert.equal(out.punts.length, 2);
    assert.equal(out.blocking_open_count, 2);
    assert.equal(out.eligible_count, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- FAFF-1340: a wrapped Punt reads as its logical line ---
const WRAP_OOS_SECTION = "## OUT OF SCOPE\n\n- **Scrub asymmetry** — deferred to its own ticket.\n\n## Open Questions\n\n";
// The ticket's repro Punt. No wrap point in it puts a terminator at the start of a continuation line.
const WRAP_PUNT_TEXT = "scrub asymmetry in the window comparison, left to its own ticket (decides: architecture) (non-blocking)";
const WRAP_SINGLE_LINE = WRAP_OOS_SECTION + "**Punt:** " + WRAP_PUNT_TEXT + "\n";

test("the ticket repro Punt wrapped at every space, with each separator, reads as the single-line form", () => {
  const expected = puntScan(WRAP_SINGLE_LINE);
  assert.equal(expected.eligible_count, 1);
  assert.equal(expected.blocking_open_count, 0);
  assert.equal(expected.punts[0].decides, "architecture");
  const words = WRAP_PUNT_TEXT.split(" ");
  let wrapPoints = 0;
  for (const sep of ["\n", "\r\n", "\n  "]) {
    for (let k = 1; k < words.length; k++) {
      const wrapped = words.slice(0, k).join(" ") + sep + words.slice(k).join(" ");
      assert.deepEqual(puntScan(WRAP_OOS_SECTION + "**Punt:** " + wrapped + "\n"), expected, `wrap before word ${k} with ${JSON.stringify(sep)}`);
      wrapPoints++;
    }
  }
  assert.ok(wrapPoints >= 3 * (words.length - 1));
});

test("the same property holds for a listed Punt and an indented listed Punt", () => {
  const expected = puntScan(WRAP_SINGLE_LINE);
  const words = WRAP_PUNT_TEXT.split(" ");
  for (const [prefix, indent] of [["- ", "  "], ["1. ", "   "], ["    - ", "      "]]) {
    for (let k = 1; k < words.length; k++) {
      const wrapped = words.slice(0, k).join(" ") + "\n" + indent + words.slice(k).join(" ");
      assert.deepEqual(puntScan(WRAP_OOS_SECTION + prefix + "**Punt:** " + wrapped + "\n"), expected);
    }
  }
});

test("two wrapped Punts separated by a blank line stay two markers and the counts add up", () => {
  const r = puntScan(WRAP_OOS_SECTION + "**Punt:** scrub asymmetry\nin the window comparison\n\n**Punt:** cron vs queue\n");
  assert.equal(r.punts.length, 2);
  assert.equal(r.eligible_count + r.blocking_open_count, r.punts.length);
});

test("punt-scan.js holds exactly one rule for what opens a list item", () => {
  const src = fs.readFileSync(path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "plugin", "skills", "faff", "bin", "lib", "punt-scan.js",
  ), "utf8");
  // The ordered-marker digit run is written once: in LIST_ITEM_PREFIX.
  assert.equal(src.split("\\\\d{1,9}").length - 1, 1);
  assert.equal(src.split("const LIST_ITEM_PREFIX").length - 1, 1);
});

test("exports are unchanged in shape", () => {
  assert.deepEqual(Object.keys(mod).sort(), [
    "cmdPuntScan", "extractOutOfScopeItemKeys", "matchPuntStart", "puntScan", "slugTokenRunContains",
  ]);
});

test("CLI smoke: wrapping the repro Punt leaves the JSON byte-identical; a blank-separated paragraph tag is not absorbed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "punt-scan-wrap-"));
  try {
    const single = path.join(dir, "single.md");
    const wrapped = path.join(dir, "wrapped.md");
    fs.writeFileSync(single, WRAP_SINGLE_LINE);
    fs.writeFileSync(wrapped, WRAP_OOS_SECTION + "**Punt:** scrub asymmetry in the window comparison, left to its own ticket\n(decides: architecture) (non-blocking)\n");
    const a = runCli(["punt-scan", single]);
    const b = runCli(["punt-scan", wrapped]);
    assert.equal(a.code, 0);
    assert.equal(a.stdout, b.stdout);
    const apart = path.join(dir, "apart.md");
    fs.writeFileSync(apart, "**Punt:** cron vs queue — needs human\n\nA separate paragraph (non-blocking).\n");
    const out = JSON.parse(runCli(["punt-scan", apart]).stdout);
    assert.equal(out.punts[0].non_blocking, false);
    assert.equal(out.blocking_open_count, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("each installed consumer's file operand invokes the scanner on a spec path containing spaces", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "punt-scan-consumer-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const spec = path.join(dir, "draft with spaces.md");
  fs.writeFileSync(spec, "**Punt:** Choose the retention interval.\n");
  const skills = new URL("../plugin/skills/", import.meta.url);
  for (const name of ["faffter-noon-spec", "faffter-dark-nlspec", "faffidavit-routing"]) {
    const prompt = fs.readFileSync(new URL(name + "/SKILL.md", skills), "utf8");
    const invocations = [...prompt.matchAll(/`(faff punt-scan[^`]*)`/g)].map(m => m[1]);
    assert.deepEqual(invocations, ['faff punt-scan "$spec_file"'], name);
    const result = spawnSync("sh", ["-c", invocations[0]], {encoding: "utf8",
      env: {...process.env, PATH: path.dirname(faffBin) + path.delimiter + process.env.PATH, spec_file: spec}});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).blocking_open_count, 1);
  }
});

test("punt-scan help demonstrates both outcomes and does not need a file", () => {
  const result = runCli(["punt-scan", "--help"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /usage: faff punt-scan <spec-file>/);
  const sample = result.stdout.slice(result.stdout.indexOf("## OUT OF SCOPE"));
  const report = puntScan(sample);
  assert.deepEqual(report.punts.map(p => p.eligible), [false, true]);
  assert.equal(report.eligible_count, 1);
  assert.equal(report.blocking_open_count, 1);
  assert.equal(runCli(["punt-scan", "--help", "other.md"]).code, 2);
});
