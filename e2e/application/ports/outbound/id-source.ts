// Fresh identifiers are drawn outside the core, so a transition given the same id always gives the same state.

export interface IdSource {
  /** An identifier no earlier call returned. */
  fresh(): string;
}
