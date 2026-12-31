// Decides where untrusted code runs, and builds the adapter for it. The rule is one pure function:
//   the operator asked for the host            -> the host adapter
//   a container runtime and its image are ready -> the container adapter
//   otherwise                                   -> refuse, and say why and what to do
// The harness's commands take the operator's word as a flag and from nowhere else. The fake forge
// is started by faff inside a session and has no command line an operator types, so the
// installed-run driver hands it the choice in a variable. Only the fake forge reads that variable.

import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { IN_CONTAINER, ON_HOST, RUN_ON_HOST_FLAG, UNTRUSTED_CODE_VARIABLE, type UntrustedCode } from "../../../application/ports/outbound/untrusted-code.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Result } from "../../../kernel/result.ts";
import type { ContainerSettings } from "./container-command.ts";
import { IMAGE_VARIABLE, type RuntimeAvailability, containerRuntime } from "./container-runtime.ts";
import { ContainerUntrustedCode } from "./container-untrusted-code.ts";
import { HostUntrustedCode, hostSettings } from "./host-untrusted-code.ts";

export type Isolation = { readonly kind: "host" } | { readonly kind: "container"; readonly settings: ContainerSettings };

const WHY =
  "This command runs code the harness did not write (a module an agent committed during a run, or a commit's own tests), and will not run it on this machine unasked.";

const whatToDo = (availability: Exclude<RuntimeAvailability, { readonly kind: "ready" }>): string => {
  switch (availability.kind) {
    case "no-runtime":
      return "Neither docker nor podman is on the PATH. Install one";
    case "runtime-not-answering":
      return `${availability.runtime} is on the PATH and does not answer (${availability.detail}). Start it`;
    case "image-missing":
      return `${availability.runtime} has no image ${availability.image}. Pull it (${availability.runtime} pull ${availability.image}), or name another image that holds node in ${IMAGE_VARIABLE}`;
    default:
      return unreachable(availability, "whatToDo");
  }
};

export const chooseIsolation = (onHost: boolean, availability: RuntimeAvailability): Result<Isolation, string> => {
  if (onHost) return Result.ok({ kind: "host" });
  if (availability.kind === "ready") return Result.ok({ kind: "container", settings: availability.settings });
  return Result.err(`${WHY}\n${whatToDo(availability)}, or pass ${RUN_ON_HOST_FLAG} to run the code here with an emptied environment and no isolation.`);
};

export interface Chosen {
  readonly isolation: Isolation;
  readonly untrusted: UntrustedCode;
}

/** Looks for a runtime only when the host was not asked for. */
export const chooseUntrustedCode = async (onHost: boolean, processes: ProcessRunner, environment: ReadonlyMap<string, string>): Promise<Result<Chosen, string>> => {
  const user = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;
  const availability: RuntimeAvailability = onHost ? { kind: "no-runtime" } : await containerRuntime(processes, environment, user);
  return chooseIsolation(onHost, availability).map((isolation) => ({
    isolation,
    untrusted: isolation.kind === "host" ? new HostUntrustedCode(hostSettings(environment)) : new ContainerUntrustedCode(isolation.settings, processes),
  }));
};

/** What the installed-run driver adds to the session's environment, so the fake forge runs commit tests where the operator chose. */
export const choiceVariable = (isolation: Isolation): readonly [string, string] => [UNTRUSTED_CODE_VARIABLE, isolation.kind === "host" ? ON_HOST : IN_CONTAINER];

/** Whether the installed-run driver told the fake forge to use the host. For the fake forge alone: a command an operator starts reads its flag. */
export const hostChosenIn = (environment: ReadonlyMap<string, string>): boolean => environment.get(UNTRUSTED_CODE_VARIABLE) === ON_HOST;
