// ===========================================================================
// === region:factory — spec-review — FAFF-1157: the spec-review evidence carry channel ===
// The `## Spec-review evidence` block prep embeds in the committed spec (git-only carry
// fallback) holds the fenced `faff-contract:spec-review-verdict` evidence — the objections
// and their dispositions. `faff spec-review extract-evidence` is the deterministic reader
// graft's materialise step uses when no tracker comment carries the evidence, the sibling of
// `faff adr extract-intent`. Section-locate + fence-extract only: it does not validate the
// block (the caller pipes the output to `faff contract spec-review-verdict`). Pure: fs/stdin
// read only, no tracker, no network, no git. (`carry-check` below is the one verb that runs git.)
//
// `faff spec-review collate-evidence --dir <scratch>` (FAFF-1267) is the deterministic collator prep
// runs at its terminal review seam: every objection from every valid `round-<n>.json` as its own
// item, optionally with a dispositions file folded in, and `--comment` renders the whole carried
// comment with its sha256 line. The collator and renderer live in the governance module
// `evidence-collate.js`; this verb is the thin factory shell over them. `--from-judge --spec <file>`
// (FAFF-1406) builds the dispositions from the spec-review judge's own ledger and rulings instead of a
// dispositions file, through the factory module `judge-dispositions.js`.
//
// `faff spec-review carry-check --before F --after F [--root DIR]` (FAFF-1271) is the deterministic
// gate that lets a stale-refresh whose diff is only a verified directory move, a line reference,
// the provenance stamp, the `build-tier:` line, or the fixed refresh-note line keep its prior
// review instead of re-running the whole Spec-review gate. The classifier is the pure
// `spec-refresh-carry.js` module; this verb is the thin I/O shell over it: two file reads, the
// on-disk existence checks and the git rename lookups (FAFF-1615) that make up the injected
// `moveCheck`.
// ===========================================================================

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { parseArgs, usageError } = require("./argv");
const { SPEC_REVIEW_LENSES, SPEC_REVIEW_REMEDIATIONS, SPEC_REVIEW_SEVERITIES } = require("./review-vocab");
const { resolveKnownSecretValues, redactKnownSecrets } = require("./redact");
const { findRoot } = require("./shared-infra");
const { classifyRefresh } = require("./spec-refresh-carry");
const {
  EvidenceRefusal, applyDispositions, collateSpecReviewRounds, extractSpecReviewEvidence, renderSpecReviewComment,
} = require("./evidence-collate");

// routeRejectApproach(record) -> { route } | { error }. Pure partition of a validated
// `reject-approach` verdict's objections: methodology blockers and majors without explicit
// revise-spec remediation go to plot (carrying design objections as {lens, severity});
// anything else re-specs in place on prep (nothing carried). A methodology objection whose severity
// took the documented default (`defaulted` holds "severity") is left out of that plot scope. Accepts the raw block body or the
// `faff contract spec-review-verdict` stdout. No fs, no network.
function routeRejectApproach(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return { error: "verdict record must be a JSON object" };
  if (record.verdict !== "reject-approach") return { error: `route applies to reject-approach only (got ${record.verdict})` };
  if (record.conformant === false) return { error: "verdict is not conformant" };
  if (!Array.isArray(record.objections) || record.objections.length === 0) return { error: "reject-approach carries no objections" };
  for (let i = 0; i < record.objections.length; i++) {
    const o = record.objections[i];
    const lens = o && o.lens;
    const severity = o && o.severity;
    if (!SPEC_REVIEW_LENSES.includes(lens)) return { error: `objection[${i}] lens ${JSON.stringify(lens)} not in {${SPEC_REVIEW_LENSES.join(",")}}` };
    if (o && Object.hasOwn(o, "remediation") && !SPEC_REVIEW_REMEDIATIONS.includes(o.remediation)) return { error: `objection[${i}] remediation must be revise-spec or reslice` };
    if (!SPEC_REVIEW_SEVERITIES.includes(severity)) return { error: `objection[${i}] severity ${JSON.stringify(severity)} not in {${SPEC_REVIEW_SEVERITIES.join(",")}}` };
  }
  // FAFF-1559: a severity faff could not read took the documented default (blocker); that default is a
  // fallback, not a finding the reviewer rated, so it never sends the round to plot.
  const defaultedSeverity = (o) => Array.isArray(o.defaulted) && o.defaulted.includes("severity");
  const scope = record.objections.filter((o) => o.lens === "methodology" && (o.severity === "blocker" || o.severity === "major") && !defaultedSeverity(o));
  if (scope.some((o) => o.severity === "blocker" || o.remediation !== "revise-spec")) {
    const design = record.objections.filter((o) => o.lens !== "methodology").map((o) => ({ lens: o.lens, severity: o.severity }));
    return { route: { destination: "plot", reason: "methodology-major-or-above", carried_design_objections: design } };
  }
  return { route: { destination: "prep", reason: scope.length ? "methodology-revise-spec" : "no-methodology-major", carried_design_objections: [] } };
}

