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
  assert.match(step9, /After a recorded terminal `pass`, run `faff review-acceptance status --json --run-dir "\$run_dir" --issue <ISSUE>`/);
  assert.match(step9, /A standing pass continues to Step 9b; an `unsettled` blocker takes the `needs-human` park/);
  assert.match(step9, /Otherwise a person must accept: graft never runs `faff review-acceptance record` or writes `review-acceptance\.json`/);
});

test("graft Step 9 stops for the operator in an interactive run with the JSON's text and record command", () => {
  assert.match(step9, /\*\*Interactive:\*\* stop and show the JSON's `text` and `record_command`\. Run `status` again on the operator's word/);
});

test("graft Step 9 parks an automated build before any pull request, after the status run, and says how the operator finishes it", () => {
  assert.match(step9, /\*\*Automated:\*\* park `needs-human` before opening a PR; the park comment quotes the JSON's `text` and tells the operator to re-run `\/faff-graft <ISSUE>` interactively/);
  assert.match(step9, /That re-run reviews the change again in a new run and, if the risk is accepted again, stops as above/);
  assert.ok(step9.indexOf("run `faff review-acceptance status --json") < step9.indexOf("park `needs-human` before opening a PR"), "status runs before any park write");
});

test("the dialogue and judge routes send their recorded pass through the Step 9 standing check before Step 9b", () => {
  const exceptions = flat(skill("faff-graft", "references", "review-exceptions.md"));
  assert.match(exceptions, /A dialogue `pass` or judge admission takes Step 9's standing check before 9b\./);
  assert.match(step9, /\*\*Standing check\.\*\* After a recorded terminal `pass`/);
});

test("the kernel states when a pass stands, and the review skills no longer say outcomes never gate", () => {
  const kernel = flat(skill("faff", "references", "kernel.md"));
  assert.match(kernel, /A `pass` stands only when every defect finding \(any severity but `observation`\) is `fixed`, `refuted` or `accepted-risk`, and each `accepted-risk` rated `major`, `critical` or with no valid severity has an acceptance a person recorded for this exact verdict/);
  assert.match(kernel, /Readers treat any other pass as `needs-human`/);
  const adversarial = flat(skill("faffter-dark-adversarial-review", "SKILL.md"));
  const noon = flat(skill("faffter-noon-review", "SKILL.md"));
  for (const [name, text] of [["adversarial", adversarial], ["noon", noon]]) {
    for (const stale of ["Enrichment is audit data, not a gate", "does not independently gate the verdict", "Only the signal governs the merge floor", "Resolutions may remain open at emit", "Best-known at emit, usually `open`", "Interactive findings are advisory"]) {
      assert.ok(!text.includes(stale), `${name} still says: ${stale}`);
    }
  }
  assert.match(adversarial, /Settle each defect finding before a `pass`, in both modes; only an `observation` may stay `open`/);
  assert.match(adversarial, /An `accepted-risk` rated `major`, `critical` or with no valid severity also needs a person's acceptance\. `fixed` means the change removed the problem the finding describes; a valid finding left in place is `accepted-risk`, never `fixed` or `refuted`\./);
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
  assert.match(cli, /`--json` also carries `record_command`, the `record` command for the accepted risks with each exact id single-quoted and an empty `--reason=''` for the person to fill in/);
  assert.match(cli, /and `text`, the plain output, which for a pass that does not stand ends with a line saying that a fix needs a new graft run/);
  assert.match(cli, /The record is self-declared: the name comes from the repository's git settings, nothing verifies it and nothing is signed/);
  const governance = flat(readFileSync(join(REPO, "docs", "guide", "governance-check.md"), "utf8"));
  assert.match(governance, /`review-verdict needs-human` with `review finding` lines \| The pass does not stand\./);
});
