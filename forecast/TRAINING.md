# Forecast Lab · Reproducible development and evaluation

The scientific search is separated from the three reserved trials. A development archive contains
**ten trials only**. The final-data archive stays local until the model, preprocessing, recurrent
choice and Ridge alpha are frozen. A valid frozen release is required before the evaluation
entry point will read final measurements.

## Fixed search budget

[`training-config.json`](training-config.json) declares GRU/LSTM, histories of 30/60 seconds and
frequencies of 1/5 Hz. Each of the eight configurations uses one 32-unit recurrent layer, the
same three seeds and three grouped folds: **72 bounded fits**. AdamW, gradient clipping, a
40-epoch ceiling and six-epoch patience apply equally. Training origins use a five-second stride
to bound free Colab CPU cost; evaluation retains every common whole-second origin.

The loss gives equal weight to trials, gases and the 5/10/30-second prefixes. Each trial's
training samples receive inverse-frequency weights. Validation uses original-unit predictions
against the same 1 Hz measurement reference for both candidate cadences. Raw calibrated
training moments fit normalization; final-trial and validation-trial values never fit a fold's scaler.
The development archive stores only the ten training trials' sufficient statistics.

The selection rule and 2% margin remain those in the scientific protocol. Stability is the
standard deviation across the declared seeds. Fresh Node processes measure each candidate
with five warmups and thirty timed inferences. RSS is sampled after compilation and each call.
OS `maxRSS` is retained separately because Linux resource statistics survive `execve`, which
can retain the Python launcher's earlier memory peak. See the [Linux reference](https://www.man7.org/linux/man-pages/man2/getrusage.2.html).
Sampled process RSS is a compatibility screen, not a certified container peak.

Ridge alpha is selected from five declared values with grouped development evaluation, using
the selected recurrent history and cadence. Its inputs are flattened normalized history; outputs
are differences from the final observed gas pair. Both Ridge and the network export their
weights and preprocessing, so the web API can compute numerical results without an LLM.

## Colab workflow

1. Run `python -m forecast.package_training` in the audited local checkout.
2. Upload the allowlisted `forecast-results/training-colab.zip` using Colab's Files panel.
3. Open [`02_development.ipynb`](notebooks/02_development.ipynb). Its first code cell verifies
   the archive hash and each source file, runs the data regressions and a one-epoch smoke check.
4. Run the development cell. Completed fold/seed checkpoints permit resumption after an
   interruption. Reuse is rejected when data, source, environment or configuration differ.
5. The selected model refits on all ten development trials using seed 7 and the median best
   epoch from its grouped folds/seeds. No final-trial results choose these settings.
6. After verifying `development-release.json`, run `python -m forecast.evaluate_final --run
   <run-directory> --final-data <final-data.json.gz>` in the same scientific environment.
   This entry fits nothing and reports RNN, Ridge and persistence, including unfavorable results.

The initial Colab environment was Python **3.13.18**, PyTorch **2.14.1+cpu**, NumPy **2.4.6**,
scikit-learn **1.6.1** and Node **22.23.5**. The run identity records actual versions and source
hashes. Inference compatibility was separately checked in Vercel Node 26.15.1. Use a fresh run
directory for changed software rather than silently reusing incompatible checkpoints.

## Outputs and integrity

| File | Purpose |
| --- | --- |
| `run-identity.json` | Data, configuration, software and source identity |
| `folds/*.json` | Completed development fits, traces, errors and weights |
| `recurrent-choice.json` | Recurrent configuration frozen before final evaluation |
| `baseline-choice.json` | Development-only Ridge alpha and baseline comparisons |
| `model.json` | Frozen neural weights, Ridge coefficients and preprocessing |
| `parity-vectors.json` | Independent Python outputs for Node parity checks |
| `development-release.json` | File hashes that gate final-data access |
| `evaluation.json` | Held-out errors by model, trial, gas and horizon |
| `deployment-data.json.gz` | Canonical reserved-trial observations for server inference |
| `MODEL_CARD.md` | Intended use, data sources and scientific limitations |
| `release.json` | Hashes required by the deployed artifact loader |

Store large generated outputs in ignored `forecast-results/` until they have been verified and
prepared as a reviewed release. Colab runtime storage is temporary; retrieve completed outputs
before releasing the runtime. In this session, automated browser downloads were unavailable;
the user downloaded the release manually. Its ZIP SHA-256, all release-file hashes and Python/Node
parity were verified locally before the 13 audited files were copied into the server artifact directory.
See the [retrieval observation](reports/colab-evaluation-observation.json).

Errors are descriptive retrospective measurements. Overlapping windows are correlated;
thirteen trials do not establish generalization to new spacecraft conditions, materials or apparatus.

## Observed runtime reset

The first free Colab runtime reset after completing development. The notebook retained all 72
fold scores and the frozen choice. Reproduction matched the original choice and Ridge development
report hashes, but did not reproduce the neural artifact byte for byte despite unchanged declared
source, configuration and library versions. The cause was not established. The current artifact
is a new refit of the same preselected LSTM, history, cadence, epoch count and seed, explicitly
recorded **before** opening final measurements. The evaluation and model card retain this distinction.
`recover_frozen_choice.py` stops on nonidentical artifacts; `freeze_refit.py` separately checks and
records the unchanged configuration. The final-data gate requires that record when reproduction differs.
