// The parts of Markdown the scorer needs to tell prose from quoted examples.

import { Maybe } from "../../kernel/maybe.ts";

const LINE_BREAKS = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Lines as Python's `str.splitlines` gives them, so old and new reports read a comment the same way. */
export const splitLines = (text: string): readonly string[] => {
  const lines = text.split(LINE_BREAKS);
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
};

interface FenceState {
  readonly open: Maybe<string>;
  readonly rendered: readonly string[];
}

const closes = (candidate: string, open: string): boolean => candidate.startsWith(open.charAt(0)) && candidate.length >= open.length;

const step = (state: FenceState, line: string): FenceState =>
  Maybe.fromNullable(FENCE.exec(line)).match({
    some: (fence) => {
      const candidate = Maybe.fromNullable(fence[1]).unwrapOr("");
      return state.open.match({
        nothing: () => ({ open: Maybe.some(candidate), rendered: state.rendered }),
        some: (open) => (closes(candidate, open) ? { open: Maybe.nothing(), rendered: state.rendered } : state),
      });
    },
    nothing: () => (state.open.isSome() ? state : { open: state.open, rendered: [...state.rendered, line] }),
  });

/** The lines outside fenced code blocks, so a quoted example of a marker or stamp does not count as the real one. */
export const renderedLines = (body: string): readonly string[] => splitLines(body).reduce<FenceState>(step, { open: Maybe.nothing(), rendered: [] }).rendered;
