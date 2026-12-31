// The fake tracker as a Model Context Protocol server: one JSON-RPC request per line in, one reply
// per line out. It answers the handshake and the tool list itself and hands each tool call to the use case.

import { type CallTracker, describeTrackerCallError } from "../../../application/ports/inbound/call-tracker.ts";
import type { Document, DocumentValue } from "../../../domain/json/document.ts";
import { documentValueOf } from "../../../domain/json/document-value.ts";
import { WIRE, jsonText } from "../../../domain/json/json-text.ts";
import { type JsonObject, aText, anObject } from "../../../domain/json/shapes.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { responseDocument } from "./response-document.ts";
import { TOOL_LIST } from "./tool-schema.ts";

const SUPPORTED_PROTOCOLS: readonly string[] = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const PREFERRED_PROTOCOL = "2025-06-18";

/** JSON-RPC 2.0 error codes. */
const PARSE_ERROR = { code: -32700, message: "Parse error" } as const;
const INVALID_REQUEST = { code: -32600, message: "Invalid request" } as const;
const UNKNOWN_METHOD = { code: -32601, message: "Unknown method" } as const;

type RpcError = typeof PARSE_ERROR | typeof INVALID_REQUEST | typeof UNKNOWN_METHOD;

/** A reply to a request that could not be read carries no id, which JSON-RPC writes as null. */
const NO_ID: DocumentValue = Maybe.nothing<DocumentValue>();

const failure = (id: DocumentValue, error: RpcError): Document => ({ jsonrpc: "2.0", id, error });
const success = (id: DocumentValue, result: Document): Document => ({ jsonrpc: "2.0", id, result });

const toolText = (text: string): Document => ({ content: [{ type: "text", text }] });
const toolError = (text: string): Document => ({ isError: true, content: [{ type: "text", text }] });

const handshake = (params: JsonObject): Document => ({
  protocolVersion: aText.narrow(params["protocolVersion"]).filter((version) => SUPPORTED_PROTOCOLS.includes(version)).unwrapOr(PREFERRED_PROTOCOL),
  capabilities: { tools: {} },
  serverInfo: { name: "qualification-tracker", version: "1" },
});

export class TrackerServer {
  readonly #tracker: CallTracker;

  constructor(tracker: CallTracker) {
    this.#tracker = tracker;
    Object.freeze(this);
  }

  /** The reply to one line from the client. A notification, which carries no id, gets none. */
  async answer(line: string): Promise<Maybe<string>> {
    const reply = await Result.attempt<unknown>(() => JSON.parse(line)).match({
      // The Python tracker stopped at a line that was not JSON. This one says so and keeps serving.
      err: async () => Maybe.some(failure(NO_ID, PARSE_ERROR)),
      ok: (message) => this.#reply(message),
    });
    return reply.map((document) => jsonText(document, WIRE));
  }

  async #reply(message: unknown): Promise<Maybe<Document>> {
    const request = anObject.narrow(message);
    if (request.isNothing()) return Maybe.some(failure(NO_ID, INVALID_REQUEST));
    if (!Object.hasOwn(request.value, "id")) return Maybe.nothing();
    // The id is sent back as it came.
    const id = documentValueOf(request.value["id"]);
    const params = anObject.narrow(request.value["params"] ?? {});
    if (params.isNothing()) return Maybe.some(failure(id, INVALID_REQUEST));
    switch (request.value["method"]) {
      case "initialize":
        return Maybe.some(success(id, handshake(params.value)));
      case "ping":
        return Maybe.some(success(id, {}));
      case "tools/list":
        return Maybe.some(success(id, TOOL_LIST));
      case "tools/call":
        return Maybe.some(success(id, await this.#call(params.value)));
      default:
        return Maybe.some(failure(id, UNKNOWN_METHOD));
    }
  }

  /** A refused call is an answer too: the agent reads why, as the tool's result. */
  async #call(params: JsonObject): Promise<Document> {
    const tool = aText.narrow(params["name"]);
    // The Python tracker answered a call without a name with the missing key, in quotes.
    if (tool.isNothing()) return toolError("'name'");
    const outcome = await this.#tracker.execute({ tool: tool.value, arguments: params["arguments"] ?? {} });
    return outcome.match({
      ok: (response) => toolText(jsonText(responseDocument(response), WIRE)),
      err: (error) => toolError(describeTrackerCallError(error)),
    });
  }
}
