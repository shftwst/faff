// === region:governance — phase2-attribution — the record of which provider and model gave a code review's second opinion ===
import { closeSync, constants, lstatSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
const { resolveFaffVersion }: { resolveFaffVersion: () => { version: string } } = require("./faff-version");

export type WinnerReport = { provider: string; model: string; chain_index: number; host_source: string };

export type Phase2Attribution = {
  schema_version: 1;
  faff_version: string;
  status: "completed";
  diff_sha256: string;
  provider: string;
  model: string;
  chain_index: number;
  host_source: string;
  completed_at: string;
};

const SHA256_HEX = /^[0-9a-f]{64}$/;
const FOLDER = "phase2-attribution";

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export function attributionPath(runDir: string, diffSha256: string): string {
  if (!SHA256_HEX.test(diffSha256)) throw new Error("diff hash must be 64 lowercase hex characters");
  return join(runDir, FOLDER, diffSha256 + ".json");
}

export function buildAttribution(diffSha256: string, winner: unknown, completedAt: Date): Phase2Attribution {
  attributionPath("", diffSha256);
  if (!isRecord(winner) || !text(winner.model) ||
      typeof winner.chain_index !== "number" || !Number.isInteger(winner.chain_index) || winner.chain_index < 0) {
    throw new Error("winner report is malformed");
  }
  return {
    schema_version: 1,
    faff_version: resolveFaffVersion().version,
    status: "completed",
    diff_sha256: diffSha256,
    provider: text(winner.provider) ? winner.provider : "unknown",
    model: winner.model,
    chain_index: winner.chain_index,
    host_source: text(winner.host_source) ? winner.host_source : "unknown",
    completed_at: completedAt.toISOString(),
  };
}

export function writeAttribution(runDir: string, record: Phase2Attribution): void {
  const target = attributionPath(runDir, record.diff_sha256);
  const folder = join(runDir, FOLDER);
  const folderStat = lstatSync(folder, { throwIfNoEntry: false });
  if (folderStat === undefined) mkdirSync(folder, { mode: 0o700 });
  else if (!folderStat.isDirectory()) throw new Error(FOLDER + " is not a real directory");
  const targetStat = lstatSync(target, { throwIfNoEntry: false });
  if (targetStat !== undefined && !targetStat.isFile()) throw new Error("existing record is not a regular file");
  const temp = join(folder, "." + record.diff_sha256 + "." + randomBytes(6).toString("hex") + ".tmp");
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, JSON.stringify(record) + "\n");
    closeSync(fd);
    renameSync(temp, target);
  } catch (error) {
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(temp); } catch { /* nothing to remove */ }
    throw error;
  }
}