const SPEC_REVIEW_SPEC = { flags: { "--file": { arity: 1 }, "--dir": { arity: 1 }, "--dispositions": { arity: 1 }, "--comment": { arity: 0 }, "--comment-id": { arity: 1, repeatable: true }, "--from-judge": { arity: 0 }, "--admission": { arity: 1 }, "--decision": { arity: 1 }, "--mode": { arity: 1 }, "--run-dir": { arity: 1 }, "--spec": { arity: 1 }, "--judge-dir": { arity: 1 }, "--before": { arity: 1 }, "--after": { arity: 1 }, "--root": { arity: 1 } }, positionals: { min: 0, max: 1, name: "verb selector" } };
const SPEC_REVIEW_USAGE = "usage: faff spec-review (extract-evidence [--file <spec> | --file -] | collate-evidence --dir <scratch> [--dispositions <file> | --from-judge --spec <file> [--judge-dir <dir>]] [--comment] | record-admission --dir <scratch> --spec FILE --decision FILE --mode interactive | write-evidence --dir <scratch> --file <file|-> | prepare-comment --dir <scratch> --file <file> | confirm-comment --dir <scratch> --comment-id ID [--comment-id ID]... | join-evidence --file <part> [--file <part>]... | carry-check --before <file> --after <file> [--root <dir>] | route [--file <verdict.json> | --file -] | dispatch … | prepare-requests … | record-results … | round … | hold …)";
const JOIN_EVIDENCE_USAGE = "usage: faff spec-review join-evidence --file <part> [--file <part>]...";
const JOIN_EVIDENCE_SPEC = { flags: { "--file": { arity: 1, repeatable: true } }, positionals: { min: 0, max: 0, name: "none" } };
const CARRY_CHECK_USAGE = "usage: faff spec-review carry-check --before <file> --after <file> [--root <dir>]";

// makePathExists(root) -> pathExists(token) -> boolean. The sole I/O the carry-check verb adds
// on top of classifyRefresh's two file reads: joins a repo-relative token to `root`, resolves its
// real path (following symlinks), and returns true only when it exists AND that real path lies
// inside root's own real path. An absolute token, a ".." escape, or a symlink pointing outside
// root all resolve the same way here (the relative-path containment check catches every one
// uniformly), none of them count as existing. No git here; makeMoveCheck adds the git lookups.
function makePathExists(root) {
  let realRoot;
  try { realRoot = fs.realpathSync(root); } catch { return () => false; }
  return function pathExists(token) {
    if (path.isAbsolute(token)) return false;
    const joined = path.join(root, token);
    let real;
    try { real = fs.realpathSync(joined); } catch { return false; }
    const rel = path.relative(realRoot, real);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
}

const GIT_TIMEOUT_MS = 15000;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const GIT_GLOBAL_OPTIONS = ["--no-optional-locks", "--no-replace-objects", "--literal-pathspecs"];

function runGit(root, args) {
  const r = spawnSync("git", [...GIT_GLOBAL_OPTIONS, ...args], { cwd: root, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER });
  return r.error || r.status !== 0 ? null : r.stdout;
}

// Parses `git log -z -M --name-status --format=%x01%H%x09%ct` into commits, newest first, each with
// its records: { status, old, new }. `new` is null for records that name one path.
function parseNameStatusLog(out) {
  const tokens = out.split("\0");
  const commits = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n/, "");
    if (token === "") continue;
    if (token.startsWith("\x01")) {
      const [id, ct] = token.slice(1).split("\t");
      commits.push({ id, day: Math.floor(Number(ct) / 86400), records: [] });
      continue;
    }
    const current = commits[commits.length - 1];
    if (!current) continue;
    const twoPaths = token[0] === "R" || token[0] === "C";
    current.records.push({ status: token, old: tokens[i + 1], new: twoPaths ? tokens[i + 2] : null });
    i += twoPaths ? 2 : 1;
  }
  return commits;
}

