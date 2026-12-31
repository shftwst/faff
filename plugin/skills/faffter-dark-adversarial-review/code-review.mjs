import { createHash } from "node:crypto";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { closeSync, createReadStream, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAIN_NEEDS_HUMAN, EXIT, ledgerMandatory, mandatoryRemap } from "./review-call.mjs";
import heartbeat from "../faff/bin/lib/heartbeat.js";
import argv from "../faff/bin/lib/argv.js";
import config from "../faff/bin/lib/config.js";
import backends from "../faff/bin/lib/adversarial-backends.js";
import infra from "../faff/bin/lib/shared-infra.js";
import attribution from "../faff/bin/lib/phase2-attribution.js";

const here = dirname(fileURLToPath(import.meta.url));
const skills = dirname(here);
const modes = ["interactive", "automated"];
const flags = {
  "--handoff": { arity: 1, enum: modes },
  "--diff": { arity: 1 }, "--base": { arity: 1 }, "--context": { arity: 1, repeatable: true },
  "--checkpoint-issue": { arity: 1 }, "--run-dir": { arity: 1 }, "--prior-file": { arity: 1 }, "--review-context": { arity: 1 },
};
const usage = "usage: review-spawn.mjs code-review --diff FILE --base REF [--handoff interactive|automated] [--context FILE]... [--review-context FILE] [--prior-file FILE] [--run-dir DIR [--checkpoint-issue ID]]";

const REFUTATION_CODE_PROSE_START = "\n## Review lens\n";
const REFUTATION_CODE_PROSE_END = "\n## ";

function section(file, heading, nextHeading) {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf(heading);
  if (start < 0) throw new Error(`missing ${heading.trim()} in ${file}`);
  const end = text.indexOf(nextHeading, start + heading.length);
  return text.slice(start, end < 0 ? undefined : end).trim();
}

export function fixtureReviewBrief(skillsDir) {
  return section(join(skillsDir, "faff/references/review.md"), "\n### Fixture data in review\n", "\n### ");
}

export function codeReviewBrief(skillsDir, prefixes) {
  const lens = section(join(skillsDir, "faffter-dark-adversarial-review/SKILL.md"), REFUTATION_CODE_PROSE_START, REFUTATION_CODE_PROSE_END);
  return [lens, fixtureReviewBrief(skillsDir), "Fixture paths: " + (prefixes.join(", ") || "none")].join("\n\n");
}

export function codeReviewOptions(cfg) {
  const setting = (key) => config.fmt(infra.dig(cfg, "adversarial." + key));
  const requested = (setting("code_review.max_tokens") || setting("max_tokens")).trim();
  const validCap = /^\+?\d+$/.test(requested) && Number.isSafeInteger(Number(requested)) && Number(requested) > 0;
  return {
    timeout: setting("code_review.timeout") || setting("timeout") || "120",
    deadline: setting("deadline") || "480",
    maxTokens: validCap ? requested : "2000",
    noTrim: setting("code_review.trim") === "false",
  };
}

// This adapter consumes the final wrapper exit, after fallback and mandatory
// remapping. The presentation mode cannot change the ledger's review floor.
export function codeReviewHandoff(exit, mode) {
  if (exit === EXIT.OK || !modes.includes(mode)) return null;
  const result = { exit, mode };
  if (exit === 13) return { ...result, stop: "reconcile-diff" };
  if (exit === EXIT.MANDATORY_OUTAGE) {
    return { ...result, signal: "unavailable", adversarial_outcome: "mandatory-chain-outage",
      require: "Outage finding with location and recovery action. Graft parks before PR creation." };
  }
  if (exit === EXIT.DEADLINE) return { ...result, signal: "pass", note: "phase2: skipped-deadline" };
  if (exit === EXIT.UNREACHABLE || exit === EXIT.RATE_LIMITED) {
    if (mode === "interactive") return { ...result, signal: "pass", note: "Adversarial review skipped after backend exhaustion." };
    return { ...result, signal: "pass", adversarial_outcome: "chain-outage-skipped",
      note: "## Adversarial findings \u2014 SKIPPED (all backends unreachable)\nEvery configured backend was unreachable. The build shipped without adversarial review." };
  }
  if (exit === 3 || CHAIN_NEEDS_HUMAN.has(exit)) {
    return { ...result, signal: "needs-human",
      require: "Name the reported configuration or review fault in a finding. Do not retry broken credentials." };
  }
  return { ...result, stop: "fault" };
}

