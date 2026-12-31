// Where each record lives inside a run folder.

import type { TicketKey } from "../../domain/scenario/ticket.ts";
import type { RunFile } from "../ports/outbound/run-store.ts";

const RUNS = "repo/.faff/runs";

export class RunLayout {
  readonly #runFolder: string;

  constructor(runFolder: string) {
    this.#runFolder = runFolder;
    Object.freeze(this);
  }

  #file(path: string): RunFile {
    return { runFolder: this.#runFolder, path };
  }

  root(): RunFile {
    return this.#file("");
  }

  invocation(): RunFile {
    return this.#file("invocation.json");
  }

  identity(): RunFile {
    return this.#file("identity.json");
  }

  tracker(): RunFile {
    return this.#file("tracker.json");
  }

  forge(): RunFile {
    return this.#file("forge.json");
  }

  /** The driver's record of what the agent's session did. */
  session(): RunFile {
    return this.#file("session.json");
  }

  /** The response timeline: one line for each response seen while the session ran. */
  responses(): RunFile {
    return this.#file("responses.jsonl");
  }

  /** The driver's own scoring of its run: every check, and the gates alone. */
  score(): RunFile {
    return this.#file("score.json");
  }

  workflow(): RunFile {
    return this.#file("workflow.json");
  }

  /** The git folder of the working copy. */
  repositoryGitFolder(): RunFile {
    return this.#file("repo/.git");
  }

  /** The bare repository the fixture's pull requests were merged into. */
  origin(): RunFile {
    return this.#file("origin.git");
  }

  /** The working copy faff ran in. */
  repository(): RunFile {
    return this.#file("repo");
  }

  /** The programs the fixture puts on the run's PATH. */
  bin(): RunFile {
    return this.#file("bin");
  }

  launcher(name: string): RunFile {
    return this.#file(`bin/${name}`);
  }

  /** Where faff makes its worktrees. */
  worktrees(): RunFile {
    return this.#file("worktrees");
  }

  /** The file that tells an agent harness how to start the tracker. */
  trackerServerConfig(): RunFile {
    return this.#file("mcp.json");
  }

  runs(): RunFile {
    return this.#file(RUNS);
  }

  run(run: string): RunFile {
    return this.#file(`${RUNS}/${run}`);
  }

  ledger(run: string): RunFile {
    return this.#file(`${RUNS}/${run}/run-ledger.json`);
  }

  events(run: string): RunFile {
    return this.#file(`${RUNS}/${run}/events.jsonl`);
  }

  scopeFilingNote(run: string): RunFile {
    return this.#file(`${RUNS}/${run}/discovered-scope-filed.md`);
  }

  waveRecord(run: string, wave: string): RunFile {
    return this.#file(`${RUNS}/${run}/${wave}/run-done.json`);
  }

  discoveredScope(run: string, ticket: TicketKey): RunFile {
    return this.#file(`${RUNS}/${run}/${ticket}/discovered-scope.json`);
  }

  mergeRecord(run: string, ticket: TicketKey): RunFile {
    return this.#file(`${RUNS}/${run}/${ticket}/merge-record.json`);
  }

  humanOnlyChecks(run: string, ticket: TicketKey): RunFile {
    return this.#file(`${RUNS}/${run}/${ticket}/human-only-acs.json`);
  }

  prepMarker(ticket: TicketKey): RunFile {
    return this.#file(`repo/.faff/prep/${ticket}.json`);
  }

  capturedSpec(ticket: TicketKey): RunFile {
    return this.#file(`repo/.faff/graft/${ticket}/captured-spec.md`);
  }
}