// --no-show-signature: a user's log.showSignature would print verification text before each commit.
const LOG_ARGS = ["log", "--no-show-signature", "-z", "-M", "--name-status", "--format=%x01%H%x09%ct"];
const isRename = (record) => record.status[0] === "R" && record.new !== null;
const similarityOf = (record) => Number(record.status.slice(1));

// makeMoveCheck(root) -> { pathExists, renameEvidence }. The I/O behind classifyRefresh's move
// check (FAFF-1615). renameEvidence looks for a git rename record from `before` to `after` in the
// history reachable from HEAD, made on or after the UTC day of `since`. Any gap in the evidence
// (shallow clone, no git, a failed call) reports a reason and never a carry.
function makeMoveCheck(root) {
  const pathExists = makePathExists(root);
  let topLevel;
  let shallow;
  const missing = (why) => ({ found: false, commit: null, similarity: null, missing: why });
  const found = (commit, similarity) => ({ found: true, commit, similarity, missing: null });

  function isWorkTreeTopLevel() {
    if (topLevel === undefined) {
      const out = runGit(root, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
      const [inside, prefix = ""] = out === null ? [] : out.split("\n");
      topLevel = inside === "true" && prefix === "";
    }
    return topLevel;
  }

  function isShallow() {
    if (shallow === undefined) shallow = runGit(root, ["rev-parse", "--is-shallow-repository"]);
    return shallow === null ? null : shallow.trim() === "true";
  }

  function directoryMove(b, a, sinceDay) {
    // git log prints no file records for a merge commit, so what a merge did to either directory
    // cannot be read from this log. A merge commit on or after the bound date that changes either
    // directory against any parent sends the move back to review.
    const merges = runGit(root, [...LOG_ARGS, "--full-history", "--merges", "--", b, a]);
    if (merges === null || parseNameStatusLog(merges).some((c) => c.day >= sinceDay)) return missing("history-unavailable");
    const out = runGit(root, [...LOG_ARGS, "--", b, a]);
    if (out === null) return missing("history-unavailable");
    const commits = parseNameStatusLog(out);
    const prefix = `${b}/`;
    const landsInNew = (record) => isRename(record) && record.new === `${a}/${record.old.slice(prefix.length)}`;
    const leavesOldDirectory = (record) => (record.status[0] === "R" || record.status[0] === "D") && record.old.startsWith(prefix);
    const removalsOf = (commit) => commit.records.filter(leavesOldDirectory);
    const recent = commits.filter((c) => c.day >= sinceDay);
    const removals = recent.flatMap((c) => removalsOf(c).map((record) => ({ commit: c, record })));
    if (removals.length === 0) {
      const older = commits.some((c) => c.day < sinceDay && removalsOf(c).some(landsInNew));
      return older ? missing("rename-before-spec") : null;
    }
    if (!removals.every(({ record }) => landsInNew(record))) return missing("files-removed");
    const last = removals[0].commit;
    const tree = runGit(root, ["ls-tree", "-r", "-z", "--name-only", last.id, "--", a]);
    if (tree === null) return missing("history-unavailable");
    const arrived = new Set(removals.map(({ record }) => record.new));
    if (tree.split("\0").some((p) => p !== "" && !arrived.has(p))) return missing("files-added");
    return found(last.id, Math.min(...removals.map(({ record }) => similarityOf(record))));
  }

  function fileMove(b, a, sinceDay) {
    const out = runGit(root, [...LOG_ARGS, "--follow", "--", a]);
    if (out === null) return missing("history-unavailable");
    let current = a;
    for (const commit of parseNameStatusLog(out)) {
      for (const record of commit.records) {
        if (!isRename(record) || record.new !== current) continue;
        if (record.old === b) return commit.day >= sinceDay ? found(commit.id, similarityOf(record)) : missing("rename-before-spec");
        current = record.old;
      }
    }
    return null;
  }

  function renameEvidence(before, after, since) {
    const b = before.replace(/\/$/, "");
    const a = after.replace(/\/$/, "");
    if (!isWorkTreeTopLevel()) return missing("history-unavailable");
    const sinceDay = Math.floor(since.getTime() / 86400000);
    let isDirectory = false;
    try { isDirectory = fs.statSync(path.join(root, a)).isDirectory(); } catch { /* checked by pathExists */ }
    const result = isDirectory ? directoryMove(b, a, sinceDay) : fileMove(b, a, sinceDay);
    if (result !== null) return result;
    const shallowClone = isShallow();
    if (shallowClone === null) return missing("history-unavailable");
    return missing(shallowClone ? "history-shallow" : "no-rename-record");
  }

  return { pathExists, renameEvidence };
}

function cmdCarryCheck(values) {
  const fail = (code, message) => { process.stderr.write(`faff spec-review carry-check: ${message}\n`); return code; };
  if (values["--before"] == null || values["--after"] == null) return fail(2, "--before <file> and --after <file> are required");
  const inputs = [];
  let beforeText, afterText;
  try {
    for (const flag of ["--before", "--after"]) inputs.push(fs.openSync(values[flag], "r"));
    const [before, after] = inputs.map(fd => fs.fstatSync(fd, { bigint: true }));
    if (before.dev === after.dev && before.ino === after.ino)
      return fail(2, "--before and --after must be independent snapshots of the spec");
    [beforeText, afterText] = inputs.map(fd => fs.readFileSync(fd, "utf8"));
  } catch (e) { return fail(2, `cannot read spec snapshots: ${e.message}`); }
  finally { for (const fd of inputs) fs.closeSync(fd); }
  let root;
  try { root = values["--root"] || findRoot(); } catch (e) { return fail(2, `cannot resolve --root: ${e.message}`); }
  const result = classifyRefresh(beforeText, afterText, makeMoveCheck(root));
  process.stdout.write(JSON.stringify(result) + "\n");
  return result.carry ? 0 : 1;
}

// skippedReason(dir, name) -> why collation skipped a file: a rejected round record says what the contract
// refused (its `rejected.cause`); any other file was not a conformant round.
function skippedReason(dir, name) {
  const plain = name.match(/^round-(\d+)\.json$/);
  if (plain && fs.existsSync(path.join(dir, `round-${plain[1]}.rejected.json`))) return `round-${plain[1]}.rejected.json holds this round number`;
  if (!/^round-\d+\.rejected\.json$/.test(name)) return "not a conformant round";
  let cause = "cause not recorded";
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    if (rec && rec.rejected && typeof rec.rejected.cause === "string") cause = rec.rejected.cause.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
  } catch { /* an unreadable rejected record still names the file */ }
  return `a round that ran and could not be used: ${cause}`;
}

