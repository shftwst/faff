// Decides where untrusted code runs only when some is first handed over, for a program that mostly
// runs none (the fake forge answers many commands and tests a commit for few of them). When the
// answer is "nowhere", the run is refused with the reason.

import type { Exit } from "../../../application/ports/outbound/process.ts";
import type { UntrustedCode, UntrustedNodeRun, UntrustedRunError } from "../../../application/ports/outbound/untrusted-code.ts";
import { Result } from "../../../kernel/result.ts";

export class UntrustedCodeOnDemand implements UntrustedCode {
  readonly #choose: () => Promise<Result<UntrustedCode, string>>;

  constructor(choose: () => Promise<Result<UntrustedCode, string>>) {
    this.#choose = choose;
    Object.freeze(this);
  }

  async runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>> {
    return (await this.#choose()).mapErr((reason): UntrustedRunError => ({ kind: "refused", reason })).andThenAsync((untrusted) => untrusted.runNode(run));
  }
}
