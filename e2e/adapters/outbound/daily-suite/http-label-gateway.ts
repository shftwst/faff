// The local model gateway's decision route, POST /v1/systemone, over HTTP. The server builds the
// model's prompt, so nothing here holds a prompt format. When the gateway says the model is loading
// or busy, the question is asked again after a wait, a fixed number of times.

import type { LabelGateway, LabelGatewayError } from "../../../application/ports/outbound/label-gateway.ts";
import type { Document } from "../../../domain/json/document.ts";
import { WIRE, jsonText } from "../../../domain/json/json-text.ts";
import { type JsonObject, anObject } from "../../../domain/json/shapes.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export const DECISION_ROUTE = "/v1/systemone";
/** Milliseconds to wait before each further attempt while the gateway says the model is busy. */
export const BUSY_WAITS_MS: readonly number[] = [5000, 20_000, 60_000];
const BUSY: readonly number[] = [429, 502, 503];
const REQUEST_TIMEOUT_MS = 120_000;

export interface GatewaySettings {
  readonly baseUrl: string;
  readonly key: string;
  readonly busyWaitsMs: readonly number[];
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpLabelGateway implements LabelGateway {
  readonly #settings: GatewaySettings;

  constructor(settings: GatewaySettings) {
    this.#settings = settings;
    Object.freeze(this);
  }

  async ask(body: Document): Promise<Result<JsonObject, LabelGatewayError>> {
    const { baseUrl, key, busyWaitsMs } = this.#settings;
    const attempts = busyWaitsMs.length + 1;
    for (let attempt = 1; ; attempt += 1) {
      // A redirect is never followed: the request carries the key.
      const sent = await Result.attemptAsync(() =>
        fetch(baseUrl.replace(/\/+$/, "") + DECISION_ROUTE, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": key, authorization: `Bearer ${key}` },
          body: jsonText(body, WIRE),
          redirect: "manual",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
      );
      if (sent.isErr()) return Result.err({ kind: "no-response", detail: messageOf(sent.error) });
      const response = sent.value;
      if (response.status >= 200 && response.status < 300) {
        const read = await Result.attemptAsync(async (): Promise<unknown> => JSON.parse(await response.text()));
        return read
          .mapErr((thrown): LabelGatewayError => ({ kind: "reply-unreadable", detail: messageOf(thrown) }))
          .andThen((reply) => anObject.narrow(reply).toResult((): LabelGatewayError => ({ kind: "reply-unreadable", detail: "it is not a JSON object" })));
      }
      await Result.attemptAsync(async () => response.body?.cancel());
      if (!BUSY.includes(response.status)) return Result.err({ kind: "http-status", status: response.status });
      const pause = busyWaitsMs[attempt - 1];
      if (pause === undefined) return Result.err({ kind: "busy", status: response.status, attempts });
      await wait(pause);
    }
  }
}

/** A gateway for a host that has none set. It is never asked, because the label step runs only when a gateway is set. */
export class NoLabelGateway implements LabelGateway {
  constructor() {
    Object.freeze(this);
  }

  async ask(): Promise<Result<JsonObject, LabelGatewayError>> {
    return Result.err({ kind: "no-response", detail: "LOCAL_BASE_URL is not set" });
  }
}
