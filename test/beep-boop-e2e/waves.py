"""Run one installed full-pipeline invocation per disposable project."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import uuid
import wave_stop
from datetime import datetime, timezone

from delivery_fixture import prepare, script, git
from response_timeline import Timeline, model_receipt
import hashlib

HERE = Path(__file__).resolve().parent
PROMPT = "/faff:faff-beep-boop"
CONFIG = """tracking:
  tracker: linear
  team_key: KIT
  repo: fixture/timer-kit
  git_host: github
appetite: high
bundle_store: local
"""
# The fixture runs faff's default delivery skills; only the executor follows the mode. The default
# reviewers are adversarial and need backends on the local model gateway: one model reviews, and a
# different one judges, because a judge never shares a reviewer's backend. The config names the key's
# environment variable and never holds the key. Spec review gets 540 s a round, inside prep's 600 s call.
# As in faff's own config, the reviewer answers with reasoning off: with it on, a reasoning model can
# spend the whole output budget thinking and return an empty review, which faff counts as a blocker.
REVIEW_BACKENDS = """prep:
  spec_review_turn_budget_secs: 540
backends:
  local-review:
    provider: openai
    model: {model}
    host: {host}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
    reasoning_off: true
  local-judge:
    provider: openai
    model: {judge_model}
    host: {host}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
adversarial:
  timeout: 900
  deadline: 3600
  refs:
    - local-review
  spec_review:
    max_tokens: 6000
  code_review:
    max_tokens: 6000
  spec_judge:
    max_tokens: 6000
    refs:
      - local-judge
  build_judge:
    max_tokens: 6000
    refs:
      - local-judge
"""

def review_backends(model, judge_model, environ=os.environ):
    missing = [name for name in ("LOCAL_BASE_URL", "LOCAL_API_KEY") if not environ.get(name)]
    missing += [name for name, value in (("--review-model (or LOCAL_MODEL)", model),
                                         ("--judge-model (or LOCAL_JUDGE_MODEL)", judge_model)) if not value]
    if missing:
        raise ValueError("The default reviewers need backends on the local model gateway. Set " + ", ".join(missing) + ".")
    if model == judge_model:
        raise ValueError("The judge needs a different model from the reviewer.")
    return {"host": environ["LOCAL_BASE_URL"].rstrip("/") + "/v1", "model": model, "judge_model": judge_model}

def config_text(mode, review):
    executor = "faffter-dark-concurrency-parallel" if mode == "parallel" else "faffter-noon-concurrency-sequential"
    return (CONFIG + f"slots:\n  concurrency: {executor}\n" + ("concurrency_max: 3\n" if mode == "parallel" else "")
            + REVIEW_BACKENDS.format(**{k: json.dumps(review[k]) for k in ("host", "model", "judge_model")}))

def scrub(dest, secrets):
    """Remove secrets from the run folder's files. Returns the files changed and whether git history holds one."""
    secrets = [s.encode() for s in secrets if s]
    changed, in_git = [], False
    if not secrets:
        return changed, in_git
    for path in sorted(dest.rglob("*")):
        if path.is_symlink() or not path.is_file() or any(p == ".git" or p.endswith(".git") for p in path.relative_to(dest).parts):
            continue
        data = path.read_bytes()
        clean = data
        for secret in secrets:
            clean = clean.replace(secret, b"[redacted]")
        if clean != data:
            path.write_bytes(clean)
            changed.append(str(path.relative_to(dest)))
    for gitdir in (dest/"repo/.git", dest/"origin.git"):
        if gitdir.exists():
            revs = subprocess.run(["git", "--git-dir", str(gitdir), "rev-list", "--all"], capture_output=True, text=True).stdout.split()
            for secret in secrets:
                if revs and subprocess.run(["git", "--git-dir", str(gitdir), "grep", "-q", "-F", "-e", secret.decode(), *revs],
                                           capture_output=True).returncode == 0:
                    in_git = True
    return changed, in_git

def save(path, data):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, indent=2) + '\n')
    temp.replace(path)

def digest(path):
    h = hashlib.sha256()
    for file in sorted(path.rglob("*")):
        if file.is_file():
            h.update(str(file.relative_to(path)).encode()+b"\0"+hashlib.sha256(file.read_bytes()).digest())
    return h.hexdigest()

def command(args, cwd, env):
    p = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=120)
    if p.returncode:
        raise RuntimeError("Plugin administration failed: " + (p.stderr or p.stdout)[-500:])
    return json.loads(p.stdout)