// partsSizeLine(text) -> the stderr line saying how prepare-comment will post a comment over the tracker's
// limit, or null when no limit is known, the comment fits, or the configuration cannot be read.
function partsSizeLine(text) {
  const { CommentLimitError, PART_MARGIN, splitEvidenceComment, trackerCommentLimit } = require("./evidence-parts");
  let limit;
  try { limit = trackerCommentLimit(require("./config-core").loadConfig(findRoot())[0]); } catch (e) {
    return e instanceof CommentLimitError ? e.message : null;
  }
  if (limit === null || text.length <= limit - PART_MARGIN) return null;
  const split = splitEvidenceComment(text, limit - PART_MARGIN);
  const head = `the comment is ${text.length} characters; the tracker's limit is ${limit}`;
  return split.ok ? `${head}; prepare-comment will prepare it as ${split.value.length} parts` : `${head}; prepare-comment will refuse it: ${split.error}`;
}

function cmdJoinEvidence(args) {
  const fail = (code, message) => { process.stderr.write(`faff spec-review join-evidence: ${message}\n`); return code; };
  const { values, errors } = parseArgs(args, JOIN_EVIDENCE_SPEC);
  if (errors.length) return usageError(errors, JOIN_EVIDENCE_USAGE);
  const files = values["--file"] || [];
  if (files.length === 0) return usageError([{ code: "missing-value", detail: "join-evidence needs at least one --file" }], JOIN_EVIDENCE_USAGE);
  const texts = [];
  for (const file of files) {
    try { texts.push(fs.readFileSync(file, "utf8")); } catch { return fail(2, `cannot read ${file}`); }
  }
  const joined = require("./evidence-parts").joinEvidenceParts(texts);
  if (!joined.ok) return fail(1, joined.error);
  process.stdout.write(joined.value);
  return 0;
}

