// The fake tracker as a program. An agent harness starts it as an MCP server:
//   node e2e/fake-tracker.ts --state <tracker.json>
// This file is its composition root: it builds the adapters and hands them to the use case.

import { serveLines } from "./adapters/inbound/mcp/serve-lines.ts";
import { stateFileFrom } from "./adapters/inbound/mcp/tracker-arguments.ts";
import { TrackerServer } from "./adapters/inbound/mcp/tracker-server.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { RandomIdSource } from "./adapters/outbound/node/random-id-source.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import { HandleTrackerCall } from "./application/use-cases/handle-tracker-call.ts";

const stateFile = stateFileFrom(process.argv.slice(2));

if (stateFile.isErr()) {
  process.stderr.write(stateFile.error);
  process.exitCode = 2;
} else {
  const tracker = new HandleTrackerCall({
    store: new NodeStateStore(TRACKER_STATE_FILE),
    stateFile: stateFile.value,
    clock: new SystemClock(),
    ids: new RandomIdSource(),
    digest: new NodeHashes(),
  });
  const served = await serveLines(new TrackerServer(tracker), process.stdin, process.stdout);
  if (served.isErr()) {
    process.stderr.write(`fake-tracker: a stream gave out: ${served.error}\n`);
    process.exitCode = 1;
  }
}
