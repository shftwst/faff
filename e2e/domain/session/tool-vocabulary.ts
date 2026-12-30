// The names an agent harness gives the tools the metrics tell apart. Each harness adapter supplies its own.

export interface ToolVocabulary {
  /** Runs a shell command. */
  readonly shell: readonly string[];
  /** Hands work to a worker, whose responses then carry the call's id as their parent. */
  readonly dispatch: readonly string[];
  readonly fileRead: readonly string[];
  readonly taskBookkeeping: readonly string[];
  readonly trackerReads: readonly string[];
}

export const isNamed = (names: readonly string[], name: string): boolean => names.includes(name);
