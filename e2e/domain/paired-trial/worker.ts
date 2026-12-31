// How a trial's model session is started: which model id a name stands for, the command line, the
// environment, and where the sign-in comes from. A session runs with a home of its own and is
// handed only what is listed here.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { aNumber, at, objectAt, present, textAt } from "../daily-suite/loose.ts";

/** Names accepted for a hosted model. Anything else is passed on as a model id. */
const MODEL_IDS: ReadonlyMap<string, string> = new Map([
  ["opus", "claude-opus-5-5"],
  ["sonnet", "sonnet"],
  ["haiku", "haiku"],
]);

/** A model a trial runs on: its name in records, the id the session is started with, and whether the local gateway serves it. */
export interface TrialModel {
  readonly name: string;
  readonly id: string;
  readonly local: boolean;
}

export const hostedModel = (name: string): TrialModel => ({ name, id: Maybe.fromNullable(MODEL_IDS.get(name)).unwrapOr(name), local: false });
export const localModel = (name: string, served: string): TrialModel => ({ name, id: served, local: true });

export const LAB_SERVER = "lab";

export interface SessionLimits {
  readonly maxTurns: number;
}

export const sessionArguments = (model: TrialModel, mcpConfig: string, tools: readonly string[], limits: SessionLimits): readonly string[] => [
  "-p",
  "--model", model.id,
  "--tools", "",
  "--mcp-config", mcpConfig,
  "--strict-mcp-config",
  "--allowedTools", tools.map((tool) => `mcp__${LAB_SERVER}__${tool}`).join(","),
  "--permission-mode", "dontAsk",
  "--setting-sources", "user",
  "--no-session-persistence",
  "--max-turns", String(limits.maxTurns),
  "--output-format", "stream-json",
  "--verbose",
];

const PASSED_THROUGH = ["PATH", "TERM", "LANG", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"] as const;

export const OAUTH_TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";
export const GATEWAY_URL = "LOCAL_BASE_URL";
export const GATEWAY_KEY = "LOCAL_API_KEY";

/** How a session signs in: the hosted models with the operator's token, a local model with the gateway's address and key. */
export interface Credentials {
  readonly token: Maybe<string>;
  readonly gateway: Maybe<{ readonly url: string; readonly key: string }>;
}

type Environment = ReadonlyMap<string, string>;
const set = (environment: Environment, name: string): Maybe<string> => Maybe.fromNullable(environment.get(name)).filter((value) => value !== "");

/**
 * The sign-in a run has. The token comes from the environment, or from a login file's text when
 * that holds an access token with ten minutes or more left. The value is never printed or kept in a record.
 */
export const credentialsFrom = (environment: Environment, loginFiles: readonly JsonObject[], now: number): Credentials => {
  const fromLogin = (login: JsonObject): Maybe<string> => {
    const oauth = objectAt(login, "claudeAiOauth");
    const expires = at(oauth, "expiresAt", aNumber).unwrapOr(0);
    return textAt(oauth, "accessToken").filter((token) => token !== "" && (expires === 0 || expires > now + 600_000));
  };
  return {
    token: set(environment, OAUTH_TOKEN).orElse(() => Maybe.first(Maybe.values(loginFiles.map(fromLogin)))),
    gateway: set(environment, GATEWAY_URL).map((url) => ({ url, key: set(environment, GATEWAY_KEY).unwrapOr("local") })),
  };
};

/** The folders a login file may be in, given the environment. */
export const loginFolders = (environment: Environment): readonly string[] => [...Maybe.values([set(environment, "CLAUDE_CONFIG_DIR"), set(environment, "HOME").map((home) => `${home}/.claude`)])];
export const LOGIN_FILE = ".credentials.json";

/** Every secret a run holds, so each can be taken out of what is kept. */
export const secretsOf = (credentials: Credentials): readonly string[] => [...Maybe.values([credentials.token, credentials.gateway.map((gateway) => gateway.key)])].filter((secret) => secret !== "local");

export const redactor = (secrets: readonly string[]) => (text: string): string => secrets.reduce((kept, secret) => kept.replaceAll(secret, "[redacted]"), text);

/** The environment of one session. Nothing when the model's sign-in is not there. */
export const sessionEnvironment = (environment: Environment, home: string, model: TrialModel, credentials: Credentials): Maybe<Readonly<Record<string, string>>> => {
  const base = {
    ...Object.fromEntries(PASSED_THROUGH.flatMap((name) => present(Maybe.fromNullable(environment.get(name)).map((value) => [name, value] as const)))),
    HOME: home,
    CLAUDE_CONFIG_DIR: `${home}/cfg`,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  };
  return model.local
    ? credentials.gateway.map((gateway) => ({ ...base, ANTHROPIC_BASE_URL: gateway.url, ANTHROPIC_AUTH_TOKEN: gateway.key, CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1" }))
    : credentials.token.map((token) => ({ ...base, [OAUTH_TOKEN]: token }));
};
