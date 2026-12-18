"""Causal temporal preparation and held-out-trial evaluation contracts.

No neural-network framework is required to audit or test these contracts.
Concentrations are percentages, errors are percentage points, channel order O2/CO2.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import statistics
from collections import defaultdict

VERSION = "forecast-protocol-v1"
CHANNELS = ("o2", "co2")
CAMPAIGNS = {"PSI-98": "SAFFIRE-I", "PSI-99": "SAFFIRE-II", "PSI-100": "SAFFIRE-III"}
HISTORIES = (30, 60)
FREQUENCIES = (1, 5)
HORIZONS = (5, 10, 30)
SPLIT_SEED = "CombusLab/ForecastLab/heldout/v1"
# Nominal spacing is ~33 ms; allow 17 ms clock jitter, not a missing ~66 ms step.
MAX_SOURCE_GAP_S = 0.050
EPS = 1e-9


@dataclass(frozen=True)
class Trial:
    experiment_id: str
    investigation_id: str
    times: tuple[float, ...]
    values: tuple[tuple[float | None, float | None], ...]
    source_file_ids: tuple[str, ...] = ()

    def __post_init__(self):
        if not self.times or len(self.times) != len(self.values):
            raise ValueError("Empty or misaligned trial")
        if self.investigation_id not in CAMPAIGNS:
            raise ValueError("Unsupported investigation")
        if any(not math.isfinite(t) or t < 0 for t in self.times):
            raise ValueError("Invalid trial clock")
        if any(b <= a for a, b in zip(self.times, self.times[1:])):
            raise ValueError("Duplicate or nonmonotonic trial clock")
        if any(len(row) != 2 for row in self.values):
            raise ValueError("Expected O2/CO2 channel pair")
        if any(x is not None and not math.isfinite(x) for row in self.values for x in row):
            raise ValueError("Nonfinite concentration")


@dataclass(frozen=True)
class Grid:
    experiment_id: str
    hz: int
    # Entry zero is the mean of observations in (0, 1/hz], timestamp 1/hz.
    values: tuple[tuple[float, float] | None, ...]


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode()).hexdigest()


def load_snapshot(measurements: Path, published: Path):
    """Read only the previously audited snapshot, checking provenance and units."""
    meta = json.loads(published.read_text(encoding="utf-8"))
    raw = measurements.read_bytes()
    if hashlib.sha256(raw).hexdigest() != meta["measurementSha256"]:
        raise ValueError("Snapshot SHA-256 mismatch")
    if not meta["checks"] or not all(c["passed"] for c in meta["checks"]):
        raise ValueError("Snapshot did not pass its source audit")
    catalog = {r["experiment_id"]: r for r in meta["tables"]["experiment_catalog"]}
    units = {(r["investigation_id"], r["test"], r["channel"]): r["unit"]
             for r in meta["tables"]["saffire_channel_units"]}
    grouped = defaultdict(list)
    row_count = 0
    for row in map(json.loads, raw.splitlines()):
        row_count += 1
        # Additional Cygnus rows do not become gas observations.
        if row["saffire_file_id"] is not None:
            grouped[row["experiment_id"]].append(row)
    if row_count != meta["measurementRecords"]:
        raise ValueError("Snapshot row count mismatch")
    trials = {}
    for key, rows in sorted(grouped.items()):
        item = catalog[key]
        investigation = item["investigation_id"]
        if any(units.get((investigation, item["source_test_id"], c)) != "%" for c in CHANNELS):
            raise ValueError("Unsupported or absent gas unit")
        for row in rows:
            if not row["saffire_source_row"]:
                raise ValueError("Missing calibrated source row")
            if abs((int(row["epoch_ms"]) - int(rows[0]["epoch_ms"])) / 1000
                   - float(row["time_s"])) > 0.001 + EPS:
                raise ValueError("Epoch and relative clock disagree")
        trials[key] = Trial(key, investigation,
                            tuple(float(r["time_s"]) for r in rows),
                            tuple(tuple(None if r[c] is None else float(r[c]) for c in CHANNELS)
                                  for r in rows),
                            tuple(sorted({r["saffire_file_id"] for r in rows})))
    return trials, meta, catalog


def partition(trials: dict[str, Trial]):
    """Select one final trial per campaign by metadata hash, never by its values."""
    final = []
    for investigation in CAMPAIGNS:
        ids = sorted(k for k, v in trials.items() if v.investigation_id == investigation)
        if len(ids) < 2:
            raise ValueError("Each campaign needs development and final trials")
        final.append(min(ids, key=lambda key: hashlib.sha256(
            f"{SPLIT_SEED}|{key}".encode()).hexdigest()))
    development = sorted(set(trials) - set(final))
    # Every development trial is validation once. No shared trial across folds.
    order = sorted(development, key=lambda key: digest([SPLIT_SEED, "fold", key]))
    folds = [{"train": sorted(set(order) - set(order[i::3])),
              "validation": sorted(order[i::3])} for i in range(3)]
    result = {"seed": SPLIT_SEED, "rule": "minimum SHA256(seed|experiment_id) per campaign",
              "development": development, "final": sorted(final), "folds": folds}
    validate_partition(result, trials)
    return result


def validate_partition(split, trials):
    dev, final = set(split["development"]), set(split["final"])
    if dev & final or dev | final != set(trials) or len(dev) != 10 or len(final) != 3:
        raise ValueError("Expected disjoint 10/3 trial partition")
    if len(dev) != len(split["development"]) or len(final) != len(split["final"]):
        raise ValueError("Duplicate partition IDs")
    if {trials[k].investigation_id for k in final} != set(CAMPAIGNS):
        raise ValueError("Final trials must cover each campaign once")
    seen = []
    for fold in split["folds"]:
        train, val = set(fold["train"]), set(fold["validation"])
        if not train or not val or train & val or train | val != dev:
            raise ValueError("Invalid grouped development fold")
        if len(train) != len(fold["train"]) or len(val) != len(fold["validation"]):
            raise ValueError("Duplicate fold IDs")
        seen.extend(val)
    if sorted(seen) != sorted(dev):
        raise ValueError("Each development trial must be validation exactly once")


def resample(trial: Trial, hz: int) -> Grid:
    """Right-closed trailing means. Missing bins/gaps remain unavailable.

    Does not interpolate, clamp signed baselines, join trials or read beyond an
    output timestamp. A missing channel invalidates the joint O2/CO2 input bin.
    """
    if isinstance(hz, bool) or hz not in FREQUENCIES:
        raise ValueError("Unsupported frequency")
    values, cursor = [], 0
    for tick in range(1, math.floor(trial.times[-1] * hz + EPS) + 1):
        start, end = (tick - 1) / hz, tick / hz
        while cursor < len(trial.times) and trial.times[cursor] <= start + EPS:
            cursor += 1
        first = cursor
        while cursor < len(trial.times) and trial.times[cursor] <= end + EPS:
            cursor += 1
        last = cursor
        invalid = first == last
        if not invalid:
            invalid = (trial.times[first] - start > MAX_SOURCE_GAP_S + EPS
                       or end - trial.times[last - 1] > MAX_SOURCE_GAP_S + EPS)
            # Include the predecessor, so a gap crossing a bin edge is detected.
            for i in range(first, last):
                if (i and trial.times[i] - trial.times[i - 1] > MAX_SOURCE_GAP_S + EPS
                        or any(x is None for x in trial.values[i])):
                    invalid = True
                    break
        values.append(None if invalid else tuple(
            math.fsum(trial.values[i][c] for i in range(first, last)) / (last - first)
            for c in range(2)))
    return Grid(trial.experiment_id, hz, tuple(values))


def history(grid: Grid, origin_s: int, history_s: int):
    if history_s not in HISTORIES or isinstance(origin_s, bool) or not isinstance(origin_s, int):
        raise ValueError("Unsupported history or origin")
    end, length = origin_s * grid.hz, history_s * grid.hz
    if end > len(grid.values) or end < length:
        raise ValueError("Insufficient observed history")
    data = grid.values[end - length:end]
    if any(row is None for row in data):
        raise ValueError("Missing observed history")
    return data


def targets(grid: Grid, origin_s: int, horizon_s: int):
    if horizon_s not in HORIZONS or isinstance(origin_s, bool) or not isinstance(origin_s, int) or origin_s < 0:
        raise ValueError("Unsupported horizon or origin")
    start, count = origin_s * grid.hz, horizon_s * grid.hz
    if start + count > len(grid.values):
        raise ValueError("Insufficient future reference")
    data = grid.values[start:start + count]
    if any(row is None for row in data):
        raise ValueError("Missing future reference")
    return data


def eligible_origins(grid: Grid, history_s: int, horizon_s: int):
    origins = []
    reasons = defaultdict(int)
    for origin in range(math.floor(len(grid.values) / grid.hz) + 1):
        try:
            history(grid, origin, history_s)
            targets(grid, origin, horizon_s)
        except ValueError as exc:
            reasons[str(exc)] += 1
        else:
            origins.append(origin)
    return origins, dict(reasons)


def fit_scaler(trials, training_ids, allowed_training_ids):
    ids = list(training_ids)
    if not ids or len(set(ids)) != len(ids) or not set(ids) <= set(allowed_training_ids):
        raise ValueError("Scaler attempted to access forbidden trials")
    columns = [[x[c] for key in ids for x in trials[key].values if all(v is not None for v in x)]
               for c in range(2)]
    if any(not col for col in columns):
        raise ValueError("No complete training values")
    means = [statistics.fmean(col) for col in columns]
    raw_std = [statistics.pstdev(col, mu=mean) for col, mean in zip(columns, means)]
    # A constant channel remains finite and receives an explicit one-pp scale.
    scales = [std if std > 1e-8 else 1.0 for std in raw_std]
    return {"training_ids": sorted(ids), "channels": list(CHANNELS), "mean": means,
            "scale": scales, "constant_channel": [std <= 1e-8 for std in raw_std]}


def errors(actual, predicted):
    if not actual or len(actual) != len(predicted):
        raise ValueError("Empty or misaligned metric inputs")
    if any(len(row) != 2 for row in (*actual, *predicted)):
        raise ValueError("Wrong metric channel shape")
    if any(not math.isfinite(x) for row in (*actual, *predicted) for x in row):
        raise ValueError("Nonfinite metric input")
    result = {}
    for c, name in enumerate(CHANNELS):
        diffs = [abs(a[c] - p[c]) for a, p in zip(actual, predicted)]
        result[name] = {"mae_pp": statistics.fmean(diffs),
                        "rmse_pp": math.sqrt(statistics.fmean(x*x for x in diffs)),
                        "endpoint_absolute_error_pp": diffs[-1]}
    return result


def selection_predictions_1hz(predicted, hz):
    """Compare both cadences against the SAME 1 Hz observation targets.

    Five predicted 0.2-second interval means form one 1-second interval mean.
    Do not compare the 1 Hz errors with errors against a different 5 Hz target.
    Native-cadence errors remain available as separate diagnostic results.
    """
    if isinstance(hz, bool) or hz not in FREQUENCIES or not predicted or len(predicted) % hz:
        raise ValueError("Invalid prediction cadence or incomplete second")
    if any(len(row) != 2 or any(not math.isfinite(x) for x in row) for row in predicted):
        raise ValueError("Invalid prediction shape or value")
    return tuple(tuple(math.fsum(row[c] for row in predicted[i:i+hz]) / hz
                       for c in range(2)) for i in range(0, len(predicted), hz))


def selection_score(records):
    """Equal gases, horizons and trials; average origins within each trial first.

    Each record carries MAE / training-fold standard deviation for its own gas.
    Reporting code must keep the separate original-unit errors too.
    """
    groups = defaultdict(list)
    seen = set()
    for r in records:
        key = (r["trial"], r["gas"], r["horizon"], r["origin"])
        value = r["normalized_mae"]
        if key in seen or r["gas"] not in CHANNELS or r["horizon"] not in HORIZONS:
            raise ValueError("Duplicate or unsupported score case")
        if not math.isfinite(value) or value < 0:
            raise ValueError("Invalid normalized MAE")
        seen.add(key)
        groups[key[:3]].append(value)
    if not groups:
        raise ValueError("Empty evaluation")
    trials = {key[0] for key in groups}
    if set(groups) != {(t, g, h) for t in trials for g in CHANNELS for h in HORIZONS}:
        raise ValueError("Incomplete gas/horizon score coverage")
    return statistics.fmean(statistics.fmean(v) for v in groups.values())


def choose_candidate(candidates):
    required = ("score", "stability", "latency_p95_s", "memory_mb", "coverage")
    if not candidates or len({c["id"] for c in candidates}) != len(candidates):
        raise ValueError("Empty or duplicate candidates")
    for c in candidates:
        if any(not math.isfinite(c[k]) or c[k] < 0 for k in required):
            raise ValueError("Invalid candidate measurement")
    viable = [c for c in candidates if c["viable"]]
    if not viable:
        raise ValueError("No deployable candidate")
    best = min(c["score"] for c in viable)
    comparable = [c for c in viable if c["score"] <= best * 1.02]
    return min(comparable, key=lambda c: (c["stability"], c["latency_p95_s"],
               c["memory_mb"], -c["coverage"], c["id"]))
