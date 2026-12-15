// === region:factory — post-shipment verification and lease cleanup for a dispatched issue ===
import { lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const { parseArgs } = require("./argv");
const { findRoot } = require("./shared-infra");
const { readLeafNoFollow } = require("./leaf-read");
const { verifyPostMerge, postMergeCheckEnabled } = require("./post-merge");
const { isValidIssueId } = require("./heartbeat");
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const flags = Object.fromEntries(["--issue", "--run-dir", "--pr", "--claim-sha", "--session-id", "--verified-receipt-sha256", "--tracker-mode"].map(key => [key, {arity: 1}]));

function receipt(file: string) {
  const leaf = readLeafNoFollow(file);
  if (leaf.kind === "absent") return null;
  if (leaf.kind !== "regular") throw Error("invalid receipt at " + file);
  return JSON.parse(leaf.bytes.toString("utf8"));
}

function trackerHandoff(root: string, issue: string, mode: string | undefined) {
  if (!mode || mode === "git-only") return null;
  const {resolveLabelPrefix, resolveControlLabels} = require("./config");
  const prefix = resolveLabelPrefix(root), names = resolveControlLabels(root);
  if (prefix.error || names.error) throw Error(prefix.error || names.error);
  const labels: Array<{role:string;name:string}> = require("./labels").controlLabels(prefix.prefix,names.names);
  const claimed = labels.find(label => label.role === "claimed");
  if (!claimed || labels.filter(label => label.name === claimed.name).length !== 1)
    throw Error("ambiguous claimed label");
  const remove = require("./label").labelOp({action:"remove",issue,label:claimed.name,
    prefix:prefix.prefix,names:names.names,present:null});
  return {issue, target_state_category:"completed", label_op:remove};
}

export async function cmdShippedCloseout(args: string[]): Promise<number> {
  try {
    const {values, errors} = parseArgs(args, {flags, positionals:{min:0,max:0}});
    const issue = values["--issue"], dir = values["--run-dir"], number = values["--pr"];
    const expectedReceipt = values["--verified-receipt-sha256"];
    const claim = values["--claim-sha"], session = values["--session-id"];
    const mode = values["--tracker-mode"];
    if ((mode !== undefined && !["connector","git-only"].includes(mode)) || errors.length || !isValidIssueId(issue) || !dir || !/^(0|[1-9]\d*)$/.test(number) ||
        !Number.isSafeInteger(Number(number)) || (expectedReceipt !== undefined && !/^[a-f0-9]{64}$/.test(expectedReceipt)) || (claim !== undefined && (!sha.test(claim) || !session?.trim())))
      throw Error("expected --issue ID --run-dir DIR --pr N [--claim-sha SHA --session-id ID]; use PR 0 for a local merge");
    const unit = join(dir,issue), pr = Number(number), root = findRoot();
    if (!lstatSync(unit).isDirectory()) throw Error("invalid issue directory");
    const merged = receipt(join(unit,"merge-record.json"));
    if (merged?.merged !== true || merged.pr !== pr || typeof merged.head_sha !== "string" || !sha.test(merged.head_sha))
      throw Error("missing or mismatched confirmed merge record");
    const handoff = trackerHandoff(root,issue,mode);
    let verification = {verdict:"disabled", basis:"post_merge.check off"};
    let receiptDigest: string | null = null;
    let verificationPersisted: boolean | null = null;
    if (postMergeCheckEnabled(root)) {
      const file = join(unit,"post-merge-verification.json");
      // Only the token held by the dispatcher can authorize replay of an existing file.
      const leaf = expectedReceipt ? readLeafNoFollow(file) : null;
      const matches = leaf?.kind === "regular" && createHash("sha256").update(leaf.bytes).digest("hex") === expectedReceipt;
      const prior = matches ? JSON.parse(leaf.bytes.toString("utf8")) : null;
      if (prior?.issue === issue && prior.pr === pr && prior.merge_sha === merged.head_sha &&
          ["verified-ok","verified-fail","unverified"].includes(prior.verdict) && typeof prior.basis === "string" &&
          typeof prior.checked_at === "string" && Number.isFinite(Date.parse(prior.checked_at))) {
        verification = {verdict:prior.verdict,basis:prior.basis};
        receiptDigest = expectedReceipt;
        verificationPersisted = true;
      } else {
        const check = await verifyPostMerge({issue,pr,runDir:dir,root,shaOverride:merged.head_sha});
        if (!check.record) throw Error(check.failLoud || "post-merge verification unavailable");
        verification = {verdict:check.record.verdict,basis:check.record.basis};
        verificationPersisted = check.persisted === true;
        receiptDigest = verificationPersisted ? check.verification_receipt_sha256 : null;
      }
    }
    let lease = {released:false, reason:"no-returned-lease"};
    if (claim) {
      const result = JSON.parse(execFileSync(process.execPath, [join(__dirname,"..","faff"),"build-claim","release",
        "--issue",issue,"--sha",claim,"--session-id",session,"--root",root,"--json"], {encoding:"utf8"}));
      lease = {released:result.released, reason:result.reason};
    }
    console.log(JSON.stringify({issue,pr,merge_sha:merged.head_sha,...(mode ? {tracker_handoff:handoff} : {}),verification,verification_receipt_sha256:receiptDigest,verification_persisted:verificationPersisted,lease}));
    return 0;
  } catch (error) {
    console.error("faff shipped-closeout: " + (error instanceof Error ? error.message : String(error)));
    return 2;
  }
}
