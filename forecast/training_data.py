"""Auditable training-only moments and common-origin evaluation, without ML imports."""
from __future__ import annotations

import math
import statistics
from forecast.protocol import (CHANNELS, HORIZONS, Grid, digest, errors, history,
                               selection_predictions_1hz, targets)


def summarize_training_trials(trials, allowed_ids):
    """Keep sufficient statistics of raw calibrated training values, never final trials."""
    result = {}
    for key in sorted(allowed_ids):
        trial = trials[key]
        complete = [row for row in trial.values if all(x is not None for x in row)]
        if not complete:
            raise ValueError("No complete raw training observations")
        columns = list(zip(*complete))
        means = [statistics.fmean(col) for col in columns]
        result[key] = {"count": len(complete), "mean": means,
                       "m2": [math.fsum((x-mean)**2 for x in col)
                              for col, mean in zip(columns, means)]}
    return result


def scaler_from_moments(moments, training_ids, allowed_training_ids):
    ids = list(training_ids)
    if (not ids or len(ids) != len(set(ids)) or
            not set(ids) <= set(allowed_training_ids) or not set(ids) <= set(moments)):
        raise ValueError("Forbidden or duplicated scaler trial")
    for key in ids:
        row = moments[key]
        if (type(row["count"]) is not int or row["count"] < 1 or
                len(row["mean"]) != 2 or len(row["m2"]) != 2 or
                any(not math.isfinite(x) for x in row["mean"] + row["m2"]) or
                any(x < 0 for x in row["m2"])):
            raise ValueError("Invalid training sufficient statistics")
    count = sum(moments[key]["count"] for key in ids)
    mean = [math.fsum(moments[key]["count"] * moments[key]["mean"][c]
                     for key in ids) / count for c in range(2)]
    std = [math.sqrt(math.fsum(moments[key]["m2"][c] + moments[key]["count"] *
                    (moments[key]["mean"][c]-mean[c])**2 for key in ids) / count)
           for c in range(2)]
    return {"training_ids": sorted(ids), "channels": list(CHANNELS), "mean": mean,
            "scale": [x if x > 1e-8 else 1.0 for x in std],
            "constant_channel": [x <= 1e-8 for x in std]}


def verify_development_payload(payload):
    manifest = payload["manifest"]
    unsigned = {k: v for k, v in manifest.items() if k != "manifest_sha256"}
    if digest(unsigned) != manifest["manifest_sha256"]:
        raise ValueError("Changed scientific manifest")
    development = manifest["split"]["development"]
    final = manifest["split"]["final"]
    if (len(development) != 10 or len(final) != 3 or set(development) & set(final) or
            len(set(development)) != 10 or len(set(final)) != 3):
        raise ValueError("Changed development/final partition")
    if set(payload["grids"]) != set(development) or set(payload["raw_moments"]) != set(development):
        raise ValueError("Development package contains missing or forbidden trial data")
    folds = manifest["split"]["folds"]
    if len(folds) != 3:
        raise ValueError("Expected three grouped development folds")
    seen_validation = []
    for fold in folds:
        if (set(fold["train"]) & set(fold["validation"]) or
                not fold["train"] or not fold["validation"] or
                len(fold["train"]) != len(set(fold["train"])) or
                len(fold["validation"]) != len(set(fold["validation"])) or
                set(fold["train"]) | set(fold["validation"]) != set(development)):
            raise ValueError("Leaking development fold")
        seen_validation.extend(fold["validation"])
    if sorted(seen_validation) != sorted(development):
        raise ValueError("Each development trial must be validation exactly once")
    expected = payload["payload_sha256"]
    if digest({k: v for k, v in payload.items() if k != "payload_sha256"}) != expected:
        raise ValueError("Changed development payload")
    return manifest


def examples(payload, trial_ids, history_s, hz, allowed_ids, stride_s=1):
    ids = list(trial_ids)
    if (not ids or len(ids) != len(set(ids)) or not set(ids) <= set(allowed_ids) or
            type(stride_s) is not int or stride_s < 1):
        raise ValueError("Forbidden examples or invalid stride")
    definitions = {r["experiment_id"]: r for r in payload["manifest"]["trials"]}
    result = []
    for key in ids:
        grid = Grid(key, hz, tuple(None if row is None else tuple(row)
                                  for row in payload["grids"][key][str(hz)]))
        for origin in definitions[key]["common_selection_origins_s"]:
            if origin % stride_s:
                continue
            result.append({"trial": key, "origin": origin,
                           "history": history(grid, origin, history_s),
                           "target": targets(grid, origin, 30)})
    if not result or set(row["trial"] for row in result) != set(ids):
        raise ValueError("Missing common-origin examples for a trial")
    return result


def normalize(rows, scaler):
    return [[(row[c] - scaler["mean"][c])/scaler["scale"][c] for c in range(2)]
            for row in rows]


def denormalize(rows, scaler):
    return [[row[c]*scaler["scale"][c] + scaler["mean"][c] for c in range(2)]
            for row in rows]


def metric_summary(payload, cases, predictions, hz, scaler):
    """Macro-average origins, then trials/gases/horizons against the SAME 1 Hz reference."""
    if len(cases) != len(predictions) or not cases:
        raise ValueError("Missing prediction cases")
    groups = {}
    seen = set()
    for case, predicted in zip(cases, predictions):
        identity = (case["trial"], case["origin"])
        if identity in seen:
            raise ValueError("Duplicated evaluation origin")
        seen.add(identity)
        if len(predicted) != 30*hz:
            raise ValueError("Expected complete direct thirty-second output")
        reference_grid = Grid(case["trial"], 1, tuple(None if row is None else tuple(row)
                             for row in payload["grids"][case["trial"]]["1"]))
        reference = targets(reference_grid, case["origin"], 30)
        predicted_1hz = selection_predictions_1hz(predicted, hz)
        for horizon in HORIZONS:
            metrics = errors(reference[:horizon], predicted_1hz[:horizon])
            native = errors(case["target"][:horizon*hz], predicted[:horizon*hz])
            for c, gas in enumerate(CHANNELS):
                key = (case["trial"], gas, horizon)
                row = groups.setdefault(key, {"count": 0, "mae_pp": [], "rmse_pp": [],
                    "endpoint_absolute_error_pp": [], "native_mae_pp": []})
                row["count"] += 1
                for name in ("mae_pp", "rmse_pp", "endpoint_absolute_error_pp"):
                    row[name].append(metrics[gas][name])
                row["native_mae_pp"].append(native[gas]["mae_pp"])
    rows = []
    for (trial, gas, horizon), group in sorted(groups.items()):
        row = {"trial": trial, "gas": gas, "horizon_s": horizon, "origins": group["count"]}
        for name in ("mae_pp", "rmse_pp", "endpoint_absolute_error_pp", "native_mae_pp"):
            row[name] = statistics.fmean(group[name])
        row["normalized_mae"] = row["mae_pp"] / scaler["scale"][CHANNELS.index(gas)]
        rows.append(row)
    return {"score": statistics.fmean(row["normalized_mae"] for row in rows),
            "aggregation": "Mean per-origin metrics within trial, equal trials/gases/horizons",
            "reference_hz": 1, "native_hz": hz, "rows": rows}
