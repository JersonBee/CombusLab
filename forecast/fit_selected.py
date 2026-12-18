"""Tune Ridge on grouped development data and refit the frozen recurrent choice."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import Ridge
import torch

from forecast.export_probe import export_model
from forecast.protocol import digest
from forecast.train import (aggregate_rows, arrays, fit_network, predict_network,
                            ridge_predictions, write_json)
from forecast.training_data import (examples, metric_summary, normalize,
                                    scaler_from_moments, verify_development_payload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--run', type=Path, required=True)
    args = parser.parse_args()
    identity = json.loads((args.run/'run-identity.json').read_text())
    if identity['smoke']:
        raise ValueError('A smoke run cannot produce a scientific model')
    config = identity['config']
    payload = json.loads(gzip.decompress(args.data.read_bytes()))
    manifest = verify_development_payload(payload)
    if payload['payload_sha256'] != identity['payload']:
        raise ValueError('Changed development payload')
    # No checkpoint or recurrent choice may be reused after code/environment changed.
    from forecast.train import ROOT
    import platform, sklearn
    environment = {'torch': torch.__version__, 'numpy': np.__version__,
                   'sklearn': sklearn.__version__, 'python': platform.python_version(), 'device': 'cpu'}
    if identity['environment'] != environment:
        raise ValueError('Changed training environment')
    for name, expected in identity['source_hashes'].items():
        if hashlib.sha256((ROOT/name).read_bytes()).hexdigest() != expected:
            raise ValueError('Changed training source')
    choice = json.loads((args.run/'recurrent-choice.json').read_text())
    if choice['run_hash'] != digest(identity):
        raise ValueError('Recurrent choice belongs to another run')
    history_s, hz = choice['history_s'], choice['hz']
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    baseline_candidates = []
    for alpha in config['ridge_alphas']:
        fold_reports, persistence_reports = [], []
        for index, fold in enumerate(manifest['split']['folds']):
            scaler = scaler_from_moments(payload['raw_moments'], fold['train'], fold['train'])
            train = examples(payload, fold['train'], history_s, hz, fold['train'], config['training_origin_stride_s'])
            validation = examples(payload, fold['validation'], history_s, hz, fold['validation'])
            x, y, weights = arrays(train, scaler)
            xv = arrays(validation, scaler)[0]
            ridge = Ridge(alpha=alpha, solver='svd')
            ridge.fit(x.reshape(len(x), -1).astype(np.float64),
                      (y.astype(np.float64)-x[:, -1:, :].astype(np.float64)).reshape(len(y), -1), sample_weight=weights)
            predicted = ridge_predictions(ridge, xv, scaler, hz)
            fold_reports.append(metric_summary(payload, validation, predicted, hz, scaler))
            persistence = [[case['history'][-1]]*(30*hz) for case in validation]
            persistence_reports.append(metric_summary(payload, validation, persistence, hz, scaler))
        candidate = {'alpha': alpha, **aggregate_rows(fold_reports)}
        baseline_candidates.append(candidate)
        write_json(args.run/'baseline-progress.json', {'run_hash': choice['run_hash'], 'candidates': baseline_candidates})
        print(json.dumps({'ridge_alpha': alpha, 'development_score': candidate['score']}), flush=True)
    selected_ridge = min(baseline_candidates, key=lambda row: (row['score'], row['alpha']))
    write_json(args.run/'baseline-choice.json', {'run_hash': choice['run_hash'],
        'ridge_alpha': selected_ridge['alpha'], 'development': baseline_candidates,
        'persistence': aggregate_rows(persistence_reports)})
    development = manifest['split']['development']
    scaler = scaler_from_moments(payload['raw_moments'], development, development)
    cases = examples(payload, development, history_s, hz, development, config['training_origin_stride_s'])
    model, epoch, trace = fit_network(config, choice['kind'], history_s, hz, choice['seed'],
        cases, None, scaler, payload, fixed_epochs=choice['epochs'])
    x, y, weights = arrays(cases, scaler)
    ridge = Ridge(alpha=selected_ridge['alpha'], solver='svd')
    ridge.fit(x.reshape(len(x), -1).astype(np.float64),
              (y.astype(np.float64)-x[:, -1:, :].astype(np.float64)).reshape(len(y), -1), sample_weight=weights)
    model_bundle = {'schema': 'combuslab-forecast-model-v1',
        'manifest_sha256': manifest['manifest_sha256'], 'snapshot_sha256': manifest['snapshot_sha256'],
        'development_run_hash': choice['run_hash'], 'preprocessing': {**scaler, 'input_dtype': 'float32'},
        'recurrent': export_model(model.recurrent, model.head, history_s, hz),
        'ridge': {'schema': 'combuslab-ridge-v1', 'alpha': selected_ridge['alpha'],
                  'features': history_s*hz*2, 'output_steps': 30*hz, 'residual_last': True,
                  'coefficients': ridge.coef_.reshape(-1).tolist(), 'intercept': ridge.intercept_.tolist()},
        'fit': {'seed': choice['seed'], 'epochs': epoch, 'trace': trace,
                'training_trial_ids': development}, 'environment': environment}
    model_bundle['version'] = 'forecast-'+digest(model_bundle)[:16]
    write_json(args.run/'model.json', model_bundle)
    probes = []
    for trial in development[:3]:
        case = examples(payload, [trial], history_s, hz, [trial])[0]
        observed = np.asarray([normalize(case['history'], scaler)], dtype=np.float32)
        with torch.inference_mode():
            expected = model(torch.from_numpy(observed)).numpy()[0].tolist()
        ridge_expected = (ridge.predict(observed.reshape(1, -1)).reshape(30*hz, 2)
                          + observed[0, -1]).tolist()
        probes.append({'trial': trial, 'origin': case['origin'], 'input': observed[0].tolist(),
                       'recurrent_expected': expected, 'ridge_expected': ridge_expected})
    write_json(args.run/'parity-vectors.json', {'model_version': model_bundle['version'],
        'absolute_tolerance': 1e-5, 'relative_tolerance': 1e-5, 'cases': probes})
    write_json(args.run/'development-release.json', {'status': 'development_fit_complete_final_not_evaluated',
        'model_version': model_bundle['version'], 'manifest_sha256': manifest['manifest_sha256'],
        'files': {name: hashlib.sha256((args.run/name).read_bytes()).hexdigest()
                  for name in ('model.json', 'parity-vectors.json', 'recurrent-choice.json', 'baseline-choice.json')}})
    print(json.dumps({'status': 'development_fit_complete_final_not_evaluated',
                      'model_version': model_bundle['version']}), flush=True)


if __name__ == '__main__':
    main()
