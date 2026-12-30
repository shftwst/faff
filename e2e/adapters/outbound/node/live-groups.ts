// The process groups this program has started and nobody else will stop. A group's leader is
// detached from the terminal, so Ctrl-C does not reach it: without this, a group would outlive a
// harness the operator interrupted. While any group is listed, SIGINT, SIGTERM and SIGHUP end every
// listed group first and then end this program as the signal would have.
//
// This is the one piece of changing state in the process adapters: the list of what is running now.
// SIGKILL cannot be caught, so a harness ended that way leaves its groups to their own time limits.

const RELAYED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type Relayed = (typeof RELAYED)[number];

const live = new Set<() => void>();
const listeners = new Map<Relayed, () => void>();

const unlisten = (): void => {
  for (const [signal, listener] of listeners) process.removeListener(signal, listener);
  listeners.clear();
};

const relay = (signal: Relayed) => (): void => {
  for (const end of live) end();
  live.clear();
  unlisten();
  // Someone else listening has taken charge of ending the program; otherwise it ends as it would have.
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
};

/** Lists a group until the returned function is called. `end` must kill the group at once. */
export const whileLive = (end: () => void): (() => void) => {
  live.add(end);
  if (listeners.size === 0) {
    for (const signal of RELAYED) {
      const listener = relay(signal);
      listeners.set(signal, listener);
      process.on(signal, listener);
    }
  }
  return () => {
    live.delete(end);
    if (live.size === 0) unlisten();
  };
};
