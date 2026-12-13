# Names and language

Use this reference when writing a README, guide, skill description, CLI
message or release note.

## Product names

| Use | Meaning |
|---|---|
| faff | The product, software factory, plugin and CLI. Keep the name lowercase, even at the start of a sentence. |
| Commissaire | The governance subsystem of faff. Name the action it checks and where the decision is enforced. |
| `faff` and `commissaire` | Literal commands in a shell. Use code formatting for paths, settings and flags too. |
| Interactive | A person answers questions and decides whether to merge during a session. |
| Automated | A person sets the scope and limits before a run. The factory can merge or return work for a decision. |
| Lights-out preview | An automated run with additional requirements and incomplete external verification. |

Use the two modes in headings and everyday explanations. Keep literal
identifiers intact in commands, schemas, saved records and compatibility
examples. Preserve historical names in decisions, dated reports, tickets
and signed evidence. Use the current names when linking to them.

## Agent harnesses

Describe faff as a software factory that works across agent harnesses.
Use the [skill name](../guide/skills.md#invoke-a-skill) for a shared task.
Name the harness when showing its installation, command syntax, hooks or
runner. Distinguish a working interactive session from a verified automated
job in the [capability matrix](../guide/harness-support.md#capability-matrix).

## Documentation types

The [documentation index](../guide/intro.md) follows Diátaxis. Give each
page one main purpose and link to the others when the reader's task changes.

| Type | Reader's purpose | Include |
|---|---|---|
| Tutorial | Learn by completing an exercise | Starting state, steps, expected results and a clear finish |
| How-to guide | Finish a real task | Prerequisites, choices, actions, checks and recovery |
| Reference | Look up a fact | Exact names, accepted inputs, defaults, output and limits |
| Explanation | Understand a decision | A concrete problem, how the parts interact and what remains uncertain |

Use the same source Markdown on GitHub and the site. Link to neighbouring
pages with relative `.md` links. Add new pages to the index and to the
matching group in `website/sidebars.js`.

## Accountability

- State who can authorize work, what may change and who follows up. Warn
  about real writes or merges before presenting a command that can do them.
- Distinguish a report from an observation. Name the file, check or
  repository record someone can inspect.
- Use `shipped` for the recorded outcome. The default shipping skill merges
  a pull request. Claim deployment only with deployment evidence.
- Describe the scope of a signature and who holds the key. Describe a
  preview's limits where a reader is about to rely on it.
- Use the [glossary](../reference/GLOSSARY.md) for terms from the software.
  Explain ordinary actions in plain English.
