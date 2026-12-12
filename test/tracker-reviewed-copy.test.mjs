import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const hook = fileURLToPath(new URL("../plugin/hooks/reconcile-comments.cjs", import.meta.url));
const draft = "# QA-12\n> Spec: QA-12\n" + "Keep the café open on Friday.\n".repeat(48) + "admissibility: admissible\n";
const suffix = "spec-review: approve\n";
const stamp = "2026-12-12T10:00:00.000Z";

function fixture(t, approved = draft + suffix) {
  const cwd = mkdtempSync(join(tmpdir(), "faff-draft-"));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const prep = join(cwd, ".faff", "prep");
  const dir = join(cwd, ".faff", "runs", "this-run");
  mkdirSync(prep, {recursive:true});
  mkdirSync(dir, {recursive:true});
  const prior = {id:"first", issueId:"tracker-id", author:{id:"writer"}, createdAt:stamp, body:draft};
  const latest = {...prior, id:"reviewed", createdAt:"2026-12-12T10:00:59.000Z", body:approved};
  const other = {...prior, id:"challenge", author:{id:"human"}, body:"Hold on. The café must close Fridays."};
  const source = join(prep, "QA-12.confirmed.md");
  writeFileSync(source, approved);
  const sha = createHash("sha256").update(approved).digest("hex");
  const marker = {issue:"QA-12", mode:"tracker", attached:true, confirmed_source:true, spec_produced:true,
    spec_sha256:sha, reviewed_attachment:{staged_sha256:sha}, comment_id:latest.id, owner:{run_dir:dir}};
  const ledger = {run_id:"this-run", owner:{status:"running"}, budget:{measure_session_id:"current"}};
  const writeMarker = data => writeFileSync(join(prep, "QA-12.json"), JSON.stringify(data));
  const writeLedger = data => writeFileSync(join(dir, "run-ledger.json"),JSON.stringify(data));
  writeMarker(marker);
  writeLedger(ledger);
  function invoke(page = [prior,latest], extra = {}) {
    const block = {type:"text", text:typeof page === "string" ? page : JSON.stringify(page)};
    const event = {cwd,session_id:"current",hook_event_name:"PostToolUse", tool_name:"mcp__existing__list_comments",
      tool_input:{issueId:"QA-12"}, tool_response:[block],...extra};
    const r = spawnSync(process.execPath,[hook],{input:JSON.stringify(event),encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);
    return r.stdout && JSON.parse(JSON.parse(r.stdout).hookSpecificOutput.updatedMCPToolOutput[0].text);
  }
  return {cwd,source,prior,latest,other,invoke,writeLedger,ledger,writeMarker,marker};
}

test("the confirmed approval stays complete and the earlier draft can be recovered byte for byte", t => {
  const {prior,latest,other,invoke} = fixture(t);
  for (const comments of [[prior,other,latest],[latest,prior,other]]) {
    const page = {comments,hasNextPage:true,cursor:"p2",count:3};
    for (const input of [comments,page]) {
      const result = invoke(input);
      assert.ok(result);
      const rows = Array.isArray(result) ? result : result.comments;
      const compact = rows.find(r => r.id === prior.id);
      assert.ok(Buffer.byteLength(compact.body) < Buffer.byteLength(draft));
      assert.match(compact.body,/earlier draft/i);
      assert.match(compact.body,/final.*spec-review/i);
      const approved = rows.find(r => r.id === latest.id);
      assert.deepEqual(approved,latest);
      compact.body = approved.body.slice(0,-suffix.length);
      assert.deepEqual(result,input);
    }
  }
});

test("a human edit, copied text, unclear ordering or partial page is never hidden", t => {
  const {prior,latest,other,invoke} = fixture(t);
  for (const edits of [{body:draft.trimEnd()},{body:draft+' '},{body:draft.replace('café','cafe')},
    {updatedAt:latest.createdAt},{author:other.author},{author:null},{createdAt:latest.createdAt},{createdAt:"later"},
    {createdAt:"2026-12-13T00:00:00Z"},{issueId:"other"},{id:latest.id},{id:""}]) {
    assert.equal(invoke([{...prior,...edits},latest]),"");
  }
  for (const page of [[prior],[latest],[prior,{...latest,updatedAt:"2026-12-13T00:00:00Z"}],[prior,other],[prior,prior,latest],[prior,latest,latest],
    [prior,{...latest,body:latest.body.trimEnd()}],[prior,latest,{...prior,body:"other"}],
    {comments:[prior,latest],error:"failed",hasNextPage:false},{comments:[prior,latest]},
    JSON.stringify([prior,latest]).replace('"id":"first"','"id":"user","id":"first"'),
    JSON.stringify([prior,latest]).replace('"id":"first"','"big":9007199254740993,"id":"first"')]) {
    assert.equal(invoke(page),"");
  }
});

test("require the active run, matching session, approval marker and exact retained source", t => {
  const f = fixture(t);
  for (const event of [{session_id:"other"},{session_id:" "},{session_id:null},{tool_name:"mcp__test__list_issues"},
    {tool_input:{issueId:"../QA-12"}},{tool_input:{issueId:"QA-13"}},{tool_response:[]},
    {hook_event_name:"PreToolUse"},{agent_type:"faff:check-corrections"}]) assert.equal(f.invoke(undefined,event),"");
  for (const change of [{reviewed_attachment:null},{reviewed_attachment:{staged_sha256:"bad"}},
    {comment_id:"missing"},{owner:{run_dir:f.cwd}},{attached:false},{spec_produced:false},
    {confirmed_source:false},{mode:"git-only"},{issue:"QA-13"},{disposition:"parked"}]) {
    f.writeMarker({...f.marker,...change});
    assert.equal(f.invoke(),"");
  }
  f.writeMarker(f.marker);
  for (const change of [{owner:{status:"done"}},{run_id:"another"},{budget:{}}]) {
    f.writeLedger({...f.ledger,...change});
    assert.equal(f.invoke(),"");
  }
  f.writeLedger(f.ledger);
  const path = join(f.cwd, ".faff", "runs", "this-run", "run-ledger.json");
  writeFileSync(path, "{");
  assert.equal(f.invoke(),"");
  f.writeLedger(f.ledger);
  assert.ok(f.invoke());
  writeFileSync(f.source,"modified");
  assert.equal(f.invoke(),"");
  rmSync(f.source);
  const peer=join(f.cwd,"other");
  writeFileSync(peer,f.latest.body);
  symlinkSync(peer,f.source);
  assert.equal(f.invoke(),"");
});

test("ordinary repeated text and other verdicts pass through even with a matching marker", t => {
  for (const end of ["", "spec-review: reject-approach\n", suffix+suffix, suffix+"another edit\n"]) {
    assert.equal(fixture(t,draft+end).invoke(),"");
  }
});

test("the one approval line can precede readiness without losing a byte of either version", t => {
  for (const newline of ["\n", "\r\n"]) {
    const readiness = '\n```faff-contract:spec-readiness\n{"confidence":"high"}\n```\n'.replaceAll("\n", newline);
    const before = draft.replaceAll("\n", newline);
    const line = "spec-review: approve" + newline;
    const {prior, latest, other, invoke} = fixture(t, before + line + readiness);
    const old = { ...prior, body: before + readiness };
    const input = [old, other, latest];
    const output = invoke(input);
    assert.match(output[0].body, /Earlier draft.*comment 3.*spec-review/);
    assert.doesNotMatch(output[0].body, /final/);
    assert.deepEqual(output.slice(1), input.slice(1));
    output[0].body = output[2].body.replace(line, "");
    assert.deepEqual(output, input);
    for (const changed of [old.body.trimEnd(), old.body.replace("high", "medium"), old.body + " "])
      assert.equal(invoke([{ ...old, body: changed }, latest]), "");
  }
});

test("a fenced approval example never makes its sibling replaceable", t => {
  const before = draft + "~~~text\n", after = "~~~\n";
  const { prior, latest, invoke } = fixture(t, before + suffix + after);
  assert.equal(invoke([{ ...prior, body: before + after }, latest]), "");
});
