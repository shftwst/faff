// FAFF-1500: the prose that tells a builder how to settle a review finding and what to do when the pass does not
// stand. The behaviour is in the commands; these checks pin the instructions that send a build to them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const skill = (...parts) => readFileSync(join(REPO, "plugin", "skills", ...parts), "utf8");
const flat = (text) => text.replace(/\s+/g, " ");

const graft = skill("faff-graft", "SKILL.md");
const step9 = flat(graft.slice(graft.indexOf("**Step 9: Review phase"), graft.indexOf("**Step 9b: Open the PR")));

test("graft Step 9 sends one settled resend after an unsettled-finding refusal, and parks on a second refusal", () => {
  assert.match(step9, /Exit 1 with `unsettled finding` lines → settle each named finding and send the settled verdict once, with the same round number/);
  assert.match(step9, /A second refusal, or any other exit 1 \(malformed input\) → log it and write `--park needs-human`/);
  assert.match(step9, /Exit 2 \(writer fault\) or 3 \(round saved, collation failed\) → retry once with identical input and round/);
});

test("graft Step 9 asks status whether the recorded pass stands, and never records an acceptance itself", () => {
  assert.match(step9, /run `faff review-acceptance status --json --run-dir "\$run_dir" --issue <ISSUE>`/);
  assert.match(step9, /graft never runs `faff review-acceptance record` or writes `review-acceptance\.json`/);
  assert.match(step9, /Any `unsettled` finding takes the `needs-human` park/);
});

test("graft Step 9 stops for the operator in an interactive run, with each finding as status prints it and the exact ids quoted for the shell", () => {
  assert.match(step9, /\*\*Interactive:\*\* stop\. Show each blocking finding \(id, severity, title, rationale\) as `faff review-acceptance status` prints it without `--json`/);
  assert.match(step9, /the `record` command built from the exact ids in the JSON, each id in single quotes with an inner quote written `'\\''`/);
  assert.match(step9, /On the operator's word, run `status` again/);
});

test("graft Step 9 parks an automated build before any pull request and says how the operator finishes it", () => {
  assert.match(step9, /\*\*Automated:\*\* run `status` before any park write, then park `needs-human` before opening a PR/);
  assert.match(step9, /The park comment names each finding as `status` prints it without `--json` and tells the operator to re-run `\/faff-graft <ISSUE>` interactively/);
  assert.match(step9, /mints a new run, reuses the parked build's checkout and starts again at Step 5, so the gates, this check and the review run again; if the risk is accepted again, it stops as above/);
});

test("the kernel states when a pass stands, and the review skills no longer say outcomes never gate", () => {
  const kernel = flat(skill("faff", "references", "kernel.md"));
  assert.match(kernel, /A `pass` stands only when every defect finding \(any severity but `observation`\) is settled as `fixed`, `refuted` or `accepted-risk`, and every `major` or `critical` finding settled `accepted-risk`, or one with no valid severity, is covered by an acceptance a person recorded for this exact verdict/);
  assert.match(kernel, /read a pass that does not stand as `needs-human`/);
  const adversarial = flat(skill("faffter-dark-adversarial-review", "SKILL.md"));
  const noon = flat(skill("faffter-noon-review", "SKILL.md"));
  for (const [name, text] of [["adversarial", adversarial], ["noon", noon]]) {
    for (const stale of ["Enrichment is audit data, not a gate", "does not independently gate the verdict", "Only the signal governs the merge floor", "Resolutions may remain open at emit", "Best-known at emit, usually `open`", "Interactive findings are advisory"]) {
      assert.ok(!text.includes(stale), `${name} still says: ${stale}`);
    }
  }
  assert.match(adversarial, /Settle each defect finding before a `pass`, interactive or automated: `fixed`, `refuted` with the evidence, or `accepted-risk` with the rationale\. Only an `observation` may stay `open`/);
  assert.match(adversarial, /never relabel a valid serious finding `refuted` to avoid it/);
  assert.match(adversarial, /Retain them and settle each `accepted-risk` with the cap evidence as its rationale; a cap is not a refutation/);
  assert.ok(!adversarial.includes("Retain them with disposition `open`"));
});

test("faff contract review-verdict --describe no longer says the merge floor branches only on signal, and the open and accepted-risk meanings name the standing rule", () => {
  const r = runCli(["contract", "review-verdict", "--describe"]);
  assert.equal(r.code, 0, r.stderr);
  const text = flat(r.stdout);
  assert.ok(!/branches only on `?signal`?/.test(text) && !text.includes("never blocks or escalates the merge"));
  assert.match(text, /\| `accepted-risk` \| [^|]*at major or critical, or with no valid severity, a pass stands only with an acceptance a person recorded for this verdict \(the standing rule\)/);
  assert.match(text, /\| `open` \| undecided; under the standing rule a pass with an open defect finding does not stand, so settle it before the pass is recorded/);
  assert.match(text, /a `pass` stands only when every defect finding/);
});

test("the CLI guide documents both subcommands and says the record is self-declared; the governance guide has a row for a pass that does not stand", () => {
  const cli = flat(readFileSync(join(REPO, "docs", "guide", "cli.md"), "utf8"));
  assert.match(cli, /`review-acceptance record --run-dir DIR --issue ID --finding ID \[--finding ID \.\.\.\] --reason TEXT \[--decision-ref REF\] \[--json\]`/);
  assert.match(cli, /`review-acceptance status --run-dir DIR --issue ID \[--json\]`/);
  assert.match(cli, /The record is self-declared: the name comes from the repository's git settings, nothing verifies it and nothing is signed/);
  const governance = flat(readFileSync(join(REPO, "docs", "guide", "governance-check.md"), "utf8"));
  assert.match(governance, /`review-verdict needs-human` with `review finding` lines \| The pass does not stand\./);
});
