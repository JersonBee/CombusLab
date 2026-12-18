"""Evaluate a frozen model on all three reserved trials, without fitting anything."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
import torch

from forecast.evaluation_gate import open_final_evaluation
from forecast.protocol import CHANNELS
from forecast.train import Recurrent, predict_network, write_json
from forecast.training_data import examples, metric_summary, normalize


def restore_network(artifact):
    if artifact['schema'] != 'combuslab-recurrent-v1' or artifact['kind'] not in ('GRU', 'LSTM'):
        raise ValueError('Unsupported frozen recurrent model')
    model = Recurrent(artifact['kind'], artifact['hidden'], artifact['hz'])
    mapping = {'weight_ih_l0':'input', 'weight_hh_l0':'recurrent',
               'bias_ih_l0':'input_bias', 'bias_hh_l0':'recurrent_bias'}
    with torch.no_grad():
        for name, key in mapping.items():
            parameter = getattr(model.recurrent, name)
            parameter.copy_(torch.tensor(artifact['weights'][key]).reshape(parameter.shape))
        model.head.weight.copy_(torch.tensor(artifact['weights']['head']).reshape(model.head.weight.shape))
        model.head.bias.copy_(torch.tensor(artifact['weights']['head_bias']))
    return model.eval()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', type=Path, required=True)
    parser.add_argument('--final-data', type=Path, required=True)
    args = parser.parse_args()
    bundle, payload = open_final_evaluation(args.run, args.final_data)
    torch.set_num_threads(1)
    artifact, scaler = bundle['recurrent'], bundle['preprocessing']
    hz, history_s = artifact['hz'], artifact['history_s']
    final = payload['manifest']['split']['final']
    cases = examples(payload, final, history_s, hz, final)
    x = np.asarray([normalize(case['history'], scaler) for case in cases], dtype=np.float32)
    model = restore_network(artifact)
    recurrent = predict_network(model, x, scaler)
    ridge = bundle['ridge']
    coefficients = np.asarray(ridge['coefficients'], dtype=np.float64).reshape(60*hz, history_s*hz*2)
    intercept = np.asarray(ridge['intercept'], dtype=np.float64)
    normalized = (x.reshape(len(x), -1).astype(np.float64) @ coefficients.T + intercept).reshape(-1, 30*hz, 2) + x[:, -1:, :]
    from forecast.training_data import denormalize
    ridge_predictions = [denormalize(rows, scaler) for rows in normalized.tolist()]
    persistence = [[case['history'][-1]]*(30*hz) for case in cases]
    metrics = {name: metric_summary(payload, cases, predicted, hz, scaler)
               for name, predicted in (('RNN', recurrent), ('Ridge', ridge_predictions), ('Persistence', persistence))}
    report = {'status':'held_out_evaluation_complete', 'model_version':bundle['version'],
        'manifest_sha256':bundle['manifest_sha256'], 'snapshot_sha256':bundle['snapshot_sha256'],
        'final_trial_ids':final, 'common_origins':len(cases), 'models':metrics,
        'rnn_beats_persistence':metrics['RNN']['score'] < metrics['Persistence']['score'],
        'rnn_beats_ridge':metrics['RNN']['score'] < metrics['Ridge']['score'],
        'scope':'Retrospective held-out-trial demonstration, not a spacecraft safety forecast',
        'metric_units':'percentage points; normalized MAE uses development-only raw gas scale',
        'limitations':['Three independent final trials only; overlapping windows are correlated.',
            'No confidence intervals or causal claims. No transfer to other apparatus or campaigns established.',
            'Negative instrument baselines and negative estimates remain visible, without physical validity claims.']}
    if (args.run/'recovery-verification.json').exists():
        report['recovery'] = json.loads((args.run/'recovery-verification.json').read_text())
        if (args.run/'refit-acceptance.json').exists():
            report['refit_freeze'] = json.loads((args.run/'refit-acceptance.json').read_text())
    write_json(args.run/'evaluation.json', report)
    definitions = {r['experiment_id']:r for r in payload['manifest']['trials']}
    deployment_data = {'schema':'combuslab-forecast-data-v1','model_version':bundle['version'],
        'manifest_sha256':bundle['manifest_sha256'], 'snapshot_sha256':bundle['snapshot_sha256'],
        'hz':hz, 'channels':list(CHANNELS), 'units':{'o2':'%','co2':'%'},
        'trials':{key:{'metadata':definitions[key], 'values':payload['grids'][key][str(hz)],
                       'reference_1hz':payload['grids'][key]['1']} for key in final}}
    serialized = json.dumps(deployment_data, allow_nan=False, separators=(',', ':')).encode()
    (args.run/'deployment-data.json.gz').write_bytes(gzip.compress(serialized, mtime=0))
    summaries = '\n'.join(f'| {name} | {value["score"]:.6f} |' for name,value in metrics.items())
    sources = '\n'.join(f'- [{definitions[key]["campaign"]} · {key}]({definitions[key]["source_url"]})'
                        for key in final)
    card = f'''# CombusLab Forecast Lab · Model card

**Version:** `{bundle['version']}` · **Status:** experimental retrospective demonstration.

The model anticipates aggregated O₂ and CO₂ measurements from observed history. It produces
one direct 30-second curve; 5- and 10-second horizons are prefixes. Its parameters were selected
on ten complete development trials, using three grouped folds and three declared seeds.
Three complete trials, one per SAFFIRE campaign, were reserved for this final evaluation.
No final-trial concentrations fit preprocessing, select the recurrent variant, tune Ridge or stop training.

## Held-out comparison

| Model | Equal trial/gas/horizon normalized MAE |
| --- | ---: |
{summaries}

These are descriptive errors, not confidence intervals. See `evaluation.json` for percentage-point
MAE, mean per-origin RMSE and endpoint errors by gas, horizon and trial, plus native-cadence diagnostics.
All comparisons use the same 1 Hz measurement reference. The number of overlapping windows is
not the number of independent experiments. An RNN losing to a baseline remains visible.

## Intended use and limits

Use this module to examine how simple temporal models behave on reserved NASA experiment data.
Do not use it for spacecraft emergencies, oxygen control, ignition/extinction thresholds or causal effects.
Generalization to new materials, campaigns, apparatus and operating conditions is unproven.
Sensor calibration accuracy, physical transport delay and video synchronization are not established
by these software tests. Signed readings and model estimates are preserved without clipping.

## Data and reproducibility

Source snapshot: `{bundle['snapshot_sha256']}`. Scientific manifest: `{bundle['manifest_sha256']}`.
Training environment, configuration, grouped partition, preprocessing and deterministic seed are frozen
with the model artifacts. Public inference must verify the release file hashes before loading weights.

{sources}
'''
    if report.get('recovery', {}).get('exact_reproduction') is False:
        card += '''\n## Runtime reset and refit\n\nThe free Colab runtime reset after development. The original choice and Ridge development\nreport hashes were reproduced, but the re-created neural artifact was not byte-identical.\nThe current release is a new refit using the same frozen architecture, cadence, history,\nseed and epoch count, recorded before opening final measurements. The cause of the byte\ndifference was not established. Original expectations, observed hashes and the explicit\nrefit record are retained in `evaluation.json`; this release does not claim bitwise\nreproduction of the lost original weights.\n'''
    (args.run/'MODEL_CARD.md').write_text(card, encoding='utf-8')
    names = ('model.json','parity-vectors.json','evaluation.json','deployment-data.json.gz','MODEL_CARD.md')
    write_json(args.run/'release.json', {'schema':'combuslab-forecast-release-v1',
        'model_version':bundle['version'], 'manifest_sha256':bundle['manifest_sha256'],
        'snapshot_sha256':bundle['snapshot_sha256'],
        'files':{name:hashlib.sha256((args.run/name).read_bytes()).hexdigest() for name in names}})
    print(json.dumps({'status':report['status'],'model_version':bundle['version'],
        'scores':{name:value['score'] for name,value in metrics.items()},
        'rnn_beats_persistence':report['rnn_beats_persistence'],'rnn_beats_ridge':report['rnn_beats_ridge']}))


if __name__ == '__main__':
    main()
