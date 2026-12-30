// What every command of the harness has in common: it takes its arguments and gives back what to
// print and the exit code. Only the program's entry file writes to the process.

export interface CommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface Command {
  run(args: readonly string[]): Promise<CommandOutput>;
}

/**
 * A command of run.ts: its name, its usage text, and how its adapters and use cases are put
 * together. `compose` is called only when the command is asked for, so a command that listens for
 * signals or reads the environment does so only when it runs.
 */
export interface ComposedCommand {
  readonly name: string;
  readonly usage: string;
  readonly compose: () => Command;
}

/** Ends a program with a command's output. */
export const finishWith = (output: CommandOutput): void => {
  process.stdout.write(output.stdout);
  process.stderr.write(output.stderr);
  process.exitCode = output.exitCode;
};
