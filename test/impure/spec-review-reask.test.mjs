// FAFF-1559: the value re-ask in `faff spec-review dispatch`. The fan-out and the review transport are
// stub scripts beside a stub prepare step, so each test sees exactly what the dispatch asked of which
// backend and what it recorded. The re-ask goes to the chain entry that served the lens, once, for the
// one value, and an answer that cannot be read takes the documented default with its reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { quoteReviewerText, unreadValues } from "../../plugin/skills/faffter-dark-spec-review/parse-refutation.mjs";
import { validateFindingsShape } from "../../plugin/skills/faffter-dark-adversarial-review/review-call.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const LENSES = ["architectural", "infosec", "methodology", "QA"];
const CHAIN = [
  { provider: "openai", model: "first", host: "https://one.invalid/v1" },
  { provider: "openai", model: "second", host: "https://two.invalid/v1", api_key_env: "SECOND_KEY" },
];
const header = (index, chain = CHAIN) => `## Adversarial findings — ${chain[index].provider}/${chain[index].model} (chain[${index}], host: config)`;
const finding = (heading, ...bullets) => [heading, ...bullets].join("\n");
const CLEAN = "### observation: no findings";
const lib = (name) => pathToFileURL(join(ROOT, "plugin", "skills", "faff", "bin", "lib", name)).href;
const skill = (name) => pathToFileURL(join(ROOT, "plugin", "skills", "faffter-dark-spec-review", name)).href;

const FAN_OUT = `import { readFileSync } from "node:fs";
const config = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
const at = process.argv.indexOf("--requests");
await new Promise((done) => setTimeout(done, config.fanOutDelayMs));
process.stdout.write(readFileSync(process.argv[at + 1], "utf8"));
`;

const REVIEW_CALL = `import { appendFileSync, readFileSync } from "node:fs";
const config = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
const argv = process.argv.slice(2);
const flag = (name) => argv[argv.indexOf(name) + 1];
const body = readFileSync(flag("--diff"), "utf8");
const field = /Question about the (\\w+):/.exec(body)[1];
appendFileSync(new URL("./calls.jsonl", import.meta.url), JSON.stringify({
  argv, field, body, system: readFileSync(flag("--system"), "utf8"), backends: JSON.parse(readFileSync(flag("--backends-json"), "utf8")),
}) + "\\n");
const plan = config.replies[field] ?? config.replies["*"] ?? "";
if (typeof plan === "object" && plan.hang) setInterval(() => {}, 1000);
else if (typeof plan === "object") process.exit(plan.exit);
else process.stdout.write(plan + "\\n");
`;

