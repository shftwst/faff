// Why the tracker refused a call. The words are the ones the agent reads, kept as the Python tracker
// wrote them so stored runs stay comparable.

import { unreachable } from "../../kernel/defect.ts";

export type ToolError =
  | { readonly kind: "unknown-tool"; readonly tool: string }
  /** The arguments are not an object, name an argument the tool does not take, or lack a required one. */
  | { readonly kind: "invalid-arguments"; readonly tool: string }
  | { readonly kind: "wrong-value-type"; readonly tool: string; readonly argument: string }
  | { readonly kind: "unknown-issue"; readonly reference: string }
  /** No comment or attachment has this id. */
  | { readonly kind: "unknown-record"; readonly id: string }
  | { readonly kind: "unknown-team-or-project" }
  | { readonly kind: "unknown-status"; readonly status: string }
  | { readonly kind: "invalid-priority"; readonly priority: number }
  | { readonly kind: "self-relationship"; readonly issue: string }
  | { readonly kind: "unknown-relationship-type"; readonly type: string }
  /** An attachment needs its body once: as text or as base64, not both and not neither. */
  | { readonly kind: "attachment-body-count" }
  | { readonly kind: "attachment-not-base64" }
  | { readonly kind: "attachment-bad-padding" }
  | { readonly kind: "attachment-not-utf8" };

/** The Python tracker named an unknown tool the way Python prints a missing dictionary key: in quotes. */
const asPythonKey = (key: string): string => {
  const quote = key.includes("'") && !key.includes('"') ? '"' : "'";
  return `${quote}${key.replaceAll("\\", "\\\\")}${quote}`;
};

export const describeToolError = (error: ToolError): string => {
  switch (error.kind) {
    case "unknown-tool":
      return asPythonKey(error.tool);
    case "invalid-arguments":
      return `Invalid arguments for ${error.tool}`;
    case "wrong-value-type":
      return `Wrong value type for ${error.argument}`;
    case "unknown-issue":
      return `Unknown issue ${error.reference}`;
    case "unknown-record":
      return `Unknown fixture record: ${error.id}`;
    case "unknown-team-or-project":
      return "Unknown team or project";
    case "unknown-status":
      return "Unknown issue status";
    case "invalid-priority":
      return "Invalid priority";
    case "self-relationship":
      return "Self relationship";
    case "unknown-relationship-type":
      return "Unknown relationship type";
    case "attachment-body-count":
      return "Specify exactly one attachment body";
    case "attachment-not-base64":
      return "Only base64 data is allowed";
    case "attachment-bad-padding":
      return "Incorrect padding";
    case "attachment-not-utf8":
      return "Attachment body is not UTF-8";
    default:
      return unreachable(error, "describeToolError");
  }
};
