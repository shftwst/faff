import assert from "node:assert/strict";
import { test } from "node:test";
import { describeHarnessError } from "../../../application/ports/outbound/agent-harness.ts";
import { enabledFaff, installCommand, listCommand } from "./plugin-commands.ts";

const REQUEST = { source: "/snapshot/source", workingFolder: "/run/repo", environment: new Map([["HOME", "/scratch/home"]]) };
const refusal = (listed: string): string => enabledFaff(listed).match({ ok: (plugin) => `installed at ${plugin.installPath}`, err: describeHarnessError });

test("the plugin is installed for the user from the snapshot, and both commands ask for JSON in the run's working folder", () => {
  const install = installCommand(REQUEST);
  assert.deepEqual([install.program, install.args], ["claude", ["plugin", "install", "faff", "--marketplace", "/snapshot/source", "--scope", "user", "--json"]]);
  assert.deepEqual(listCommand(REQUEST).args, ["plugin", "list", "--json"]);
  assert.deepEqual([install.cwd.unwrapOr(""), install.env.unwrapOr({}), install.timeoutMs], ["/run/repo", { HOME: "/scratch/home" }, 120_000]);
});

test("the enabled faff plugin's install path is read from the list", () => {
  const listed = JSON.stringify([{ id: "other@market", enabled: true, installPath: "/x" }, { id: "faff@faff", enabled: true, installPath: "/scratch/claude/plugins/faff" }]);
  assert.equal(refusal(listed), "installed at /scratch/claude/plugins/faff");
});

test("a list with no enabled faff says so, and names what was enabled", () => {
  assert.equal(refusal("[]"), "the plugin list has no enabled faff@faff; enabled: none");
  assert.equal(refusal(JSON.stringify([{ id: "faff@faff", enabled: false, installPath: "/x" }, { id: "other@market", enabled: true }])), "the plugin list has no enabled faff@faff; enabled: other@market");
});

test("a list that is not JSON, is not a list, or gives faff no install path is unreadable", () => {
  for (const listed of ["Installed 1 plugin", '{"plugins": []}', JSON.stringify([{ id: "faff@faff", enabled: true }])]) {
    assert.match(refusal(listed), /^the harness's plugin list could not be read \(/);
  }
});