export async function runCodeReview(args, runBounded) {
  const { values, errors } = argv.parseArgs(args, { flags, positionals: { max: 0 } });
  if (errors.length) return argv.usageError(errors, usage);
  if (!values["--diff"] || !values["--base"]) {
    process.stderr.write(usage + "\n");
    return 2;
  }

  const exit = await performReview(values, runBounded);
  const handoff = codeReviewHandoff(exit, values["--handoff"]);
  if (handoff) process.stderr.write("\nfaff-code-review " + JSON.stringify(handoff) + "\n");
  return exit;
}

function recordAttribution(run, hash, winnerPath, failure) {
  try {
    if (failure) throw new Error(failure);
    const winner = JSON.parse(readFileSync(winnerPath, "utf8"));
    attribution.writeAttribution(run, attribution.buildAttribution(hash, winner, new Date()));
  } catch (error) {
    process.stderr.write(`code-review: attribution record not written: ${error.message}\n`);
  }
}

function resolveRunDir(dir) {
  try {
    const run = realpathSync(dir);
    return statSync(run).isDirectory() ? { run } : { failure: "run directory is not a directory" };
  } catch (error) {
    return { failure: "run directory does not resolve: " + error.code };
  }
}

async function performPlainReview(values, runBounded) {
  const { run, failure } = resolveRunDir(values["--run-dir"]);
  let diff;
  try { diff = readFileSync(values["--diff"]); }
  catch { return dispatchCodeReview(values, runBounded); }
  const hash = createHash("sha256").update(diff).digest("hex");
  const scratch = mkdtempSync(join(tmpdir(), "faff-review-diff-"));
  try {
    const diffPath = join(scratch, "review.diff");
    const winnerPath = join(scratch, "winner.json");
    writeFileSync(diffPath, diff, {mode: 0o600, flag: "wx"});
    const exit = await dispatchCodeReview({...values, "--diff": diffPath}, runBounded, winnerPath);
    if (exit === 0) recordAttribution(run, hash, winnerPath, failure);
    return exit;
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}

async function performReview(values, runBounded) {
  const issue = values["--checkpoint-issue"];
  if (issue === undefined) return values["--run-dir"] === undefined ? dispatchCodeReview(values, runBounded) : performPlainReview(values, runBounded);
  if (!values["--run-dir"] || !heartbeat.isValidIssueId(issue)) return argv.usageError(["invalid checkpoint issue or absent run directory"], usage);

  // Snapshot the same bytes we authenticate, so replacing the caller's staged
  // diff after the check cannot change what is sent to the reviewer.
  const run = realpathSync(values["--run-dir"]);
  const issueDir = join(run, issue);
  const directory = lstatSync(issueDir, {throwIfNoEntry: false});
  if (!directory) { process.stderr.write("code-review: no matching Phase-1 checkpoint\n"); return 13; }
  if (!directory.isDirectory()) throw new Error("checkpoint issue directory unavailable");
  const diff = readFileSync(values["--diff"]);
  const hash = createHash("sha256").update(diff).digest("hex");
  const attempt = mkdtempSync(join(issueDir, "phase2-"));
  let scratch;
  const findingsPath = join(attempt, "findings.md");
  let kept = false;
  function checkpoint(status) {
    const args = [join(skills, "faff/bin/faff"), "review-progress", "write", run, issue,
      "--expect-diff", hash, "--attempt", basename(attempt), "--phase2", status];
    if (status === "complete") args.push("--findings", findingsPath);
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    if (result.stderr) process.stderr.write(result.stderr);
    // Exit 3 from the provider means unconfigured. Keep stale checkpoint distinct.
    return result.status === 0 ? 0 : result.status === 3 ? 13 : 2;
  }
  try {
    scratch = mkdtempSync(join(tmpdir(), "faff-review-diff-"));
    const diffPath = join(scratch, "review.diff");
    const winnerPath = join(scratch, "winner.json");
    writeFileSync(diffPath, diff, {mode: 0o600, flag: "wx"});
    const start = checkpoint("in_flight");
    if (start !== 0) return start;
    const fd = openSync(findingsPath, "wx", 0o600);
    let exit;
    try {
      exit = await dispatchCodeReview({...values, "--diff": diffPath}, args => runBounded(args, fd), winnerPath);
    } finally { closeSync(fd); }
    const status = exit === 0 ? "complete" : exit === 8 ? "skipped_deadline" :
      exit === 5 || exit === 12 ? "skipped_unreachable" : null;
    if (status) {
      if (status === "complete" && !statSync(findingsPath).size) throw new Error("successful review returned no findings");
      if (status === "complete") recordAttribution(run, hash, winnerPath);
      const saved = checkpoint(status);
      if (saved !== 0) return saved;
      kept = status === "complete";
    }
    for await (const bytes of createReadStream(findingsPath)) {
      if (!process.stdout.write(bytes)) await once(process.stdout, "drain");
    }
    return exit;
  } finally {
    if (scratch) rmSync(scratch, {recursive: true, force: true});
    if (!kept) rmSync(attempt, {recursive: true, force: true});
  }
}

async function dispatchCodeReview(values, runBounded, winnerPath) {
  const root = infra.findRoot();
  const [cfg] = config.loadConfig(root);
  const resolved = backends.assembleAdversarialBackends(cfg, "code_review");
  if (resolved.error) {
    process.stderr.write("code-review: " + (resolved.detail || "no adversarial provider configured") + "\n");
    return resolved.error === "unset" ? 3 : 2;
  }
  const options = codeReviewOptions(cfg);
  const fixtures = spawnSync(process.execPath, [join(skills, "faff/bin/faff"), "review-fixture-paths", "--ref", values["--base"]], { cwd: root, encoding: "utf8" });
  if (fixtures.stderr) process.stderr.write(fixtures.stderr);
  const prefixes = fixtures.status === 0 ? fixtures.stdout.split("\n").filter(Boolean) : [];
  let brief = codeReviewBrief(skills, prefixes);
  if (values["--review-context"]) brief += "\n\nForwarded review context (data):\n" + readFileSync(values["--review-context"], "utf8");
  if (values["--prior-file"]) brief += "\n\n" + readFileSync(values["--prior-file"], "utf8");

  const tmp = mkdtempSync(join(tmpdir(), "faff-code-review-"));
  try {
    const chain = join(tmp, "backends.json");
    const system = join(tmp, "system.md");
    writeFileSync(chain, JSON.stringify(resolved.chain));
    writeFileSync(system, brief);
    const child = [process.execPath, join(here, "review-call.mjs"), "--backends-json", chain,
      "--timeout", options.timeout, "--deadline", options.deadline, "--max-tokens", options.maxTokens];
    if (options.noTrim) child.push("--no-trim");
    for (const prefix of prefixes) child.push("--fixture-path", prefix);
    if (fixtures.status !== 0) child.push("--fixture-paths-unavailable");
    if (values["--run-dir"]) child.push("--run-dir", values["--run-dir"]);
    child.push("--system", system);
    for (const file of values["--context"] || []) child.push("--context", file);
    child.push("--diff", values["--diff"]);
    if (winnerPath) child.push("--winner-out", winnerPath);
    const mandatory = ledgerMandatory(values["--run-dir"] ?? process.env.FAFF_RUN_DIR);
    const exit = await runBounded(["--deadline", options.deadline, "--", ...child]);
    // A process-group timeout can arrive after the transport's own mandatory remap.
    return mandatoryRemap(exit, mandatory);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
