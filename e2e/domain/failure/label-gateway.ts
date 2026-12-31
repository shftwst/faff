// Why the label gateway gave no answer to a question.

import { unreachable } from "../../kernel/defect.ts";

export type LabelGatewayError =
  | { readonly kind: "no-response"; readonly detail: string }
  /** The gateway said the model was loading or busy each time it was asked. */
  | { readonly kind: "busy"; readonly status: number; readonly attempts: number }
  | { readonly kind: "http-status"; readonly status: number }
  | { readonly kind: "reply-unreadable"; readonly detail: string };

export const describeLabelGatewayError = (error: LabelGatewayError): string => {
  switch (error.kind) {
    case "no-response":
      return `the gateway did not answer (${error.detail})`;
    case "busy":
      return `the gateway answered ${error.status} on each of ${error.attempts} attempts`;
    case "http-status":
      return `the gateway answered ${error.status}`;
    case "reply-unreadable":
      return `the gateway's reply could not be read (${error.detail})`;
    default:
      return unreachable(error, "describeLabelGatewayError");
  }
};
