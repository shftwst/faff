#!/usr/bin/env python3
"""Qualify pinned shipped code using contract checks and installed workflows."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def save(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, indent=2) + '\n')
    temp.replace(path)


def output(args, cwd):
    return subprocess.check_output(args, cwd=cwd, text=True, stderr=subprocess.PIPE, timeout=180).strip()


def resolve(source, ref):
    if not ref or ref.startswith('-'):
        raise ValueError('invalid Git revision')
    refs = [ref]
    if re.fullmatch(r'v?\d+\.\d+\.\d+(?:-[\w.-]+)?', ref):
        refs.append('faff--v' + ref.removeprefix('v'))
    for name in refs:
        try:
            return output(['git', 'rev-parse', '--verify', '--end-of-options', name+'^{commit}'], source)
        except subprocess.CalledProcessError:
            pass
    raise ValueError('revision not available locally: '+ref+'; fetch the branch/tag first')


def snapshot(source, sha, dest):
    dest.mkdir()
    subprocess.run(['git', 'init', '-q', str(dest)], check=True, timeout=30)
    subprocess.run(['git', '-C', str(dest), 'fetch', '-q', '--depth=1', '--no-tags', str(source), sha], check=True, timeout=240)
    subprocess.run(['git', '-C', str(dest), '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', 'FETCH_HEAD'], check=True, timeout=120)


def selection(catalog, profile, names):
    all_rows = {row['id']: row for row in catalog['scenarios']}
    if len(all_rows) != len(catalog['scenarios']):
        raise ValueError('duplicate scenario IDs')
    if names:
        if len(names) != len(set(names)) or any(name not in all_rows for name in names):
            raise ValueError('unknown or repeated scenario')
        rows = [all_rows[name] for name in names]
    else:
        rows = [row for row in all_rows.values() if profile == 'release' or
                (row['kind'] == 'installed') == (profile == 'live')]
    if not rows:
        raise ValueError('empty suite')
    return rows


def verdict(rows):
    if any(row['status'] == 'fail' for row in rows):
        return 'fail'
    if not rows or any(row['status'] != 'pass' for row in rows):
        return 'incomplete'
    return 'pass'


def installed_result(directory, code):
    try:
        invocation = json.loads((directory/'invocation.json').read_text())
        workflow = json.loads((directory/'workflow.json').read_text())
        score = json.loads((directory/'score.json').read_text())
    except (OSError, ValueError):
        return 'incomplete', 'missing or unreadable installed-workflow receipts'
    if not all(isinstance(value, dict) for value in (invocation, workflow, score)):
        return 'incomplete', 'installed-workflow receipts are not objects'
    if (invocation.get('installed') is not True or invocation.get('terminal') is not True
            or invocation.get('error') or invocation.get('returncode') != 0):
        return 'incomplete', 'installation/provider/process did not complete; inspect invocation.json'
    checks = workflow.get('checks')
    if not isinstance(checks, dict) or not checks or any(type(value) is not bool for value in checks.values()):
        return 'incomplete', 'workflow assertion receipt is malformed'
    if not isinstance(score.get('assertions'), dict) or not score['assertions']:
        return 'incomplete', 'supporting score receipt is malformed'
    # The native scorer owns policy; a prose success or process exit alone earns no credit.
    if workflow.get('pass') is not True or not all(checks.values()) or code != 0:
        return 'fail', 'installed workflow missed its artifact/behaviour assertions'
    return 'pass', 'native installed-workflow scorers passed'


def report(directory, state):
    state['status'] = verdict(state['results']) if state.get('finished') else 'running'
    save(directory/'report.json', state)
    lines = ['# SuperDomestique workflow verification', '', 'Status: '+state['status'], '',
             'Scope: '+state['scope']+'. Unselected and listed coverage gaps are untested.', '',
             '| Arm | Requested revision | Commit |', '|---|---|---|']
    for arm, pin in state['pins'].items():
        lines.append(f"| {arm} | {pin['requested']} | {pin['sha']} |")
    lines += ['', '| Arm | Scenario | Model | Trial | Result | Seconds | Evidence |',
              '|---|---|---|---:|---|---:|---|']
    for row in state['results']:
        lines.append('| '+' | '.join(str(row.get(key, '')) for key in
                     ('arm', 'scenario', 'model', 'trial', 'status', 'seconds', 'path'))+' |')
    lines += ['', '## Coverage still needed', ''] + ['- '+gap for gap in state['coverage_gaps']]
    (directory/'REPORT.md').write_text('\n'.join(lines)+'\n')


def run_process(args, cwd, env, log, timeout):
    # Stop the process group on timeout/interruption, including the billable model child.
    with subprocess.Popen(args, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT,
                          start_new_session=True) as child:
        try:
            return child.wait(timeout=timeout)
        except BaseException:
            try:
                os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=5)
            except ProcessLookupError:
                pass
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            finally:
                # A descendant may ignore TERM even after its immediate parent exits.
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            raise


def default_runs(source):
    common = Path(output(['git', 'rev-parse', '--git-common-dir'], source))
    if not common.is_absolute():
        common = source/common
    return common.resolve().parent/'.local-verification/workflow-suite/runs'


def execute_case(scenario, target, harness, dest, model, timeout):
    dest.mkdir(parents=True)
    result = {'status': 'incomplete', 'detail': '', 'seconds': 0}
    started = time.monotonic()
    env = dict(os.environ)
    env.pop('NODE_TEST_CONTEXT', None)  # This is an independent test invocation, even from node:test.
    # Fixtures own their git identity. The operator signing key is never needed.
    env.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='commit.gpgSign', GIT_CONFIG_VALUE_0='false')
    try:
        missing = [name for name in scenario.get('requires', []) if not (target/name).is_file()]
        if missing:
            result['detail'] = 'target does not support this scenario: '+', '.join(missing)
            return result
        if scenario['kind'] == 'contracts':
            files = scenario['files']
            if not files or any(not (harness/name).is_file() for name in files):
                result['detail'] = 'harness scenario tests are missing'
                return result
            args = ['node', '--import', './test/hermetic-env.mjs', '--test', '--test-reporter=tap', *files]
            cwd = target
        elif scenario['kind'] == 'fixture-tests':
            args = [sys.executable, '-m', 'unittest', 'discover', '-s', str(harness/'test/beep-boop-e2e')]
            cwd = harness
        elif scenario['kind'] == 'installed':
            if not shutil.which('claude'):
                result['detail'] = 'Claude Code CLI is unavailable; run this profile in an authenticated worker'
                return result
            args = [sys.executable, str(harness/'test/beep-boop-e2e/waves.py'), scenario['mode'],
                    '--snapshot', str(target), '--ref', 'HEAD', '--model', model, '--output', str(dest/'artifacts')]
            cwd = harness
        else:
            result['detail'] = 'unsupported scenario kind'
            return result
        with tempfile.TemporaryDirectory(prefix='faff-suite-test-') as tmp:
            env['TMPDIR'] = tmp
            with (dest/'command.log').open('w') as log:
                code = run_process(args, cwd, env, log, timeout)
        if scenario['kind'] == 'installed':
            result['status'], result['detail'] = installed_result(dest/'artifacts', code)
            session = dest/'artifacts/session.json'
            if session.exists():
                data = json.loads(session.read_text())
                result.update(usage=data.get('usage'), turns=data.get('turns'))
            timeline = dest/'artifacts/responses.jsonl'
            if timeline.exists():
                rows = [json.loads(line) for line in timeline.read_text().splitlines() if line.strip()]
                ids = {row['response'] for row in rows if row.get('response')}
                result['observed_responses'] = len(ids)
                result['response_coverage'] = 'unique observed parent/worker model message IDs; not provider-billed request count'
        else:
            log = (dest/'command.log').read_text()
            # Zero tests and skipped tests must never produce a qualification pass.
            if scenario['kind'] == 'contracts':
                count = re.search(r'^# tests (\d+)\s*$', log, re.M)
                counts = {name: re.search(r'^# '+name+r' (\d+)\s*$', log, re.M) for name in ('skipped', 'todo', 'cancelled')}
                result['tests'] = int(count[1]) if count else 0
                complete = bool(count) and result['tests'] > 0 and all(match and int(match[1]) == 0 for match in counts.values())
            else:
                count = re.search(r'^Ran (\d+) tests?', log, re.M)
                result['tests'] = int(count[1]) if count else 0
                complete = bool(count) and result['tests'] > 0 and not re.search(r'skipped[= ]', log)
            result['status'] = ('fail' if code else 'pass') if complete else 'incomplete'
            result['detail'] = 'see command.log; harness assertions are identical across arms'
    except (OSError, ValueError, subprocess.SubprocessError):
        result['detail'] = 'runner/process did not complete; inspect command.log and retained artifacts'
    finally:
        result['seconds'] = round(time.monotonic()-started, 2)
        save(dest/'result.json', result)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', choices=['quick', 'live', 'release'], default='quick')
    parser.add_argument('--scenario', action='append')
    parser.add_argument('--ref', default='HEAD', help='candidate commit or local release tag')
    parser.add_argument('--baseline', help='optional comparison commit or release, e.g. 0.45.0')
    parser.add_argument('--model', action='append', help='Claude Code model ID; repeat for several models')
    parser.add_argument('--repeat', type=int, default=1)
    parser.add_argument('--timeout', type=int, default=7500, help='seconds per scenario, including setup')
    parser.add_argument('--output', type=Path, help='new results directory; existing paths are refused')
    parser.add_argument('--list', action='store_true')
    args = parser.parse_args(argv)
    catalog = json.loads((HERE/'scenarios.json').read_text())
    try:
        rows = selection(catalog, args.profile, args.scenario)
        if args.repeat < 1 or args.timeout < 1:
            raise ValueError('repeat and timeout must be positive')
        if args.list:
            for row in rows:
                print(row['id']+' ['+row['kind']+']: '+row['description'])
            return 0
        requested = {'candidate': args.ref}
        if args.baseline:
            requested['baseline'] = args.baseline
        pins = {arm: {'requested': ref, 'sha': resolve(ROOT, ref)} for arm, ref in requested.items()}
        harness_sha = resolve(ROOT, 'HEAD')
        models = args.model or ['claude-opus-5-5']
        if len(models) != len(set(models)) or any(not m.strip() or m.startswith('-') for m in models):
            raise ValueError('invalid or repeated model')
        directory = (args.output or default_runs(ROOT)/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')).resolve()
        directory.mkdir(parents=True, exist_ok=False, mode=0o700)
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print('Run artifacts: '+str(directory), flush=True)
    state = {'schema_version': 1, 'status': 'running', 'finished': False, 'pins': pins,
             'harness': {'sha': harness_sha, 'runner_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), 'catalog_sha256': hashlib.sha256((HERE/'scenarios.json').read_bytes()).hexdigest()},
             'scope': 'installed workflows plus deterministic checks' if any(r['kind']=='installed' for r in rows) else 'deterministic checks only; installed model workflows are untested',
             'selected_scenarios': [r['id'] for r in rows], 'coverage_gaps': catalog['coverage_gaps'], 'results': []}
    report(directory, state)
    try:
        harness = directory/'harness'
        snapshot(ROOT, harness_sha, harness)
        driver = harness/'test/workflow-suite'
        driver.mkdir(exist_ok=True)
        shutil.copy2(HERE/'scenarios.json', driver/'scenarios.json')
        shutil.copy2(Path(__file__), driver/'run.py')
        targets = {}
        for arm, pin in pins.items():
            target = directory/arm
            snapshot(ROOT, pin['sha'], target)
            # Use one pinned assertion set for both arms, never each revision's own tests.
            shutil.copytree(harness/'test', target/'test', dirs_exist_ok=True)
            targets[arm] = target
        for scenario in rows:
            for model in models if scenario['kind']=='installed' else ['none']:
                for trial in range(1, args.repeat+1 if scenario['kind']=='installed' else 2):
                    order = list(pins) if trial % 2 else list(reversed(pins))
                    for arm in order:
                        dest = directory/'cases'/scenario['id']/str(models.index(model) if model in models else 0)/str(trial)/arm
                        result = execute_case(scenario, targets[arm], harness, dest, model, args.timeout)
                        result.update(arm=arm, scenario=scenario['id'], model=model, trial=trial, path=str(dest.relative_to(directory)))
                        state['results'].append(result)
                        report(directory, state)
                        print(f"{arm} {scenario['id']} {model} #{trial}: {result['status']}", flush=True)
        state['finished'] = True
    except (OSError, ValueError, subprocess.SubprocessError, KeyboardInterrupt):
        state['results'].append({'arm': 'runner', 'scenario': 'setup', 'status': 'incomplete', 'detail': 'setup interrupted; see retained snapshots'})
        state['finished'] = True
    report(directory, state)
    return {'pass': 0, 'fail': 1, 'incomplete': 2}[state['status']]


def terminate(signum, frame):
    raise KeyboardInterrupt('termination requested')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, terminate)
    sys.exit(main())
