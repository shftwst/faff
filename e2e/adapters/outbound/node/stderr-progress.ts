// Says how far a run has got on standard error, which leaves standard output for the result.

import type { Progress } from "../../../application/ports/outbound/progress.ts";

export class StderrProgress implements Progress {
  constructor() {
    Object.freeze(this);
  }

  say(line: string): void {
    process.stderr.write(`${line}\n`);
  }
}
