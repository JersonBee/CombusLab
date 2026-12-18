"""Regressions for leakage, clocks, missing evidence, scoring and selection."""
import copy
import json
import math
from pathlib import Path
import tempfile
import unittest

from forecast.protocol import (Trial, Grid, digest, partition, validate_partition, resample,
    history, targets, eligible_origins, fit_scaler, errors, selection_score, choose_candidate,
    load_snapshot, selection_predictions_1hz, CAMPAIGNS, HORIZONS)


def trial(key="trial", campaign="PSI-98", seconds=100, missing_at=None, gap_at=None):
    times = tuple(i / 25 for i in range(seconds * 25 + 1) if i != gap_at)
    values = tuple((None, .3) if t == missing_at else (20 + t / 100, -.01 + t / 1000)
                   for t in times)
    return Trial(key, campaign, times, values)


def inventory():
    return {f"{campaign}:{i}": trial(f"{campaign}:{i}", campaign, seconds=3)
            for campaign, count in zip(CAMPAIGNS, (2, 9, 2)) for i in range(count)}


class ForecastProtocolTests(unittest.TestCase):
    def test_partition_is_reproducible_independent_of_order_or_values(self):
        items = inventory()
        split = partition(items)
        self.assertEqual((len(split['development']), len(split['final'])), (10, 3))
        self.assertEqual(split, partition(dict(reversed(list(items.items())))))
        changed = {k: Trial(k, t.investigation_id, t.times,
                           tuple((999., -999.) for _ in t.times)) for k, t in items.items()}
        self.assertEqual(split, partition(changed))
        for fold in split['folds']:
            self.assertFalse(set(fold['train']) & set(fold['validation']))
            self.assertFalse(set(split['final']) & (set(fold['train']) | set(fold['validation'])))

    def test_partition_rejects_leakage_missing_or_duplicate_ids(self):
        items = inventory()
        for field in ('train', 'validation'):
            broken = copy.deepcopy(partition(items))
            broken['folds'][0][field].append(broken['final'][0])
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_partition(broken, items)
        broken = partition(items)
        broken['final'].append(broken['final'][0])
        with self.assertRaises(ValueError):
            validate_partition(broken, items)

    def test_clock_contract_rejects_duplicates_reversal_and_nonfinite(self):
        for times in ((0., 0.), (1., 0.), (0., math.nan)):
            with self.subTest(times=times), self.assertRaises(ValueError):
                Trial('t', 'PSI-98', times, ((1., 2.), (3., 4.)))
        with self.assertRaises(ValueError):
            Trial('t', 'PSI-98', (0.,), ((math.inf, 1.),))

    def test_resampling_uses_trailing_means_and_preserves_signed_values(self):
        data = trial(seconds=2)
        grid = resample(data, 1)
        expected = sum(row[0] for t, row in zip(data.times, data.values) if 0 < t <= 1) / 25
        self.assertAlmostEqual(grid.values[0][0], expected)
        self.assertLess(grid.values[0][1], 0)
        self.assertEqual(len(resample(data, 5).values), 10)
        predicted = tuple((float(i), -float(i)) for i in range(10))
        self.assertEqual(selection_predictions_1hz(predicted, 5), ((2., -2.), (7., -7.)))
        self.assertEqual(selection_predictions_1hz(predicted, 1), predicted)
        for values, hz in ((predicted[:9], 5), ((), 1), (predicted, True)):
            with self.subTest(hz=hz), self.assertRaises(ValueError):
                selection_predictions_1hz(values, hz)

    def test_future_mutation_cannot_change_observed_input(self):
        data = trial()
        changed = Trial(data.experiment_id, data.investigation_id, data.times,
                        tuple((900., 800.) if t > 60 else row
                              for t, row in zip(data.times, data.values)))
        for hz in (1, 5):
            a, b = resample(data, hz), resample(changed, hz)
            self.assertEqual(history(a, 60, 30), history(b, 60, 30))
            self.assertNotEqual(targets(a, 60, 5), targets(b, 60, 5))

    def test_histories_and_horizons_select_correct_distinct_windows(self):
        grid = resample(trial(), 5)
        self.assertEqual(len(history(grid, 60, 30)), 150)
        self.assertEqual(len(history(grid, 60, 60)), 300)
        out = targets(grid, 60, 30)
        self.assertEqual(targets(grid, 60, 5), out[:25])
        self.assertEqual(targets(grid, 60, 10), out[:50])
        self.assertNotEqual(targets(grid, 61, 5), out[:25])
        for args in ((20, 30), (101, 30), (True, 30), (60, 40)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                history(grid, *args)

    def test_missing_channels_and_gaps_are_excluded_not_reconstructed(self):
        for data in (trial(missing_at=40.), trial(gap_at=1000)):
            for hz in (1, 5):
                grid = resample(data, hz)
                with self.assertRaisesRegex(ValueError, 'Missing observed'):
                    history(grid, 60, 30)
                with self.assertRaisesRegex(ValueError, 'Missing future'):
                    targets(grid, 30, 30)
                origins, reasons = eligible_origins(grid, 30, 30)
                self.assertNotIn(30, origins)
                self.assertTrue(reasons)

    def test_short_horizon_does_not_require_thirty_seconds_of_future(self):
        grid = resample(trial(seconds=70), 1)
        self.assertEqual(len(targets(grid, 60, 10)), 10)
        with self.assertRaisesRegex(ValueError, 'Insufficient future'):
            targets(grid, 60, 30)

    def test_scaler_cannot_access_final_or_validation_trials(self):
        items = inventory()
        split = partition(items)
        fold = split['folds'][0]
        scaler = fit_scaler(items, fold['train'], fold['train'])
        for forbidden in (split['final'][0], fold['validation'][0]):
            with self.subTest(forbidden=forbidden), self.assertRaises(ValueError):
                fit_scaler(items, fold['train'] + [forbidden], fold['train'])
        self.assertEqual(scaler['channels'], ['o2', 'co2'])
        constant = {'a': Trial('a', 'PSI-98', (0., 1.), ((0., -.01), (0., -.01)))}
        self.assertEqual(fit_scaler(constant, ['a'], ['a'])['scale'], [1., 1.])

    def test_metrics_are_percentage_points_not_relative_percentages(self):
        result = errors(((20., 0.), (20., 0.)), ((20.5, 0.), (21.5, .2)))
        self.assertEqual(result['o2']['mae_pp'], 1.)
        self.assertAlmostEqual(result['o2']['rmse_pp'], math.sqrt(1.25))
        self.assertEqual(result['o2']['endpoint_absolute_error_pp'], 1.5)
        self.assertEqual(errors(((0., 0.),), ((0., 0.),))['o2']['mae_pp'], 0.)
        for a, b in (((), ()), (((1., 2.),), ()), (((math.nan, 2.),), ((1., 2.),))):
            with self.subTest(a=a), self.assertRaises(ValueError):
                errors(a, b)

    def test_macro_score_does_not_favor_long_trials_or_one_gas(self):
        records = []
        for key, n, value in [('short', 1, 1.), ('long', 20, 3.)]:
            for gas in ('o2', 'co2'):
                for horizon in HORIZONS:
                    records.extend({'trial': key, 'gas': gas, 'horizon': horizon,
                        'origin': i, 'normalized_mae': value} for i in range(n))
        self.assertEqual(selection_score(records), 2.)
        with self.assertRaises(ValueError):
            selection_score(records + [records[0]])
        with self.assertRaises(ValueError):
            selection_score(records[1:])

    def test_two_percent_margin_and_tie_order_are_enforced(self):
        def candidate(key, score, stability, latency=1, memory=100, coverage=50, viable=True):
            return dict(id=key, score=score, stability=stability, latency_p95_s=latency,
                        memory_mb=memory, coverage=coverage, viable=viable)
        a = candidate('a', .1, .03)
        b = candidate('b', .102, .01)
        outside = candidate('outside', .10201, 0)
        self.assertEqual(choose_candidate([a, b, outside])['id'], 'b')
        self.assertEqual(choose_candidate([a, candidate('bad', .01, 0, viable=False)])['id'], 'a')
        self.assertEqual(choose_candidate([candidate('zero', 0, .1), candidate('near', 1e-12, 0)])['id'], 'zero')
        c = candidate('c', .102, .01, latency=.9)
        self.assertEqual(choose_candidate([b, c])['id'], 'c')
        d = candidate('d', .102, .01, latency=.9, memory=99)
        e = candidate('e', .102, .01, latency=.9, memory=99, coverage=51)
        self.assertEqual(choose_candidate([c, d, e])['id'], 'e')
        with self.assertRaises(ValueError):
            choose_candidate([candidate('none', .1, 0, viable=False)])

    def test_snapshot_hash_validation_precedes_parsing(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            (base / 'rows').write_text('not JSON', encoding='utf-8')
            (base / 'meta').write_text(json.dumps({'measurementSha256': 'wrong'}), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                load_snapshot(base / 'rows', base / 'meta')

    def test_manifest_digest_rejects_nonfinite_data(self):
        self.assertEqual(digest({'a': 1, 'b': 2}), digest({'b': 2, 'a': 1}))
        with self.assertRaises(ValueError):
            digest({'invalid': math.nan})


if __name__ == '__main__':
    unittest.main()
