// The container a run of untrusted code is given, as the arguments to `docker run` or `podman run`.
// A pure function: the adapter only runs what this gives.

import type { UntrustedNodeRun } from "../../../application/ports/outbound/untrusted-code.ts";
import type { Maybe } from "../../../kernel/maybe.ts";

/** Where the checkout appears inside the container. */
export const CHECKOUT_IN_CONTAINER = "/checkout";

export interface ContainerLimits {
  readonly memory: string;
  readonly processes: number;
  readonly cpus: string;
  /** The size of the one writable folder outside the checkout, which lives in memory. */
  readonly scratch: string;
}

export const DEFAULT_LIMITS: ContainerLimits = { memory: "1g", processes: 256, cpus: "2", scratch: "64m" };

export interface ContainerSettings {
  /** `docker` or `podman`. */
  readonly runtime: string;
  /** An image with node on its PATH. It is never pulled by a run. */
  readonly image: string;
  /**
   * The user the code runs as, as `uid:gid`. Nothing leaves the image's user, which is right for a
   * rootless runtime: there the container's root is the unprivileged user who started it.
   */
  readonly user: Maybe<string>;
  readonly limits: ContainerLimits;
}

/**
 * - no network, and no capability;
 * - a read-only root, with a small in-memory /tmp as HOME and TMPDIR;
 * - the checkout as the only mount: read-only for a script that only loads a module, writable for a test run;
 * - no variable of the host's (the runtime passes none unless asked), and limits on memory, processes and processors;
 * - `--pull=never`, so a run makes no request to a registry;
 * - `--interactive`, so the script on standard input reaches node.
 */
export const containerArguments = (settings: ContainerSettings, run: UntrustedNodeRun, name: string): readonly string[] => [
  "run",
  "--rm",
  "--interactive",
  "--pull=never",
  "--name",
  name,
  "--network=none",
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  `--memory=${settings.limits.memory}`,
  `--memory-swap=${settings.limits.memory}`,
  `--pids-limit=${settings.limits.processes}`,
  `--cpus=${settings.limits.cpus}`,
  ...settings.user.match({ some: (user) => ["--user", user], nothing: () => [] }),
  "--tmpfs",
  `/tmp:rw,noexec,nosuid,size=${settings.limits.scratch}`,
  "--env",
  "HOME=/tmp",
  "--env",
  "TMPDIR=/tmp",
  "--mount",
  `type=bind,source=${run.checkout},target=${CHECKOUT_IN_CONTAINER}${run.confinement === "one-process-reading-the-checkout" ? ",readonly" : ""}`,
  "--workdir",
  CHECKOUT_IN_CONTAINER,
  settings.image,
  "node",
  ...run.args,
];

/** Ends a container by name, whatever state it is in. */
export const removalArguments = (name: string): readonly string[] => ["rm", "--force", name];