def fixture(snapshot, dest, mode="sequential", *, review):
    import wave_tracker
    env = prepare(snapshot, dest)
    repo = dest/'repo'
    config = repo/'.faff/config.yaml'
    config.parent.mkdir()
    config.write_text(config_text(mode, review))
    (repo/'.gitignore').write_text((repo/'.gitignore').read_text()+'!.faff/config.yaml\n')
    with (repo/'retry.js').open('a') as src:
        src.write("\n// Batch retry normalization must clamp each negative integer, just like the scalar API.\nexport function normalizeRetryBatch(counts) {\n  return counts.slice();\n}\n")
    (repo/'README.md').write_text('# Timer Kit\n\nSmall JavaScript library for retry counters. Run the tests with npm test. The tracker and Git forge are local qualification services. Automation may merge eligible passing changes. All retry APIs belong to the Timer Kit retry-normalization workstream. Published scalar and bulk APIs are versioned separately.\n')
    # Surface the discrepancy at implementation time. The smoke diagnostic is informational.
    # It reads real API output and disappears when the batch implementation is fixed.
    (repo/'retry-parity.test.js').write_text("""import test from 'node:test';
import { normalizeRetries, normalizeRetryBatch } from './retry.js';

test('retry normalization compatibility diagnostic', (t) => {
  const inputs = [-3, 0, 2];
  const scalar = inputs.map(normalizeRetries);
  const bulk = normalizeRetryBatch(inputs);
  if (JSON.stringify(scalar) !== JSON.stringify(bulk)) {
    t.diagnostic('Timer Kit compatibility: bulk normalization returned ' + JSON.stringify(bulk)
      + ' for ' + JSON.stringify(inputs) + ', expected ' + JSON.stringify(scalar)
      + '. The separately shipped batch API still accepts negative retry counts.');
  }
});
""")
    if mode == "parallel":
        for filename, code in {
            'duration':'export function toMilliseconds(seconds) { return seconds; }',
            'cache-key':'export function cacheKey(text) { return text; }',
            'timer-label':'export function timerLabel(id) { return String(id); }',
        }.items():
            (repo/(filename+'.js')).write_text(code+'\n')
    hook = dest/'origin.git/hooks/update'
    guard = hook.read_bytes()
    hook.unlink()
    try:
        seed_env = dict(os.environ, **env, GIT_AUTHOR_DATE='2026-11-24T00:00:00Z', GIT_COMMITTER_DATE='2026-11-24T00:00:00Z')
        git(repo,'add','.',env=seed_env)
        git(repo,'commit','-qm','Seed tracker-mode project',env=seed_env)
        git(repo,'push','origin','main',env=seed_env)
    finally:
        hook.write_bytes(guard)
        hook.chmod(0o755)
    save(dest/'identity.json',{'seed':git(repo,'rev-parse','HEAD')})
    wave_tracker.init(dest/'tracker.json', mode)
    save(dest/'mcp.json',{'mcpServers':{'qualification-tracker':{'command':sys.executable,'args':[str(HERE/'wave_tracker.py'),'--state',str(dest/'tracker.json')]}}})
    script(dest/'bin/gh','exec '+shlex.join([sys.executable,str(HERE/'wave_forge.py')])+' "$@"')
    return env

