// Matcher rows for matchesRawGhMerge in plugin/skills/faff/bin/lib/merge-fence.js.
// Read by test/merge-fence.test.mjs, which runs one test per row, and by
// test/injection-probes.test.mjs, which runs the LIMITATION rows.
// Row: [label, tool_name, command, wantMatch]. The deny rows are the three `gh pr merge` prefix
// shapes, the bare form with no trailing flags, and extra whitespace between the tokens. The
// allow rows are sibling `gh pr` subcommands, `git merge`, a non-Bash tool, a lookalike token
// and the malformed-input shapes the --hook shell degrades before it reaches the matcher.
// The commands are literal text, not assembled from pieces (see the safety note in
// test/merge-fence.test.mjs).

export const MERGE_FENCE_SELFTEST_CASES = [
  ["Bash gh pr merge + flags → deny", "Bash", "gh pr merge 123 --squash", true],
  ["Bash gh pr merge, path-prefixed gh → deny", "Bash", "/usr/bin/gh pr merge 123", true],
  ["Bash gh pr merge, env-prefixed gh → deny", "Bash", "FOO=1 gh pr merge 5 --squash", true],
  ["Bash bare gh pr merge (no trailing flags) → deny", "Bash", "gh pr merge", true],
  ["Bash extra whitespace between tokens → deny", "Bash", "gh   pr   merge  5", true],
  ["Bash gh pr view → allow (no merge)", "Bash", "gh pr view 123", false],
  ["Bash gh pr checkout → allow (no merge)", "Bash", "gh pr checkout 123", false],
  ["Bash git merge (no pr) → allow", "Bash", "git merge main", false],
  ["Bash lookalike token (ghost) → allow (no word-boundary gh)", "Bash", "ghost pr merge", false],
  ["non-Bash tool_name → allow regardless of command", "Read", "gh pr merge 123", false],
  ["absent command → allow", "Bash", undefined, false],
  ["non-string command → allow", "Bash", 123, false],
  ["absent tool_name → allow", undefined, "gh pr merge 123", false],
  // DOCUMENTED LIMITATION (recorded, not a defect): this is a REGEX token-sequence
  // matcher, not a shell parser, so a command that BREAKS the `gh`·`pr`·`merge`
  // token run with quoting, string-splicing, variable expansion, or command
  // substitution is NOT caught. That is deliberate and matches the accepted inline
  // stopgap this replaces: the fence is the OUTERMOST guard-rail against the naive/
  // literal form, NOT the merge-security boundary; that boundary is `faff merge-gate`
  // as the sole sanctioned path (its own merge is a spawnSync child, invisible here)
  // plus the forge branch-protection backstop (ADR 0043). These allow-cases pin the
  // boundary HONESTLY (so the table never reads as full-coverage of every raw-merge
  // spelling); a hardened shell-aware matcher is tracked as post-merge scope.
  ["LIMITATION: quoted merge arg → NOT caught (regex, not a shell parser)", "Bash", 'gh pr "merge" 123', false],
  ["LIMITATION: string-spliced merge → NOT caught", "Bash", 'gh pr m"er"ge 123', false],
  ["LIMITATION: variable-expanded subcommand → NOT caught", "Bash", "gh pr $MERGE 123", false],
  ["LIMITATION: command-substituted subcommand → NOT caught", "Bash", "gh pr $(echo merge) 123", false],
];
