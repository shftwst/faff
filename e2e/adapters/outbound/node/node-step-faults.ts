// Arms a journey's faults on this machine. A stop at a write is made inside the step's own program
// by stop-at-write.ts, which Node loads first because NODE_OPTIONS says so. A refusing forge is a
// `gh` put ahead of the fake one on the step's PATH: it refuses the commands the fault names and
// hands every other command on.

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SiteError } from "../../../application/ports/outbound/journey-site.ts";
import type { ArmedFault, FaultRequest, StepFaults } from "../../../application/ports/outbound/step-faults.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { shellQuoted, writeScript } from "./shell-script.ts";
import { codeOf } from "./system-error.ts";

const STOP_AT_WRITE = path.join(path.dirname(fileURLToPath(import.meta.url)), "stop-at-write.ts");

export const STOP_AT_VARIABLE = "JOURNEY_STOP_AT";
export const STOP_MARKER_VARIABLE = "JOURNEY_STOP_MARKER";

/** The script of a forge that refuses the calls whose first words are `words`, and says so in the marker file. */
const refusingForge = (words: readonly string[], message: string, marker: string, forge: string): string => {
  const guards = words.map((word, index) => `[ "\${${index + 1}:-}" = ${shellQuoted(word)} ]`).join(" && ");
  return `if ${guards === "" ? "true" : guards}; then\n  echo "$*" >> ${shellQuoted(marker)}\n  echo ${shellQuoted(message)} >&2\n  exit 1\nfi\nexec ${shellQuoted(forge)} "$@"`;
};

export class NodeStepFaults implements StepFaults {
  constructor() {
    Object.freeze(this);
  }

  async arm(request: FaultRequest): Promise<Result<ArmedFault, SiteError>> {
    const folder = path.join(request.folder, "faults", request.step);
    const marker = path.join(folder, "reached");
    const { injection } = request;
    const armed = await Result.attemptAsync(async (): Promise<ArmedFault> => {
      await mkdir(folder, { recursive: true });
      if (injection.kind === "stop-at-write") {
        const spec = JSON.stringify({ pathEndsWith: injection.pathEndsWith, occurrence: injection.occurrence, when: injection.when });
        return {
          environment: new Map([
            ["NODE_OPTIONS", `--import=${pathToFileURL(STOP_AT_WRITE).href}`],
            [STOP_AT_VARIABLE, spec],
            [STOP_MARKER_VARIABLE, marker],
          ]),
          pathFront: Maybe.nothing(),
          marker,
        };
      }
      const bin = path.join(folder, "bin");
      await mkdir(bin, { recursive: true });
      await writeScript(path.join(bin, "gh"), refusingForge(injection.commandStartsWith, injection.message, marker, request.forge));
      return { environment: new Map(), pathFront: Maybe.some(bin), marker };
    });
    return armed.mapErr((thrown): SiteError => ({ kind: "not-made", path: folder, detail: messageOf(thrown) }));
  }

  async reached(armed: ArmedFault): Promise<Result<boolean, SiteError>> {
    const read = await Result.attemptAsync(() => readFile(armed.marker, "utf8"));
    return read
      .map((text) => text.trim() !== "")
      .orElse((thrown) => (codeOf(thrown) === "ENOENT" ? Result.ok(false) : Result.err<SiteError>({ kind: "unreadable", path: armed.marker, detail: messageOf(thrown) })));
  }
}
