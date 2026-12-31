// Where a long run says how far it has got, while it is still running.

export interface Progress {
  say(line: string): void;
}
