// Why a record could not be read into its type. Every case names the source and, where there is one, the field.

import { unreachable } from "../../kernel/defect.ts";

export type ParseError =
  | { readonly kind: "not-json"; readonly source: string; readonly detail: string }
  | { readonly kind: "missing-field"; readonly source: string; readonly field: string }
  | { readonly kind: "wrong-type"; readonly source: string; readonly field: string; readonly expected: string };

export const describeParseError = (error: ParseError): string => {
  switch (error.kind) {
    case "not-json":
      return `${error.source} is not JSON (${error.detail})`;
    case "missing-field":
      return `${error.source} has no ${error.field}`;
    case "wrong-type":
      return `${error.source}: ${error.field} is not ${error.expected}`;
    default:
      return unreachable(error, "describeParseError");
  }
};
