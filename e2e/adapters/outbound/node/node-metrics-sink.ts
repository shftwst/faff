// The gauges file on the local disk: written beside itself and renamed into place, and readable
// by every user. The folder is not made here. It belongs to the host's collector, and a folder
// that is missing means the setting is wrong, which the caller reports.

import type { MetricsSink } from "../../../application/ports/outbound/metrics-sink.ts";
import type { FilesError } from "../../../application/ports/outbound/suite-files.ts";
import type { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { replaceFile } from "./replace-file.ts";

const READABLE_BY_ALL = 0o644;

export class NodeMetricsSink implements MetricsSink {
  constructor() {
    Object.freeze(this);
  }

  async publish(file: string, text: string): Promise<Result<string, FilesError>> {
    return (await replaceFile(file, text, READABLE_BY_ALL)).mapErr((thrown): FilesError => ({ kind: "unwritable", path: file, detail: messageOf(thrown) }));
  }
}
