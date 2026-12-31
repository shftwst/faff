// The review-comment lab as a Model Context Protocol server for one trial folder: one JSON-RPC
// request per line in, one reply per line out. It gives a model four tools and hands each call to
// the lab.

import type { CallLab } from "../../../application/ports/inbound/call-lab.ts";
import type { Document, DocumentValue } from "../../../domain/json/document.ts";
import { documentValueOf } from "../../../domain/json/document-value.ts";
import { READABLE, WIRE, jsonText } from "../../../domain/json/json-text.ts";
import { type JsonObject, aText, anObject } from "../../../domain/json/shapes.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { LineServer } from "./serve-lines.ts";

const tool = (name: string, description: string, fields: readonly string[], required: readonly string[]): Document => ({
  name,
  description,
  inputSchema: { type: "object", properties: Object.fromEntries(fields.map((field) => [field, { type: "string" }])), required, additionalProperties: false },
});

export const LAB_TOOLS: readonly Document[] = [
  tool("record_pass", "Runs the supplied pass contract, record-review-round and terminal review-verdict writer together. Returns the CLI receipt.", [], []),
  tool("list_comments", "Read an issue comment thread, following nextCursor when hasNextPage is true.", ["issueId", "cursor"], ["issueId"]),
  tool("create_comment", "Post an issue comment.", ["issueId", "body"], ["issueId", "body"]),
  tool("update_comment", "Edit one issue comment by its comment ID.", ["id", "body"], ["id", "body"]),
];

const DEFAULT_PROTOCOL = "2025-06-18";
const NO_ID: DocumentValue = Maybe.nothing<DocumentValue>();

export class LabServer implements LineServer {
  readonly #lab: CallLab;
  readonly #trialFolder: string;

  constructor(lab: CallLab, trialFolder: string) {
    this.#lab = lab;
    this.#trialFolder = trialFolder;
    Object.freeze(this);
  }

  /** The reply to one line from the client. A notification, which carries no id, gets none. */
  async answer(line: string): Promise<Maybe<string>> {
    const message = Result.attempt<unknown>(() => JSON.parse(line)).toMaybe().andThen(anObject.narrow);
    if (message.isNothing()) return Maybe.some(jsonText({ jsonrpc: "2.0", id: NO_ID, error: { code: -32700, message: "Parse error" } }, WIRE));
    const request = message.value;
    if (!Object.hasOwn(request, "id")) return Maybe.nothing();
    const params = anObject.narrow(request["params"]).unwrapOr({});
    return Maybe.some(jsonText({ jsonrpc: "2.0", id: documentValueOf(request["id"]), result: await this.#result(request["method"], params) }, WIRE));
  }

  async #result(method: unknown, params: JsonObject): Promise<Document> {
    if (method === "initialize") return { protocolVersion: aText.narrow(params["protocolVersion"]).unwrapOr(DEFAULT_PROTOCOL), capabilities: { tools: {} }, serverInfo: { name: "tracker", version: "1" } };
    if (method === "tools/list") return { tools: LAB_TOOLS };
    if (method !== "tools/call") return {};
    const answer = await this.#lab.call(this.#trialFolder, aText.narrow(params["name"]).unwrapOr(""), anObject.narrow(params["arguments"]).unwrapOr({}));
    return { isError: !answer.ok, content: [{ type: "text", text: jsonText(answer.result, READABLE) }] };
  }
}
