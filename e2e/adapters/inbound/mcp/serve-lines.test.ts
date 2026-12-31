import assert from "node:assert/strict";
import { PassThrough, Readable } from "node:stream";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { serveLines } from "./serve-lines.ts";
import { TrackerServer } from "./tracker-server.ts";

const server = new TrackerServer({ execute: async () => Result.err({ kind: "tracker-not-initialised" }) });

const written = (output: PassThrough): string => Maybe.fromNullable(output.read()).map(String).unwrapOr("");

test("each request line gets its reply on a line of its own, a notification gets none, and the count of replies comes back", async () => {
  const output = new PassThrough();
  const served = await serveLines(server, Readable.from(['{"jsonrpc":"2.0","id":1,"method":"ping"}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"ping"}\n']), output);
  assert.deepEqual(served.match({ ok: (replies) => replies, err: () => -1 }), 2);
  assert.equal(written(output), '{"jsonrpc": "2.0", "id": 1, "result": {}}\n{"jsonrpc": "2.0", "id": 2, "result": {}}\n');
});

test("an input stream that gives out is an error value, not an exception", async () => {
  const failing = new Readable({
    read() {
      this.destroy(new Error("the pipe closed"));
    },
  });
  const served = await serveLines(server, failing, new PassThrough());
  assert.equal(served.match({ ok: () => "", err: (reason) => reason }), "the pipe closed");
});
