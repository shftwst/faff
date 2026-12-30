// What was wrong with a provider's answer, as a value. It names the fault and never holds the
// answer itself: a run file and an operator's screen may show these words, and neither may show a
// provider's reply.

import { unreachable } from "../../../kernel/defect.ts";
import type { ParseError } from "../../json/parse-error.ts";

export type ReplyFault =
  /** The text is not JSON. `cause` says where the parser stopped. Its detail may quote the text, so it is kept as a value and left out of the words below. */
  | { readonly kind: "not-json"; readonly cause: ParseError }
  | { readonly kind: "not-an-object" }
  | { readonly kind: "model-differs" }
  /** A program's result named another model than the one asked for, or more than one. */
  | { readonly kind: "models-differ" }
  | { readonly kind: "unsuccessful-result" }
  | { readonly kind: "not-one-turn" }
  | { readonly kind: "no-verdict" }
  | { readonly kind: "verdict-not-a-choice" }
  | { readonly kind: "probabilities-not-a-distribution" }
  | { readonly kind: "confidence-out-of-range" }
  | { readonly kind: "label-invalid" }
  | { readonly kind: "usage-not-an-object" }
  | { readonly kind: "token-counters-missing" }
  | { readonly kind: "counter-not-a-count"; readonly counter: string }
  | { readonly kind: "cost-not-a-number" }
  | { readonly kind: "no-choices" }
  | { readonly kind: "not-one-completed-choice" }
  | { readonly kind: "choice-without-message" }
  /** The message holds a tool call, a function call or a refusal in place of an answer. */
  | { readonly kind: "not-a-decision" }
  | { readonly kind: "message-without-text" }
  | { readonly kind: "message-not-json" }
  | { readonly kind: "message-not-a-label" }
  | { readonly kind: "label-not-an-answer" };

/** The words follow the provider's name, as in "TypeSafe returned a different model". */
export const describeReplyFault = (fault: ReplyFault): string => {
  switch (fault.kind) {
    case "not-json":
      return "sent a reply that is not JSON";
    case "not-an-object":
      return "sent a reply that is not an object";
    case "model-differs":
      return "returned a different model";
    case "models-differ":
      return "returned a different or additional model";
    case "unsuccessful-result":
      return "returned an unsuccessful result";
    case "not-one-turn":
      return "did not finish in a single turn";
    case "no-verdict":
      return "sent no verdict answer";
    case "verdict-not-a-choice":
      return "sent a verdict that is not a choice of supported, contradicted or insufficient";
    case "probabilities-not-a-distribution":
      return "sent probabilities that are not a distribution over the three answers led by its choice";
    case "confidence-out-of-range":
      return "sent a confidence that is not a number from 0 to 1";
    case "label-invalid":
      return "returned an invalid label";
    case "usage-not-an-object":
      return "sent usage that is not an object";
    case "token-counters-missing":
      return "sent no input and output token counters";
    case "counter-not-a-count":
      return `sent a ${fault.counter} counter that is not a whole number of zero or more`;
    case "cost-not-a-number":
      return "sent a cost that is not a number of zero or more";
    case "no-choices":
      return "sent no list of choices";
    case "not-one-completed-choice":
      return "did not send one completed choice";
    case "choice-without-message":
      return "sent a choice with no message";
    case "not-a-decision":
      return "did not return a decision";
    case "message-without-text":
      return "sent a message with no text";
    case "message-not-json":
      return "sent a message that is not JSON";
    case "message-not-a-label":
      return "sent a message that is not exactly a label";
    case "label-not-an-answer":
      return "sent a label that is not supported, contradicted or insufficient";
    default:
      return unreachable(fault, "describeReplyFault");
  }
};
