// The hashes of what an arm runs, given outright, for tests.

import type { ArmSources, ArmSourcesError } from "../../../../application/ports/outbound/arm-sources.ts";
import type { SourceHash } from "../../../../domain/decision-models/arm.ts";
import { Result } from "../../../../kernel/result.ts";

export class FixedArmSources implements ArmSources {
  readonly #harness: readonly SourceHash[];
  readonly #command: readonly SourceHash[];

  constructor(harness: readonly SourceHash[], command: readonly SourceHash[] = []) {
    this.#harness = harness;
    this.#command = command;
    Object.freeze(this);
  }

  async harness(): Promise<Result<readonly SourceHash[], ArmSourcesError>> {
    return Result.ok(this.#harness);
  }

  async command(): Promise<Result<readonly SourceHash[], ArmSourcesError>> {
    return Result.ok(this.#command);
  }
}