function cmdCollateEvidence(values) {
  const fail = (code, message) => { process.stderr.write(`faff spec-review collate-evidence: ${message}\n`); return code; };
  const dir = values["--dir"];
  if (dir == null) return fail(2, "--dir <scratch> is required");
  if (values["--from-judge"] && values["--dispositions"] != null) return fail(2, "--from-judge and --dispositions cannot be used together");
  if (values["--from-judge"] && values["--spec"] == null) return fail(2, "--from-judge requires --spec <file>");
  if (!values["--from-judge"] && !values["--admission"] && (values["--spec"] != null || values["--judge-dir"] != null)) return fail(2, "--spec and --judge-dir only apply with --from-judge");
  let secrets;
  try { secrets = resolveKnownSecretValues(findRoot()); } catch { return fail(2, "the redaction config could not be read; nothing printed"); }
  let collated;
  try { collated = collateSpecReviewRounds(dir, secrets); } catch (e) {
    if (e instanceof EvidenceRefusal) return fail(1, e.message);
    return fail(2, `cannot read round files from ${dir}`);
  }
  for (const name of collated.skipped) process.stderr.write(`faff spec-review collate-evidence: skipped ${name} (${skippedReason(dir, name)})\n`);
  let record = collated.record;
  if (values["--admission"]) {
    if (!values["--spec"] || values["--from-judge"]) return fail(2, "--admission requires --spec and is separate from --from-judge");
    try {
      const root = path.resolve(values["--root"] || findRoot());
      const { issue } = require("./evidence").placeSpecReviewEvidence(dir, root);
      const admission = require("./spec-review-admission").readAdmission({ file: values["--admission"], specPath: values["--spec"], record, issue, dir, secrets });
      if (!admission) throw new Error("explicit admission record is missing");
      record = { ...record, admission: redactKnownSecrets(admission, secrets) };
    } catch (e) { return fail(1, e.message); }
  }
  const dispositionsPath = values["--dispositions"];
  if (values["--from-judge"]) {
    const { judgeDispositionsFromDisk, JudgeDispositionError } = require("./judge-dispositions");
    let dispositions;
    try {
      dispositions = judgeDispositionsFromDisk({ dir, judgeDir: values["--judge-dir"] || path.join(dir, "judge"), specPath: values["--spec"], record });
    } catch (e) {
      if (e instanceof JudgeDispositionError) return fail(e.code, e.message);
      throw e;
    }
    try { record = applyDispositions(record, dispositions, secrets); } catch (e) {
      if (e instanceof EvidenceRefusal) return fail(1, e.message);
      throw e;
    }
  } else if (dispositionsPath != null) {
    let raw;
    try { raw = fs.readFileSync(dispositionsPath, "utf8"); } catch { return fail(2, `cannot read ${dispositionsPath}`); }
    let dispositions;
    try { dispositions = JSON.parse(raw); } catch { return fail(1, "the dispositions file is not valid JSON"); }
    try { record = applyDispositions(record, dispositions, secrets); } catch (e) {
      if (e instanceof EvidenceRefusal) return fail(1, e.message);
      throw e;
    }
  }
  if (!values["--comment"]) {
    process.stdout.write(JSON.stringify(record) + "\n");
    return 0;
  }
  const text = renderSpecReviewComment(record, collated.rounds);
  const sizeLine = partsSizeLine(text);
  if (sizeLine) process.stderr.write(`faff spec-review collate-evidence: ${sizeLine}\n`);
  const result = writeEvidenceFrom(dir, text, secrets);
  if (result.written) process.stderr.write(`faff spec-review collate-evidence: wrote ${result.written}\n`);
  else process.stderr.write(`faff spec-review collate-evidence: warning: spec-review-verdict.json not written: ${(result.refused || [result.fault]).join("; ")}${result.stale ? ` (${result.stale})` : ""}\n`);
  process.stdout.write(text);
  return 0;
}

