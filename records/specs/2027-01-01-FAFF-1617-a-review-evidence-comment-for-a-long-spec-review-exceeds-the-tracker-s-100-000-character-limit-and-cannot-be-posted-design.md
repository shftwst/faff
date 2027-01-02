# FAFF-1617: review evidence too long for one tracker comment is posted in checked parts

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1617.

Spec for tracker issue `FAFF-1617` (a review evidence comment for a long spec review exceeds the tracker's 100,000-character limit and cannot be posted). Audience: the builder, and the reviewers of the one pull request this ticket produces. All paths are relative to the repository root; line numbers are on `origin/main` at `f151d6f7`.

## 1. WHY

faff learns the tracker's comment size limit from configuration. When a rendered spec-review evidence comment is longer than that limit, `faff spec-review prepare-comment` splits it into numbered parts that each fit, prep posts every part as its own comment, and `confirm-comment` records one comment id per part. A new read-only command, `faff spec-review join-evidence`, puts the parts back together into the exact single-comment text that every existing reader already checks. A comment that fits is prepared, posted and confirmed exactly as today.

**Problem.** The evidence comment carries the whole collated review record as one digest-checked JSON line, and nothing in faff knows the tracker's limit: `collate-evidence` and `prepare-comment` both accept a comment of any length and exit 0. On 31 December 2026 the evidence for `FAFF-1575` (13 rounds, 49 objections) and for the second admission of `FAFF-1559` (12 rounds, 45 objections) could not be posted to Linear, so each ticket holds no evidence for its admitted text and the full record lives only in one local clone. This change makes long evidence reach the ticket, still checkable, and makes faff say how it will be posted before anything irreversible happens.

**Measured sizes** (local files, counted in UTF-16 code units, which equal code points for these files):

| Evidence | Rounds | Objections | Comment | JSON block | Text outside the block |
|---|---|---|---|---|---|
| `FAFF-1575` admission | 13 | 49 | 134,670 | 130,695 | 3,975 |
| `FAFF-1559` second admission | 12 | 45 | 119,036 | 115,298 | 3,738 |

A third, the `FAFF-1620` admission after 5 rounds, fitted at 16,227 bytes. The block is 97 per cent of each long comment. Within it, the `occurrences` arrays repeat each claim and take about 31 per cent, so no compaction of the record alone keeps a long review under the limit.

**Reproduced on `origin/main`** (`f151d6f7`, 1 January 2027), in a scratch git root with a two-round review of ten long objections: `collate-evidence --comment` exited 0 and wrote a 203,320-character comment; `prepare-comment` exited 0 with `token: ready-to-post`; `prepcheck --issue` then reported `state: open` (exit 1), because the receipt is pending and can only be cleared by a comment id the tracker will never return.

**Design principles.**

- **Fail closed for old readers.** A part never carries the plain `## Spec-review evidence` heading or the `faff-contract:spec-review-verdict` fence, so a reader that does not know about parts finds no evidence in it and refuses, instead of reading a fragment.
- **One checked form.** The joined text is the single-comment form, byte for byte when the parts came back unchanged. `parseSpecReviewComment`, `faff evidence write spec-review-verdict` and `faff pr open` stay unchanged.
- **The limit belongs to the tracker, not to faff.** It is read from configuration with a built-in value only for a tracker whose limit has been measured. No code path assumes Linear.
- **Never cut recorded text.** Splitting moves text between parts; it drops, shortens or rewrites nothing.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/evidence-collate.js` | JavaScript, governance | `renderSpecReviewComment` (lines 162-182) renders the single comment; `parseSpecReviewComment` (185-202) checks it; `evidenceSection` (33-53) matches the heading exactly |
| `plugin/skills/faff/bin/lib/spec-review.js` | JavaScript, factory | `cmdCollateEvidence` (111-171) and `cmdReviewComment` (224-248) run the `collate-evidence`, `prepare-comment` and `confirm-comment` verbs |
| `plugin/skills/faff/bin/lib/prep-attach.ts` and its emit | TypeScript, factory | `prepareReviewComment` and `confirmReviewComment` (emit lines 842-898) write the marker's `review_evidence` receipt |
| `plugin/skills/faff/bin/lib/prepcheck.js` | JavaScript, factory | `reviewEvidenceConfirmed` (lines 20-27) decides whether a receipt still blocks the session |
| `plugin/skills/faff/bin/lib/reviewed-attachment.ts` and its emit | TypeScript, factory | `prepareApprovedAttachment` (lines 80-143) renders the evidence comment on an ordinary approval and already has a `manual` route (lines 112, 117) |
| `plugin/skills/faff/bin/lib/pr-open.ts` | TypeScript, factory | Reads the evidence file it is given (lines 363-372) and pipes it to `faff evidence write spec-review-verdict`; it does not check that the file was posted |
| `plugin/skills/faff/bin/lib/config-core.js` | JavaScript | Registered configuration keys and defaults |

**Scope.** The change sits between the rendered evidence comment and the tracker: the size check, the split, the multi-part receipt and the join. The review record and its rendering do not change.

## 2. Out of scope

| Item | Why | Where a future issue extends it |
|---|---|---|
| A spec comment over the limit | `FAFF-1349` (a complex-tier spec outgrows the comment cap) owns it; its design choice between a pointer and a continuation is still open | It can reuse `trackerCommentLimit` from the new module (section 3) |
| Compacting the record (for example dropping the claim repeated in `occurrences`) | Changes the checked block and the anchored schema, and still does not bound the size | `renderSpecReviewComment` and `anchoredSpecReview` in `evidence.js` |
| Posting the parts through a faff command that reads them back | faff's CLI does not reach the tracker; prep posts. `FAFF-1438` (a command that posts and reads back) was cancelled | `faff spec-review confirm-comment` |
| Which evidence comment graft picks when an older whole comment exists | Today graft takes the newest comment with the heading (`plugin/skills/faff-graft/SKILL.md` line 361); `FAFF-1449` and `FAFF-1468` own discovery | graft Step 9b and `faff pr open` |
| Binding the evidence to the spec text it covers | `FAFF-1566` (an anchored verdict names the spec text it approved) | `anchoredSpecReview` in `evidence.js` |
| A built-in limit for GitHub Issues, Jira or any other tracker | Not measured; an operator sets `tracking.comment_max_chars` | `KNOWN_COMMENT_LIMITS` in the new module |
| The findings table of `FAFF-1560` | Separate ticket; it renders into the same comment and inherits the split (section 4, "Where this meets other work") | `renderSpecReviewComment` |
| Repairing tickets already admitted with unposted evidence | A one-off operator step with the new commands, not code (section 7) | None |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Whole comment | The text `renderSpecReviewComment` returns: heading, preamble lines, the `faff-contract:spec-review-verdict` fence holding the one-line JSON block, and the `sha256:` line |
| Comment limit | The most characters the configured tracker accepts in one comment, or none when unknown |
| Part budget | The comment limit minus `PART_MARGIN` (1,000). Every part is at most this long |
| Part | One comment body holding a numbered piece of the whole comment |
| Length | A string's length in UTF-16 code units (JavaScript `String.prototype.length`). It is never less than the code-point count, so a text that fits by this count also fits a tracker that counts code points |

### Configuration

```
KEY tracking.comment_max_chars      # positive integer, or absent
  registered in config-core.js with no value (absent by default)

CONST KNOWN_COMMENT_LIMITS = { linear: 100000 }   # keyed by lower-cased tracking.tracker
CONST PART_MARGIN = 1000

FUNCTION trackerCommentLimit(config) -> Integer | null
  1. IF tracking.comment_max_chars is set:
       a. IF it is a positive safe integer: RETURN it
       b. ELSE: throw a configuration error naming the key and the value
  2. IF tracking.tracker (trimmed, lower-cased) is a key of KNOWN_COMMENT_LIMITS: RETURN that value
  3. RETURN null          # no known limit: behave as today
```

**Chosen:** a configuration key with a built-in table holding only measured trackers. The Linear figure comes from the binary probe recorded on `FAFF-1349` and matches the `maxLength` of 100,000 that the Linear connector declares on its comment tools; the connector schema is not read at run time, because faff's CLI does not see the connector.

### Part format

Part `i` of `n` (1-based, `n` ≥ 2) is:

~~~~
## Spec-review evidence, part <i> of <n>
<preamble lines assigned to this part, possibly none, each followed by a newline>
```faff-contract:spec-review-verdict-part
{"part":<i>,"of":<n>,"sha256":"<sha256 of the whole JSON block>"}
<slice i of the JSON block, possibly empty>
```
~~~~

- The first fence line is the part header, a JSON object with exactly the keys `part`, `of` and `sha256`, in that order.
- The last part is followed, after its fence, by the whole comment's `sha256: <hex>` line, unchanged.
- Preamble lines are every line of the whole comment between its heading line and its fence line, blank lines included, in order, assigned greedily to parts from part 1 onwards. Today's renderer (`evidence-collate.js` lines 168-181) writes them as a blank line, the headline, a blank line, the admission line and a blank line when there is an admission, the summary lines and a closing blank line. The part adds no blank lines of its own, so the lines between a part's heading and its fence are exactly its preamble lines. A part takes slices of the block only after the preamble is used up.
- Slices of the block, concatenated in part order, equal the block. A cut between two slices falls only between two ASCII letters or digits, so at a cut no slice starts or ends with whitespace, a backtick, a tilde or half of a surrogate pair. The first slice still starts with the block's opening `{` and the last still ends with its closing `}`, as the single comment does; the rule constrains cuts only.
- Backticks inside a slice cannot close the fence: a closing fence must start a line, and the block holds no newline (it is one JSON line), so no slice holds one and the only line start inside the fence is the slice's own first character, which is `{` or, after a cut, a letter or digit. This holds for today's single comment too.

**Chosen:** the heading `## Spec-review evidence, part <i> of <n>`. `evidenceSection` compares the whole heading text, so it does not match a part (the fail-closed principle), while a person scanning the ticket still sees what each comment is.

### Command surfaces

| Command | Change |
|---|---|
| `faff spec-review collate-evidence ... --comment` | When a comment limit is known and the comment is longer than the part budget, also print to stderr: `faff spec-review collate-evidence: the comment is <L> characters; the tracker's limit is <limit>; prepare-comment will prepare it as <n> parts`. When the split would refuse, print `faff spec-review collate-evidence: the comment is <L> characters; the tracker's limit is <limit>; prepare-comment will refuse it: <refusal text>` in place of the part count. Exit code and stdout unchanged |
| `faff spec-review prepare-comment --dir DIR --file FILE` | Tracker mode, comment longer than the part budget: writes the parts, records a multi-part receipt and returns `token: "ready-to-post-parts"` (below). Otherwise unchanged, including `ready-to-post`, `posted` and git-only `embed` |
| `faff spec-review confirm-comment --dir DIR --comment-id ID [--comment-id ID]...` | `--comment-id` becomes repeatable. For a multi-part receipt it takes exactly one id per part, in part order. For a single receipt it takes exactly one, as today |
| `faff spec-review join-evidence --file PART [--file PART]...` | New, read-only. Prints the whole comment to stdout, exit 0; exit 1 with a named refusal when the parts do not form one complete, checked set; exit 2 on usage or read errors |

```
RECORD PreparedParts (stdout of prepare-comment):
  issue: String
  token: "ready-to-post-parts"
  body_path: Path              # the whole comment, review-comment.md, as today
  sha256: Hex64                # of the whole comment
  parts: List<{ part: Integer, body_path: Path, sha256: Hex64, length: Integer }>
  limit: Integer               # the comment limit used

RECORD review_evidence (marker receipt), multi-part form:
  path, sha256, kind: "comment"        # as today, for the whole comment
  parts: List<{ path: Path, sha256: Hex64, comment_id?: String }>   # n >= 2 entries, in part order
  comment_id?: String                  # part 1's id, set on confirm
  confirmed_at?: ISO date-time         # set on confirm
  CONSTRAINT comment_id and confirmed_at are both present or both absent
  CONSTRAINT after confirm, every parts[i].comment_id is present, non-blank and distinct,
             and none equals the spec comment id
```

**Chosen:** part 1's id also fills the existing `comment_id` field, so a receipt that is confirmed reads as confirmed to every current check, and `prepcheck` adds one rule for `parts`. Part files are `review-comment.part-<i>.md` beside `review-comment.md` in the spec-review directory.

## 4. HOW

### Splitting

The split turns a whole comment into parts that each fit the part budget, or refuses.

```
PROCEDURE splitEvidenceComment(whole, budget) -> List<String> | Refusal
  1. Parse `whole` into heading, preamble lines, block and digest with the same fence and digest rules
     as parseSpecReviewComment; verify sha256(block) = digest. On failure: refuse "not a whole evidence comment".
  2. IF length(whole) <= budget: RETURN [whole]              # one part: today's comment, untouched
  2a. IF budget is not larger than an empty part (heading, header line, fence lines and digest line):
      refuse "the comment limit <budget + PART_MARGIN> leaves no room for a part".
  3. FOR n = 2, 3, ...:
       a. Lay out parts 1..n: fill each with preamble lines in order while the part (with its heading,
          header line, fence lines and, for part n, the digest line) stays within budget; then fill the
          remaining room with block characters, moving each cut back to the nearest safe position.
          A preamble line that does not fit the room left in the current part ends that part and
          starts the next part; step 3c refuses only when the line does not fit an empty part.
       b. IF every preamble line and every block character is placed: RETURN the n parts.
       c. IF a single preamble line cannot fit in an otherwise empty part: refuse
          "preamble line <k> is <L> characters, longer than a part allows (<room>)".
       d. The search for a safe cut moves back no further than the first block character of the
          current part. IF it finds none and the part also holds preamble lines: end the part after its
          preamble, with an empty slice, and start the block in the next part. IF it finds none and the
          part holds only block characters: refuse "no safe cut in part <i>: characters <a> to <b> of the
          block hold no two adjacent ASCII letters or digits". Adding parts cannot help then, because
          no later part has more block room, so the loop stops.
  4. n is bounded: each part places at least budget minus (heading, header, fences, digest) characters,
     so the loop ends.
```

**Anti-pattern:** cutting the block at a fixed character count. Why: a slice that begins with a backtick on a new line can close the fence early, and a slice ending in a space can lose it to a tracker that trims trailing whitespace.

### Joining

The join rebuilds the whole comment from parts and checks it.

```
PROCEDURE joinEvidenceParts(texts) -> String | Refusal
  1. For each text: find the heading `## Spec-review evidence, part <i> of <n>` (exact form), the
     `faff-contract:spec-review-verdict-part` fence, and its header line. Missing in any text: refuse
     "file <k> is not an evidence part".
  2. Refuse unless the headers agree on `of` = n and on `sha256`, the `part` values are exactly 1..n
     once each, and the heading numbers match the headers. Files may be given in any order.
  3. block = slices concatenated in part order. Refuse unless sha256(block) equals the headers' sha256
     and the `sha256:` line after part n's fence.
  4. preamble = the lines between each part's heading line and its fence line, parts 1..n in order,
     as received, blank lines included.
  5. RETURN "## Spec-review evidence\n" + (each preamble line followed by "\n") +
     "```faff-contract:spec-review-verdict\n" + block + "\n```\nsha256: " + digest + "\n"
     This is the layout renderSpecReviewComment writes, so untouched parts rebuild it byte for byte.
  6. The result must satisfy parseSpecReviewComment; if not, refuse with its message.
```

When the parts come back from the tracker unchanged, the join returns the prepared whole comment byte for byte. When the tracker has changed text outside the fences (it turns issue identifiers into links, tracker issue `FAFF-1521`), the joined preamble differs but the block and digest still check, which is all `parseSpecReviewComment` reads.

### Prepare and confirm

```
PROCEDURE prepare-comment (tracker mode, after today's secret, owner and evidence-write checks)
  1. limit = trackerCommentLimit(config). A configuration error: exit 2, nothing written.
  2. IF limit is null OR length(text) <= limit - PART_MARGIN: today's path, unchanged.
  3. parts = splitEvidenceComment(text, limit - PART_MARGIN). A refusal: exit 1, nothing written,
     the marker unchanged.
  4. Write review-comment.md (the whole comment) and review-comment.part-<i>.md atomically, mode 0600;
     remove any review-comment.part-<j>.md with j > n left by an earlier preparation.
  5. IF the marker's receipt already names the same whole-comment sha256 and the same part sha256s:
       confirmed -> token "posted" with the recorded ids; pending -> "ready-to-post-parts".
     ELSE write the multi-part receipt (no ids) and return "ready-to-post-parts".

PROCEDURE confirm-comment --comment-id ID...
  1. Multi-part receipt: require exactly n ids, non-blank, distinct, none equal to the spec comment id;
     re-hash every part file against the receipt, then join the part files (joinEvidenceParts) and
     check the joined text's sha256 against the receipt's whole-comment sha256. review-comment.md
     need not still exist. Any mismatch or join refusal: exit 2, "prepared review comment is missing
     or changed" (today's message), nothing written.
  2. Record parts[i].comment_id, comment_id = ids[0] and confirmed_at. A repeat with the same ids
     returns "posted"; different ids against a confirmed receipt refuse "review comment receipt changed".
  3. Single receipt: exactly one id, as today; more than one refuses with a usage error.
```

`prepcheck`'s `reviewEvidenceConfirmed` additionally requires, when `parts` is present, at least two entries and a non-blank `comment_id` on every one. A receipt with unconfirmed parts keeps the session blocked, as a pending single receipt does today.

### The ordinary approval path

`prepareApprovedAttachment` renders the evidence before the spec is restaged. When a comment limit is known and the rendered comment is longer than the part budget, it returns `{ status: "manual", reason: "review evidence is <L> characters, over the part budget of <budget>; publish it with collate-evidence and prepare-comment" }` before writing any file. Prep's skill already routes `manual` to "Other review evidence" (`plugin/skills/faff-prep/SKILL.md` lines 165-168), which reaches `prepare-comment`.

The evidence then reaches `faff pr open` the way it does today, through the tracker. Prep posts the parts and confirms them; graft Step 9b item 1 (edited as below) saves the parts from the ticket, joins them with `join-evidence` into `$evidence`, and passes that file to `pr open` exactly as it passes a single saved comment now. No local file from prep is handed to graft on either path. When the join refuses, graft has no `$evidence` and reports the refusal text, so a missing verdict write is stated rather than silent.

**Chosen:** reuse the existing `manual` route rather than teaching `prep attach --confirm --review-comment-id` about parts. It keeps one place that writes multi-part receipts and leaves the reviewed-attachment proof untouched.

### Skill prose

- `plugin/skills/faff-prep/SKILL.md`, **Publish** line (line 168): add `ready-to-post-parts` → post each `parts[i].body_path` intact as its own comment, in part order, then `confirm-comment` with one `--comment-id` per part in the same order.
- `plugin/skills/faff-graft/SKILL.md`, Step 9b item 1 (line 361): when the newest evidence comment is `part 1 of n`, save it and the comments whose part header carries the same `of` and `sha256`, then `faff spec-review join-evidence --file ...` writes `$evidence`; a refusal means no `$evidence`, and graft reports the refusal text instead of dropping it.

Both are edits to existing lines; no new paragraph. The join itself is code.

### Where this meets other work

| Work | Meeting point | What the later build does |
|---|---|---|
| `FAFF-1559` (in build, branch pushed, not merged) | Changes `collateSpecReviewRounds` and the stderr lines of `cmdCollateEvidence` (`spec-review.js` lines 122-125) | Whichever lands second rebases; the size warning is one more stderr line after the skipped lines. Rejected rounds never reach the rendered comment, so the split is unaffected |
| Pull request 1726, `FAFF-1575` (draft) | Rewrites `prepareReviewComment`, `confirmReviewComment` and `prepareApprovedAttachment` | Whichever lands second rebases; the multi-part receipt is a new branch inside those functions and must keep 1726's coverage refusal ahead of it |
| `FAFF-1560` (being redrafted) | Its findings table goes in the preamble of the same comment; its redraft must state a behaviour at the limit | It inherits the split: table rows are preamble lines, spread over parts by line. Its only constraint is that no single rendered line exceeds a part |

### Edge cases

- `tracking.comment_max_chars` set to 0, a negative number, a non-integer or text: `prepare-comment` exits 2 naming the key; `collate-evidence` prints no size line, prints one stderr line naming the key and its value, and keeps its exit code and stdout unchanged.
- A block with no safe cut in a part's range (a run of punctuation or spaces longer than a part): the split refuses with the "no safe cut" message and `prepare-comment` exits 1 with nothing written.
- A limit at or below `PART_MARGIN` plus the fixed part overhead: the split refuses with "the comment limit <limit> leaves no room for a part".
- No limit known: no size line, no split; behaviour is today's.
- Git-only mode: `prepare-comment` returns `embed` before any size check, as today (`prep-attach` emit line 856). The evidence is appended to `.faff/specs/<issue>.md` and committed with the spec; no comment limit applies.
- A part file edited after preparation: `confirm-comment` refuses, as for a single comment today.
- A set of parts given to `join-evidence` with one missing, one repeated or one from another evidence: refused by step 2 or 3 of the join.

### Failure modes

- **The tracker changes text inside a fence.** Today's single evidence comment already relies on fenced JSON coming back intact (graft reads it from the tracker and the digest is checked). If a tracker does change it, `join-evidence` refuses with a digest mismatch, so the failure is visible at pull request time as a `pr open` warning, never as wrong evidence.
- **The margin is too small for a tracker's counting.** The post fails at the tracker with its own error. The operator lowers `tracking.comment_max_chars` and runs `prepare-comment` again, which writes a new receipt for the new parts.

## 5. Scenarios

```
Given tracking.tracker is linear and tracking.comment_max_chars is not set
And a spec-review directory whose collated evidence comment is 134,670 characters
When the operator runs faff spec-review prepare-comment on that comment
Then it exits 0 with token ready-to-post-parts and two parts
And every part file is at most 99,000 characters
And faff spec-review join-evidence given the two part files prints the prepared whole comment byte for byte
```

```
Given a prepared two-part receipt
When confirm-comment is given only one comment id
Then it exits non-zero, records nothing, and faff prepcheck for the issue still reports state open
And when confirm-comment is given two distinct ids in part order, prepcheck reports state attached
```

```
Given the same two part files
When join-evidence is given only part 2
Then it exits 1 and names the missing part
And when part 2's block slice has one character changed, join-evidence exits 1 with a digest refusal
And when only part 1's preamble has changed (an issue identifier turned into a link), join-evidence exits 0 and its output passes faff evidence write spec-review-verdict
```

```
Given tracking.tracker is set to a tracker with no built-in limit and tracking.comment_max_chars is not set
When prepare-comment runs on a 134,670-character comment
Then it returns token ready-to-post with one body_path, as before this change
```

```
Given a git-only prep
When prepare-comment runs on a 134,670-character comment
Then it returns token embed with the whole comment
```

## 6. Design decision rationale

**Where does evidence that does not fit one comment go?**
- A short comment with the digest, the full record kept elsewhere. Before the pull request exists the only other copy is the local `.faff/spec-review/<issue>/` directory, which another machine cannot read; the pull request's anchor comes later and not at all in a parked prep. Fails "reaches the ticket".
- A file attachment on the ticket. Tracker-specific; not every tracker's connector can upload.
- Compacting the record. Changes the checked schema and does not bound the size (section 1).
- Numbered parts with a checked join. Keeps the whole record on the ticket for any number of rounds, tracker-neutral, and old readers fail closed.
- **Chosen:** numbered parts with a checked join. The danger `FAFF-1349` names for split specs (a reader that finds part 1 and misses the rest) is closed here by code: a part is not evidence to any reader except `join-evidence`, which refuses an incomplete set.

**Where is the limit known?**
- A constant for Linear. Assumes one tracker.
- Read from the connector at run time. The CLI cannot see the connector; prose would carry it.
- **Chosen:** configuration with a measured built-in table (section 3).

**How is length counted?**
- Bytes overstate (the `FAFF-1575` comment is 135,110 bytes and 134,670 characters). Code points are what Linear was measured against (`FAFF-1349`).
- **Chosen:** UTF-16 code units, never fewer than code points, plus `PART_MARGIN`.

**Who splits?**
- `collate-evidence --comment` stays the producer of the whole comment, which `pr open`, `write-evidence` and the admission path already consume.
- **Chosen:** `prepare-comment` splits, because it is the step that already knows the destination (tracker or git-only) and writes the receipt.

## 7. Open questions and assumptions

**Open questions.** None block the build. One operator decision follows it:

- Tickets already admitted with evidence held locally (`FAFF-1575`, `FAFF-1559`). Both prep markers hold a confirmed receipt for an older, smaller comment (`.faff/prep/FAFF-1575.json` and `FAFF-1559.json` in their prep worktrees, kind `comment`). Read from `prepareReviewComment`: a standalone `prepare-comment` with a different whole comment replaces that receipt with a pending one, so after this ships the operator can run `prepare-comment` on each held comment in its prep worktree, post the parts and confirm. `FAFF-1575`'s pull request already carries the record in its anchor, because `faff pr open` accepted the local file. Whether to post retroactively is the operator's choice; no code is needed either way.

**Assumptions.**

- **Assumes:** a tracker returns the text inside a fenced block unchanged, as the single evidence comment already relies on. Builder check: none beyond the existing reliance; the join's digest check reports a breach.

## 8. DONE

### From WHY

- [ ] A review whose whole evidence comment is longer than the Linear limit is prepared as parts that each fit, instead of one comment the tracker refuses.
- [ ] `collate-evidence --comment` prints the size line on stderr when the comment will be split, and its exit code and stdout are unchanged.
- [ ] When the split would refuse, `collate-evidence --comment` prints the refusal form of the size line, naming the refusal text, with its exit code and stdout unchanged.

### From WHAT

- [ ] `tracking.comment_max_chars` is a registered key, absent by default; `faff config get tracking.comment_max_chars` exits 0.
- [ ] `trackerCommentLimit` returns the key's value when set, 100,000 for `tracking.tracker: linear`, and null otherwise; an invalid value is a named error.
- [ ] Each part has the heading, fence, header line and trailing digest described in section 3, and no part has the heading `## Spec-review evidence` alone or the `faff-contract:spec-review-verdict` fence.
- [ ] `prepare-comment` returns `ready-to-post-parts` with the `PreparedParts` fields, and writes the multi-part receipt.
- [ ] `confirm-comment` accepts repeated `--comment-id` and records one id per part, with part 1's id in `comment_id`; it checks the joined part files against the whole-comment sha256 and succeeds when `review-comment.md` has been removed.
- [ ] `faff spec-review join-evidence` exists, is listed in the `spec-review` usage line and in `docs/guide/cli.md`, and writes nothing.
- [ ] The new pure functions (`trackerCommentLimit`, `splitEvidenceComment`, `joinEvidenceParts`) live in a new TypeScript module under `plugin/skills/faff/bin/lib/` in the factory region, with its committed emit.

### From HOW

- [ ] A comment within the part budget is prepared, posted and confirmed exactly as before; existing tests for `prepare-comment` and `confirm-comment` pass unchanged.
- [ ] Cuts fall only between two ASCII letters or digits, and every preamble line stays whole.
- [ ] When a part holding preamble lines has no safe cut in its block room, the split ends that part after its preamble and starts the block in the next part, rather than refusing.
- [ ] Joining untouched parts returns the prepared whole comment byte for byte, and the result passes `parseSpecReviewComment`.
- [ ] Joining refuses a missing, repeated or foreign part, a changed slice and a mismatched digest line, naming the cause.
- [ ] Joining parts whose text outside the fences was changed (preamble lines edited, as a tracker does when it links issue identifiers) still succeeds, and the block and digest are still checked.
- [ ] `prepcheck` treats a multi-part receipt as confirmed only when every part has an id.
- [ ] `prepareApprovedAttachment` returns `manual` with the size reason, and writes no file, when the rendered evidence is longer than the part budget.
- [ ] Re-running `prepare-comment` on the same comment returns `posted` when confirmed and `ready-to-post-parts` when pending, and leaves no part file from an earlier, longer preparation.
- [ ] Git-only `prepare-comment` returns `embed` for a comment of any length.
- [ ] The prep skill's Publish line and graft Step 9b item 1 are edited as section 4 states, with no new paragraph.

### From HOW (edge cases)

- [ ] An invalid `tracking.comment_max_chars` makes `prepare-comment` exit 2 with nothing written, and makes `collate-evidence --comment` print one stderr line naming the key and its value, with its exit code and stdout unchanged.
- [ ] A block with no safe cut in a part's range makes the split refuse with the "no safe cut" message, and `prepare-comment` exit 1 with nothing written.
- [ ] A limit too small for an empty part refuses with "the comment limit <limit> leaves no room for a part" (step 2a), before any other refusal.
- [ ] A preamble line longer than a part allows refuses with its line number and length.

### Tests

- [ ] Tests live in `test/`, run under `node --test`, and add no `--selftest` block; `join-evidence` has its `lint-cli-coverage` entry.
- [ ] A test splits and joins a fixture built to the measured shape of the `FAFF-1575` evidence (13 rounds, 49 objections, about 135,000 characters) and checks the part count, every part's length and the byte-for-byte join.

### Integration smoke test

```
1. In a scratch git root with tracking.tracker: linear, write round files whose collated comment exceeds 99,000 characters.
2. collate-evidence --comment > comment.md          -> exit 0, stderr names 2 parts
3. prepare-comment --file comment.md                -> ready-to-post-parts, 2 part paths
4. confirm-comment --comment-id a --comment-id b    -> posted; prepcheck --issue -> attached
5. join-evidence --file part-2 --file part-1 > e.md -> exit 0; e.md equals comment.md
6. faff evidence write spec-review-verdict < e.md   -> exit 0
```

## Follow-up tickets

None. The related gaps are existing tickets: `FAFF-1349`, `FAFF-1449`, `FAFF-1468`, `FAFF-1566`.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request: a new pure module (split, join, limit), changes to three verbs, one receipt shape, one `prepcheck` rule, one early return in the approval path, two edited skill lines and tests. About two days. | No issues |
| Workstream fit | In the project "Agentic delivery is defensible under a strict quality system"; it restores evidence on the ticket for admitted specs, which that outcome needs. | No issues |
| Dependencies | No blocker on main. Pull request 1726 (`FAFF-1575`, draft) and the `FAFF-1559` branch edit the same functions. `FAFF-1560`'s redraft should cite this ticket's split as its behaviour at the limit. | Land in whichever order is ready; the second rebases. Tell the `FAFF-1560` redraft about the split |
| Risk | Relies on fenced text coming back unchanged, which the single comment already relies on; the join's digest check makes a breach visible. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that a part cannot be read as evidence: evidenceSection compares the whole heading text with 'spec-review evidence' (evidence-collate.js line 40) and EVIDENCE_FENCE_RE needs whitespace after 'spec-review-verdict', so the '-part' fence does not match."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that git-only needs no split: prepareReviewComment returns embed before the tracker branch (prep-attach emit line 856)."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The recovery path for FAFF-1575 and FAFF-1559 was asserted without reading their markers; read both, each holds a confirmed kind-comment receipt, and prepareReviewComment replaces a receipt whose sha256 differs (line 873). Section 7 now cites this."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
