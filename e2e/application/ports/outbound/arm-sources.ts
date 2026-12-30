// Reads what an arm runs, as hashes, for the arm's identity. The rule for what is covered is
// written in domain/decision-models/arm.ts.

import type { Result } from "../../../kernel/result.ts";
import type { Provider, SourceHash } from "../../../domain/decision-models/arm.ts";

export interface ArmSourcesError {
  readonly kind: "source-unreadable";
  readonly path: string;
  readonly detail: string;
}

export const describeArmSourcesError = (error: ArmSourcesError): string => `${error.path}, which the arm runs, could not be read (${error.detail})`;

export interface ArmSources {
  /** The harness's own modules for a provider: those that run an arm and the provider's adapter, with all they import. */
  harness(provider: Provider): Promise<Result<readonly SourceHash[], ArmSourcesError>>;
  /** What an external command runs: the program, the files its arguments name, and the modules those import. */
  command(argv: readonly string[]): Promise<Result<readonly SourceHash[], ArmSourcesError>>;
}