// writeEvidenceFrom(dir, text, secrets) -> { written } | { refused: [message], stale? } | { fault, stale? }.
// Places the scratch dir and writes spec-review-verdict.json from the comment text through the one
// evidence writer. After a successful placement a failed write never leaves an earlier review at the
// canonical path: a refusal removes it, a fault moves it aside to spec-review-verdict.stale.json (a failed
// move names the stale path in `stale`). Only WriterFault and SchemaUnavailable are downgraded; anything
// else propagates. `placed` reports whether placement succeeded.
// highestRoundHeld(dir, root) -> the highest round number the review folder holds, counting a round the
// verdict contract refused (FAFF-1559), or null when the folder cannot be read. The evidence writer needs
// it because a refused round holds its number without counting in rounds_total.
function highestRoundHeld(dir, root) {
  const { roundFilesInDir, rejectedRoundFilesInDir } = require("./spec-review-convergence");
  const at = path.isAbsolute(dir) ? dir : path.join(root || findRoot(), dir);
  try {
    const held = [...roundFilesInDir(at), ...rejectedRoundFilesInDir(at)].map((f) => f.n);
    return held.length > 0 ? Math.max(...held) : null;
  } catch { return null; }
}

function writeEvidenceFrom(dir, text, secrets, root) {
  const { placeSpecReviewEvidence, writeSpecReviewVerdictTo, WriterFault, SchemaUnavailable } = require("./evidence");
  let target = null;
  const canonical = () => path.join(target, "spec-review-verdict.json");
  try {
    target = placeSpecReviewEvidence(dir, root).target_dir;
    const r = writeSpecReviewVerdictTo(target, text, secrets, highestRoundHeld(dir, root));
    if (!r.refused) return { written: r.written };
    let stale;
    try { fs.rmSync(canonical(), { force: true }); } catch { stale = `an earlier ${canonical()} could not be removed`; }
    return { refused: r.refused, ...(stale ? { stale } : {}) };
  } catch (e) {
    if (!(e instanceof WriterFault || e instanceof SchemaUnavailable)) throw e;
    let stale;
    if (target !== null && fs.existsSync(canonical())) {
      const aside = path.join(target, "spec-review-verdict.stale.json");
      try { fs.renameSync(canonical(), aside); } catch { stale = `an earlier ${canonical()} could not be moved aside`; }
    }
    return { fault: e.message, ...(stale ? { stale } : {}) };
  }
}

