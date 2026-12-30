// The environment untrusted code is given on this machine: nothing of the caller's, then a short
// list. No credential, no agent socket and no home of the operator's is passed on, and the PATH is
// a fixed one, so a program the operator installed for themselves is not found by name.

import path from "node:path";
import { Maybe } from "../../../kernel/maybe.ts";

/** Passed on from the caller's environment when set. Neither names a file or holds a secret. */
export const PASSED_ON_TO_UNTRUSTED_CODE = ["LANG", "LC_ALL"] as const;

const SYSTEM_FOLDERS = ["/usr/bin", "/bin"];

/** `home` is a fresh empty folder, which also serves as the temporary folder. `node` is the program that will run. */
export const untrustedEnvironment = (host: ReadonlyMap<string, string>, home: string, node: string): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Maybe.values(PASSED_ON_TO_UNTRUSTED_CODE.map((name) => Maybe.fromNullable(host.get(name)).map((value) => [name, value] as const))),
    ["PATH", [path.dirname(node), ...SYSTEM_FOLDERS].join(path.delimiter)],
    ["HOME", home],
    ["TMPDIR", home],
  ]);
