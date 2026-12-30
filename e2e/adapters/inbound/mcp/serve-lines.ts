// Serves a tracker over two streams: reads requests a line at a time and writes each reply on its
// own line, in the order the requests came.

import { createInterface } from "node:readline";
import type { TrackerServer } from "./tracker-server.ts";

export const serveLines = async (server: TrackerServer, input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<void> => {
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const reply = await server.answer(line);
    if (reply.isSome()) output.write(`${reply.value}\n`);
  }
};
