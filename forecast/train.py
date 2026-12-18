"""Bounded, grouped Colab development search. This entry cannot open final-trial data."""
from __future__ import annotations

import argparse
from collections import Counter
import copy
import gzip
import hashlib
import json
import math
from pathlib import Path
import platform
import statistics
import subprocess
import time

import numpy as np
import sklearn
from sklearn.linear_model import Ridge
import torch
from torch import nn

from forecast.export_probe import export_model
from forecast.protocol import choose_candidate, digest
from forecast.training_data import (denormalize, examples, metric_summary, normalize,
                                    scaler_from_moments, verify_development_payload)

ROOT = Path(__file__).resolve().parents[1]


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, allow_nan=False, indent=2) + '\n')
    temporary.replace(path)


class Recurrent(nn.Module):
    def __init__(self, kind, hidden, hz):
        super().__init__()
        self.recurrent = getattr(nn, kind)(2, hidden, batch_first=True)
        self.head = nn.Linear(hidden, 60*hz)
        # The initial output is persistence, so a random head cannot dominate the baseline.
        nn.init.zeros_(self.head.weight)
        nn.init.zeros_(self.head.bias)
        self.hz = hz

    def forward(self, inputs):
        sequence, _ = self.recurrent(inputs)  # Fresh state for each independent window.
        return self.head(sequence[:, -1]).reshape(-1, 30*self.hz, 2) + inputs[:, -1:, :]


def arrays(cases, scaler):
    observed = np.asarray([normalize(c['history'], scaler) for c in cases], dtype=np.float32)
    target = np.asarray([normalize(c['target'], scaler) for c in cases], dtype=np.float32)
    counts = Counter(c['trial'] for c in cases)
    weights = np.asarray([len(cases)/(len(counts)*counts[c['trial']]) for c in cases], dtype=np.float32)
    return observed, target, weights


def predict_network(model, inputs, scaler, batch_size=128):
    result = []
    model.eval()
    with torch.inference_mode():
        for start in range(0, len(inputs), batch_size):
            output = model(torch.from_numpy(inputs[start:start+batch_size])).numpy()
            result.extend(denormalize(rows, scaler) for rows in output.tolist())
    return result


def balanced_loss(predicted, target, weights, hz):
    # Equal horizon priorities; nested prefixes intentionally give early errors more weight.
    loss = torch.stack([(predicted[:, :h*hz]-target[:, :h*hz]).abs().mean(dim=(1, 2))
                        for h in (5, 10, 30)]).mean(dim=0)
    return (loss*weights).mean()


def fit_network(config, kind, history_s, hz, seed, train, validation, scaler, payload,
                fixed_epochs=None, on_epoch=None):
    torch.manual_seed(seed)
    model = Recurrent(kind, config['hidden_size'], hz)
    optimizer = torch.optim.AdamW(model.parameters(), lr=config['learning_rate'],
                                  weight_decay=config['weight_decay'])
    x, y, weights = arrays(train, scaler)
    xv = arrays(validation, scaler)[0] if validation else None
    best, best_epoch, best_weights, stale = math.inf, 0, None, 0
    trace = []
    epochs = fixed_epochs or config['maximum_epochs']
    for epoch in range(1, epochs+1):
        model.train()
        order = torch.randperm(len(train))
        losses = []
        for index in order.split(config['batch_size']):
            indices = index.numpy()
            optimizer.zero_grad(set_to_none=True)
            output = model(torch.from_numpy(x[indices]))
            loss = balanced_loss(output, torch.from_numpy(y[indices]),
                                 torch.from_numpy(weights[indices]), hz)
            if not torch.isfinite(loss):
                raise ValueError('Nonfinite training loss')
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), config['gradient_clip_norm'], error_if_nonfinite=True)
            optimizer.step()
            losses.append(float(loss.detach()))
        row = {'epoch': epoch, 'training_loss': statistics.fmean(losses)}
        if validation:
            predictions = predict_network(model, xv, scaler)
            summary = metric_summary(payload, validation, predictions, hz, scaler)
            row['validation_score'] = summary['score']
            if summary['score'] < best-config['minimum_improvement']:
                best, best_epoch, stale = summary['score'], epoch, 0
                best_weights = copy.deepcopy(model.state_dict())
            else:
                stale += 1
        trace.append(row)
        if on_epoch:
            on_epoch(model, optimizer, epoch, trace)
        if validation and stale >= config['early_stopping_patience']:
            break
    if validation:
        if best_weights is None:
            raise ValueError('Training produced no finite validation checkpoint')
        model.load_state_dict(best_weights)
    else:
        best_epoch = epochs
    return model.eval(), best_epoch, trace


def ridge_predictions(model, inputs, scaler, hz):
    delta = model.predict(inputs.reshape(len(inputs), -1)).reshape(-1, 30*hz, 2)
    normalized = delta + inputs[:, -1:, :]
    return [denormalize(rows, scaler) for rows in normalized.tolist()]


def aggregate_rows(reports):
    rows = [row for report in reports for row in report['rows']]
    if len({(r['trial'], r['gas'], r['horizon_s']) for r in rows}) != len(rows):
        raise ValueError('A development trial was scored more than once')
    return {'score': statistics.fmean(r['normalized_mae'] for r in rows), 'rows': rows}


