"""Package held-out evaluation separately; do not upload it before development freeze."""
import gzip
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from forecast.protocol import digest

ROOT = Path(__file__).resolve().parents[1]
FILES = ('forecast/__init__.py', 'forecast/protocol.py', 'forecast/training_data.py',
         'forecast/train.py', 'forecast/export_probe.py', 'forecast/evaluation_gate.py',
         'forecast/evaluate_final.py', 'forecast/freeze_refit.py', 'forecast/check_release.mjs',
         'Changeme_Nasa/server/modules/forecast/runtime.mjs',
         'Changeme_Nasa/server/modules/forecast/ridge.mjs',
         'Changeme_Nasa/server/modules/forecast/engine.mjs',
         'Changeme_Nasa/server/modules/forecast/artifacts.mjs',
         'forecast-results/final-data.json.gz')


def main():
    final = json.loads(gzip.decompress((ROOT/'forecast-results/final-data.json.gz').read_bytes()))
    if digest({k:v for k,v in final.items() if k != 'payload_sha256'}) != final['payload_sha256']:
        raise ValueError('Changed final payload')
    if set(final['grids']) != set(final['manifest']['split']['final']):
        raise ValueError('Wrong final-trial coverage')
    hashes = {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in FILES}
    path = ROOT/'forecast-results/evaluation-colab.zip'
    with ZipFile(path, 'w', ZIP_DEFLATED) as archive:
        for name in FILES:
            info=ZipInfo(name,date_time=(2026,12,18,0,0,0));info.compress_type=ZIP_DEFLATED
            archive.writestr(info,(ROOT/name).read_bytes())
        info=ZipInfo('evaluation-hashes.json',date_time=(2026,12,18,0,0,0));info.compress_type=ZIP_DEFLATED
        archive.writestr(info,json.dumps(hashes,indent=2))
    print(json.dumps({'archive':path.name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
        'bytes':path.stat().st_size,'files':list(FILES),
        'warning':'Upload and execute only after an intact development-release.json has frozen the model.'},indent=2))


if __name__ == '__main__':
    main()
