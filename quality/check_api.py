"""Check real API/export windows against the source-reconciled release snapshot."""
import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]


def close(a, b):
    return a is b if a is None or b is None else math.isclose(float(a), float(b), rel_tol=1e-12, abs_tol=1e-12)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='https://combuslab.vercel.app')
    args = parser.parse_args()
    folder = ROOT / 'quality-results'
    snapshot = json.loads((folder / 'published.json').read_text(encoding='utf-8'))
    source_report = json.loads((folder / 'source-comparison.json').read_text(encoding='utf-8'))
    if source_report['status'] != 'passed':
        raise ValueError('Complete the original-source reconciliation first')
    readings = folder / 'measurements.ndjson'
    with readings.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != snapshot['measurementSha256']:
            raise ValueError('The reference snapshot has changed')
    def read(endpoint, params, raw=False):
        with urlopen(args.base_url.rstrip('/') + '/api/' + endpoint + '?' + urlencode(params), timeout=25) as response:
            data = response.read().decode('utf-8')
            return data if raw else json.loads(data)
    checked = []
    with duckdb.connect() as db:
        db.execute("SET memory_limit='256MB'")
        db.execute('CREATE TABLE reference AS SELECT * FROM read_ndjson_auto(?)', [str(readings)])
        for trial, maximum in db.execute('SELECT experiment_id,max(time_s) FROM reference GROUP BY experiment_id ORDER BY experiment_id').fetchall():
            for start, end in [(0, 60), (max(0, maximum-10), maximum)]:
                params = {'experiment_id': trial, 'from_s': start, 'to_s': end}
                expected = db.execute('SELECT epoch_ms,time_s,o2,co2 FROM reference WHERE experiment_id=? AND time_s BETWEEN ? AND ? ORDER BY epoch_ms', [trial, start, end]).fetchall()
                series = read('series', params)
                if series['truncated'] or series['time_reference'] != 'first_calibrated_record' or series['time_unit'] != 's' or len(series['rows']) != len(expected):
                    raise ValueError('Unexpected series metadata or length')
                for channel, index in [('o2', 2), ('co2', 3)]:
                    if [u['unit'] for u in series['units'] if u['channel'] == channel] != ['%']:
                        raise ValueError('Source/API unit disagreement')
                    for actual, original in zip(series['rows'], expected):
                        if int(actual['epoch_ms']) != int(original[0]) or not close(actual['time_s'], original[1]) or not close(actual[channel], original[index]):
                            raise ValueError(f'Series/reference disagreement: {trial} {channel}')
                    export = read('export', {**params, 'mode': 'series', 'format': 'json', 'channel': channel})
                    if export['channel'] != channel or len(export['rows']) != len(expected) or export['units'] != [{'channel': channel, 'unit': '%'}]:
                        raise ValueError('Export channel, unit or length disagreement')
                    text = read('export', {**params, 'mode': 'series', 'format': 'csv', 'channel': channel}, raw=True)
                    rows = list(csv.DictReader(io.StringIO(text, newline='')))
                    if len(rows) != len(expected):
                        raise ValueError('CSV export length disagreement')
                    for json_row, csv_row, original in zip(export['rows'], rows, expected):
                        value = None if csv_row['value'] == '' else float(csv_row['value'])
                        if (not close(json_row[channel], original[index]) or not close(value, original[index]) or
                                int(csv_row['epoch_ms']) != int(original[0]) or csv_row['channel'] != channel or csv_row['unit'] != '%'):
                            raise ValueError('CSV/JSON/reference disagreement')
                    checked.append({'trial': trial, 'channel': channel, 'from_s': start, 'to_s': end, 'rows': len(expected)})
            print('API and both export formats reconciled', trial, flush=True)
    report = {'status': 'passed', 'base_url': args.base_url, 'windows': checked,
              'scope': 'first 60 seconds and final 10 seconds of all 13 series trials; both gases; CSV and JSON',
              'reference_measurement_sha256': snapshot['measurementSha256']}
    (folder / 'api-comparison.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
