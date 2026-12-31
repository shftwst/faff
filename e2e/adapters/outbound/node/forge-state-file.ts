// forge.json: the forge's state as the scorer reads it after a run. The layout is the Python
// forge's, so stored runs and new ones read alike.

import { parseForgeState } from "../../../domain/forge/parse-state.ts";
import { checkRunDocument, mergeIntentDocument, mergeResultDocument, pullRequestDocument } from "../../../domain/forge/record-documents.ts";
import type { CallRecord, ForgeState } from "../../../domain/forge/state.ts";
import type { Document } from "../../../domain/json/document.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import type { StateFileFormat } from "./state-file-format.ts";

const callDocument = (call: CallRecord): Document => {
  const endpoint = call.endpoint.match({ some: (route) => ({ endpoint: route }), nothing: () => ({}) });
  if (call.outcome.kind === "refused") return { op: call.operation, status: 1, at: call.at, ...endpoint, error: call.outcome.error };
  const result = call.outcome.merged.match({ some: (merged) => ({ result: mergeResultDocument(merged) }), nothing: () => ({}) });
  return { op: call.operation, status: 0, at: call.at, ...endpoint, ...result };
};

const stateDocument = (state: ForgeState): Document => ({
  prs: state.pullRequests.map(pullRequestDocument),
  calls: state.calls.map(callDocument),
  merge_attempts: state.mergeAttempts,
  checks: Object.fromEntries([...state.checks].map(([revision, run]) => [revision, checkRunDocument(run)])),
  // Present only between the two steps of a merge, so the file of a finished command is as it always was.
  ...state.pendingMerge.match({ some: (intent) => ({ pending_merge: mergeIntentDocument(intent) }), nothing: () => ({}) }),
});

export const FORGE_STATE_FILE: StateFileFormat<ForgeState> = {
  parse: parseForgeState,
  render: (state) => jsonFile(stateDocument(state)),
};
