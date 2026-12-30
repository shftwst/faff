// tracker.json: the tracker's state as the scorer reads it after a run. The layout is the Python
// tracker's, so stored runs and new ones read alike.

import { parseTrackerState } from "../../../domain/tracker/parse-state.ts";
import { attachmentDocument, commentDocument, issueDocument, reviewDocument } from "../../../domain/tracker/record-documents.ts";
import type { ObservedIssue, OperationRecord, TrackerState } from "../../../domain/tracker/state.ts";
import { jsonText } from "./json-text.ts";
import type { StateFileFormat } from "./state-file-format.ts";

const observedDocument = (seen: ObservedIssue): object => ({ identifier: seen.identifier, status: seen.status, open_blockers: seen.openBlockers });

const operationDocument = (operation: OperationRecord): object => {
  const call = { tool: operation.tool, arguments: operation.arguments, at: operation.at, sequence: operation.sequence };
  return operation.outcome.kind === "carried-out"
    ? { ...call, observed: operation.outcome.observed.map(observedDocument), result_id: operation.outcome.resultId, ok: true }
    : { ...call, ok: false, error: operation.outcome.error };
};

const stateDocument = (state: TrackerState): object => ({
  issues: Object.fromEntries([...state.issues].map(([key, issue]) => [key, issueDocument(issue)])),
  comments: state.comments.map(commentDocument),
  reviews: state.reviews.map(reviewDocument),
  attachments: state.attachments.map(attachmentDocument),
  labels: state.labels,
  operations: state.operations.map(operationDocument),
});

export const TRACKER_STATE_FILE: StateFileFormat<TrackerState> = {
  parse: parseTrackerState,
  render: (state) => jsonText(stateDocument(state)),
};
