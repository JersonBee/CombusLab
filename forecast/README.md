# Forecast Lab · Scientific protocol

Forecast Lab is available in the [public dashboard](https://combuslab.vercel.app/forecast-lab). This protocol records the data, temporal preparation and model-selection rules frozen before final evaluation. Training, numerical compatibility, interface behavior and production acceptance are checked separately; passing a software test does not establish physical sensor accuracy or generalization.

## Evidence and frozen partition

The input is the audited synchronized snapshot, not catalog summaries or ACME daily counts. It contains **225,300 calibrated gas rows across 13 SAFFIRE trials**. Both channels use `%`; absolute forecast errors use **percentage points**. The immutable channel order is **O₂, CO₂**. Source rows, file IDs, NASA PSI landing links, DOI and repository versions remain traceable in the readiness report.

[`reports/data-readiness.json`](reports/data-readiness.json) pins the source SHA-256 and a self-verifying manifest digest. The three final trials are selected by the minimum SHA-256 of a fixed seed and trial ID within each campaign, without consulting concentrations or prediction errors:

| Campaign | Development trials | Final trial |
| --- | ---: | --- |
| SAFFIRE-I | 1 | `PSI-98:S1:r2` |
| SAFFIRE-II | 8 | `PSI-99:2-9:r10` |
| SAFFIRE-III | 1 | `PSI-100:S1:r2` |

Three deterministic grouped folds partition the ten development trials. Every development trial is validation once; complete trial IDs never overlap training and validation. The manifest records each fold. Some folds cannot contain every campaign on both sides because the smaller campaigns each have only one development trial. Report that limitation rather than claiming balanced campaign generalization.

Final-trial histories may be observed during inference. Their future observations are evaluation targets only. No final-trial values may fit preprocessing, choose hyperparameters, select an architecture or set stopping rules. Examining temporal coverage is a data audit, not a license to select models using final errors.

## Temporal contract

- Compare GRU and LSTM, histories of 30/60 seconds, and frequencies of 1/5 Hz: eight structural configurations before bounded hyperparameter and seed repetitions.
- Use arithmetic means of existing observations in right-closed trailing bins `(t − 1/hz, t]`. The timestamp is the **end** of that aggregation interval. The graph and metrics must identify aggregated observations; they are not instantaneous raw sensor measurements.
- Do not interpolate missing values or invent a regular source clock. Ignore additional telemetry-only rows when forming calibrated gas input.
- The source clock is approximately 33 ms. A fixed **50 ms maximum gap** permits up to 17 ms of timing variation while rejecting a dropped nominal sample of approximately 66 ms. This is an operational completeness rule, not a sensor bandwidth or accuracy claim. Record exclusions and review the rule for a new dataset version.
- Reject bins with a missing gas channel, empty support, excessive edge age or a source gap. Keep signed instrument baselines and zero values. Unsupported units, invalid clocks and nonfinite numeric values are hard failures.
- Origins are whole elapsed seconds. A history ending at origin `t` contains only bins ending at or before `t`; targets start after `t`. No windows cross trials. Reinitialize recurrent state for every independent input window.
- Generate all 30 future seconds directly. The 5/10-second predictions are prefixes of that same output. Shorter-horizon evaluation only requires real reference coverage for its own duration; training the complete output requires all 30 seconds.
- Compare candidates on the intersection of eligible origins across histories and frequencies. Retain additional coverage separately. At 1 Hz, 6,265 common origins exist across all trials; 4,165 belong to development. These are correlated windows, not independent experiments.
- For cadence selection, compare both candidates against the **same 1 Hz reference**: average each consecutive group of five predicted 0.2-second interval means into a predicted 1-second mean. Evaluate that result against the original 1 Hz trailing-mean reference. Do not score one candidate against smooth 1 Hz targets and the other against different 5 Hz targets. Native-cadence errors and changes within a second remain separate diagnostics; this comparison does not establish the recovery of physical subsecond dynamics.

## Evaluation and selection

Fit scaling only on the training IDs of each fold. Use each channel's training mean and population standard deviation. A standard deviation at or below `1e-8` percentage points uses an explicit scale of one percentage point and a constant-channel flag, avoiding division by zero. Refit only on the ten development trials after the configuration is frozen.

MAE is primary; RMSE and endpoint absolute error supplement it. Show unscaled errors by gas, trial and horizon. For configuration selection, normalize MAE by the corresponding training-fold gas scale, average origins within a trial first, then give equal weight to trials, gases and horizons. This is a project priority, not a physical equivalence or a calibrated uncertainty estimate. Compare RNN, Ridge and persistence using the same inputs and targets.

Among deployable candidates within **2% of the lowest normalized development MAE**, select by:

1. Lower standard deviation of the aggregate development score across the same declared training seeds.
2. Lower warm-inference p95 latency under the same declared load.
3. Lower measured peak memory.
4. More eligible origins, followed by deterministic candidate ID if still tied.

Use the precision recorded by the measurement protocol, without treating a statistically unresolved difference as a proven advantage. If the best error is zero, only zero belongs to the relative margin. Do not change this rule after evaluating the final trials. Showing an RNN that loses to a baseline is acceptable; leakage, invalid data or inconsistent computation is not.

## API and interface contract for the next stages

The browser will submit only an allowed final trial ID, whole-second origin, horizon `5|10|30` and an allowed model version. The frozen artifact determines history, cadence, channel order and transformations. Reject unknown parameters, arbitrary tensors, model paths and model URLs. Server code resolves canonical data and returns:

| Field | Meaning |
| --- | --- |
| Request identity | Trial, origin, applied horizon and immutable model version |
| Provenance | Source snapshot, manifest, model and preprocessing hashes; NASA sources |
| Observed history | Timestamped aggregated O₂/CO₂ values and units |
| Predictions | Separate RNN, Ridge and persistence arrays, aligned to future bin-end timestamps |
| Reference and errors | Observed future values, MAE/RMSE/endpoint errors for the requested horizon |
| Eligibility | Coverage, exclusions and warnings; no invented values on failure |

Absent history prevents inference. Missing reference prevents evaluation of that horizon. Validate input before execution; distinguish invalid request, unknown artifact/trial, incomplete history/reference, quota, timeout and service failure. A missing model must not trigger an LLM numerical fallback. The assistant must resolve server evidence for the applied request and never trust client-supplied numbers.

Forecast generation applies draft parameters. Delayed responses must not replace a newer request or a reset result. Graph reset and conversation deletion remain independent. Compare the same prefix across horizon selectors. Show NASA observations and model estimates distinctly, including unfavorable errors.

The inference endpoint must meet **p95 ≤5 s warm / ≤10 s cold**, including retrieval and computation, excluding the later assistant explanation. Validate bundle isolation, size, memory and concurrency in Vercel before claiming compatibility. The assistant's existing evidence-retrieval timeout requires its own integration check.

## Reproduce stage 0

From the repository root, using the existing isolated Python environment:

```sh
python -m unittest discover -s tests -p test_forecast_protocol.py -v
python -m forecast.prepare
python -m forecast.prepare --check
python -m forecast.package_colab
python -m quality.check_fast
```

`prepare` requires the previously audited, ignored `quality-results/measurements.ndjson` and `published.json`. Rebuild them with the existing read-only quality snapshot workflow if necessary. `--check` fails instead of overwriting a frozen report when evidence changes. CI runs the standalone regression suite without needing production credentials or the large snapshot.

`package_colab` creates an explicit allowlist archive in ignored `forecast-results/`, containing only protocol code, tests, the manifest and derived scientific inputs. It never includes `.env`, credentials or unrelated workspace files. The generated [`01_data_contracts.ipynb`](notebooks/01_data_contracts.ipynb) verifies the uploaded archive SHA-256 and every packaged input before running tests and checking all common windows.

Connection to Colab was verified through its notebook UI on 2026-12-18 with Python 3.13.18 on Linux. This does **not** establish a CLI/MCP authentication session. Colab can disconnect; use the saved notebook and reproducible archive to resume. Do not use anti-idle scripts. Later training must save checkpoints and retrieve outputs instead of relying on runtime memory.

## Stage 1 · Portable recurrent inference

The selected execution format is a strict JSON weight contract, `combuslab-recurrent-v1`, implemented by [`runtime.mjs`](../Changeme_Nasa/server/modules/forecast/runtime.mjs). It supports one GRU or LSTM layer, a direct 30-second linear head and a residual from the last observed gas pair. It introduces **no native ML dependency** into the common API router. Unsupported architectures, corrupt tensors and incomplete/nonfinite histories fail explicitly. Every prediction starts with fresh hidden and cell state.

The [compatibility report](reports/runtime-compatibility.json) records an independently executed PyTorch/Node comparison in Colab: ten synthetic configurations, forty cases and 6,240 output elements, with maximum absolute difference below `1.7e-7`. The declared tolerance is `1e-5 + 1e-5 × |reference|`. Node 26.15.1 in Vercel additionally passed fixed PyTorch golden vectors. Eleven new regression tests passed alongside the existing suite: **178 tests total**.

The preview-only [`runtime_probe.mjs`](runtime_probe.mjs) is deliberately outside `api/` and the production router. An explicit five-file source allowlist was deployed to the existing Vercel project as previews. Its deployed regular files measured at most 10,795 bytes, excluding the managed runtime. Five fresh-deployment first invocations, twenty sequential warm requests and three concurrently requested probes all succeeded. Connector-inclusive p95 was **4,369 ms cold / 3,299 ms warm**; sampled process RSS stayed below 76 MB. [Budgets and measurement definitions](runtime-budget.json) are fixed separately. Exploratory parallel connector calls included queueing; the slower measurement is preserved in the report and is not presented as isolated HTTP latency.

These are compatibility screening results with synthetic inputs. They **do not certify the complete scientific endpoint's latency**, peak container memory, or predictive accuracy. Re-run the same budgets with the frozen trained artifact, canonical NASA retrieval and the complete application in stages 3 and 6. The existing public catalog, series and copilot passed the bounded service acceptance check after the stage 0 deployment: eighteen scientific reads and eight assistant cases, including applied-ranking changes.

To reproduce the cross-language comparison in Colab, run `python forecast/export_probe.py --output recurrent-probe.json`, then `node forecast/check_runtime.mjs recurrent-probe.json` in a checkout with the same source layout. The Node checker writes `forecast/reports/runtime-parity.json`. [`golden_reference.py`](golden_reference.py) regenerates the independent small reference vectors used by Vitest. Colab downloads were unavailable through the browser download event in this session, so the repository's Node checker was uploaded and executed directly in Colab; the report identifies this observation method rather than claiming a downloaded raw artifact.

## Scientific scope limits

This is a retrospective held-out-trial demonstration. It does not predict real spacecraft emergencies, flame spread, extinction or causal effects. Thirteen trials and three final cases do not establish transfer to new campaigns, apparatus or materials. Sensor delay, calibration accuracy and video-to-instrument physical synchronization are not established by these software checks.

## Published release

The selected release is `forecast-5b9ca5945d8b630c`: one LSTM layer, 32 hidden units, 30 seconds of input at 1 Hz and a direct 30-second output. Ridge and persistence use the same observed history. The [training record](TRAINING.md) explains the 72 development fits, frozen selection and replacement refit after the free Colab runtime reset. The [model card](../Changeme_Nasa/server/modules/forecast/artifacts/MODEL_CARD.md) and [held-out evaluation](../Changeme_Nasa/server/modules/forecast/artifacts/evaluation.json) retain its scientific limitations.

The [serving guide](SERVING.md) documents public API contracts, applied-chart state and canonical copilot evidence. The [release verification](reports/release-validation.json) ties software tests and live checks to the deployed model. Empirical errors are reported for three reserved trials; they do not imply a safety guarantee or a statistically significant advantage.
