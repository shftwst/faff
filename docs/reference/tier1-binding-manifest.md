# Tier-1 binding manifest

The binding manifest lists the code an evaluator may call through the
[session RPC bridge](session-rpc-wire.md). A project maintainer chooses
the symbols and commits the file as `.faff/binding-manifest.json`.
The [code interface skill](../../plugin/skills/faffter-noon-env-code-interface/SKILL.md)
validates the manifest before setting up the bridge.

## Example

The [test component](../../test/fixtures/code-interface/stack.mjs) exports
a `Stack` class and a function called `util.drain`. This manifest exposes
two instance methods and one static operation.

```json
{
  "schema": 1,
  "runtime": "node",
  "bindings": [
    {
      "name": "Stack",
      "entry": "Stack",
      "construction": { "kind": "ctor", "arity": { "required": 0 } },
      "instance_ops": [
        { "op": "push", "arity": { "required": 1 } },
        { "op": "pop", "arity": { "required": 0 } }
      ],
      "static_ops": [
        { "op": "util.drain", "arity": { "required": 1, "types": ["integer"] } }
      ]
    }
  ]
}
```

The [full fixture](../../test/fixtures/code-interface/binding-manifest.json)
also exposes `size`. Omitting it here keeps it off the bridge's list of
callable methods.

## Records

Each record is a JSON object. The [validator](../../plugin/skills/faff/bin/lib/manifest.js)
rejects extra keys at every level. An identifier matches
`[A-Za-z_][A-Za-z0-9_]*`. A symbol path is one or more identifiers joined
by dots.

| Manifest field | Required value |
|---|---|
| `schema` | Integer `1`. |
| `runtime` | An identifier. The bundled bridge uses `node`. Validation checks the spelling only. |
| `bindings` | A non-empty array of binding records. |

### Binding

| Field | Value |
|---|---|
| `name` | Identifier unique among bindings. The evaluator uses this name as the `open` target. |
| `entry` | Symbol path of the component, required even for static operations. |
| `construction` | Optional construction record. Required whenever `instance_ops` is present, even if the list is empty. |
| `instance_ops` | Optional array of operations on a live instance. Each `op` is a single identifier. |
| `static_ops` | Optional array of operations that need no session. Each `op` is a symbol path. |

At least one operation list must contain an entry. To expose only pure
functions, omit both `construction` and `instance_ops`.

### Construction and operations

A construction record contains `kind` and `arity`. With `kind: "ctor"` the
bridge constructs `entry` directly and the `factory` field is forbidden.
With `kind: "factory"` the record must also give `factory`, the path to
the function that returns the instance.

Each operation record contains `op` and `arity`. The arity record describes
positional arguments.

| Arity field | Value |
|---|---|
| `required` | Required non-negative integer. |
| `optional` | Optional non-negative integer. Defaults to zero. |
| `types` | Optional array of hints. Each entry is one of `string`, `number`, `integer`, `boolean`, `object`, `array`, `null` or `any`, written as a string. |

### The names-only guarantee

The manifest can describe names and argument shapes. It has no field for
a script, expression, default argument, mock or return value. The
evaluator takes argument values from the trusted specification.

A valid descriptor can still point at a missing symbol or a misleading
implementation. Review the component and [check the evaluator's access](../guide/architecture.md#how-much-does-a-holdout-prove)
separately.

## Mapping to the wire

| Method | Lookup |
|---|---|
| `open(target, ctor_args)` | Find `name`, then use its constructor or factory. |
| `call(session_id, op, args)` | Check `op` against that session's binding. |
| `call_static(op, args)` | Check `op` against the union of declared static operations. Resolve its path from the module. |
| `close(session_id)` | The bridge disposes of the session. No binding field is needed. |

The [Node bridge](../../plugin/skills/faff/bin/faff-bridge-node.mjs)
resolves symbol paths through own properties and refuses the reserved
segments `__proto__`, `prototype` and `constructor`. The arity and type
hints describe the interface. The bridge passes the supplied argument
array to the component.

## The validator

```sh
faff manifest validate --file .faff/binding-manifest.json
```

Without `--file` the command reads standard input. It accepts raw JSON or a
`faff-contract:tier1-binding-manifest` fenced block. Use `faff manifest`
for this project-owned descriptor. The CLI has no discovery command for
the choice of exposed symbols.

| Exit | Meaning |
|---|---|
| `0` | The descriptor satisfies the structural rules. |
| `1` | Valid JSON violates one or more rules. Even `null` and `[]` are violations. Read each message on standard error. |
| `2` | The input is unreadable, malformed or the command arguments are invalid. |
