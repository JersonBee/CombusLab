# CombusLab Forecast Lab · Model card

**Version:** `forecast-5b9ca5945d8b630c` · **Status:** experimental retrospective demonstration.

The model anticipates aggregated O₂ and CO₂ measurements from observed history. It produces
one direct 30-second curve; 5- and 10-second horizons are prefixes. Its parameters were selected
on ten complete development trials, using three grouped folds and three declared seeds.
Three complete trials, one per SAFFIRE campaign, were reserved for this final evaluation.
No final-trial concentrations fit preprocessing, select the recurrent variant, tune Ridge or stop training.

## Held-out comparison

| Model | Equal trial/gas/horizon normalized MAE |
| --- | ---: |
| RNN | 0.048854 |
| Ridge | 0.049154 |
| Persistence | 0.049359 |

These are descriptive errors, not confidence intervals. See `evaluation.json` for percentage-point
MAE, mean per-origin RMSE and endpoint errors by gas, horizon and trial, plus native-cadence diagnostics.
All comparisons use the same 1 Hz measurement reference. The number of overlapping windows is
not the number of independent experiments. An RNN losing to a baseline remains visible.

## Intended use and limits

Use this module to examine how simple temporal models behave on reserved NASA experiment data.
Do not use it for spacecraft emergencies, oxygen control, ignition/extinction thresholds or causal effects.
Generalization to new materials, campaigns, apparatus and operating conditions is unproven.
Sensor calibration accuracy, physical transport delay and video synchronization are not established
by these software tests. Signed readings and model estimates are preserved without clipping.

## Data and reproducibility

Source snapshot: `f1143b338ff3db1d7c4d3387513d20e4cacc127580a7a90501ef592b5a7f3a9b`. Scientific manifest: `a56543311c85e1450fe1ddae7300bcb3f7c7c22a0b0b23c7f07aaacf6caa8dd0`.
Training environment, configuration, grouped partition, preprocessing and deterministic seed are frozen
with the model artifacts. Public inference must verify the release file hashes before loading weights.

- [SAFFIRE-III · PSI-100:S1:r2](https://psi.nasa.gov/physci/repo/data/investigations/PSI-100)
- [SAFFIRE-I · PSI-98:S1:r2](https://psi.nasa.gov/physci/repo/data/investigations/PSI-98)
- [SAFFIRE-II · PSI-99:2-9:r10](https://psi.nasa.gov/physci/repo/data/investigations/PSI-99)

## Runtime reset and refit

The free Colab runtime reset after development. The original choice and Ridge development
report hashes were reproduced, but the re-created neural artifact was not byte-identical.
The current release is a new refit using the same frozen architecture, cadence, history,
seed and epoch count, recorded before opening final measurements. The cause of the byte
difference was not established. Original expectations, observed hashes and the explicit
refit record are retained in `evaluation.json`; this release does not claim bitwise
reproduction of the lost original weights.
