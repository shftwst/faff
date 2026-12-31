// What an API threw, as words for an error value. `Result.attempt` hands back what was thrown as
// `unknown`; this reads it without trusting its shape.

export const messageOf = (thrown: unknown): string => (thrown instanceof Error ? thrown.message : String(thrown));
