// Where a run's gauges are left for a collector that another program runs. The file is not one of
// the suite's own records: a collector reads it as another user, so it is readable by every user
// of the host, where the suite's own files are readable by their owner alone.

import type { Result } from "../../../kernel/result.ts";
import type { FilesError } from "../../../domain/failure/suite-files.ts";

export interface MetricsSink {
  /** Replaces the file whole, so a collector never reads half of it. The folder must be there already. */
  publish(file: string, text: string): Promise<Result<string, FilesError>>;
}
