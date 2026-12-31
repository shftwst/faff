// A label gateway that asks nothing: it answers from a function and keeps each request, for tests.

import type { LabelGateway, LabelGatewayError } from "../../../application/ports/outbound/label-gateway.ts";
import type { Document } from "../../../domain/json/document.ts";
import type { JsonObject } from "../../../domain/json/shapes.ts";
import type { Result } from "../../../kernel/result.ts";

export class ScriptedLabelGateway implements LabelGateway {
  readonly asked: Document[] = [];
  readonly #answer: (body: Document) => Result<JsonObject, LabelGatewayError>;

  constructor(answer: (body: Document) => Result<JsonObject, LabelGatewayError>) {
    this.#answer = answer;
  }

  async ask(body: Document): Promise<Result<JsonObject, LabelGatewayError>> {
    this.asked.push(body);
    return this.#answer(body);
  }
}
