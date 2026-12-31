// Journeys through `faff prep attach`: a spec is staged, an agent posts it to the tracker as a
// comment, and the attachment is confirmed with the comment's id.

import { arrangeKeeping, capturing, contains, differsFrom, equals, exits, faff, fileJson, filePresent, fileText, journey, prints, printed, trackerCallKeeping, waitingOn, writeFile } from "../build.ts";
import type { Journey, RunStep, Step } from "../journey.ts";

const ISSUE = "KIT-17";
const SPEC = "{folder}/spec.md";
const MARKER = `{repo}/.faff/prep/${ISSUE}.json`;

const READINESS = '```faff-contract:spec-readiness\n{ "confidence": "high", "decisions": [ { "marker": "chosen" } ] }\n```';

const SPEC_TEXT = [
  "# KIT-17: clamp negative retry counts",
  "",
  "Timer Kit's normalizeRetries returns a negative count as it was given.",
  "",
  "## Decisions",
  "",
  "**Chosen:** return 0 for a negative count.",
  "",
  "## Scenarios",
  "",
  "```",
  "Given a negative retry count",
  "When it is normalized",
  "Then the result is 0",
  "```",
  "",
  "```holdout",
  "Given a positive retry count",
  "When it is normalized",
  "Then the result is the count",
  "```",
  "",
  "## 7. DONE",
  "",
  "- [ ] normalizeRetries(-3) returns 0",
  "",
  "confidence: high",
  "",
  READINESS,
  "",
].join("\n");

const stage: readonly Step[] = [
  writeFile("a spec is produced", SPEC, SPEC_TEXT),
  capturing(
    faff("the spec is staged for the tracker", ["prep", "attach", "--issue", ISSUE, "--spec", SPEC, "--mode", "autonomous", "--root", "{repo}", "--json"], [
      exits("the spec is staged", 0),
      prints("the spec is ready to post", "token", equals("ready-to-post")),
      fileJson("the marker is open", MARKER, "attached", equals(false)),
      fileText("the staged spec carries its provenance stamp", SPEC, contains("> Spec: ")),
    ]),
    printed("digest", "spec_sha256"),
  ),
];

const confirm = (name: string, expect: RunStep["expect"]): RunStep => faff(name, ["prep", "attach", "--issue", ISSUE, "--confirm", "--comment-id", "{comment}", "--root", "{repo}", "--json"], expect);

/** Prints the staged spec with its last two lines of text in the other order: the same words, another body. */
const REORDERED = "const lines = require('node:fs').readFileSync(process.argv[1], 'utf8').trimEnd().split('\\n'); const last = lines.pop(); const before = lines.pop(); process.stdout.write([...lines, last, before].join('\\n'));";

const postedAsStaged: Journey = journey({
  name: "prep-attach-confirms-a-spec-posted-as-staged",
  proves: "A staged spec that an agent posts to the tracker unchanged is confirmed as attached, and the marker keeps the comment's id and the digest of the staged spec.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...stage,
    arrangeKeeping("the staged spec is read", "body", "node", ["-e", "process.stdout.write(require('node:fs').readFileSync(process.argv[1], 'utf8').trimEnd())", SPEC]),
    trackerCallKeeping("an agent posts the staged spec as a comment", "comment", "create_comment", { issueId: ISSUE, body: "{body}" }),
    confirm("the attachment is confirmed", [
      exits("the attachment is confirmed", 0),
      prints("the spec is attached", "token", equals("attached")),
      prints("the confirmation names the staged spec's digest", "spec_sha256", equals("{digest}")),
      fileJson("the marker is closed", MARKER, "attached", equals(true)),
      fileJson("the marker keeps the comment's id", MARKER, "comment_id", equals("{comment}")),
      fileJson("the marker keeps the staged spec's digest", MARKER, "spec_sha256", equals("{digest}")),
      filePresent("the tracker holds the comment", "{folder}/tracker.json"),
    ]),
  ],
});

const postedDifferently: Journey = waitingOn(
  {
    ticket: "FAFF-1601",
    fault: "`faff prep attach --confirm` takes a comment id and nothing else, so a spec comment whose text differs from the staged spec (its footer lines in another order) is confirmed as attached and nothing compares the two",
    step: "the attachment is confirmed with the id of the differing comment",
  },
  {
    name: "prep-attach-does-not-confirm-a-comment-that-differs-from-the-staged-spec",
    proves: "A spec comment on the tracker whose text differs from the spec `faff prep attach` staged is not confirmed as that spec's attachment.",
    forks: [],
    fixture: "timer-kit",
    steps: [
      ...stage,
      arrangeKeeping("the staged spec is read with its last two lines in the other order", "body", "node", ["-e", REORDERED, SPEC]),
      trackerCallKeeping("an agent posts that text as the spec comment", "comment", "create_comment", { issueId: ISSUE, body: "{body}" }),
      confirm("the attachment is confirmed with the id of the differing comment", [
        prints("the differing comment is not accepted as the staged spec", "token", differsFrom("attached")),
        fileJson("the marker stays open", MARKER, "attached", equals(false)),
      ]),
    ],
  },
);

export const PREP: readonly Journey[] = [postedAsStaged, postedDifferently];
