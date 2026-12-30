// Turns SIGTERM and SIGINT into a request to stop, in place of ending the program at once, so a
// run can stop what it started and write its report.

import type { Interruption } from "../../../application/ports/outbound/interruption.ts";

export class NodeInterruption implements Interruption {
  readonly #controller: AbortController;

  private constructor(controller: AbortController) {
    this.#controller = controller;
    Object.freeze(this);
  }

  /** From here on the two signals no longer end the program by themselves. */
  static listening(): NodeInterruption {
    const controller = new AbortController();
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => controller.abort());
    return new NodeInterruption(controller);
  }

  /** For the adapters that must stop what they are running when the request comes. */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  requested(): boolean {
    return this.#controller.signal.aborted;
  }
}
