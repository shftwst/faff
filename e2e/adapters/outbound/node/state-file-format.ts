// How a state is held in its file: read with the domain's parser, written as JSON text.

import type { ParseError } from "../../../domain/evidence/parse-error.ts";
import type { Result } from "../../../kernel/result.ts";

export interface StateFileFormat<State> {
  /** `source` names the file in an error. */
  readonly parse: (source: string, text: string) => Result<State, ParseError>;
  readonly render: (state: State) => string;
}
