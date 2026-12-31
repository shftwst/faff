// Finds out whether this machine can run a container for untrusted code: a runtime on the PATH
// that answers, and the image already present. Nothing is pulled.

import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { describeProcessError } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { type ContainerSettings, DEFAULT_LIMITS } from "./container-command.ts";
import { programOnPath } from "./program-on-path.ts";

export const RUNTIMES = ["docker", "podman"] as const;

/** The image used when FAFF_E2E_SANDBOX_IMAGE names none. */
export const DEFAULT_IMAGE = "node:22-bookworm-slim";
export const IMAGE_VARIABLE = "FAFF_E2E_SANDBOX_IMAGE";

export type RuntimeAvailability =
  | { readonly kind: "ready"; readonly settings: ContainerSettings }
  | { readonly kind: "no-runtime" }
  | { readonly kind: "runtime-not-answering"; readonly runtime: string; readonly detail: string }
  | { readonly kind: "image-missing"; readonly runtime: string; readonly image: string };

const QUERY_TIMEOUT_MS = 20_000;

/** The question that tells a rootless runtime from one whose containers run as the machine's root. */
const ROOTLESS_QUERY: Readonly<Record<string, readonly string[]>> = {
  docker: ["info", "--format", "{{json .SecurityOptions}}"],
  podman: ["info", "--format", "{{.Host.Security.Rootless}}"],
};

const saysRootless = (runtime: string, answer: string): boolean => (runtime === "podman" ? answer.trim() === "true" : answer.includes("rootless"));

export const imageNamed = (environment: ReadonlyMap<string, string>): string =>
  Maybe.fromNullable(environment.get(IMAGE_VARIABLE))
    .filter((image) => image !== "")
    .unwrapOr(DEFAULT_IMAGE);

/** `user` is this program's own `uid:gid`, used when the runtime is not rootless so the code does not run as root. */
export const containerRuntime = async (processes: ProcessRunner, environment: ReadonlyMap<string, string>, user: string): Promise<RuntimeAvailability> => {
  const searchPath = environment.get("PATH") ?? "";
  const image = imageNamed(environment);
  for (const runtime of RUNTIMES) {
    if ((await programOnPath(runtime, searchPath)).isNothing()) continue;
    const ask = (args: readonly string[]) => processes.run({ program: runtime, args, cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: QUERY_TIMEOUT_MS });
    const info = await ask(ROOTLESS_QUERY[runtime] ?? ["info"]);
    if (info.isErr()) return { kind: "runtime-not-answering", runtime, detail: describeProcessError(info.error) };
    if (info.value.code !== 0) return { kind: "runtime-not-answering", runtime, detail: info.value.stderr.trim() };
    const inspected = await ask(["image", "inspect", "--format", "{{.Id}}", image]);
    if (inspected.isErr() || inspected.value.code !== 0) return { kind: "image-missing", runtime, image };
    const rootless = saysRootless(runtime, info.value.stdout);
    return { kind: "ready", settings: { runtime, image, user: rootless ? Maybe.nothing() : Maybe.some(user), limits: DEFAULT_LIMITS } };
  }
  return { kind: "no-runtime" };
};