function cmdWriteEvidence(values) {
  const fail = (code, message) => { process.stderr.write(`faff spec-review write-evidence: ${message}\n`); return code; };
  const dir = values["--dir"];
  const file = values["--file"];
  if (dir == null || file == null) return fail(2, "--dir <scratch> and --file <file|-> are required");
  if (file === "-" && process.stdin.isTTY) return fail(2, "--file - expects the comment on stdin; nothing was piped");
  let text;
  try { text = fs.readFileSync(file === "-" ? 0 : file, "utf8"); } catch { return fail(2, `cannot read ${file === "-" ? "stdin" : file}`); }
  let secrets;
  try { secrets = resolveKnownSecretValues(findRoot()); } catch { return fail(2, "the redaction config could not be read; nothing written"); }
  const r = writeEvidenceFrom(dir, text, secrets);
  if (r.written) {
    process.stdout.write(r.written + "\n");
    return 0;
  }
  if (r.refused) {
    for (const m of r.refused) process.stderr.write(`refused: ${m}\n`);
    if (r.stale) process.stderr.write(`faff spec-review write-evidence: ${r.stale}\n`);
    return 1;
  }
  return fail(2, `${r.fault}${r.stale ? ` (${r.stale})` : ""}`);
}

function cmdReviewComment(action, values) {
  const fail = (code, message) => { process.stderr.write(`faff spec-review ${action}: ${message}\n`); return code; };
  const dir = values["--dir"];
  if (!dir || (action === "prepare-comment" ? !values["--file"] : !values["--comment-id"])) return fail(2, "--dir and --file or --comment-id are required");
  const root = path.resolve(values["--root"] || findRoot());
  try {
    const { placeSpecReviewEvidence } = require("./evidence");
    const { prepareReviewComment, confirmReviewComment, defaultDeps } = require("./prep-attach");
    const { issue } = placeSpecReviewEvidence(dir, root);
    const prepared = path.join(fs.realpathSync(dir), "review-comment.md");
    let result;
    if (action === "prepare-comment") {
      const text = fs.readFileSync(values["--file"], "utf8");
      const secrets = resolveKnownSecretValues(root);
      if (redactKnownSecrets(text, secrets) !== text) return fail(1, "review comment contains known secrets; render it with the current redaction config");
      result = prepareReviewComment(root, issue, prepared, text, undefined, true, () => {
        const written = writeEvidenceFrom(dir, text, secrets, root);
        if (!written.written) throw new EvidenceRefusal((written.refused || [written.fault]).join("; "));
        defaultDeps(root).writeTextAtomic(prepared, text, 0o600);
      });
    } else result = confirmReviewComment(root, issue, prepared, values["--comment-id"]);
    process.stdout.write(JSON.stringify({ issue, ...result }) + "\n");
    return 0;
  } catch (e) { return fail(e instanceof EvidenceRefusal ? 1 : 2, e.message); }
}