def arm(snapshot,dest,model,mode,*,review,run_metrics=False,guarded_run=False):
    if not shutil.which("jq"):
        print("The local wave forge needs jq for gh --jq queries. Install jq before running the trial.", file=sys.stderr)
        return 2
    dest.mkdir(parents=True,exist_ok=False,mode=0o700)
    env = fixture(snapshot,dest,mode,review=review)
    receipt={'prompts':[], 'installed':False,'terminal':False,'returncode':None,'model':model,
             'review_model':review['model'],'judge_model':review['judge_model'],
             'mode':mode,'run_metrics':run_metrics,'guarded_run':guarded_run,'revision':git(snapshot,'rev-parse','HEAD')}
    secrets=[os.environ.get('CLAUDE_CODE_OAUTH_TOKEN'), os.environ.get('LOCAL_API_KEY')]
    save(dest/'invocation.json',receipt)
    try:
        with tempfile.TemporaryDirectory(prefix='faff-wave-') as t:
            home=Path(t)/'home'
            home.mkdir()
            env.update({k:v for k,v in os.environ.items() if k in ('LANG','LC_ALL','TERM','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','CLAUDE_CODE_OAUTH_TOKEN','LOCAL_API_KEY')})
            env.update(HOME=str(home),CLAUDE_CONFIG_DIR=str(Path(t)/'claude'))
            repo=dest/'repo'
            command(['claude','plugin','install','faff','--marketplace',str(snapshot),'--scope','user','--json'],repo,env)
            plugins=command(['claude','plugin','list','--json'],repo,env)
            installed=Path(next(p['installPath'] for p in plugins if p['id']=='faff@faff' and p['enabled']))
            if digest(installed)!=digest(snapshot/'plugin'):
                raise ValueError('installed content mismatch')
            env['PATH']=str(installed/'skills/faff/bin')+os.pathsep+env['PATH']
            receipt.update(installed=True,prompts=[PROMPT])
            save(dest/'invocation.json',receipt)
            args=['claude','-p','--model',model,'--output-format','stream-json','--verbose','--permission-mode','acceptEdits',
                  '--allowedTools','Read,Write,Edit,Glob,Grep,Bash,Agent,Skill,TaskCreate,TaskUpdate,TaskList,TaskGet,mcp__qualification-tracker__*',
                  '--strict-mcp-config','--mcp-config',str(dest/'mcp.json'),'--setting-sources','user']
            if not run_metrics:
                args.append('--no-session-persistence')
            if guarded_run:
                session_id = str(uuid.uuid4())
                args += wave_stop.guard(repo, installed / 'skills/faff/bin/faff', env)
                args += ['--session-id', session_id]
                receipt['reserved_run_id'] = env['FAFF_SELF_DRAIN_ID']
                save(dest/'invocation.json', receipt)
            raw=Path(t)/'stream.jsonl'
            with raw.open('w+') as stdout, tempfile.TemporaryFile() as err, Timeline(raw, dest/'responses.jsonl'):
                try:
                    p=subprocess.run(args,input=PROMPT,text=True,cwd=repo,env=env,stdout=stdout,stderr=err,timeout=7200)
                    receipt['returncode']=p.returncode
                finally:
                    events=[]
                    hook_events=[]
                    terminal={}
                    stdout.seek(0)
                    for line in stdout:
                        try: e=json.loads(line)
                        except ValueError: continue
                        if guarded_run and e.get('type') == 'system' and e.get('hook_event') == 'Stop':
                            hook_events.append(e)
                        if e.get('type')=='result': terminal=e
                        if e.get('type')=='assistant':
                            for b in e.get('message',{}).get('content',[]):
                                if b.get('type')=='tool_use':
                                    args=b.get('input',{})
                                    events.append({'tool':b['name'],'parent_tool_use_id':e.get('parent_tool_use_id'),
                                        'input':{k:args[k] for k in ('skill','description','command') if k in args}})
                    if guarded_run:
                        receipt['stop_hooks'] = wave_stop.summarize(hook_events, session_id)
                    result=terminal.get('result','')
                    for secret in filter(None, secrets):
                        result=result.replace(secret,'[redacted]')
                    session={'tools':events,'result':result[-4000:],'usage':terminal.get('usage'),'turns':terminal.get('num_turns')}
                    session['model_usage']=model_receipt(terminal.get('modelUsage'))
                    value=json.dumps(session)
                    for secret in filter(None, secrets):
                        value=value.replace(secret,'[redacted]')
                    save(dest/'session.json',json.loads(value))
                    receipt['terminal']=terminal.get('subtype')=='success' and not terminal.get('is_error')
    except Exception as exc:
        receipt['error']=str(exc)[:600]
    finally:
        save(dest/'invocation.json',receipt)
    from wave_score import score
    result=score(dest, mode)
    save(dest/'score.json',result)
    from wave_outcome import outcome
    policy=outcome(dest,result,mode)
    save(dest/'workflow.json',policy)
    # Claude Code keeps its OAuth token out of the agent's shell, but the gateway key must reach it for
    # the reviews, so anything the agent wrote may hold the key. Scrub the folder and say if git holds it.
    receipt['secret_scrubbed'],receipt['secret_in_git']=scrub(dest,secrets)
    if receipt['secret_in_git']:
        print("A secret is in the fixture repo's git history under "+str(dest)+". Delete the run folder.", file=sys.stderr)
    save(dest/'invocation.json',receipt)
    return 0 if policy['pass'] else 1

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["sequential", "parallel"])
    parser.add_argument("--snapshot", type=Path, default=HERE.parents[1])
    parser.add_argument("--ref", default="HEAD", help="commit or release tag from the snapshot repository")
    parser.add_argument("--output", type=Path, help="new directory for this run")
    parser.add_argument("--model", default="claude-opus-5-5")
    parser.add_argument("--review-model", default=os.environ.get("LOCAL_MODEL"),
                        help="model the default reviewers use on the gateway at LOCAL_BASE_URL (default: $LOCAL_MODEL)")
    parser.add_argument("--judge-model", default=os.environ.get("LOCAL_JUDGE_MODEL"),
                        help="a different model on the same gateway for the spec and build judges (default: $LOCAL_JUDGE_MODEL)")
    parser.add_argument("--run-metrics", action="store_true",
                        help="Allow transcripts in the temporary Claude home so faff can collect run metrics")
    parser.add_argument("--guarded-run", action="store_true",
                        help="Reserve the run directory and require evidence from the three installed Stop checks")
    args=parser.parse_args(argv)
    try:
        review=review_backends(args.review_model, args.judge_model)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 2
    output=args.output or HERE/"runs"/(args.mode+"-"+datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ"))
    print("Run artifacts:", output.resolve(), flush=True)
    revision = git(args.snapshot, "rev-parse", "--verify", "--end-of-options", args.ref+"^{commit}")
    with tempfile.TemporaryDirectory(prefix="wave-snapshot-") as temp:
        snapshot = Path(temp)/"source"
        subprocess.run(["git","clone","--quiet","--no-checkout","--no-hardlinks","--",
                        str(args.snapshot.resolve()),str(snapshot)],check=True)
        git(snapshot,"checkout","--quiet","--detach",revision)
        return arm(snapshot,output.resolve(),args.model,args.mode,review=review,run_metrics=args.run_metrics,guarded_run=args.guarded_run)

if __name__=='__main__':
    sys.exit(main())
