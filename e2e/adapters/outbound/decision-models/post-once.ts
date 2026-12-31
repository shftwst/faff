// Sends one HTTP POST and gives back the text of the answer. A redirect is never followed: the
// request carries a key and a packet, and they go only to the address that was asked.

import type { HttpPost } from "../../../domain/decision-models/providers/http-post.ts";
import type { NoResponse } from "../../../domain/decision-models/decision-failure.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export type PostFailure = { readonly kind: "no-response"; readonly cause: NoResponse } | { readonly kind: "redirected" } | { readonly kind: "http-status"; readonly status: number };

const TIMED_OUT = "TimeoutError";

/** What fetch threw, kept: whether it was the time limit, and its message with the message of the system error under it. */
const noResponse = (phase: NoResponse["phase"], thrown: unknown): PostFailure => {
  const under = thrown instanceof Error && thrown.cause !== undefined ? `: ${messageOf(thrown.cause)}` : "";
  return { kind: "no-response", cause: { phase, timedOut: thrown instanceof Error && thrown.name === TIMED_OUT, detail: `${messageOf(thrown)}${under}` } };
};

const REDIRECTS: readonly number[] = [301, 302, 303, 307, 308];

export const postOnce = async (post: HttpPost, timeoutMs: number): Promise<Result<string, PostFailure>> => {
  const sent = await Result.attemptAsync(() =>
    fetch(post.url, { method: "POST", headers: post.headers.map(([name, value]): [string, string] => [name, value]), body: post.body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) }),
  );
  if (sent.isErr()) return Result.err(noResponse("sending", sent.error));
  const response = sent.value;
  const refusal: PostFailure | undefined =
    REDIRECTS.includes(response.status) && response.headers.has("location") ? { kind: "redirected" } : response.status < 200 || response.status >= 300 ? { kind: "http-status", status: response.status } : undefined;
  if (refusal !== undefined) {
    await Result.attemptAsync(async () => response.body?.cancel());
    return Result.err(refusal);
  }
  return (await Result.attemptAsync(() => response.text())).mapErr((thrown) => noResponse("reading", thrown));
};
