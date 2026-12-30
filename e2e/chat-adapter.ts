// The composition root of the chat adapter, a program of its own: the decision-model study starts
// it once for each packet when an arm is collected with
//   --provider external --command '["node", "<this file>", "--endpoint", "<Chat Completions URL>"]'
// It reads one request on standard input and prints one decision. A key for the endpoint, when it
// needs one, is read from DECISION_CHAT_API_KEY.

import { readFileSync } from "node:fs";
import { finishWith } from "./adapters/inbound/cli/command.ts";
import { ChatAdapterCommand } from "./adapters/inbound/cli/chat-adapter-command.ts";
import { ChatCompletionsDecisionModel } from "./adapters/outbound/decision-models/chat-completions-decision-model.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";

const environment = hostEnvironment();
const command = new ChatAdapterCommand((endpoint) => new ChatCompletionsDecisionModel(endpoint, environment));

finishWith(await command.run(process.argv.slice(2), () => readFileSync(0, "utf8")));