function cmdSpecReview(args) {
  const skillDir = path.resolve(__dirname, "../../../faffter-dark-spec-review");
  if (args[0] === "prepare-requests") {
    const assembler = pathToFileURL(path.join(skillDir, "build-lens-requests.mjs"));
    return import(assembler.href).then(({ buildLensRequests }) =>
      require("./spec-review-prepare").cmdPrepareRequests(args.slice(1), skillDir, buildLensRequests));
  }
  if (args[0] === "record-results" || args[0] === "dispatch") {
    const refutations = import(pathToFileURL(path.join(skillDir, "parse-refutation.mjs")).href);
    const aggregate = import(pathToFileURL(path.join(skillDir, "aggregate.mjs")).href);
    return Promise.all([refutations, aggregate]).then(async ([parser, fold]) => {
      const record = (argv, enabledLenses, retainVotes, consume, reasks) => require("./spec-review-results").cmdRecordResults(argv, { ...parser, ...fold }, retainVotes, enabledLenses, consume, reasks);
      if (args[0] === "record-results") return record(args.slice(1));
      const { runKillable } = await import(pathToFileURL(path.join(__dirname, "killable-spawn.mjs")).href);
      const fanOut = path.resolve(skillDir, "../faffter-dark-adversarial-review/fan-out.mjs");
      return require("./spec-review-dispatch").cmdDispatch(args.slice(1), path.join(__dirname, "../faff"), fanOut, runKillable, record, parser);
    });
  }
  if (args[0] === "round") return require("./spec-review-round").cmdSpecReviewRound(args.slice(1));
  if (args[0] === "hold") return require("./spec-review-hold").cmdSpecReviewHold(args.slice(1));
  if (args[0] === "join-evidence") return cmdJoinEvidence(args.slice(1));
  const { values, positionals, errors } = parseArgs(args, SPEC_REVIEW_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_USAGE);
  const action = positionals[0];
  if (action === "record-admission") {
    if (!values["--dir"] || !values["--spec"] || !values["--decision"] || !values["--mode"]) return usageError([{ code: "missing-value", detail: "record-admission needs --dir --spec --decision --mode interactive" }], SPEC_REVIEW_USAGE);
    try {
      const admission = require("./spec-review-admission").recordHumanAdmission({ dir: values["--dir"], specPath: values["--spec"], decisionPath: values["--decision"], root: path.resolve(values["--root"] || findRoot()), mode: values["--mode"], runDir: values["--run-dir"] || process.env.FAFF_RUN_DIR });
      process.stdout.write(JSON.stringify(admission) + "\n");
      return 0;
    } catch (e) { process.stderr.write(`faff spec-review record-admission: ${e.message}\n`); return 2; }
  }
  if (action === "collate-evidence") return cmdCollateEvidence(values);
  if (action === "write-evidence") return cmdWriteEvidence(values);
  if (action === "prepare-comment" || action === "confirm-comment") return cmdReviewComment(action, values);
  if (action === "carry-check") {
    if (positionals.length > 1) return usageError([{ code: "too-many-positionals", detail: "unexpected argument(s)" }], CARRY_CHECK_USAGE);
    return cmdCarryCheck(values);
  }
  if (action === "route") {
    const routePath = values["--file"];
    const fromFile = routePath != null && routePath !== "-";
    let rec;
    try {
      rec = JSON.parse(fromFile ? fs.readFileSync(routePath, "utf8") : fs.readFileSync(0, "utf8"));
    } catch (e) {
      process.stderr.write(`faff spec-review route: cannot read verdict JSON from ${fromFile ? routePath : "stdin"}: ${e.message}\n`);
      return 2;
    }
    const r = routeRejectApproach(rec);
    if (r.error) {
      process.stderr.write(`faff spec-review route: ${r.error}\n`);
      return 2;
    }
    process.stdout.write(JSON.stringify(r.route) + "\n");
    return 0;
  }
  if (action !== "extract-evidence") {
    process.stderr.write("faff spec-review: expected: extract-evidence | collate-evidence | write-evidence | prepare-comment | confirm-comment | carry-check | route | round | hold\n");
    return 2;
  }
  const filePath = values["--file"];
  const readFromFile = filePath != null && filePath !== "-";
  let body;
  try {
    body = readFromFile ? fs.readFileSync(filePath, "utf8") : fs.readFileSync(0, "utf8");
  } catch (e) {
    process.stderr.write(`faff spec-review extract-evidence: cannot read ${readFromFile ? filePath : "stdin"}: ${e.message}\n`);
    return 2;
  }
  const evidence = extractSpecReviewEvidence(body);
  if (evidence == null) {
    process.stderr.write("faff spec-review extract-evidence: no '## Spec-review evidence' block found\n");
    return 1;
  }
  process.stdout.write(evidence.replace(/\s+$/, "") + "\n");
  return 0;
}

module.exports = { writeEvidenceFrom, routeRejectApproach, extractSpecReviewEvidence, cmdSpecReview, makePathExists, makeMoveCheck };
