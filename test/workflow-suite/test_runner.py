"""Runner controls only. These tests do not establish live workflow fidelity."""
import importlib.util
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import time
from unittest import TestCase, main
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('suite', Path(__file__).with_name('run.py'))
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)


class Runner(TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def receipts(self, installed=True, terminal=True, passed=True):
        suite.save(self.root/'invocation.json', {'installed': installed, 'terminal': terminal, 'returncode': 0})
        suite.save(self.root/'workflow.json', {'pass': passed, 'checks': {'real_effects': passed}})
        suite.save(self.root/'score.json', {'pass': False, 'assertions': {'diagnostic_wave_shape': False}})

    def test_installed_policy_is_authoritative_over_diagnostic_score(self):
        self.receipts()
        self.assertEqual(suite.installed_result(self.root, 0)[0], 'pass')

    def test_prose_or_process_success_without_evidence_never_passes(self):
        self.assertEqual(suite.installed_result(self.root, 0)[0], 'incomplete')
        self.receipts(terminal=False)
        self.assertEqual(suite.installed_result(self.root, 0)[0], 'incomplete')
        self.receipts(installed=False)
        self.assertEqual(suite.installed_result(self.root, 0)[0], 'incomplete')
        self.receipts(passed=False)
        self.assertEqual(suite.installed_result(self.root, 1)[0], 'fail')

    def test_empty_or_contradictory_workflow_receipt_cannot_pass(self):
        self.receipts()
        for checks in [{}, {'required': 'true'}, {'required': False}]:
            suite.save(self.root/'workflow.json', {'pass': True, 'checks': checks})
            self.assertNotEqual(suite.installed_result(self.root, 0)[0], 'pass')

    def test_selection_never_silently_drops_unknown_scenarios(self):
        catalog = {'scenarios': [{'id': 'a', 'kind': 'contracts'}, {'id': 'b', 'kind': 'installed'}]}
        self.assertEqual([x['id'] for x in suite.selection(catalog, 'quick', None)], ['a'])
        self.assertEqual([x['id'] for x in suite.selection(catalog, 'live', None)], ['b'])
        self.assertEqual(len(suite.selection(catalog, 'release', None)), 2)
        for names in [['missing'], ['a', 'a']]:
            with self.assertRaises(ValueError):
                suite.selection(catalog, 'quick', names)

    def test_incomplete_and_failure_are_distinct(self):
        self.assertEqual(suite.verdict([]), 'incomplete')
        self.assertEqual(suite.verdict([{'status': 'pass'}, {'status': 'incomplete'}]), 'incomplete')
        self.assertEqual(suite.verdict([{'status': 'pass'}, {'status': 'fail'}]), 'fail')

    def test_missing_target_support_is_persisted_as_incomplete(self):
        result = suite.execute_case({'kind': 'contracts', 'requires': ['absent']}, self.root, self.root, self.root/'case', 'none', 10)
        self.assertEqual(result['status'], 'incomplete')
        self.assertEqual(json.loads((self.root/'case/result.json').read_text())['status'], 'incomplete')

    def test_real_node_failure_and_skipped_tests_cannot_turn_green(self):
        target = self.root/'target'
        (target/'test').mkdir(parents=True)
        (target/'test/hermetic-env.mjs').write_text('')
        script = target/'test/example.test.mjs'
        scenario = {'kind': 'contracts', 'files': ['test/example.test.mjs']}
        for n, (body, expected) in enumerate([
            ("import test from 'node:test'; test('bad',()=>{throw Error('real mismatch')})", 'fail'),
            ("import test from 'node:test'; test.skip('not exercised',()=>{})", 'incomplete'),
            ("import test from 'node:test'; test.todo('not implemented')", 'incomplete'),
            ("import test from 'node:test'; test('valid',()=>{})", 'pass'),
        ]):
            script.write_text(body)
            result = suite.execute_case(scenario, target, target, self.root/str(n), 'none', 10)
            self.assertEqual(result['status'], expected, (self.root/str(n)/'command.log').read_text())

    def test_model_is_not_started_when_claude_is_unavailable(self):
        with patch.object(suite.shutil, 'which', return_value=None):
            result = suite.execute_case({'kind': 'installed'}, self.root, self.root, self.root/'case', 'claude-model', 10)
        self.assertEqual(result['status'], 'incomplete')

    def test_timeout_is_incomplete_and_keeps_log(self):
        target = self.root/'target'
        (target/'test').mkdir(parents=True)
        (target/'test/hermetic-env.mjs').write_text('')
        (target/'test/long.test.mjs').write_text("setTimeout(()=>{},10000)")
        result = suite.execute_case({'kind': 'contracts', 'files': ['test/long.test.mjs']}, target, target, self.root/'case', 'none', 0.05)
        self.assertEqual(result['status'], 'incomplete')
        self.assertTrue((self.root/'case/command.log').exists())

    def test_timeout_stops_descendants_even_when_they_ignore_term(self):
        marker = self.root/'escaped-child'
        child = "import signal,time,pathlib;signal.signal(signal.SIGTERM,signal.SIG_IGN);time.sleep(0.8);pathlib.Path("+repr(str(marker))+").touch()"
        parent = "import subprocess,sys,time;subprocess.Popen([sys.executable,'-c',"+repr(child)+"]);time.sleep(10)"
        with (self.root/'log').open('w') as log:
            with self.assertRaises(subprocess.TimeoutExpired):
                suite.run_process([sys.executable,'-c',parent],self.root,None,log,0.2)
        time.sleep(0.9)
        self.assertFalse(marker.exists())

    def test_terminating_runner_stops_its_children_and_records_incomplete(self):
        source=self.root/'source'
        (source/'test').mkdir(parents=True)
        (source/'test/hermetic-env.mjs').write_text('')
        ready=self.root/'ready'
        escaped=self.root/'escaped'
        child="const fs=require('fs');process.on('SIGTERM',()=>{});fs.writeFileSync("+json.dumps(str(ready))+",'ready');setTimeout(()=>fs.writeFileSync("+json.dumps(str(escaped))+",'escaped'),900)"
        node="import {spawn} from 'node:child_process';spawn(process.execPath,['-e',"+json.dumps(child)+"],{stdio:'ignore'});setTimeout(()=>{},10000)"
        (source/'test/long.test.mjs').write_text(node)
        for args in [['init','-q'],['config','user.name','Runner'],['config','user.email','runner@example.invalid'],['config','commit.gpgSign','false'],['add','.'],['commit','-qm','Fixture']]:
            subprocess.run(['git',*args],cwd=source,check=True,capture_output=True)
        catalog=self.root/'catalog'
        catalog.mkdir()
        suite.save(catalog/'scenarios.json',{'scenarios':[{'id':'long','kind':'contracts','files':['test/long.test.mjs']}],'coverage_gaps':[]})
        out=self.root/'result'
        wrapper="import sys,signal;sys.path.insert(0,"+repr(str(Path(__file__).parent))+");import run as suite;from pathlib import Path;suite.ROOT=Path("+repr(str(source))+");suite.HERE=Path("+repr(str(catalog))+");signal.signal(signal.SIGTERM,suite.terminate);sys.exit(suite.main(['--output',"+repr(str(out))+"]))"
        with (self.root/'driver.log').open('w') as log:
            process=subprocess.Popen([sys.executable,'-c',wrapper],stdout=log,stderr=subprocess.STDOUT)
            try:
                deadline=time.monotonic()+15
                while not ready.exists() and process.poll() is None and time.monotonic()<deadline:
                    time.sleep(0.02)
                self.assertTrue(ready.exists(),(self.root/'driver.log').read_text())
                process.terminate()
                self.assertEqual(process.wait(timeout=10),2)
            finally:
                if process.poll() is None:
                    process.kill();process.wait()
        self.assertEqual(json.loads((out/'report.json').read_text())['status'],'incomplete')
        time.sleep(1)
        self.assertFalse(escaped.exists())


if __name__ == '__main__':
    main()
