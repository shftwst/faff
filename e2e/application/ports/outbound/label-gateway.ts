// The local model gateway's decision route, which gives a probability for each option of a question.

import type { Result } from "../../../kernel/result.ts";
import type { Document } from "../../../domain/json/document.ts";
import type { JsonObject } from "../../../domain/json/shapes.ts";
import type { LabelGatewayError } from "../../../domain/failure/label-gateway.ts";

export { type LabelGatewayError, describeLabelGatewayError } from "../../../domain/failure/label-gateway.ts";

export interface LabelGateway {
  /** Sends one question and gives back the reply as it was read. */
  ask(body: Document): Promise<Result<JsonObject, LabelGatewayError>>;
}
