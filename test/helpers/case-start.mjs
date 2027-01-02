// Writes one stderr line as each case of a test file starts, so a process death in the TAP report
// can be matched to the case that was running (FAFF-1616). Use: registerCaseStart(import.meta.url).
import { beforeEach } from "node:test";
import { writeSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function caseStartLine(fileUrl, title) {
  const file = relative(repoRoot, fileURLToPath(fileUrl)).split(sep).join("/");
  return `faff-case-start: ${file} > ${String(title).replace(/[\r\n]/g, " ")}\n`;
}

// A synchronous write to descriptor 2 puts the line out before the case body runs.
export function registerCaseStart(fileUrl) {
  beforeEach((t) => { writeSync(2, caseStartLine(fileUrl, t.name)); });
}
