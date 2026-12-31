// The answer to a command line that still carries the flag's former name.

import { RETIRED_HOST_FLAG, RUN_UNSANDBOXED_FLAG } from "../../../application/ports/outbound/untrusted-code.ts";
import { hasFlag } from "../../../domain/command-line/flags.ts";
import { Maybe } from "../../../kernel/maybe.ts";

/** The words to print, with the usage, when the former name is among the arguments. */
export const retiredFlagNotice = (args: readonly string[]): Maybe<string> =>
  hasFlag(args, RETIRED_HOST_FLAG)
    ? Maybe.some(`${RETIRED_HOST_FLAG} is not a flag any more. Pass ${RUN_UNSANDBOXED_FLAG}: it runs the code with no sandbox around it, where no inner container can be started and the machine is not an admitted cage.\n`)
    : Maybe.nothing();
