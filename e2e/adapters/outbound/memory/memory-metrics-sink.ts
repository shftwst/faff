// A gauges file held in memory, for tests.

import type { MetricsSink } from "../../../application/ports/outbound/metrics-sink.ts";
import type { FilesError } from "../../../application/ports/outbound/suite-files.ts";
import { Result } from "../../../kernel/result.ts";

export class MemoryMetricsSink implements MetricsSink {
  /** The newest text of each file published. */
  readonly published = new Map<string, string>();
  /** Folders that are not there, to play a setting that names none. */
  readonly missingFolders = new Set<string>();

  async publish(file: string, text: string): Promise<Result<string, FilesError>> {
    const folder = file.slice(0, file.lastIndexOf("/"));
    if (this.missingFolders.has(folder)) return Result.err({ kind: "unwritable", path: file, detail: "no such folder" });
    this.published.set(file, text);
    return Result.ok(file);
  }
}
