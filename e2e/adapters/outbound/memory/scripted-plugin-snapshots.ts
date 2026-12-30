// Snapshots that answer from a script, for tests that need a snapshot's facts and no repository.

import type { PluginSnapshot, PluginSnapshotError, PluginSnapshots } from "../../../application/ports/outbound/plugin-snapshot.ts";
import type { Result } from "../../../kernel/result.ts";

export interface SnapshotScript {
  readonly take: (source: string, ref: string) => Result<PluginSnapshot, PluginSnapshotError>;
  readonly discard: (snapshot: PluginSnapshot) => Result<PluginSnapshot, PluginSnapshotError>;
  readonly contentDigest: (folder: string) => Result<string, PluginSnapshotError>;
}

export class ScriptedPluginSnapshots implements PluginSnapshots {
  readonly #script: SnapshotScript;

  constructor(script: SnapshotScript) {
    this.#script = script;
    Object.freeze(this);
  }

  async take(source: string, ref: string): Promise<Result<PluginSnapshot, PluginSnapshotError>> {
    return this.#script.take(source, ref);
  }

  async discard(snapshot: PluginSnapshot): Promise<Result<PluginSnapshot, PluginSnapshotError>> {
    return this.#script.discard(snapshot);
  }

  async contentDigest(folder: string): Promise<Result<string, PluginSnapshotError>> {
    return this.#script.contentDigest(folder);
  }
}