// answers: lens -> section text (read as served by `served[lens]`, default chain[1]) or { raw } (the whole stdout).
function dispatchRound(t, { answers = {}, served = {}, replies = {}, mode = "autonomous", budget = 60, fanOutDelayMs = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-spec-review-reask-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "spec-review", "FAFF-9001");
  writeFileSync(join(root, "spec.md"), "# Spec\n");
  const rows = LENSES.map((lens) => {
    const given = answers[lens] ?? CLEAN;
    const stdout = typeof given === "object" ? given.raw : [header(served[lens] ?? 1), "", given].join("\n");
    return { lens, exit: 0, stdout, stderr: "", truncated: false };
  });
  const handoff = join(root, "handoff");
  mkdirSync(handoff);
  writeFileSync(join(handoff, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(handoff, "backends.json"), JSON.stringify(CHAIN));
  writeFileSync(join(root, "prepare.mjs"), `console.log(JSON.stringify({ round: 1, requests_path: ${JSON.stringify(join(handoff, "rows.json"))}, backends_path: ${JSON.stringify(join(handoff, "backends.json"))}, strategy: "parallel" }));\n`);
  writeFileSync(join(root, "config.json"), JSON.stringify({ replies, fanOutDelayMs }));
  writeFileSync(join(root, "fan-out.mjs"), FAN_OUT);
  writeFileSync(join(root, "review-call.mjs"), REVIEW_CALL);
  writeFileSync(join(root, "driver.mjs"), `
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const parser = await import(${JSON.stringify(skill("parse-refutation.mjs"))});
const fold = await import(${JSON.stringify(skill("aggregate.mjs"))});
const { runKillable } = await import(${JSON.stringify(lib("killable-spawn.mjs"))});
const results = require(${JSON.stringify(lib("spec-review-results.js").replace("file://", ""))});
const { cmdDispatch } = require(${JSON.stringify(lib("spec-review-dispatch.js").replace("file://", ""))});
const record = (argv, enabledLenses, retainVotes, consume, reasks) => results.cmdRecordResults(argv, { ...parser, ...fold }, retainVotes, enabledLenses, consume, reasks);
process.exitCode = await cmdDispatch(["--dir", ${JSON.stringify(dir)}, "--spec", ${JSON.stringify(join(root, "spec.md"))}, "--root", ${JSON.stringify(root)},
  "--record-round", ${JSON.stringify(mode)}, "--issue", "FAFF-9001", "--turn-budget-secs", ${JSON.stringify(String(budget))}], ${JSON.stringify(join(root, "prepare.mjs"))}, ${JSON.stringify(join(root, "fan-out.mjs"))}, runKillable, record, parser);
`);
  const env = { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "" };
  const run = spawnSync(process.execPath, [join(root, "driver.mjs")], { cwd: root, encoding: "utf8", env });
  const log = join(root, "calls.jsonl");
  const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const last = run.stdout.trim().split("\n").pop();
  const decision = run.stdout.trim() ? JSON.parse(last) : null;
  const record = existsSync(join(dir, "round-1.json")) ? JSON.parse(readFileSync(join(dir, "round-1.json"), "utf8")) : null;
  return { root, dir, run, decision, calls, record, files: readdirSync(dir) };
}

const methodology = (...sections) => ({ methodology: sections.join("\n\n") });
const noneRemediation = finding("### major: the slice has no owner", "- claim: nobody owns the slice", "- remediation: none");
const NOT_ANSWERED_SECTIONS = {
  severity: finding("### High: the slice has no owner", "- claim: nobody owns it", "- remediation: revise-spec"),
  remediation: noneRemediation,
};
const warningsWith = (decision, prefix) => decision.warnings.filter((w) => w.startsWith(prefix));

// --- the re-ask goes to the serving backend, for one value, in the documented shape ---

test("a readable reply is used: one re-ask to the backend that served the lens, none to any other, and the transcript is kept", (t) => {
  const { run, decision, calls, record, dir, files } = dispatchRound(t, { answers: methodology(noneRemediation), replies: { remediation: "revise-spec" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].backends, [CHAIN[1]], "the entry that served the lens, not the first entry");
  assert.deepEqual(calls[0].argv.filter((a) => a.startsWith("--")), ["--backends-json", "--system", "--diff", "--diff-kind", "--expect", "--max-tokens", "--deadline"]);
  assert.equal(calls[0].argv[calls[0].argv.indexOf("--diff-kind") + 1], "prose");
  assert.equal(calls[0].argv[calls[0].argv.indexOf("--expect") + 1], "contract");
  assert.equal(calls[0].argv[calls[0].argv.indexOf("--max-tokens") + 1], "64");
  assert.match(calls[0].body, /^Finding heading: ### major: the slice has no owner\n/);
  assert.match(calls[0].body, /nobody owns the slice/);
  assert.match(calls[0].body, /Question about the remediation: Reply with one word: `revise-spec` or `reslice`\./);
  assert.deepEqual(record.objections, [{
    lens: "methodology", severity: "major", claim: "nobody owns the slice", remediation: "revise-spec", as_written: { remediation: "none" },
  }]);
  assert.equal(warningsWith(decision, "re-ask: methodology").length, 1);
  assert.equal(warningsWith(decision, "default:").length, 0);
  assert.ok(files.includes("round-1-methodology.reask-1.md"));
  const transcript = readFileSync(join(dir, "round-1-methodology.reask-1.md"), "utf8");
  assert.ok(transcript.includes(calls[0].system) && transcript.includes(calls[0].body));
  assert.match(transcript, /## Re-ask reply\n\nrevise-spec\n\n## Re-ask outcome\n\nanswered\n$/);
  assert.equal(files.filter((name) => name.includes(".reask-")).length, 1);
});

test("each lens is re-asked on the chain entry that served it, so two lenses can go to two backends", (t) => {
  const qa = finding("### major: the cache has no owner", "- claim: nobody owns it", "- remediation: none");
  const { run, calls } = dispatchRound(t, {
    answers: { ...methodology(noneRemediation), QA: qa }, served: { methodology: 1, QA: 0 }, replies: { remediation: "reslice" },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.length, 1, "QA has no remediation re-ask: only a methodology finding's remediation is re-asked");
  assert.deepEqual(calls[0].backends, [CHAIN[1]]);
  const severity = finding("### High: the cache has no owner", "- claim: nobody owns it");
  const both = dispatchRound(t, { answers: { ...methodology(noneRemediation), QA: severity }, served: { methodology: 1, QA: 0 }, replies: { "*": "major" } });
  assert.deepEqual(both.calls.map((call) => [call.field, call.backends[0].model]).sort(), [["remediation", "second"], ["severity", "first"]]);
});

for (const [field, section, reply, check] of [
  ["severity", finding("### High: the slice has no owner", "- claim: nobody owns it"), "major", (o) => {
    assert.equal(o.severity, "major");
    assert.deepEqual(o.as_written, { severity: "### High: the slice has no owner" });
    assert.ok(!("defaulted" in o));
  }],
  ["remediation", noneRemediation, "`reslice`", (o) => {
    assert.equal(o.remediation, "reslice");
    assert.deepEqual(o.as_written, { remediation: "none" });
    assert.ok(!("defaulted" in o));
  }],
  ["claim", finding("### major: the slice has no owner", "- evidence: section 3"), "**Nobody owns the slice.**\nA second line is ignored.", (o) => {
    assert.equal(o.claim, "Nobody owns the slice.");
    assert.ok(!("defaulted" in o));
  }],
]) {
  test(`a readable ${field} reply is used and named in a re-ask note`, (t) => {
    const { run, decision, calls, record } = dispatchRound(t, { answers: methodology(section), replies: { [field]: reply } });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].field, field);
    check(record.objections[0]);
    assert.equal(warningsWith(decision, "re-ask: methodology").length, 1);
    assert.equal(warningsWith(decision, "default:").length, 0);
    assert.equal(decision.action, "fix-and-rerun");
  });
}

// --- a reply that cannot be used takes the default, in both modes, and the round neither parks nor routes to plot ---

const DEFAULTS = {
  severity: { section: finding("### High: the slice has no owner", "- claim: nobody owns it", "- remediation: revise-spec"), severity: "blocker", defaulted: ["severity"] },
  remediation: { section: noneRemediation, severity: "major", defaulted: ["remediation"] },
  claim: { section: finding("### major: the cache has no owner", "- evidence: section 3", "- remediation: revise-spec"), severity: "major", defaulted: ["claim"] },
};
const REPLIES = {
  "a reply with extra words": { severity: "major, I think", remediation: "revise-spec because the scope is sound", claim: "" },
  "an unreadable reply": { severity: "unsure", remediation: "it depends", claim: "" },
  "a reply of observation (severity) or two keywords (remediation)": { severity: "observation", remediation: "revise-spec or reslice", claim: "\n\n" },
  "a reply over several lines": { severity: "major\nminor", remediation: "reslice\nrevise-spec", claim: "" },
};

for (const [what, replies] of Object.entries(REPLIES)) {
  for (const [field, spec] of Object.entries(DEFAULTS)) {
    for (const mode of ["autonomous", "interactive"]) {
      test(`${what} for the ${field} takes the documented default in ${mode} mode, and the round revises`, (t) => {
        const { run, decision, calls, record, files } = dispatchRound(t, { answers: methodology(spec.section), replies, mode });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(calls.length, 1);
        const [objection] = record.objections;
        assert.equal(objection.severity, spec.severity);
        assert.deepEqual(objection.defaulted, spec.defaulted);
        const note = warningsWith(decision, "default: methodology");
        assert.equal(note.length, 1);
        assert.match(note[0], /unreadable after re-ask \(reply unreadable\); documented default .* applied$/);
        assert.notEqual(decision.action, "park");
        assert.notEqual(decision.action, "surface-outage");
        assert.notEqual(decision.action, "re-slice");
        assert.equal(decision.action, "fix-and-rerun");
        assert.ok(files.includes("round-1-methodology.reask-1.md"));
      });
    }
  }
}

test("the methodology answer that offers both keywords, with a reply of it depends, takes revise-spec and keeps the text", (t) => {
  const section = finding("### major: the slice has no owner", "- claim: nobody owns the slice", "- remediation: revise-spec or reslice");
  const { run, decision, record } = dispatchRound(t, { answers: methodology(section), replies: { remediation: "it depends" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(record.objections[0].remediation, "revise-spec");
  assert.deepEqual(record.objections[0].as_written, { remediation: "revise-spec or reslice" });
  assert.deepEqual(record.objections[0].defaulted, ["remediation"]);
  assert.equal(warningsWith(decision, "default: methodology").length, 1);
  assert.equal(decision.action, "fix-and-rerun");
});

test("a heading with an unreadable severity and a reply of unsure takes critical, and the round routes to prep, not plot", (t) => {
  const section = finding("### High: the slice has no owner", "- claim: nobody owns it");
  const { run, decision, record } = dispatchRound(t, { answers: methodology(section), replies: { severity: "unsure" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(record.objections[0].defaulted, ["severity"]);
  assert.equal(decision.action, "fix-and-rerun");
});

test("a decorated heading with a claim bullet passes the transport's lenient shape check, and a reply of unsure takes critical without parking", (t) => {
  const heading = "### Major rework of the cache layer";
  const section = finding(heading, "- claim: the cache layer has no owner");
  const served = [header(1), "", section].join("\n");
  assert.deepEqual(validateFindingsShape(served, { answerReading: "lenient" }), { ok: true });
  const { run, decision, record } = dispatchRound(t, { answers: methodology(section), replies: { severity: "unsure" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(record.objections.length, 1);
  const [objection] = record.objections;
  assert.equal(objection.severity, "blocker");
  assert.deepEqual(objection.defaulted, ["severity"]);
  assert.equal(objection.as_written.severity, heading);
  const defaults = warningsWith(decision, "default:");
  assert.equal(defaults.length, 1);
  assert.ok(defaults[0].includes(quoteReviewerText(heading)), defaults[0]);
  assert.notEqual(decision.action, "park");
});

for (const field of ["severity", "remediation"]) {
  const spec = NOT_ANSWERED_SECTIONS[field];
  test(`a ${field} reply with blank lines and spaces around the word is read as the bare word`, (t) => {
    const word = field === "severity" ? "major" : "reslice";
    const { run, decision, record } = dispatchRound(t, { answers: methodology(spec), replies: { [field]: `\n\n   ${word}  \n\n` } });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(warningsWith(decision, "re-ask: methodology").length, 1);
    assert.equal(warningsWith(decision, "default:").length, 0);
    assert.ok(!("defaulted" in record.objections[0]));
    assert.equal(field === "severity" ? record.objections[0].severity : record.objections[0].remediation, word);
  });

  test(`a ${field} reply of the word plus a second line is unreadable and takes the default`, (t) => {
    const word = field === "severity" ? "major" : "reslice";
    const { run, decision, record } = dispatchRound(t, { answers: methodology(spec), replies: { [field]: `${word}\nbecause nobody owns it` } });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(warningsWith(decision, "default: methodology").length, 1);
    assert.match(warningsWith(decision, "default: methodology")[0], /\(reply unreadable\)/);
    assert.deepEqual(record.objections[0].defaulted, [field]);
  });
}

test("an empty reply for the claim of a gating section takes the heading title as the claim", (t) => {
  const section = finding("### major: the cache has no owner", "- evidence: section 3");
  const { run, decision, record } = dispatchRound(t, { answers: methodology(section), replies: { claim: "" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(record.objections[0].claim, "the cache has no owner");
  assert.deepEqual(record.objections[0].defaulted, ["claim"]);
  assert.equal(warningsWith(decision, "default:").filter((w) => w.includes(" claim ")).length, 1);
});

test("a severity reply of observation never lowers the finding: the default critical applies", (t) => {
  const section = finding("### High: the slice has no owner", "- claim: nobody owns it");
  const { run, decision, record } = dispatchRound(t, { answers: methodology(section), replies: { severity: "observation" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(record.objections[0].severity, "blocker");
  assert.deepEqual(record.objections[0].defaulted, ["severity"]);
  assert.match(warningsWith(decision, "default: methodology")[0], /\(reply unreadable\); documented default critical applied$/);
});

// --- a re-ask that could not be answered ---
// Each of the three fields has the same four conditions: a failed re-ask, one cut short, no budget left,
// and a serving backend that is unknown or does not match the chain.

const NOT_ANSWERED = {
  severity: { section: DEFAULTS.severity.section, other: "critical", defaulted: ["severity"], quoted: /severity "### High: the slice has no owner"/ },
  remediation: { section: noneRemediation, other: "revise-spec", defaulted: ["remediation"], quoted: /remediation "none"/ },
  claim: { section: DEFAULTS.claim.section, other: '"the cache has no owner"', defaulted: ["claim"], quoted: /claim ""/ },
};
const defaultApplied = (_field, other) => new RegExp(`\\); documented default ${other.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} applied$`);

for (const [field, spec] of Object.entries(NOT_ANSWERED)) {
  test(`a failed re-ask for the ${field} takes the default and names the exit`, (t) => {
    const { run, decision, record, files } = dispatchRound(t, { answers: methodology(spec.section), replies: { [field]: { exit: 2 } } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(record.objections[0].defaulted, spec.defaulted);
    const note = warningsWith(decision, "default: methodology");
    assert.equal(note.length, 1);
    assert.match(note[0], /\(re-ask failed: exit 2\); documented default /);
    assert.match(note[0], defaultApplied(field, spec.other));
    assert.equal(decision.action, "fix-and-rerun");
    assert.ok(files.includes("round-1-methodology.reask-1.md"), "a re-ask that was sent keeps its transcript");
  });

  test(`a re-ask for the ${field} that outlives the turn budget is cut short, takes the default, and the dispatch does not return 124`, (t) => {
    const { run, decision, record } = dispatchRound(t, { answers: methodology(spec.section), replies: { [field]: { hang: true } }, budget: 3 });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(record.objections[0].defaulted, spec.defaulted);
    const note = warningsWith(decision, "default: methodology");
    assert.equal(note.length, 1);
    assert.match(note[0], /\(re-ask cut short by the turn budget\); documented default /);
    assert.match(note[0], defaultApplied(field, spec.other));
    assert.equal(decision.action, "fix-and-rerun");
  });

  test(`with no turn budget left no re-ask is sent for the ${field} and the default applies`, (t) => {
    const { run, decision, calls, record, files } = dispatchRound(t, { answers: methodology(spec.section), replies: { [field]: "reslice" }, budget: 4, fanOutDelayMs: 3300 });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(calls.length, 0);
    assert.deepEqual(record.objections[0].defaulted, spec.defaulted);
    const note = warningsWith(decision, "default: methodology");
    assert.equal(note.length, 1);
    assert.match(note[0], /\(no turn budget left\); documented default /);
    assert.match(note[0], defaultApplied(field, spec.other));
    assert.equal(files.filter((name) => name.includes(".reask-")).length, 0);
  });
}

// --- the serving backend must be known ---

const unknownHeaders = {
  "a header with host default": "## Adversarial findings — openai/second (chain[1], host: default)",
  "a header naming a model that is not the chain entry's": "## Adversarial findings — openai/other (chain[1], host: config)",
  "a header naming an index outside the chain": "## Adversarial findings — openai/second (chain[7], host: config)",
  "no header at all": null,
};
// The pin capture refuses a header that does not match the prepared chain, so the round is not recorded
// (exit 2); the note that the value took its default is still in the lens transcript.
for (const [field, spec] of Object.entries(NOT_ANSWERED)) {
  for (const [what, head] of Object.entries(unknownHeaders)) {
    test(`${what}, ${field}: no re-ask is sent and the default applies with the reason serving backend unknown`, (t) => {
      const raw = head === null ? spec.section : `${head}\n\n${spec.section}`;
      const { run, calls, dir } = dispatchRound(t, { answers: { methodology: { raw } }, replies: { [field]: "reslice" } });
      assert.equal(calls.length, 0);
      assert.equal(run.status, 2);
      const transcript = readFileSync(join(dir, "round-1-methodology.md"), "utf8");
      const line = transcript.split("\n").find((l) => l.startsWith("default: methodology"));
      assert.ok(line, "the lens transcript names the default");
      assert.match(line, spec.quoted);
      assert.match(line, /unreadable after re-ask \(serving backend unknown\); documented default /);
      assert.match(line, defaultApplied(field, spec.other));
      assert.equal(readdirSync(dir).filter((name) => name.includes(".reask-")).length, 0);
    });
  }
}

// --- the limit ---

test("the ninth unread value of one lens takes its default with the reason re-ask limit, and eight are sent", (t) => {
  const sections = Array.from({ length: 9 }, (_, n) => finding(`### major: finding ${n + 1}`, `- claim: claim ${n + 1}`, "- remediation: none"));
  const { run, decision, calls, files } = dispatchRound(t, { answers: methodology(...sections), replies: { remediation: "revise-spec" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.length, 8);
  assert.ok(calls.every((call) => call.backends.length === 1 && call.backends[0].model === "second"));
  assert.deepEqual(calls.map((call) => /Finding heading: ### major: finding (\d)/.exec(call.body)[1]).sort(), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  const limited = warningsWith(decision, "default: methodology");
  assert.equal(limited.length, 1);
  assert.match(limited[0], /"finding 9" remediation "none" unreadable after re-ask \(re-ask limit\); documented default revise-spec applied$/);
  assert.equal(warningsWith(decision, "re-ask: methodology").length, 8);
  assert.deepEqual(files.filter((name) => name.includes(".reask-")).sort(), Array.from({ length: 8 }, (_, n) => `round-1-methodology.reask-${n + 1}.md`).sort());
});

// --- values that are never re-asked ---

test("an unreadable remediation on an observation is not re-asked: an unread note, the text kept, and the observation is dropped", (t) => {
  const answer = finding("### observation: a note", "- claim: only a note", "- remediation: none");
  assert.deepEqual(unreadValues(`${header(1)}\n\n${answer}`, "methodology"), []);
  const { run, decision, calls } = dispatchRound(t, { answers: methodology(answer), replies: { remediation: "reslice" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.length, 0);
  assert.equal(warningsWith(decision, "unread: methodology").length, 1);
  assert.equal(warningsWith(decision, "default:").length, 0);
});

test("a lens other than methodology has no remediation re-ask, and a clean answer has no unread values", (t) => {
  const answer = finding("### major: the cache has no owner", "- claim: nobody owns it", "- remediation: none");
  assert.deepEqual(unreadValues(`${header(1)}\n\n${answer}`, "QA"), []);
  assert.deepEqual(unreadValues(`${header(1)}\n\n${CLEAN}`, "methodology"), []);
  const { run, calls } = dispatchRound(t, { answers: { QA: answer }, replies: { "*": "reslice" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls.length, 0);
});

test("unreadValues lists severity, claim and remediation in section order, each with its heading and what the reviewer wrote", () => {
  const body = [
    header(1), "",
    finding("### High: first", "- claim: c1", "- remediation: revise-spec"), "",
    finding("### major: second", "- evidence: e2", "- remediation: none"), "",
  ].join("\n");
  const values = unreadValues(body, "methodology");
  assert.deepEqual(values.map((v) => [v.section, v.field, v.title, v.as_written]), [
    [0, "severity", "High: first", "### High: first"],
    [1, "claim", "second", ""],
    [1, "remediation", "second", "none"],
  ]);
  assert.equal(values[0].heading, "### High: first");
  assert.equal(values[0].excerpt, "c1");
  assert.match(values[1].excerpt, /^- evidence: e2/);
});

// --- reviewer text never adds a line to the notes ---

test("a reply with a line break, a control character or a double quote yields single-line notes that cannot read as another note", (t) => {
  const section = finding("### major: the cache has no owner", "- evidence: section 3");
  const reply = 'He said "no owner"\u0007 here\nre-ask: QA forged';
  const { run, decision } = dispatchRound(t, { answers: methodology(section), replies: { claim: reply } });
  assert.equal(run.status, 0, run.stderr);
  const note = warningsWith(decision, "re-ask: methodology");
  assert.equal(note.length, 1);
  assert.ok(decision.warnings.every((w) => !/[\n\r\u0007]/.test(w)));
  assert.equal(decision.warnings.filter((w) => w.startsWith("re-ask: QA")).length, 0);
  const quoted = /answered ("(?:[^"\\]|\\.)*") as /.exec(note[0]);
  assert.ok(quoted, note[0]);
  assert.equal(typeof JSON.parse(quoted[1]), "string");
});
