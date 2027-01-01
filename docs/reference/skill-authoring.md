# Skill authoring standard

A skill tells the agent what to do, which evidence to keep and when to
stop. A reviewer should be able to find those decisions by scanning the
headings and tables. Keep setup instructions in the
[operator guides](../guide/intro.md) and project settings in
[configuration](../guide/configuration.md).

## Principles

- **Lean.** Give the trigger, action, expected result and response to a
  failure. Remove background that cannot change the next action.
- **Deduplicated.** Keep routing in the [gateway](../../plugin/skills/faff/SKILL.md).
  Put shared rules in the [kernel](../../plugin/skills/faff/references/kernel.md)
  or the appropriate [lane reference](../../plugin/skills/faff/references/).
  Link to the rule from every caller.
- **Skimmable.** Put alternatives in a table and actions in order. Say
  who decides and where the result goes. Name the mode as interactive or
  automated. Keep exact identifiers in commands and records.
- **Self-contained.** State the current rule. Leave tickets, changelogs,
  transcripts and design history in the repository records.

Use `faff contract NAME --describe` for fixed contracts. Repeating the
full list of possible results in a prompt makes it easy to miss a change.
For a new slot skill, start with
[change a skill](../guide/change-a-skill.md) and the
[authoring skill](../../plugin/skills/faffter-dark-authoring-adaptors/SKILL.md).

## Lint rules

Run these checks from the root of the checkout.

```sh
node plugin/skills/faff/bin/faff validate-adapters
node plugin/skills/faff/bin/faff lint-refs
```

`FAIL` blocks the change. `WARN` is advisory. These are
the main writing checks in [the validator](../../plugin/skills/faff/bin/lib/validate-adapters.js).

| Check | Rule |
|---|---|
| Line count | The limit is 600 lines per `SKILL.md`. A trailing newline counts as an empty line. |
| Prose bytes | With `--prose-base REF`, every `SKILL.md` and `references/*.md` is compared with the same file at `REF`. A file that is larger, or new, fails. A smaller or deleted file passes. |
| Paragraphs | A plain prose line over 200 words fails. A bullet with a bold lead over that limit produces a warning. |
| Anchors | A missing heading for a section pointer or a duplicate heading within a file produces a warning. Check that the reference points to the right section. |
| Stray markers | Transcript identifiers and retrospective descriptions of past failures fail. |
| Duplicated blocks | A sequence of six identical significant prose lines across skills fails. The check counts prose lines of at least 25 characters. |
| External references | `lint-refs` rejects ticket numbers, numbered decision citations and numbered ADR paths in `docs/guide/` and `plugin/skills/*/SKILL.md`. |

No prose size is committed. The limit for a file is its size on the base
branch.

- On a pull request, CI checks out the merge commit GitHub builds and
  passes its first parent, `HEAD^1`, as `--prose-base`. That parent is the
  base branch commit the merge commit was built on, so only what the pull
  request adds counts, and a re-run gives the same result after the base
  branch moves. A merged reduction becomes the limit for the next change.
  A push or any other event runs without a base.
- To accept growth, label the pull request `prose-growth`. CI then passes
  `--allow-prose-growth` and reports the growth as warnings.
- To compare locally, update the branch and run
  `faff prose-size check --base origin/main`. A file that the base branch
  has shortened since the branch was cut reads as growth.
- To inspect growth over time, run `faff prose-size tally --from REF --to REF`.

## Rule inventory

Neither the gate nor CI runs this check. `faff rule-inventory check` is a
command to run by hand when a change moves skill instructions into code
and you want each deleted rule accounted for. A spec does not need this
section otherwise.

To use it, put a section starting with `## Rule inventory` in the new
spec. It ends at the next level-two heading.

```markdown
## Rule inventory

| Prose rule | Command behaviour | Covering test | Disposition |
|---|---|---|---|
| `Register both Stop hooks after declining` | Register runcheck and prepcheck | test/decline-parity.test.mjs | kept |
| `Tick the heartbeat before and after the ladder` | The command ticks it | | changed: handled by the command |
| `Log the round to graft.md as well` | None | | dropped: the round record replaces it |
```

The examples illustrate the format. Quote the actual deleted text in a
real spec.

| Column | Accepted content |
|---|---|
| `Prose rule` | The first code span quotes part of a deleted block. Matching ignores asterisks and backticks and collapses whitespace. A quote shorter than 20 characters must match the entire block. Use longer code delimiters for a literal backtick and escape table pipes as `\|`. |
| `Disposition` | Use `kept`, `changed: reason` or `dropped: reason`. Cite a reason for every changed or dropped rule. |
| `Covering test` | Required for `kept`. Give an existing `test/….test.mjs` path, optionally followed by `: "test name"`. Separate multiple entries with commas or semicolons. |
| Other columns | Optional. Describe the replacement behaviour or where to verify it. |

The checker reads every table in the section with a `Prose rule` or
`Disposition` header. Each such table needs both. Header matching ignores
case and allows qualifiers.

A verbatim move within skill prose needs no row. Rewording or moving a
rule into documentation does. The checker ignores table separators,
letterless lines and headers deleted with all the contents of their
section or table when nothing replaces them or reappears elsewhere.
A heading over an empty section still needs a row.

`faff rule-inventory check --base REF` compares the given commit with
`HEAD`. A change to an anchor without a new spec fails. A change with
neither a new spec nor an added or modified anchor is skipped. Use
`--summary FILE` to see the covered blocks. Reviewers still need to verify
each claim about the replacement behaviour.

## Evaluation coverage

Declare `judgement_seam` in every slot skill's frontmatter. Give a
comma-separated list of evaluation kinds, or `none` for a deterministic
skill. An alternative skill for an existing judgement uses the same kinds
as its sibling.

Add the grader, at least one `eval/cases/<kind>-NNN.json` case and the
[registry entry](../../eval/seam-registry.json) with the judgement. The
validator fails a registered surface with no declaration and a `covered`
kind with no cases. It warns about unregistered slot skills and `designed`
kinds with no cases.

A person accepts a new scored baseline separately. Follow the
[evaluation runbook](../../eval/README.md#re-baseline-runbook).
