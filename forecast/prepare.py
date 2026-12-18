"""Freeze the audited snapshot, partitions and temporal coverage; never train."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path

from forecast.protocol import (CAMPAIGNS, CHANNELS, FREQUENCIES, HISTORIES, HORIZONS,
    MAX_SOURCE_GAP_S, VERSION, digest, eligible_origins, load_snapshot, partition, resample)

ROOT = Path(__file__).resolve().parents[1]


def prepare(measurements, published):
    trials, meta, catalog = load_snapshot(measurements, published)
    if len(trials) != 13 or sum(len(t.times) for t in trials.values()) != 225300:
        raise ValueError("Unexpected release: review forecast protocol before proceeding")
    split = partition(trials)
    report = {"protocol_version": VERSION, "snapshot_sha256": meta["measurementSha256"],
        "snapshot_audited_at": meta["checkedAt"], "gas_rows": 225300,
        "channel_order": list(CHANNELS), "units": {c: "%" for c in CHANNELS},
        "maximum_source_gap_s": MAX_SOURCE_GAP_S, "split": split,
        "status": "data_contracts_passed_models_not_trained", "trials": []}
    grids = {}
    for key, trial in sorted(trials.items()):
        grids[key] = {hz: resample(trial, hz) for hz in FREQUENCIES}
        row = {"experiment_id": key, "campaign": CAMPAIGNS[trial.investigation_id],
            "role": "final" if key in split["final"] else "development",
            "source_url": catalog[key]["source_url"], "source_doi": catalog[key]["source_doi"],
            "repository_version": catalog[key]["repository_version"],
            "source_file_ids": list(trial.source_file_ids), "rows": len(trial.times),
            "end_s": trial.times[-1], "source_gaps": sum(b-a > MAX_SOURCE_GAP_S + 1e-9
                for a, b in zip(trial.times, trial.times[1:])), "coverage": []}
        for hz, grid in grids[key].items():
            for hist in HISTORIES:
                for horizon in HORIZONS:
                    origins, excluded = eligible_origins(grid, hist, horizon)
                    row["coverage"].append({"hz": hz, "history_s": hist,
                        "horizon_s": horizon, "eligible_origins": len(origins),
                        "first_origin_s": origins[0] if origins else None,
                        "last_origin_s": origins[-1] if origins else None,
                        "excluded": excluded})
        # Selection compares every structural candidate on these exact same cases.
        common = None
        for hz, grid in grids[key].items():
            for hist in HISTORIES:
                origins, _ = eligible_origins(grid, hist, 30)
                common = set(origins) if common is None else common & set(origins)
        row["common_selection_origins_s"] = sorted(common)
        if not common:
            raise ValueError("Trial has no common complete 30-second evaluation origins")
        report["trials"].append(row)
    report["campaign_counts"] = dict(Counter(r["campaign"] for r in report["trials"]))
    report["manifest_sha256"] = digest(report)
    return report, grids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, default=ROOT / "quality-results/measurements.ndjson")
    parser.add_argument("--audit", type=Path, default=ROOT / "quality-results/published.json")
    parser.add_argument("--output", type=Path, default=ROOT / "forecast/reports/data-readiness.json")
    parser.add_argument("--bundle", type=Path, default=ROOT / "forecast-results/colab-data.json.gz")
    parser.add_argument("--check", action="store_true", help="Compare against frozen manifest without overwriting")
    args = parser.parse_args()
    report, grids = prepare(args.snapshot, args.audit)
    rendered = json.dumps(report, indent=2, allow_nan=False) + "\n"
    if args.check:
        if args.output.read_text(encoding="utf-8") != rendered:
            raise SystemExit("Forecast manifest changed: explicit protocol review required")
    else:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
        payload = {"manifest": report, "grids": {key: {str(hz): grid.values
                    for hz, grid in by_hz.items()} for key, by_hz in grids.items()}}
        args.bundle.parent.mkdir(parents=True, exist_ok=True)
        args.bundle.write_bytes(gzip.compress(json.dumps(payload, allow_nan=False,
            separators=(",", ":")).encode(), mtime=0))
    print(json.dumps({"status": report["status"], "gas_rows": report["gas_rows"],
        "development": report["split"]["development"], "final": report["split"]["final"],
        "manifest_sha256": report["manifest_sha256"]}, indent=2))


if __name__ == "__main__":
    main()
