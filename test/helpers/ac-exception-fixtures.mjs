// FAFF-1624: shared fixtures for the acceptance criterion exception ratification tests: a checklist with a
// passed row and excepted rows, a ratification file written the way `faff ac-exception ratify` writes it, and the
// stamp event line that hashes it.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { criterionTextSha256 } = require("../../plugin/skills/faff/bin/lib/ac-exception.js");

export const ISSUE = "FAFF-1624";
export const AC1 = "faff-1624#ac-1";
export const AC2 = "faff-1624#ac-2";
export const AC3 = "faff-1624#ac-3";
export const AC4 = "faff-1624#ac-4";
export const STAMP_TYPE = "ac-exception-ratification-stamp";
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const passedRow = (id = AC1) => ({
  ac: `criterion ${id} passes`, verified: "test passes", passed: true, ac_id: id, human_only: false,
  verifications: [{ kind: "test", locator: "t.mjs::it" }],
});

export const exceptedRow = (id = AC2, text = `criterion ${id} cannot be met`) => ({
  ac: text, verified: "Unverified: cannot be met", passed: false, ac_id: id, human_only: false, verifications: null,
  text_sha256: criterionTextSha256(text),
  exception: { justification: "the source has no rows", built_instead: "an empty report", recorded_at: "2027-01-01T10:00:00.000Z" },
});

export const checklist = (criteria) => ({ schema_version: 1, all_verified: criteria.every((c) => c.passed === true), criteria });
export const checklistBytes = (criteria) => Buffer.from(JSON.stringify(checklist(criteria), null, 2) + "\n");

export const entryFor = (row, checklistBuf, over = {}) => ({
  ac_id: row.ac_id, text_sha256: criterionTextSha256(row.ac), outcome: "ratified", subject: { kind: "ac-checklist", sha256: sha256(checklistBuf) },
  decided_by: "Ada Lovelace <ada@example.com>", role: "operator", authentication: "self-declared", reason: "Ada accepts it",
  decision_ref: null, recorded_at: "2027-01-02T09:00:00.000Z", ...over,
});

export const ratificationBytes = (entries, issue = ISSUE) =>
  Buffer.from(JSON.stringify({ schema_version: 1, faff_version: "0.0.0", issue, ratifications: entries }, null, 2) + "\n");

export const stampLine = (sha, issue = ISSUE, type = STAMP_TYPE) => JSON.stringify({ type, issue, data: { issue, sha256: sha } }) + "\n";
