// Claude Code's plugin administration: the commands that install faff from a checkout and list
// what is installed, and how the list is read.

import type { HarnessError, InstalledPlugin, PluginInstallRequest } from "../../../application/ports/outbound/agent-harness.ts";
import type { Command } from "../../../application/ports/outbound/process.ts";
import { type JsonObject, aList, aText, anObject } from "../../../domain/json/shapes.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { CLAUDE } from "./launch-command.ts";
import { messageOf } from "../../../kernel/thrown.ts";

/** The plugin's id as Claude Code lists it: the plugin, then the marketplace it came from. */
export const FAFF_PLUGIN = "faff@faff";

const TIME_LIMIT_MS = 120_000;

const administration = (request: PluginInstallRequest, args: readonly string[]): Command => ({
  program: CLAUDE,
  args: ["plugin", ...args, "--json"],
  cwd: Maybe.some(request.workingFolder),
  env: Maybe.some(Object.fromEntries(request.environment)),
  stdin: Maybe.nothing(),
  timeoutMs: TIME_LIMIT_MS,
});

export const installCommand = (request: PluginInstallRequest): Command => administration(request, ["install", "faff", "--marketplace", request.source, "--scope", "user"]);

export const listCommand = (request: PluginInstallRequest): Command => administration(request, ["list"]);

const idOf = (plugin: JsonObject): string => Maybe.fromNullable(plugin["id"]).andThen(aText.narrow).unwrapOr("(no id)");

/** Where the enabled faff plugin was installed, from the JSON `claude plugin list` printed. */
export const enabledFaff = (listed: string): Result<InstalledPlugin, HarnessError> =>
  Result.attempt<unknown>(() => JSON.parse(listed))
    .mapErr((thrown): HarnessError => ({ kind: "plugin-list-unreadable", detail: messageOf(thrown) }))
    .andThen((json) => aList.narrow(json).toResult((): HarnessError => ({ kind: "plugin-list-unreadable", detail: "it is not a list" })))
    .andThen((items) => {
      const enabled = Maybe.values(items.map(anObject.narrow)).filter((plugin) => Boolean(plugin["enabled"]));
      const faff = Maybe.fromNullable(enabled.find((plugin) => plugin["id"] === FAFF_PLUGIN));
      // The Python raised an error with no words here. This one names the plugin and what was enabled in its place.
      const notEnabled: HarnessError = { kind: "plugin-not-enabled", plugin: FAFF_PLUGIN, enabled: enabled.map(idOf) };
      return faff.toResult(() => notEnabled).andThen((plugin) =>
        Maybe.fromNullable(plugin["installPath"])
          .andThen(aText.narrow)
          .map((installPath) => ({ installPath }))
          .toResult((): HarnessError => ({ kind: "plugin-list-unreadable", detail: `${FAFF_PLUGIN} has no installPath` })),
      );
    });
