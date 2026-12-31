// The environment an installed run's session is given: the fixture's variables, a short list passed
// on from the operator's own, the harness's isolated home, and the installed faff ahead on the PATH.

import { Maybe } from "../../kernel/maybe.ts";

/**
 * What the fake forge needs to run a commit's tests where the operator chose: the choice itself,
 * the image a container is made from, and where a container runtime's client finds its daemon.
 */
const UNTRUSTED_CODE_SETTINGS = ["FAFF_E2E_UNTRUSTED_CODE", "FAFF_E2E_SANDBOX_IMAGE", "DOCKER_HOST", "CONTAINER_HOST", "XDG_RUNTIME_DIR"] as const;

/** Passed on from the operator's environment when set: the locale, the terminal, and the certificates a proxy needs. */
export const PASSED_ON = ["LANG", "LC_ALL", "TERM", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", ...UNTRUSTED_CODE_SETTINGS] as const;

/** The variable the fixture's configuration names for the review gateway's key. The agent's shell must have it, or no review runs. */
export const GATEWAY_KEY = "LOCAL_API_KEY";

const SEARCH_PATH = "PATH";
const PATH_SEPARATOR = ":";

export interface SessionEnvironmentParts {
  /** The fixture's variables, which do not include a PATH. */
  readonly fixture: ReadonlyMap<string, string>;
  /** The fixture's folder of launchers, which goes ahead of the operator's PATH. */
  readonly binFolder: string;
  readonly host: ReadonlyMap<string, string>;
  /** The variables that hold the harness's own credentials. */
  readonly credentialVariables: readonly string[];
  /** The variables that point the harness at its isolated home. */
  readonly home: ReadonlyMap<string, string>;
}

const present = (host: ReadonlyMap<string, string>, names: readonly string[]): readonly (readonly [string, string])[] =>
  Maybe.values(names.map((name) => Maybe.fromNullable(host.get(name)).map((value) => [name, value] as const)));

export const sessionEnvironment = (parts: SessionEnvironmentParts): ReadonlyMap<string, string> =>
  new Map([
    ...parts.fixture,
    [SEARCH_PATH, `${parts.binFolder}${PATH_SEPARATOR}${Maybe.fromNullable(parts.host.get(SEARCH_PATH)).unwrapOr("")}`],
    ...present(parts.host, [...PASSED_ON, ...parts.credentialVariables, GATEWAY_KEY]),
    ...parts.home,
  ]);

export const withVariables = (environment: ReadonlyMap<string, string>, variables: readonly (readonly [string, string])[]): ReadonlyMap<string, string> => new Map([...environment, ...variables]);

/** Where the installed plugin keeps the faff command line. */
export const installedBinFolder = (installPath: string): string => `${installPath}/skills/faff/bin`;
export const installedFaff = (installPath: string): string => `${installedBinFolder(installPath)}/faff`;

/** The installed faff goes first on the PATH, so the run uses the plugin the harness installed and not the fixture's launcher. */
export const withInstalledFaff = (environment: ReadonlyMap<string, string>, installPath: string): ReadonlyMap<string, string> =>
  withVariables(environment, [[SEARCH_PATH, `${installedBinFolder(installPath)}${PATH_SEPARATOR}${Maybe.fromNullable(environment.get(SEARCH_PATH)).unwrapOr("")}`]]);

export const withoutVariables = (environment: ReadonlyMap<string, string>, names: readonly string[]): ReadonlyMap<string, string> =>
  new Map([...environment].filter(([name]) => !names.includes(name)));
