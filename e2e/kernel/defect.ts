// A defect is a bug in this code, not an expected failure. It is the only thing allowed to throw,
// and only from here, so a thrown error always means "fix the harness" and never "faff failed".

export class Defect extends Error {
  override readonly name = "Defect";
}

/** Closes a switch over a union: a variant nobody handled fails compilation, and fails loudly if it is ever reached. */
export const unreachable = (value: never, context: string): never => {
  throw new Defect(`${context}: unhandled variant ${JSON.stringify(value)}`);
};
