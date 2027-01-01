// The harness's own commands as one program: dispatches by the command's name, and prints the usage
// of every command when the name is not one of them. Each command is composed in its own
// compose-<command>.ts beside this file. The two fakes and the chat adapter are programs of their
// own (fake-tracker.ts, fake-gh.ts, chat-adapter.ts), because faff and the study start them.

import { type CommandOutput, finishWith } from "./adapters/inbound/cli/command.ts";
import { EXIT_CODES } from "./adapters/inbound/cli/score-command.ts";
import { ANALYSE } from "./compose-analyse.ts";
import { DAILY_SUITE } from "./compose-daily-suite.ts";
import { DECISION_MODELS } from "./compose-decision-models.ts";
import { FIXTURE } from "./compose-fixture.ts";
import { INSTALLED_RUN } from "./compose-installed-run.ts";
import { JOURNEYS_COMMAND } from "./compose-journeys.ts";
import { SCENARIO_TRIAL } from "./compose-scenario-trial.ts";
import { SCORE } from "./compose-score.ts";
import { WORKFLOW_SUITE } from "./compose-workflow-suite.ts";
import { Maybe } from "./kernel/maybe.ts";

const COMMANDS = [SCORE, FIXTURE, INSTALLED_RUN, ANALYSE, WORKFLOW_SUITE, DECISION_MODELS, DAILY_SUITE, SCENARIO_TRIAL, JOURNEYS_COMMAND];

const USAGE = COMMANDS.map((command) => command.usage).join("\n");

const [named, ...rest] = process.argv.slice(2);

finishWith(
  await Maybe.fromNullable(named)
    .andThen((name) => Maybe.fromNullable(COMMANDS.find((command) => command.name === name)))
    .match({
    some: (command) => command.compose().run(rest),
    nothing: async (): Promise<CommandOutput> => ({ exitCode: EXIT_CODES.usage, stdout: "", stderr: USAGE }),
  }),
);
