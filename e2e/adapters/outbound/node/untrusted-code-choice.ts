// Decides where untrusted code runs, and builds the adapter for it. The rule is one pure function,
// taken in this order:
//   a container runtime and its image are ready          -> an inner container
//   no inner container, and faff's own check admits      -> in place, with the hardened adapter
//   the machine the harness is on as a cage
//   otherwise, and the operator passed the flag          -> in place, at the operator's word
//   otherwise                                            -> refuse, and say what was found and what to do
// The harness's commands take the operator's word as a flag and from nowhere else. The fake forge
// is started by faff inside a session and has no command line an operator types, so the
// installed-run driver hands it the choice in a variable. Only the fake forge reads that variable.

import type { CageAdmission, CageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import { describeCageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { IN_CONTAINER, IN_PLACE, RUN_UNSANDBOXED_FLAG, UNTRUSTED_CODE_VARIABLE, type UntrustedCode } from "../../../application/ports/outbound/untrusted-code.ts";
import { type CageVerdict, describeRefusal } from "../../../domain/untrusted-code/cage-verdict.ts";
import type { UntrustedCodePlacement } from "../../../domain/untrusted-code/placement.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Result } from "../../../kernel/result.ts";
import type { ContainerSettings } from "./container-command.ts";
import { IMAGE_VARIABLE, type RuntimeAvailability, containerRuntime } from "./container-runtime.ts";
import { ContainerUntrustedCode } from "./container-untrusted-code.ts";
import { HostUntrustedCode, hostSettings } from "./host-untrusted-code.ts";

export type Isolation = { readonly kind: "container"; readonly settings: ContainerSettings } | { readonly kind: "in-place" };

export interface Decision {
  readonly isolation: Isolation;
  readonly placement: UntrustedCodePlacement;
}

type NoContainer = Exclude<RuntimeAvailability, { readonly kind: "ready" }>;

/** What the machine holds. The cage is asked about only when no inner container can be started. */
export type Found =
  | { readonly kind: "container-ready"; readonly settings: ContainerSettings }
  | { readonly kind: "no-container"; readonly why: NoContainer; readonly cage: Result<CageVerdict, CageAdmissionError> };

export const GATE = "faff container-check --gate";

const WHY =
  "This command runs code the harness did not write (a module an agent committed during a run, or a commit's own tests), and will not run it with no sandbox around it unasked.";

const noContainer = (why: NoContainer): { readonly found: string; readonly remedy: string } => {
  switch (why.kind) {
    case "no-runtime":
      return { found: "neither docker nor podman is on the PATH", remedy: "install one" };
    case "runtime-not-answering":
      return { found: `${why.runtime} is on the PATH and does not answer (${why.detail})`, remedy: "start it" };
    case "image-missing":
      return { found: `${why.runtime} has no image ${why.image}`, remedy: `pull it with ${why.runtime} pull ${why.image}, or name another image that holds node in ${IMAGE_VARIABLE}` };
    default:
      return unreachable(why, "noContainer");
  }
};

/** faff's basis when it admits the cage, and otherwise why the cage is not admitted, in words. */
const admittedBasis = (cage: Result<CageVerdict, CageAdmissionError>): Result<string, string> =>
  cage.match({
    ok: (verdict) => (verdict.kind === "admitted" ? Result.ok(verdict.basis) : Result.err(`${GATE} refused it: ${describeRefusal(verdict)}`)),
    err: (error) => Result.err(`${GATE} gave no verdict: ${describeCageAdmissionError(error)}`),
  });

export const chooseIsolation = (override: boolean, found: Found): Result<Decision, string> => {
  if (found.kind === "container-ready") {
    const { runtime, image } = found.settings;
    return Result.ok({ isolation: { kind: "container", settings: found.settings }, placement: { where: "inner-container", basis: `${runtime} answers and holds the image ${image}` } });
  }
  const container = noContainer(found.why);
  const admitted = admittedBasis(found.cage);
  if (admitted.isOk()) {
    return Result.ok({ isolation: { kind: "in-place" }, placement: { where: "admitted-cage", basis: `${container.found}; ${GATE} passed: contained (${admitted.value}), no host engine socket` } });
  }
  const refusal = admitted.error;
  if (override) return Result.ok({ isolation: { kind: "in-place" }, placement: { where: "operator-override", basis: `${container.found}; ${refusal}; ${RUN_UNSANDBOXED_FLAG} was passed` } });
  return Result.err(
    `${WHY}\nNo inner container can be started: ${container.found}.\nThis machine is not an admitted cage: ${refusal}.\n` +
      `Give it a container runtime (${container.remedy}), or run it inside a cage that passes ${GATE}. ` +
      `To run the code here all the same, with an emptied environment and no isolation, pass ${RUN_UNSANDBOXED_FLAG}.`,
  );
};

export interface Chosen extends Decision {
  readonly untrusted: UntrustedCode;
}

export interface Surroundings {
  readonly processes: ProcessRunner;
  readonly admission: CageAdmission;
  readonly environment: ReadonlyMap<string, string>;
}

/** Runs the code in place, as this user, with the hardened adapter. */
export const inPlace = (environment: ReadonlyMap<string, string>): UntrustedCode => new HostUntrustedCode(hostSettings(environment));

/** Looks for a container runtime first, and asks faff about the cage only when none is ready. */
export const chooseUntrustedCode = async (override: boolean, { processes, admission, environment }: Surroundings): Promise<Result<Chosen, string>> => {
  const user = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;
  const availability = await containerRuntime(processes, environment, user);
  const found: Found = availability.kind === "ready" ? { kind: "container-ready", settings: availability.settings } : { kind: "no-container", why: availability, cage: await admission.verdict() };
  return chooseIsolation(override, found).map((decision) => ({
    ...decision,
    untrusted: decision.isolation.kind === "container" ? new ContainerUntrustedCode(decision.isolation.settings, processes) : inPlace(environment),
  }));
};

/** What the installed-run driver adds to the session's environment, so the fake forge runs commit tests where the driver decided. */
export const choiceVariable = (isolation: Isolation): readonly [string, string] => [UNTRUSTED_CODE_VARIABLE, isolation.kind === "in-place" ? IN_PLACE : IN_CONTAINER];

/** Whether the installed-run driver told the fake forge to run the code in place. For the fake forge alone: a command an operator starts ignores the variable. */
export const inPlaceChosenIn = (environment: ReadonlyMap<string, string>): boolean => environment.get(UNTRUSTED_CODE_VARIABLE) === IN_PLACE;
