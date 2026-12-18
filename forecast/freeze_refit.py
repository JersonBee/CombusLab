"""Freeze a newly reproduced artifact without changing the original selected configuration."""
import argparse
import hashlib
import json
from pathlib import Path
from forecast.protocol import digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', type=Path, required=True)
    args = parser.parse_args()
    root = args.run
    recovery = json.loads((root/'recovery-verification.json').read_text())
    identity = json.loads((root/'run-identity.json').read_text())
    choice = json.loads((root/'recurrent-choice.json').read_text())
    model = json.loads((root/'model.json').read_text())
    release = json.loads((root/'development-release.json').read_text())
    if (release['status'] != 'development_fit_complete_final_not_evaluated' or
            release['model_version'] != model['version'] or
            set(release['files']) != {'model.json','parity-vectors.json','recurrent-choice.json','baseline-choice.json'}):
        raise ValueError('Invalid development refit release')
    if (digest(identity) != recovery['original_run_hash'] or choice['run_hash'] != recovery['original_run_hash'] or
            model['development_run_hash'] != recovery['original_run_hash'] or
            choice['candidate'] != 'LSTM-30s-1Hz' or choice['epochs'] != 4 or choice['seed'] != 7 or
            model['recurrent']['kind'] != 'LSTM' or model['recurrent']['history_s'] != 30 or
            model['recurrent']['hz'] != 1 or model['recurrent']['hidden'] != 32 or
            model['fit']['epochs'] != 4 or model['fit']['seed'] != 7 or model['ridge']['alpha'] != 100 or
            model['version'] != 'forecast-'+digest({k:v for k,v in model.items() if k != 'version'})[:16]):
        raise ValueError('Refit changed the original protocol or selected settings')
    for name, expected in release['files'].items():
        if hashlib.sha256((root/name).read_bytes()).hexdigest() != expected:
            raise ValueError('Refit release changed')
    for name in ('recurrent-choice.json','baseline-choice.json'):
        if release['files'][name] != recovery['expected'][name]:
            raise ValueError('Development choices changed after the original freeze')
    if (root/'evaluation.json').exists():
        raise ValueError('Refusing a new refit freeze after final evaluation')
    record = {'status':'new_refit_frozen_before_final_evaluation', 'source_run_hash':recovery['original_run_hash'],
        'model_version':model['version'],'model_sha256':release['files']['model.json'],
        'original_model_sha256':recovery['expected']['model.json'],
        'selected_configuration_unchanged':True,'original_baseline_choice_hash_unchanged':True,
        'exact_original_neural_reproduction':False,
        'reason':'The free runtime reset. The current artifact is a new refit of the preselected configuration, not a bitwise copy of the lost model. The cause of the byte difference was not established.'}
    (root/'refit-acceptance.json').write_text(json.dumps(record,indent=2)+'\n')
    print(json.dumps(record,indent=2))


if __name__ == '__main__':
    main()
