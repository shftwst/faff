// The code of what Node threw, read without trusting its shape.

/** The system's error code, such as ENOENT, or "" when what was thrown carries none. */
export const codeOf = (thrown: unknown): string => (thrown instanceof Error && "code" in thrown && typeof thrown.code === "string" ? thrown.code : "");
