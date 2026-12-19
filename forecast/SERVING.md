# Forecast Lab · serving and verification

Forecast Lab is a retrospective comparison of a small recurrent network, Ridge and persistence on O₂ and CO₂ measurements from three reserved SAFFIRE trials. It does not forecast spacecraft safety, fire growth, temperature or causal effects.

## Release boundary

Training runs in Colab. The Node API performs inference from exported weights, without Python, a GPU or a native ML dependency. The dedicated `api/forecast.mjs` entry point keeps model weights and canonical trial data out of the common dashboard router. Vercel includes server artifacts explicitly; they are not copied into the public frontend build.

The loader checks release-file SHA-256 hashes, dataset and model versions, the complete held-out comparison and three independent PyTorch reference vectors before accepting requests. A model-loading or parity failure returns an explicit error. It never returns synthetic curves or asks an LLM to replace numerical inference.

Git attributes preserve every artifact byte on Windows and Linux, including JSON and Markdown. Automatic line-ending conversion would otherwise invalidate the release hashes after a checkout.

The shipped model is `forecast-5b9ca5945d8b630c`: one LSTM layer, 32 hidden units, 30 seconds of history at 1 Hz, and a direct 30-second output. The 5- and 10-second curves are exact prefixes. Ridge uses the same history; persistence repeats its final observed value. See [training and evaluation](TRAINING.md) and the [model card](../Changeme_Nasa/server/modules/forecast/artifacts/MODEL_CARD.md).

## Public API

`GET /api/forecast` returns eligible trials, model metadata, coverage, numerical verification and the held-out evaluation. It does not generate a user forecast.

`POST /api/forecast` accepts exactly four fields:

```json
{
  "trial": "PSI-100:S1:r2",
  "origin_s": 40,
  "horizon_s": 10,
  "model_version": "forecast-5b9ca5945d8b630c"
}
```

Eligibility is checked against canonical server data. The client cannot submit arrays, weights, a source URL or alternative preprocessing. Incomplete histories and reference windows are excluded; no samples are imputed. Zero and negative instrument baselines remain visible.

Responses distinguish observed history, the recorded future, the independent original 1 Hz scoring reference and the three model estimates. Errors use percentage points, while the aggregate normalized MAE is dimensionless. Each trial, gas and horizon has equal weight. Reported RMSE aggregates per-origin window RMSE, rather than pooling all windows into one residual vector.

Successful responses expose `X-CombusLab-Model-Cache: cold|warm` and a `Server-Timing` duration. Cold means the verified model was not loaded when the request entered its load path; it does not certify that Vercel started a new process. `node forecast/check_production.mjs` verifies the public API against local canonical inference, collects at least twenty warm observations, checks invalid requests and observes three concurrent requests. Its default report is written to ignored `quality-results/forecast-production-api.json`.

Malformed input returns 400; unknown trials 404; outdated model versions 409; incomplete coverage 422; exhausted instance capacity 429; unavailable or unverified artifacts 503; model-loading timeouts 504. Bodies are limited to 8 KiB, loading to 8 seconds and instances to two concurrent admitted requests with a 60-per-minute token bucket. These are instance-local bounds, not a distributed global quota.

The API needs no login and accepts no session cookies as authorization. Same-origin JSON enforcement and Fetch Metadata/origin checks reject cross-site browser writes; a separate anti-CSRF token is unnecessary for this stateless read/compute endpoint. Responses use `no-store` and `nosniff`. Model failures are reported through the existing sanitized Sentry integration.

## Interface and copilot

Forecast Lab is available through Discover and navigation. Draft trial, origin, horizon and gas changes apply together only on **Generate forecast**. Until a verified response arrives, the previous applied chart retains its parameters. Reset restores defaults, clears curves and invalidates in-flight responses; it does not erase the conversation. Conversation deletion does not clear a chart.

The copilot receives only the applied selection and gas. Its evidence reader makes a fresh bounded POST to the server-owned forecast endpoint, verifies selection, units, source, aligned curves and independently recomputes both MAE and RMSE before presenting evidence cards. LLM providers can select evidence, but cannot supply new numerical predictions. Required measured values, all three comparisons and limitations survive provider selection or failure. Catalog cache is bypassed for forecast requests, preventing reuse across versions or windows.

An explicit O₂ or CO₂ question can explain that channel in the same applied time window without changing the chart. Both-gas questions retain both sets of comparisons. Overall-performance questions retrieve the canonical evaluation separately, pin its version and evaluation-file hash to the current forecast, and verify trial counts, row uniqueness and normalized aggregates. Raw aggregate MAE/RMSE are labeled by gas and applied horizon; they are not single-window errors. Recent follow-ups retain that scope, while an explicit request for the current window switches back. Another trial requires Generate.

An explanation after a chart reset requires a new generation. Earlier conversation answers remain marked as belonging to an earlier applied selection. Unsupported physical variables receive an explicit insufficient-evidence response.

## Verification status

The [Colab observation](reports/colab-evaluation-observation.json) records the downloaded ZIP hash, recovered release and local numerical checks. The [trained-release preview](reports/trained-release-preview.json) records an actual Vercel Node 26 deployment: one cold and five warm diagnostic observations, numerical parity and the real options endpoint. The preview probe invokes the unchanged HTTP handler internally; it is not included in the production source tree.

The subsequent [public API verification](reports/production-api-verification.json) compares all curves, metrics and provenance with canonical local inference on the deployed application. It records 21 sequential successful requests, nine invalid-request checks and three concurrent requests. Twenty warm observations produced an end-to-end p95 of 187.90 ms. One unloaded-model observation took 1,430.60 ms. Both observed paths met the 5-second warm and 10-second cold-model targets; sparse cold sampling does not certify platform cold-start p95. Copilot/provider latency is measured separately.

The initial Forecast Lab copilot release used Edge Function version 14. Its [forecast checks](reports/copilot-forecast-edge.json) compare ten live cases with the local canonical reference, including gas and aggregate follow-ups, reset behavior and invalid inputs. Earlier [compatibility checks](reports/copilot-edge-verification.json) retain the version-12 baseline. `node forecast/check_copilot.mjs` repeats the checks through the public Node proxy; passing an explicit full Edge Function URL tests that deployment directly. Reports are written to ignored `quality-results/` by default.

The [deep interaction audit](reports/deep-quality-audit.json) extends this contract with nested reply validation, conversation isolation after selection changes and scope preservation across repeated gas follow-ups. Edge Function version 15 also preserves an explicit overall switch phrased as a continuation, such as “And overall?”, for the next question. The public copilot checker now includes twelve cases. Existing version-14 reports remain historical observations.

All ten [public proxy cases](reports/copilot-proxy-verification.json) also passed, with Groq observed on the supported evidence requests. Production browser checks confirmed Discover access without login, draft changes remaining unapplied until Generate, regenerated gas/horizon curves, and an English copilot explanation with a same-window gas follow-up. The [release validation record](reports/release-validation.json) ties these observations to the application commit, model hashes, deployment and successful CI run: 231 Vitest, 47 Python and 35 browser tests. These checks validate the observed software behavior; predictive limitations remain those in the model card.

Regression suites cover malformed releases, numerical parity, reserved-data separation, model selection, metrics, 1/5 Hz reference alignment, altered selections, actual-release HTTP behavior, stale responses, draft/application semantics and copilot evidence. Browser tests also exercise Discover access, regeneration, missing-window errors, graph reset and independent chat deletion.

For test-only browser iterations after a successful production build, `COMBUSLAB_E2E_SKIP_BUILD=1` reuses that build. Leave it unset after application changes and in normal CI runs, which build the application before testing.
