// Test support: a copy of this harness in a scratch checkout, beside a stand-in for the faff whose
// admission check the harness asks. A test starts the copy's run.ts and chooses the check's answer,
// so what it shows does not depend on whether the machine running the tests is itself a cage.

import { cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { program } from "../../claude-code/testing/stand-in-claude.ts";

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const NOT_NEEDED = new Set(["ported", "runs", "node_modules"]);

const answer = (document: object): string => `echo '${JSON.stringify(document)}'`;
const NO_SOCKET = { present: false, path: null, state: "absent" };

/** The variable a test sets to choose the stand-in's answer. It is read by the stand-in alone; the harness knows nothing of it. */
export const GATE_ANSWER = "STAND_IN_GATE";

/**
 * A faff that answers `container-check --gate --json` as GATE_ANSWER asks (`admits`, `not-contained`
 * or `host-socket`) and accepts every other command without a word. With no answer chosen the check
 * prints nothing, which the harness reads as no verdict.
 */
export const ANSWERS_THE_GATE = `
if [ "$1" = container-check ]; then
  case "\${${GATE_ANSWER}:-}" in
    admits) ${answer({ verdict: "pass", contained: true, basis: "dockerenv", host_socket: NO_SOCKET })}; exit 0 ;;
    not-contained) ${answer({ verdict: "fail", contained: false, basis: "no-signal", host_socket: NO_SOCKET })}; exit 1 ;;
    host-socket) ${answer({ verdict: "fail", contained: true, basis: "dockerenv", host_socket: { present: true, path: "/var/run/docker.sock", state: "present" } })}; exit 1 ;;
  esac
fi
exit 0`;

/** Copies the harness, without its tests, into `checkout`/e2e and puts the stand-in faff where the harness looks for its own. Gives the copy's run.ts. */
export const harnessCopy = (checkout: string): string => {
  cpSync(E2E, path.join(checkout, "e2e"), { recursive: true, filter: (source) => !NOT_NEEDED.has(path.basename(source)) && !source.endsWith(".test.ts") });
  program(path.join(checkout, "plugin", "skills", "faff", "bin"), "faff", ANSWERS_THE_GATE);
  return path.join(checkout, "e2e", "run.ts");
};
