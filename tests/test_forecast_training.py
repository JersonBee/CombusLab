"""Training-data regressions run without PyTorch or production credentials."""
import copy
import math
import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from forecast.protocol import Trial, digest, fit_scaler
from forecast.training_data import (examples, metric_summary, normalize, denormalize,
                                    scaler_from_moments, summarize_training_trials,
                                    verify_development_payload)
from forecast.evaluation_gate import open_final_evaluation


class TrainingDataTests(unittest.TestCase):
    def setUp(self):
        self.trials = {
            'a': Trial('a', 'PSI-98', (0., 1., 2.), ((0., -1.), (2., 3.), (4., 1.))),
            'b': Trial('b', 'PSI-99', (0., 1.), ((10., 0.), (20., 2.))),
        }
        self.moments = summarize_training_trials(self.trials, ['a', 'b'])

    def test_raw_moment_combination_matches_training_only_scaler(self):
        expected = fit_scaler(self.trials, ['a', 'b'], ['a', 'b'])
        actual = scaler_from_moments(self.moments, ['b', 'a'], ['a', 'b'])
        for field in ('mean', 'scale'):
            for x, y in zip(actual[field], expected[field]):
                self.assertAlmostEqual(x, y, places=12)

    def test_scaler_rejects_validation_final_duplicate_or_corrupt_moments(self):
        for ids in (['b'], ['a', 'a'], ['final'], []):
            with self.assertRaises(ValueError):
                scaler_from_moments(self.moments, ids, ['a'])
        for mutation in (lambda m: m['a'].update(count=0),
                         lambda m: m['a']['m2'].__setitem__(0, -1),
                         lambda m: m['a']['mean'].__setitem__(0, math.nan)):
            changed = copy.deepcopy(self.moments); mutation(changed)
            with self.assertRaises(ValueError):
                scaler_from_moments(changed, ['a'], ['a'])

    def test_constant_raw_channel_stays_finite_and_signed_values_round_trip(self):
        moments = {'a': {'count': 3, 'mean': [0., -1.], 'm2': [0., 0.]}}
        scaler = scaler_from_moments(moments, ['a'], ['a'])
        self.assertEqual(scaler['constant_channel'], [True, True])
        rows = [[0., -.2], [1., -5.]]
        for actual, expected in zip(denormalize(normalize(rows, scaler), scaler), rows):
            for x, y in zip(actual, expected):
                self.assertAlmostEqual(x, y)

    @staticmethod
    def payload():
        one = [[float(i), float(-i)] for i in range(100)]
        five = [[float(i//5), float(-i//5)] for i in range(500)]
        return {'manifest': {'trials': [{'experiment_id': 'a',
                'common_selection_origins_s': [60, 61, 62, 63, 64, 65]}]},
                'grids': {'a': {'1': one, '5': five}}}

    def test_stride_changes_only_training_cases_not_causal_boundaries(self):
        payload = self.payload()
        all_cases = examples(payload, ['a'], 30, 1, ['a'])
        train_cases = examples(payload, ['a'], 30, 1, ['a'], stride_s=5)
        self.assertEqual([r['origin'] for r in train_cases], [60, 65])
        self.assertEqual(all_cases[0]['history'][-1], (59., -59.))
        self.assertEqual(all_cases[0]['target'][0], (60., -60.))
        with self.assertRaises(ValueError):
            examples(payload, ['a'], 30, 1, ['other'])
        changed = copy.deepcopy(payload)
        changed['grids']['a']['1'][60] = [1000., -1000.]
        self.assertEqual(examples(changed, ['a'], 30, 1, ['a'])[0]['history'],
                         all_cases[0]['history'])

    def test_metrics_use_common_one_hz_reference_and_preserve_native_diagnostics(self):
        payload = self.payload()
        # Make native 5 Hz truth deliberately different; selection must still use 1 Hz.
        payload['grids']['a']['5'] = [[100., 200.] for _ in range(500)]
        cases = examples(payload, ['a'], 30, 5, ['a'])
        predictions = [[[float(case['origin']+i//5), -float(case['origin']+i//5)]
                        for i in range(150)] for case in cases]
        summary = metric_summary(payload, cases, predictions, 5,
                                 {'mean': [0., 0.], 'scale': [1., 1.]})
        self.assertEqual(summary['score'], 0.)
        self.assertTrue(all(r['native_mae_pp'] > 0 for r in summary['rows']))
        self.assertEqual(len(summary['rows']), 6)
        self.assertTrue(all(r['origins'] == 6 for r in summary['rows']))

    def test_metrics_reject_duplicate_incomplete_and_nonfinite_predictions(self):
        payload = self.payload(); cases = examples(payload, ['a'], 30, 1, ['a'])
        predictions = [r['target'] for r in cases]
        scaler = {'scale': [1., 1.]}
        for a, b in ((cases[:1], []), (cases[:1], [predictions[0][:5]]),
                     (cases[:1]*2, predictions[:1]*2)):
            with self.assertRaises(ValueError):
                metric_summary(payload, a, b, 1, scaler)
        corrupt = copy.deepcopy(predictions)
        corrupt[0] = list(corrupt[0]); corrupt[0][2] = (math.inf, 0.)
        with self.assertRaises(ValueError):
            metric_summary(payload, cases, corrupt, 1, scaler)

    def test_package_rejects_tampering_and_final_data_even_with_new_payload_hash(self):
        development = [str(i) for i in range(10)]
        folds = [{'train': sorted(set(development)-set(development[i::3])),
                  'validation': development[i::3]} for i in range(3)]
        manifest = {'split': {'development': development, 'final': ['x', 'y', 'z'], 'folds': folds}}
        manifest['manifest_sha256'] = digest(manifest)
        payload = {'manifest': manifest, 'grids': {k: {} for k in development},
                   'raw_moments': {k: {} for k in development}}
        payload['payload_sha256'] = digest(payload)
        self.assertEqual(verify_development_payload(payload), manifest)
        changed = copy.deepcopy(payload); changed['grids']['x'] = {}
        changed['payload_sha256'] = digest({k:v for k,v in changed.items() if k != 'payload_sha256'})
        with self.assertRaises(ValueError):
            verify_development_payload(changed)
        changed = copy.deepcopy(payload); changed['raw_moments']['0']['count'] = 20
        with self.assertRaises(ValueError):
            verify_development_payload(changed)


class FinalEvaluationGateTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.run = Path(self.temporary.name)
        development = [str(i) for i in range(10)]
        manifest = {'snapshot_sha256': 'a'*64,
                    'split': {'development': development, 'final': ['x','y','z']}}
        manifest['manifest_sha256'] = digest(manifest)
        self.payload = {'manifest': manifest, 'grids': {'x': {}, 'y': {}, 'z': {}}}
        self.model = {'manifest_sha256':manifest['manifest_sha256'], 'snapshot_sha256':'a'*64, 'development_run_hash':'c'*64,
                      'preprocessing': {'training_ids':development},
                      'fit': {'training_trial_ids':development}}
        self.write_release()

    def write_release(self):
        model = {k:v for k,v in self.model.items() if k != 'version'}
        model['version'] = 'forecast-'+digest(model)[:16]
        self.model = model
        (self.run/'model.json').write_text(json.dumps(model))
        names = ('model.json','parity-vectors.json','recurrent-choice.json','baseline-choice.json')
        for name in names[1:]:
            (self.run/name).write_text('{}')
        release = {'status':'development_fit_complete_final_not_evaluated',
                   'model_version':model['version'], 'manifest_sha256':model['manifest_sha256'],
                   'files':{name:hashlib.sha256((self.run/name).read_bytes()).hexdigest() for name in names}}
        (self.run/'development-release.json').write_text(json.dumps(release))

    def write_payload(self):
        self.payload = {k:v for k,v in self.payload.items() if k != 'payload_sha256'}
        self.payload['payload_sha256'] = digest(self.payload)
        path = self.run/'final.json.gz'
        path.write_bytes(gzip.compress(json.dumps(self.payload).encode()))
        return path

    def test_valid_frozen_release_opens_exactly_three_reserved_trials(self):
        model, payload = open_final_evaluation(self.run, self.write_payload())
        self.assertEqual(model['version'], self.model['version'])
        self.assertEqual(set(payload['grids']), {'x','y','z'})

    def test_missing_or_tampered_freeze_blocks_before_reading_final_values(self):
        class UnreadableFinal:
            def read_bytes(self):
                raise AssertionError('Final values were opened before release verification')
        (self.run/'model.json').write_text('{"tampered": true}')
        with self.assertRaises(ValueError):
            open_final_evaluation(self.run, UnreadableFinal())
        (self.run/'development-release.json').unlink()
        with self.assertRaises(FileNotFoundError):
            open_final_evaluation(self.run, UnreadableFinal())

    def test_final_package_or_scaler_cannot_include_wrong_trials(self):
        self.payload['grids']['0'] = {}
        with self.assertRaises(ValueError):
            open_final_evaluation(self.run, self.write_payload())
        del self.payload['grids']['0']
        self.model['preprocessing']['training_ids'] = ['x'] + [str(i) for i in range(9)]
        self.write_release()
        with self.assertRaises(ValueError):
            open_final_evaluation(self.run, self.write_payload())

    def test_nonidentical_reproduction_needs_a_new_refit_freeze_before_final_access(self):
        release = json.loads((self.run/'development-release.json').read_text())
        recovery = {'exact_reproduction':False,'original_run_hash':'c'*64,'expected':release['files']}
        (self.run/'recovery-verification.json').write_text(json.dumps(recovery))
        class UnreadableFinal:
            def read_bytes(self):
                raise AssertionError('Final data were opened before recording the new refit')
        with self.assertRaises(FileNotFoundError):
            open_final_evaluation(self.run, UnreadableFinal())
        record = {'status':'new_refit_frozen_before_final_evaluation','model_version':self.model['version'],
                  'model_sha256':release['files']['model.json'],'source_run_hash':'c'*64}
        (self.run/'refit-acceptance.json').write_text(json.dumps(record))
        self.assertEqual(open_final_evaluation(self.run, self.write_payload())[0]['version'], self.model['version'])


if __name__ == '__main__':
    unittest.main()
