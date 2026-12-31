// Serves a tracker over two streams: reads requests a line at a time and writes each reply on its
// own line, in the order the requests came.

import { createInterface } from "node:readline";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { TrackerServer } from "./tracker-server.ts";

/** The number of replies written when the input ended, or why a stream gave out before that. */
export const serveLines = async (server: TrackerServer, input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<Result<number, string>> => {
  const served = await Result.attemptAsync(async () => {
    let replies = 0;
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      const reply = await server.answer(line);
      if (reply.isNothing()) continue;
      output.write(`${reply.value}\n`);
      replies += 1;
    }
    return replies;
  });
  return served.mapErr(messageOf);
};
