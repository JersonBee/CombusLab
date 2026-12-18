"""Reproduce the choice observed before the free Colab runtime reset; never reselect."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys

import numpy as np
import sklearn
import torch
from forecast.protocol import digest
from forecast.train import ROOT, write_json
from forecast.training_data import verify_development_payload

RUN_HASH = '4dbc17d350706a6ec5d6c16f84fccd6e9df3db243e06846e4373089d75fae374'
EXPECTED = {
    'model.json':'e9466da8146a3e1a72ed4be4e00c926d8815a5accfefea41e8550d49149b15cd',
    'parity-vectors.json':'0660e4d51238c41222dbc20eb6a819029769208496db18d9cd8b66c6f6d99e1f',
    'recurrent-choice.json':'4c6a9a4caa2f05ffb95c4f41aaf233c99321134645f2a9d4b87b5e8448b2a767',
    'baseline-choice.json':'a226aaf73beec283371dd58db56fbf08b772cb2872fcc05cf7c6cb30f123eab3',
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    payload = json.loads(gzip.decompress(args.data.read_bytes()))
    manifest = verify_development_payload(payload)
    config = json.loads((ROOT/'forecast/training-config.json').read_text())
    environment = {'torch':torch.__version__, 'numpy':np.__version__, 'sklearn':sklearn.__version__,
                   'python':platform.python_version(), 'device':'cpu'}
    source_hashes = {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in (
        'forecast/train.py','forecast/fit_selected.py','forecast/training_data.py','forecast/protocol.py',
        'forecast/export_probe.py','forecast/benchmark_candidate.mjs',
        'Changeme_Nasa/server/modules/forecast/runtime.mjs')}
    identity = {'manifest':manifest['manifest_sha256'],'payload':payload['payload_sha256'],
                'config':config,'environment':environment,'source_hashes':source_hashes,'smoke':False}
    if digest(identity) != RUN_HASH:
        raise ValueError('The original declared run identity cannot be reproduced; do not open final data')
    choice = {'run_hash':RUN_HASH,'candidate':'LSTM-30s-1Hz','kind':'LSTM','history_s':30,'hz':1,
              'epochs':4,'seed':7,'selection_rule':'Two-percent margin then stability, latency, memory, coverage'}
    args.output.mkdir(parents=True, exist_ok=True)
    write_json(args.output/'run-identity.json',identity)
    write_json(args.output/'recurrent-choice.json',choice)
    if hashlib.sha256((args.output/'recurrent-choice.json').read_bytes()).hexdigest() != EXPECTED['recurrent-choice.json']:
        raise ValueError('Reconstructed frozen choice differs from the observed original')
    subprocess.run([sys.executable,'-m','forecast.fit_selected','--data',str(args.data.resolve()),
                    '--run',str(args.output.resolve())],cwd=ROOT,check=True)
    observed = {name:hashlib.sha256((args.output/name).read_bytes()).hexdigest() for name in EXPECTED}
    report = {'status':'reproduction_checked','original_run_hash':RUN_HASH,
              'expected':EXPECTED,'observed':observed,'exact_reproduction':observed==EXPECTED,
              'selection_source':'Saved Colab cell 7 output, observed before final-data access',
              'limitations':['Original detailed fold checkpoints were lost with the runtime. The selected configuration is reproduced without changing its settings.']}
    write_json(args.output/'recovery-verification.json',report)
    print(json.dumps(report,indent=2),flush=True)
    if not report['exact_reproduction']:
        raise ValueError('Reproduction differs; stop before final evaluation')


if __name__ == '__main__':
    main()
