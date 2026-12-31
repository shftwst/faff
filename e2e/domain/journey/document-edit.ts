// Changes one field of a JSON document and leaves the rest as it was, for a journey that ages a
// heartbeat or flips a status in a record faff wrote.

import { Maybe } from "../../kernel/maybe.ts";
import { fieldOf, fieldsOf } from "../json/document-value.ts";
import type { Document, DocumentValue } from "../json/document.ts";

/** The document with `value` at `path`. Each part of the path is a field name; a part that is not a document yet becomes one. */
export const withValueAt = (root: DocumentValue, path: readonly string[], value: DocumentValue): Document =>
  Maybe.first(path).match({
    nothing: (): Document => Object.fromEntries(fieldsOf(root)),
    some: (name): Document => ({
      ...Object.fromEntries(fieldsOf(root)),
      [name]: path.length === 1 ? value : withValueAt(fieldOf(root, name).unwrapOr({}), path.slice(1), value),
    }),
  });
