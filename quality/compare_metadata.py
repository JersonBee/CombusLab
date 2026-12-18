"""Reconcile the current catalog and usable BASS conditions with original CSVs."""
import json
import math
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]


def equal(a, b):
    a = None if pd.isna(a) else a
    b = None if pd.isna(b) else b
    if a is None or b is None:
        return a is b
    if isinstance(a, (int, float)) and not isinstance(a, bool):
        return math.isclose(float(a), float(b), rel_tol=1e-12, abs_tol=1e-12)
    return a == b


def main():
    folder = ROOT / 'quality-results'
    snapshot = json.loads((folder / 'published.json').read_text(encoding='utf-8'))
    catalog = pd.read_parquet(ROOT / 'data/processed/experiments.parquet')
    actual = {row['experiment_id']: row for row in snapshot['tables']['experiment_catalog']}
    if set(actual) != set(catalog.experiment_id):
        raise ValueError('Catalog identifiers differ from the five original NASA tables')
    columns = sorted(set(catalog.columns) & set(next(iter(actual.values()))))
    for expected in catalog.to_dict(orient='records'):
        for column in columns:
            if not equal(expected[column], actual[expected['experiment_id']][column]):
                raise ValueError(f"Catalog mismatch: {expected['experiment_id']} {column}")
    observations = pd.read_parquet(ROOT / 'data/processed/observations.parquet')
    conditions = observations[observations.usable_for_analysis & observations.experiment_id.str.startswith('PSI-25:')]
    expected = conditions.merge(catalog[['experiment_id', 'source_test_id', 'investigation_id']], on='experiment_id')
    key = lambda row: (row['experiment_id'], row['field'], row['source_column'])
    actual_conditions = {key(row): row for row in snapshot['tables']['experiment_conditions']}
    if len(actual_conditions) != 735 or len(expected) != 735 or set(actual_conditions) != {key(row) for row in expected.to_dict(orient='records')}:
        raise ValueError('BASS condition membership differs from usable source observations')
    for row in expected.to_dict(orient='records'):
        for column, value in actual_conditions[key(row)].items():
            if column not in row or not equal(row[column], value):
                raise ValueError(f"Condition mismatch: {key(row)} {column}")
    report = {'status': 'passed', 'catalog_rows': len(actual), 'catalog_fields_compared': columns,
              'condition_rows': len(actual_conditions), 'condition_fields_compared': sorted(next(iter(actual_conditions.values()))),
              'source': 'five versioned NASA experimental CSVs; source cells and quality exclusions checked by test_pipeline',
              'limitations': ['Source ambiguities and unverified physical interpretations remain explicit; no values were imputed.']}
    (folder / 'metadata-comparison.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(f"Reconciled {len(actual)} trials across {len(columns)} metadata fields and all 735 published conditions")


if __name__ == '__main__':
    main()
