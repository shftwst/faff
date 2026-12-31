// What the application offers a model during a review-comment trial: one call to one of the lab's
// four tools. A call always has an answer; a refusal is words the model reads.

import type { DocumentValue } from "../../../domain/json/document.ts";
import type { JsonObject } from "../../../domain/json/shapes.ts";

export interface LabAnswer {
  readonly ok: boolean;
  readonly result: DocumentValue;
}

export interface CallLab {
  /** Serves one call in a trial's folder and adds it to the folder's events. */
  call(trialFolder: string, tool: string, args: JsonObject): Promise<LabAnswer>;
}
