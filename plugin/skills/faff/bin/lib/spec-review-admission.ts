// === region:factory — retain explicit human acceptance separately from reviewer verdicts ===
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const { placeSpecReviewEvidence } = require("./evidence");
const { collateSpecReviewRounds } = require("./evidence-collate");
const { withRoundLock } = require("./spec-review-round");
const { resolveKnownSecretValues, redactKnownSecrets } = require("./redact");

export type HumanAdmission = {
  decision: "accepted"; source: "human"; decided_by: string; rationale: string; decision_ref: string;
  issue: string; spec_sha256: string; review_sha256: string; round: number; recorded_at: string;
};
type RecordInput = { dir: string; specPath: string; decisionPath: string; root: string; mode: string; runDir?: string | null };
type ReadInput = { file: string; specPath: string; record: unknown; issue: string; dir?: string; root?: string; secrets?: string[] };

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const sha = (v: string | Buffer): string => createHash("sha256").update(v).digest("hex");
const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

function json(file: string): unknown {
  if (lstatSync(file).isSymbolicLink()) throw new Error("admission input must not be a symbolic link");
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch { throw new Error("admission input is unreadable or malformed"); }
}

function reviewerIdentity(record: unknown): string {
  if (!object(record) || !Array.isArray(record.objections)) throw new Error("missing collated review record");
  const fields = ["lens", "severity", "claim", "evidence", "predicted_consequence", "spec_anchor", "first_round", "last_round", "occurrences"];
  return JSON.stringify({ verdict: record.verdict, final_verdict: record.final_verdict, rounds_total: record.rounds_total,
    objections: record.objections.map((row: unknown) => {
      if (!object(row)) throw new Error("malformed collated objection");
      return Object.fromEntries(fields.map(field => [field, row[field]]));
    }) });
}

function reviewBinding(dir: string): { record: unknown; round: number; digest: string } {
  const collated = collateSpecReviewRounds(dir);
  const { record } = collated;
  const round: unknown = record.rounds_total;
  if (typeof round !== "number" || !Number.isSafeInteger(round) || round < 1) throw new Error("no recorded review round");
  const { rounds, skipped }: { rounds: { n: number }[]; skipped: string[] } = collated;
  const seen = [...rounds.map(({ n }) => ({ n, name: `round-${n}.json` })), ...skipped.map(name => ({ n: Number(/^round-(\d+)/.exec(name)?.[1]), name }))]
    .sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  const files = seen.map(({ name }) => {
    const file = join(dir, name);
    if (lstatSync(file).isSymbolicLink()) throw new Error("review round must not be a symbolic link");
    return { name, sha256: sha(readFileSync(file)) };
  });
  return { record, round, digest: sha(JSON.stringify(files)) };
}

export function recordHumanAdmission(input: RecordInput): HumanAdmission {
  if (input.mode !== "interactive" || nonempty(input.runDir) || nonempty(process.env.FAFF_RUN_DIR)) {
    throw new Error("human admission recording requires interactive mode with no run in flight");
  }
  const placement = placeSpecReviewEvidence(input.dir, input.root);
  if (placement.mode !== "interactive") throw new Error("human admission recording is refused under a run");
  return withRoundLock(input.dir, () => {
    const value = json(input.decisionPath);
    if (!object(value) || value.decision !== "accept") throw new Error("an explicit human decision: accept is required");
    const rationale = value.rationale ?? value.reason;
    const reference = value.decision_ref ?? value.reference;
    if (!nonempty(value.decided_by) || !nonempty(rationale) || !nonempty(reference)) {
      throw new Error("human decision requires decided_by, rationale and decision_ref");
    }
    if (value.issue !== undefined && value.issue !== placement.issue) throw new Error("human decision names another issue");
    const metadata: unknown = redactKnownSecrets({ decided_by: value.decided_by, rationale, decision_ref: reference }, resolveKnownSecretValues(input.root));
    if (!object(metadata) || !nonempty(metadata.decided_by) || !nonempty(metadata.rationale) || !nonempty(metadata.decision_ref)) throw new Error("invalid redacted human metadata");
    const binding = reviewBinding(input.dir);
    const bytes = readFileSync(input.specPath);
    const admission: HumanAdmission = {
      decision: "accepted", source: "human", decided_by: metadata.decided_by, rationale: metadata.rationale, decision_ref: metadata.decision_ref,
      issue: placement.issue, spec_sha256: sha(bytes), review_sha256: binding.digest, round: binding.round,
      recorded_at: new Date().toISOString(),
    };
    const file = join(input.dir, "admission.json");
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(admission) + "\n", { mode: 0o600, flag: "wx" });
      if (sha(readFileSync(input.specPath)) !== admission.spec_sha256 || reviewBinding(input.dir).digest !== binding.digest) {
        throw new Error("spec or review changed while recording human admission");
      }
      renameSync(temp, file);
    } finally { rmSync(temp, { force: true }); }
    return admission;
  });
}

export function readAdmission(input: ReadInput): HumanAdmission | null {
  const dir = realpathSync(input.dir ?? dirname(input.file));
  if (resolve(input.file) !== join(dir, "admission.json") || basename(dir) !== input.issue ||
      basename(dirname(dir)) !== "spec-review" || basename(dirname(dirname(dir))) !== ".faff") {
    throw new Error("admission file must be the canonical issue review sidecar");
  }
  const secrets = input.secrets ?? resolveKnownSecretValues(input.root ?? dirname(dirname(dirname(dir))));
  let value: unknown;
  try { value = json(input.file); }
  catch (error) {
    if (object(error) && error.code === "ENOENT") return null;
    throw error;
  }
  if (basename(input.file) !== "admission.json" || !object(value) || value.decision !== "accepted" || value.source !== "human" ||
      value.issue !== input.issue || !nonempty(value.decided_by) || !nonempty(value.rationale) || !nonempty(value.decision_ref) ||
      !hex(value.spec_sha256) || !hex(value.review_sha256) || typeof value.round !== "number" || !Number.isSafeInteger(value.round) || value.round < 1 ||
      typeof value.recorded_at !== "string" || !Number.isFinite(Date.parse(value.recorded_at))) {
    throw new Error("human admission record is malformed or names another issue");
  }
  const binding = reviewBinding(dirname(input.file));
  if (sha(readFileSync(input.specPath)) !== value.spec_sha256 || binding.digest !== value.review_sha256 || binding.round !== value.round ||
      reviewerIdentity(redactKnownSecrets(input.record, secrets)) !== reviewerIdentity(redactKnownSecrets(binding.record, secrets))) {
    throw new Error("human admission is stale for this exact spec and review history");
  }
  return { decision: "accepted", source: "human", decided_by: value.decided_by, rationale: value.rationale, decision_ref: value.decision_ref,
    issue: input.issue, spec_sha256: value.spec_sha256, review_sha256: value.review_sha256, round: value.round, recorded_at: value.recorded_at };
}
