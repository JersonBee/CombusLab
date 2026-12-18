"""Final measurements require an intact frozen development release, never a smoke run."""
import gzip
import hashlib
import json
from pathlib import Path
from forecast.protocol import digest


def open_final_evaluation(run: Path, data: Path):
    release = json.loads((run/'development-release.json').read_text())
    if release['status'] != 'development_fit_complete_final_not_evaluated':
        raise ValueError('Development model has not been frozen')
    required = {'model.json', 'parity-vectors.json', 'recurrent-choice.json', 'baseline-choice.json'}
    if set(release['files']) != required:
        raise ValueError('Incomplete frozen development release')
    for name, expected in release['files'].items():
        if hashlib.sha256((run/name).read_bytes()).hexdigest() != expected:
            raise ValueError('Frozen development artifact changed')
    model = json.loads((run/'model.json').read_text())
    if (model['version'] != release['model_version'] or
            model['version'] != 'forecast-'+digest({k:v for k,v in model.items() if k != 'version'})[:16]):
        raise ValueError('Model version mismatch')
    recovery_path = run/'recovery-verification.json'
    if recovery_path.exists():
        recovery = json.loads(recovery_path.read_text())
        if not recovery['exact_reproduction']:
            acceptance = json.loads((run/'refit-acceptance.json').read_text())
            if (acceptance['status'] != 'new_refit_frozen_before_final_evaluation' or
                    acceptance['model_version'] != model['version'] or
                    acceptance['model_sha256'] != release['files']['model.json'] or
                    acceptance['source_run_hash'] != recovery['original_run_hash'] or
                    acceptance['source_run_hash'] != model['development_run_hash'] or
                    any(release['files'][name] != recovery['expected'][name]
                        for name in ('recurrent-choice.json', 'baseline-choice.json'))):
                raise ValueError('Changed reproduction requires an explicit frozen refit record')
    # Read final measurements only after every freeze/integrity check above passes.
    payload = json.loads(gzip.decompress(data.read_bytes()))
    if digest({k:v for k,v in payload.items() if k != 'payload_sha256'}) != payload['payload_sha256']:
        raise ValueError('Changed final payload')
    manifest = payload['manifest']
    if (digest({k:v for k,v in manifest.items() if k != 'manifest_sha256'}) != manifest['manifest_sha256'] or
            manifest['manifest_sha256'] != release['manifest_sha256'] or
            manifest['manifest_sha256'] != model['manifest_sha256'] or
            manifest['snapshot_sha256'] != model['snapshot_sha256']):
        raise ValueError('Final measurements and model use different source snapshots')
    final, development = set(manifest['split']['final']), set(manifest['split']['development'])
    if (len(final) != 3 or len(development) != 10 or final & development or
            set(payload) != {'manifest', 'grids', 'payload_sha256'} or set(payload['grids']) != final or
            len(model['preprocessing']['training_ids']) != 10 or len(model['fit']['training_trial_ids']) != 10 or
            set(model['preprocessing']['training_ids']) != development or
            set(model['fit']['training_trial_ids']) != development):
        raise ValueError('Final trials leaked into fitting or final package has wrong coverage')
    return model, payload
