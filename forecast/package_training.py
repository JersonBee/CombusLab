"""Build separate development/final scientific bundles with an explicit source allowlist."""
import gzip
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from forecast.protocol import digest, load_snapshot
from forecast.training_data import summarize_training_trials, verify_development_payload

ROOT = Path(__file__).resolve().parents[1]
FILES = ('forecast/__init__.py', 'forecast/protocol.py', 'forecast/training_data.py', 'forecast/evaluation_gate.py',
         'forecast/train.py', 'forecast/fit_selected.py', 'forecast/export_probe.py',
         'forecast/benchmark_candidate.mjs', 'forecast/training-config.json',
         'Changeme_Nasa/server/modules/forecast/runtime.mjs',
         'tests/test_forecast_protocol.py', 'tests/test_forecast_training.py')


def make_notebook(archive_hash):
    bootstrap = f'''from pathlib import Path
from zipfile import ZipFile
import hashlib, json, subprocess, sys, os
archive_path = Path("/content/training-colab.zip")
assert hashlib.sha256(archive_path.read_bytes()).hexdigest() == "{archive_hash}"
training_root = Path("/content/combuslab-training")
training_root.mkdir(exist_ok=True)
with ZipFile(archive_path) as archive:
    for name in archive.namelist():
        assert training_root.resolve() in (training_root/name).resolve().parents
    archive.extractall(training_root)
for name, expected in json.loads((training_root/"file-hashes.json").read_text()).items():
    assert hashlib.sha256((training_root/name).read_bytes()).hexdigest() == expected, name
training_env = {{**os.environ, "OMP_NUM_THREADS":"1", "OPENBLAS_NUM_THREADS":"1", "MKL_NUM_THREADS":"1"}}
def run_command(arguments):
    with subprocess.Popen([sys.executable, "-m"] + arguments, cwd=training_root,
            env=training_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, bufsize=1) as process:
        for line in process.stdout:
            print(line, end="", flush=True)
        if process.wait() != 0:
            raise RuntimeError("Command failed; inspect output above")
for pattern in ["test_forecast_protocol.py", "test_forecast_training.py"]:
    run_command(["unittest", "discover", "-s", "tests", "-p", pattern, "-v"])
run_command(["forecast.train", "--data", "forecast-results/development-data.json.gz",
             "--output", "/content/forecast-smoke", "--smoke"])
smoke = json.loads(Path("/content/forecast-smoke/development-progress.json").read_text())
assert all(c["viable"] for c in smoke["candidates"]), "Resource screen failed"
'''
    development = '''run_command(["forecast.train", "--data", "forecast-results/development-data.json.gz",
             "--output", "/content/forecast-development"])
run_command(["forecast.fit_selected", "--data", "forecast-results/development-data.json.gz",
             "--run", "/content/forecast-development"])
print(Path("/content/forecast-development/development-release.json").read_text())
'''
    notebook = {"nbformat": 4, "nbformat_minor": 5,
        "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3"}}, "cells": []}
    for index, (kind, text) in enumerate((('markdown',
        '# CombusLab · Recurrent model development\nUpload `training-colab.zip` through Files. '
        'This archive contains ten development trials only; final measurements are excluded. '
        'Run the contract/smoke cell first. The next cell runs the frozen grouped search and refits '
        'Ridge and the selected network. It does not evaluate final trials.\n'),
        ('code', bootstrap), ('code', development))):
        cell = {'cell_type': kind, 'id': f'development-{index}', 'metadata': {},
                'source': text.splitlines(keepends=True)}
        if kind == 'code':
            cell.update(execution_count=None, outputs=[])
        notebook['cells'].append(cell)
    (ROOT/'forecast/notebooks/02_development.ipynb').write_text(json.dumps(notebook, indent=2)+'\n')


def main():
    frozen = json.loads((ROOT/'forecast/reports/data-readiness.json').read_text())
    unsigned = {k:v for k,v in frozen.items() if k != 'manifest_sha256'}
    if digest(unsigned) != frozen['manifest_sha256']:
        raise ValueError('Changed frozen manifest')
    original = json.loads(gzip.decompress((ROOT/'forecast-results/colab-data.json.gz').read_bytes()))
    if original['manifest'] != frozen:
        raise ValueError('Temporal data and frozen manifest disagree')
    trials, audit, _ = load_snapshot(ROOT/'quality-results/measurements.ndjson', ROOT/'quality-results/published.json')
    if audit['measurementSha256'] != frozen['snapshot_sha256']:
        raise ValueError('Changed source snapshot')
    development = frozen['split']['development']
    payload = {'manifest': frozen, 'grids': {k:original['grids'][k] for k in development},
               'raw_moments': summarize_training_trials(trials, development)}
    payload['payload_sha256'] = digest(payload)
    verify_development_payload(payload)
    final = {'manifest': frozen, 'grids': {k:original['grids'][k] for k in frozen['split']['final']}}
    final['payload_sha256'] = digest(final)
    outputs = ROOT/'forecast-results'; outputs.mkdir(exist_ok=True)
    for name, value in (('development-data.json.gz', payload), ('final-data.json.gz', final)):
        (outputs/name).write_bytes(gzip.compress(json.dumps(value, allow_nan=False,
                                      separators=(',', ':')).encode(), mtime=0))
    names = FILES + ('forecast-results/development-data.json.gz',)
    hashes = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in names}
    destination = outputs/'training-colab.zip'
    with ZipFile(destination, 'w', ZIP_DEFLATED) as archive:
        for name in names:
            info = ZipInfo(name, date_time=(2026, 12, 18, 0, 0, 0)); info.compress_type=ZIP_DEFLATED
            archive.writestr(info, (ROOT/name).read_bytes())
        info = ZipInfo('file-hashes.json', date_time=(2026, 12, 18, 0, 0, 0)); info.compress_type=ZIP_DEFLATED
        archive.writestr(info, json.dumps(hashes, indent=2))
    # Final measurements stay outside the development archive; open them only after model freeze.
    report = {'archive': destination.name, 'sha256': hashlib.sha256(destination.read_bytes()).hexdigest(),
              'bytes': destination.stat().st_size, 'manifest_sha256': frozen['manifest_sha256'],
              'payload_sha256': payload['payload_sha256'], 'files': list(names),
              'development_trials': development, 'final_data_in_development_archive': False}
    (outputs/'training-package.json').write_text(json.dumps(report, indent=2)+'\n')
    make_notebook(report['sha256'])
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
