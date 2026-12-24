# See Commissaire deny and grant an action

Suppose a test job for the [CSV export change](unattended.md#run-one-ticket)
wants to write a report. The producer is `reports`, its contract revision is
`v1`, and the unit of work is `APP-42`. The contract allows `file-write`.
The producer still needs to declare the file.

## Prepare the example

Use Node 20 or later and put [`commissaire` on your path](cli.md#commissaire-as-its-own-cli).
From the root of a faff checkout you can do this for just the current shell.

```sh
export PATH="$PWD/plugin/skills/faff/bin:$PATH"
```

Use a local test shell with no `COMMISSAIRE_GOVERNOR` set. The example
creates a private temporary directory and leaves it for inspection.

## Request the same action twice

```sh
(
  set -eu
  work=$(mktemp -d)
  printf 'Inspect %s after the run\n' "$work"
  cd "$work"
  mkdir example
  commissaire contract admit --run-dir example --producer reports \
    --contract-revision v1 --scope file-write

  set -- --run-dir example --producer reports --unit-id APP-42 --step report
  claim='[{"kind":"file-write","target":"checks.txt"}]'
  request='{"effect":{"kind":"file-write","target":"checks.txt"}}'

  printf '%s\n' "$request" | commissaire effect authorize "$@"
  printf '%s\n' "$claim" | commissaire effect declare "$@"

  reply=$(printf '%s\n' "$request" | commissaire effect authorize "$@")
  printf '%s\n' "$reply"
  node -e 'if (JSON.parse(process.argv[1]).verdict !== "grant") process.exit(1)' "$reply"

  printf '%s\n' 'No rows matched' > checks.txt
  printf '%s\n' "$claim" | commissaire effect observe "$@"
  commissaire effect reconcile --run-dir example --unit-id APP-42
  commissaire verdict conclude --run-dir example --unit-id APP-42
  commissaire audit verify --run-dir example --json
)
```

## Inspect the decisions

| Step | Expected result |
|---|---|
| Ask before declaring | `deny` with `effect-not-declared`. The file stays absent. |
| Declare the target and ask again | `grant` with `all-legs-pass`. Only now does the script write the file. |
| Observe and reconcile | `any_escape: false`. Every observation matches a declaration. |
| Conclude | A signed `conformed_to_contract` record for this unit. |
| Verify | Four verified producer claims and four verified decisions, including the denial. |

The script writes a sample report. It does not run the CSV tests or establish
that the text in the file is correct. Delete the temporary directory when you
finish inspecting it. It contains private keys.

Next, [connect a real action to Commissaire](commissaire-reuse.md).
