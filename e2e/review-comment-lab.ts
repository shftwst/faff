// The review-comment lab as a program. A trial's model session starts it as an MCP server:
//   node e2e/review-comment-lab.ts <trial folder>
// This file is its composition root: it builds the adapters and hands them to the lab.

import { LabServer } from "./adapters/inbound/mcp/lab-server.ts";
import { serveLines } from "./adapters/inbound/mcp/serve-lines.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "./adapters/outbound/node/node-suite-files.ts";
import { ReviewCommentLab } from "./application/use-cases/review-comment-lab.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { Maybe } from "./kernel/maybe.ts";

const [trialFolder, ...extra] = process.argv.slice(2);
const named = Maybe.fromNullable(trialFolder).filter(() => extra.length === 0);

if (named.isNothing()) {
  process.stderr.write("usage: review-comment-lab <trial folder>\n");
  process.exitCode = 2;
} else {
  const lab = new ReviewCommentLab(new NodeSuiteFiles(), new NodeProcessRunner(), Maybe.fromNullable(hostEnvironment().get("PATH")).unwrapOr(""));
  const served = await serveLines(new LabServer(lab, named.value), process.stdin, process.stdout);
  if (served.isErr()) {
    process.stderr.write(`review-comment-lab: a stream gave out: ${served.error}\n`);
    process.exitCode = 1;
  }
}