def resource_probe(output, artifact, case):
    path = output/'resource-input.json'
    write_json(path, {'artifact': artifact, 'input': case})
    run = subprocess.run(['node', str(ROOT/'forecast/benchmark_candidate.mjs'), str(path)],
                         capture_output=True, text=True, check=True, timeout=30)
    return json.loads(run.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--config', type=Path, default=ROOT/'forecast/training-config.json')
    parser.add_argument('--smoke', action='store_true', help='Development-only one-epoch dry run; cannot export a selected scientific model')
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    payload = json.loads(gzip.decompress(args.data.read_bytes()))
    manifest = verify_development_payload(payload)
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    environment = {'torch': torch.__version__, 'numpy': np.__version__,
                   'sklearn': sklearn.__version__, 'python': platform.python_version(), 'device': 'cpu'}
    source_hashes = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in (
        'forecast/train.py', 'forecast/fit_selected.py', 'forecast/training_data.py', 'forecast/protocol.py',
        'forecast/export_probe.py', 'forecast/benchmark_candidate.mjs',
        'Changeme_Nasa/server/modules/forecast/runtime.mjs')}
    identity = {'manifest': manifest['manifest_sha256'], 'payload': payload['payload_sha256'],
                'config': config, 'environment': environment, 'source_hashes': source_hashes, 'smoke': args.smoke}
    run_hash = digest(identity)
    args.output.mkdir(parents=True, exist_ok=True)
    identity_path = args.output/'run-identity.json'
    if identity_path.exists() and json.loads(identity_path.read_text()) != identity:
        raise ValueError('Refusing to resume outputs from a different data/configuration/source/environment')
    write_json(identity_path, identity)
    if args.smoke:
        config = {**config, 'maximum_epochs': 1, 'seeds': config['seeds'][:1]}
    configurations = [(kind, history_s, hz) for kind in config['kinds']
                      for history_s in config['histories_s'] for hz in config['frequencies_hz']]
    if args.smoke:
        configurations = configurations[:1]
    candidates = []
    for kind, history_s, hz in configurations:
        candidate_id = f'{kind}-{history_s}s-{hz}Hz'
        seed_reports, epochs = [], []
        resource_artifact, resource_input = None, None
        for seed in config['seeds']:
            fold_reports = []
            for fold_index, fold in enumerate(manifest['split']['folds']):
                checkpoint = args.output/'folds'/f'{candidate_id}-seed{seed}-fold{fold_index}.json'
                if checkpoint.exists():
                    saved = json.loads(checkpoint.read_text())
                    if saved['run_hash'] != run_hash:
                        raise ValueError('Checkpoint identity mismatch')
                else:
                    scaler = scaler_from_moments(payload['raw_moments'], fold['train'], fold['train'])
                    train = examples(payload, fold['train'], history_s, hz, fold['train'], config['training_origin_stride_s'])
                    validation = examples(payload, fold['validation'], history_s, hz, fold['validation'])
                    start = time.monotonic()
                    model, epoch, trace = fit_network(config, kind, history_s, hz, seed, train, validation, scaler, payload)
                    xv = arrays(validation, scaler)[0]
                    predicted = predict_network(model, xv, scaler)
                    summary = metric_summary(payload, validation, predicted, hz, scaler)
                    saved = {'run_hash': run_hash, 'id': candidate_id, 'seed': seed, 'fold': fold_index,
                             'best_epoch': epoch, 'trace': trace, 'elapsed_s': time.monotonic()-start,
                             'metrics': summary, 'scaler': scaler,
                             'artifact': export_model(model.recurrent, model.head, history_s, hz),
                             'probe_input': xv[0].tolist()}
                    write_json(checkpoint, saved)
                fold_reports.append(saved['metrics']); epochs.append(saved['best_epoch'])
                if resource_artifact is None:
                    resource_artifact, resource_input = saved['artifact'], saved['probe_input']
                print(json.dumps({'completed': str(checkpoint.name), 'score': saved['metrics']['score']}), flush=True)
            seed_reports.append(aggregate_rows(fold_reports))
        resource = resource_probe(args.output, resource_artifact, resource_input)
        coverage = sum(next(c['eligible_origins'] for c in row['coverage']
                     if c['hz'] == hz and c['history_s'] == history_s and c['horizon_s'] == 30)
                     for row in manifest['trials'] if row['role'] == 'development')
        candidates.append({'id': candidate_id, 'kind': kind, 'history_s': history_s, 'hz': hz,
            'score': statistics.fmean(r['score'] for r in seed_reports),
            'stability': round(statistics.pstdev(r['score'] for r in seed_reports), 6),
            'latency_p95_s': round(resource['p95_ms']/1000, 4),
            'memory_mb': math.ceil(resource['sampled_peak_rss_mb']), 'coverage': coverage,
            'viable': resource['artifact_bytes'] <= 2097152 and resource['sampled_peak_rss_mb'] <= 128,
            'seeds': seed_reports, 'best_epochs': epochs, 'resource': resource})
        write_json(args.output/'development-progress.json', {'run_hash': run_hash, 'candidates': candidates})
    if args.smoke:
        write_json(args.output/'smoke.json', {'status': 'smoke_only_no_scientific_selection', 'run_hash': run_hash})
        return
    selected = choose_candidate(candidates)
    # Freeze the recurrent choice before fitting baselines/final refit. No final grids are present.
    choice = {'run_hash': run_hash, 'candidate': selected['id'], 'kind': selected['kind'],
              'history_s': selected['history_s'], 'hz': selected['hz'],
              'epochs': max(1, round(statistics.median(selected['best_epochs']))),
              'seed': config['final_fit_seed'], 'selection_rule': 'Two-percent margin then stability, latency, memory, coverage'}
    write_json(args.output/'recurrent-choice.json', choice)
    # Remaining baseline fitting and final model export are a separate explicit step.
    print(json.dumps({'status': 'development_recurrent_choice_frozen', **choice}), flush=True)


if __name__ == '__main__':
    main()
