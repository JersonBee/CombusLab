# Software and scientific data quality

CombusLab checks software behavior and the meaning of its evidence separately. A passing interface test does not establish sensor accuracy, causal effects or predictive validity.

## Functional coverage

The acceptance inventory below covers the current public application. Automated suites include normal operation, missing evidence and relevant failure cases. Live data reconciliation supplements deterministic fixtures.

| Area | Acceptance checks | Evidence |
| --- | --- | --- |
| Dashboard | Select a documented trial; apply gas/channel windows; keep source links and units consistent | Shared TrialSeries browser tests; real API window audit |
| Discover | Search criteria, Apply, clear, URL history, selected trial, conditions and empty/error/retry states | evaluation.spec.mjs; quality.spec.mjs; readings.test.mjs |
| Ranking | Independent arithmetic, tolerances, equal weights, missing criteria, representatives, ties, applied state and actual canvas changes | ranking-regression.test.mjs; scenario-evidence.test.mjs; browser tests |
| Compare | Distinct trials, mixed studies, conditions, compatible gas overlay, unavailable/incompatible evidence, independent filters/reset | scenario-evidence.test.mjs; browser tests |
| Data Lab | Applied export parameters, independent clear/reset, CSV/JSON values, nulls, bounds, units and precision | readings.test.mjs; quality/check_api.py; browser download test |
| Safety Insights | Coverage by criterion, gaps, scenario application and reset | scenario-evidence.test.mjs; evaluation.spec.mjs |
| Flight Notebook | Published frame sequence, observation/measurement choice, note download, notes surviving chart resets | flight-notebook.test.mjs; both browser suites |
| Forecast Lab | Frozen model/parity, canonical observations, horizon prefixes, error recomputation, draft/application state, stale requests, model reload, independent graph/chat controls and grounded explanations | forecast-*.test.mjs; forecast.spec.mjs; live forecast/copilot checks |
| Resources | Integrated versus external coverage, source links, investigation detail/not-found, mobile flowchart and focus | readings.test.mjs; both browser suites |
| Inline assistant | Public requests, verified numbers, units/citations, fallback, invalid windows, quota and providers | chart-assistant.test.mjs; quality.spec.mjs |
| Floating assistant | Follow-ups, applied context, grounded ranking, insufficient/out-of-scope evidence, invalid inputs, clear/cancel and delayed replies | floating-assistant.test.mjs; both browser suites |
| Evidence cache | Catalog-only keys, no caching of gas windows, fallback on cache failure; five-minute expiry is enforced by SQL | floating-assistant.test.mjs; service-only cache migration |
| Read API and database | Validation, pagination, parameterized reads, read-only repeatable snapshot, rollback/release, truncation, unknown routes and sanitized errors | readings.test.mjs; database-quality.test.mjs; monitoring.test.mjs |
| Interface | Mobile width, focus, keyboard actions, reduced motion, visible error states and unhandled browser errors | Playwright; orbital-colors.test.mjs |

This inventory is scoped to implemented features, rather than a claim of exhaustive testing or zero defects. Native browser downloads use synthetic fixtures in CI; the independent live audit checks scientific export values.

## Dataset contracts

Counts below identify synchronized release v2 and the pinned source versions. A new release requires explicit contract review, not automatically replacing expected values when a test fails.

| Source | Contract and interpretation |
| --- | --- |
| SAFFIRE-I / PSI-98 v4 | Two trials, 40,000 calibrated rows; one clock per original calibrated worksheet. Preserve original source rows, units, null positions and signed instrument baselines. |
| SAFFIRE-II / PSI-99 v5 | Nine trials, 159,543 calibrated rows. Source notes describe derived ambient oxygen; the catalog retains approximations, missing values and methods. |
| SAFFIRE-III / PSI-100 v4 | Two trials, 25,757 calibrated rows. The synchronized release adds 846 admitted telemetry rows and merges 22 exact clock matches. |
| BASS / PSI-26 v4 | 121 catalog trials. Catalog identification is distinct from quantitative gas coverage; do not invent time series from metadata. |
| BASS-II / PSI-25 v4 | 129 catalog trials and 735 usable condition observations. Initial/final readings are tabular observations. A lower bound is not an exact measurement; ppm and % remain distinct. |
| ACME CLD Flame / PSI-21 file v1 | 32 published test days and 344 reported flames ignited. Five-digit year/ordinal dates, valid leap years, complete columns and nonnegative integer counts. The SHA-256 and generated snapshot must agree. Equipment/MFC identifiers are not assumed to be measured flows. Daily counts do not provide an ignition rate without attempt counts. |
| Synchronized measurements | 226,124 unique `(experiment_id, epoch_ms)` keys and relative times across 13 trials. Relative zero is each trial's first calibrated record. No resampling or blanket imputation. Telemetry admission requires anchors no more than 2,000 ms apart and the documented held-out residual up to 3 ms. |

Raw source records distinguish numeric, approximate, interval, bound, ambiguous, missing, overrange and non-applicable values. Keep raw text, source columns and quality flags. Report a suspect value and its exclusion; do not replace it simply because it is unusual. Fan-speed masking is channel-specific. Negative values on other instruments may represent a baseline or sign convention and require source interpretation. The igniter voltage scale and unknown-unit quantities remain outside supported analytical use.

The source-table rebuild preserves 161 quality flags, including unresolved materials, ambiguous dimensions, dates and suspect readings. These describe source restrictions and conservative release rules, rather than 161 software defects or proof that the original observations are physically impossible. Canonical material matches describe a family; they do not establish equivalence of grades, geometry or burning behavior.

## Fast, deterministic checks

Use Python 3.12 with the pinned requirements in an isolated environment:

```sh
python -m pip install -r requirements.txt
python -m quality.check_fast
python -m src.prepare_acme_cld --check
npm run test:quality --prefix Changeme_Nasa/dashboard
```

The Python command rebuilds all five small original NASA experimental tables inside a temporary directory and runs the source reconciliation, parser/property and ACME/XML audit regressions. `tests/fixtures/nasa` contains original public NASA CSV bytes plus source version, DOI and SHA-256, not fabricated scientific values. Browser fixtures are explicitly synthetic. Neither suite needs database credentials or live AI quotas. GitHub Actions runs the data-contract job alongside the dashboard quality job. Husky retains the fast local Vitest guard.

## Full release audit

Run this explicitly before publishing a dataset revision. Backend credentials must already be present in the ignored root `.env`; never print or commit them. Database operations use a read-only repeatable snapshot. The audit alone permits a 45-second statement budget; interactive API reads retain their five-second budget.

```sh
python -m src.download_sources
python -m src.inventory_sources
python -m src.build_dataset
node --env-file=.env quality/snapshot.mjs
python -m quality.download_reference
python -m quality.compare_sources
python -m quality.compare_metadata
python -m quality.check_api --base-url https://combuslab.vercel.app
```

The downloader limits itself to 13 sensor workbooks, at most 64 MB each and 350 MB total, using two workers and streamed downloads. The independent reader parses original worksheet XML, rather than reusing the ingestion reader, and checks all 225,300 calibrated O₂/CO₂ records, epochs, source-row membership, units and missing positions. The database snapshot is processed in batches and the comparison uses a 256 MB DuckDB budget. Metadata reconciliation checks every shared catalog field and all 735 published conditions against the original-table rebuild.

The API audit checks the first 60 seconds and final 10 seconds of every series trial, both gases and both export formats. It compares exact timestamps/null positions and numerical readings using declared tolerances. This is complete coverage of those selected windows, not a claim that every possible API window was queried.

The [recorded current-data audit](../../quality/reports/current-data-audit.json) includes source hashes, database invariants, reconciliation scope and explicit limitations. `node quality/check_links.mjs` separately checks reachability of the NASA references without downloading large PDF bodies. A successful HTTP response does not establish the scientific meaning of a linked document.

Raw downloads, snapshots and execution artifacts stay under ignored `data/` and `quality-results/`. Review and publish a small release report with hashes, check results, coverage and limitations. Missing required inputs are blockers, not passed or silently skipped checks. A source version mismatch requires review before proceeding.

## Closure: ambiguity, assistant, response budgets and public access

The interface now shows an evidence reading guide beside condition tables. Zero, missing values, approximations and bounds have different meanings. Ranking displays its scientific limitation outside the collapsed method description: relevance is a documented criterion match, not a fire probability or safety certification. Constant catalog coverage and tolerance plateaus are intentional; changing a value does not necessarily change a rounded score.

Gas charts, comparison overlays and copilot summaries require exactly one documented unit per selected channel (`%` or `ppm`). Conflicting/duplicate units and incompatible or non-increasing clocks block interpretation. Gaps remain gaps. Copilot observation selection always retains missing-reading and scientific-limit statements, regardless of which observation keys the model chooses. Provider-authored prose, sources and invented evidence IDs are not adopted.

Public assistant POSTs require `application/json`, an 8 KiB body limit and exact allowed browser origins. The same-origin Node proxy also rejects cross-site/same-site browser writes using Fetch Metadata. The cross-origin Supabase endpoint explicitly permits its configured dashboard origins. `Origin: null`, suffix lookalikes, simple HTML form content types and ambiguous duplicate query parameters are rejected before data/provider work. Requests without browser metadata remain available to public API clients: these checks are not authentication.

JSON bodies have a separate five-second read deadline and a cumulative byte limit, including streamed requests without Content-Length. Slow bodies are cancelled before provider work.

There is no cookie-authenticated session or private user mutation to bind a synchronizer CSRF token to. The JSON/origin/Fetch Metadata policy follows the [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html). Reassess session-bound CSRF protection if cookie authentication or user-owned writes are introduced. A public static token would not stop an API client consuming quota.

Both assistant runtimes have bounded per-instance admission (60 requests/minute refill, maximum 8 active). These limits complement, and do not replace, the existing distributed Postgres quota of 12 provider reservations per minute. They are not a global traffic limit across serverless instances. Deployment-level traffic protection remains an operational consideration for hostile traffic; no penetration test or large load test is claimed. Database access retains parameterized reads, read-only transactions and a five-second statement budget. Scientific UI reads now stop after 15 seconds with an explicit retry state and discard late results.

Vercel configuration applies content sniffing, frame embedding, referrer and capability restrictions. Its CSP restricts objects, base URLs and framing; it is not a complete script-source CSP. Effective grants are checked read-only: the app reader cannot write the scientific tables, and anonymous/authenticated roles cannot execute private cache/quota RPCs or write their RLS-protected tables. Dependency audits cover production packages; CI fails on any reported production advisory. The resolved backend lockfile replaces vulnerable minimatch 11.0.8 with 11.0.17 ([advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w)).

Optional live acceptance commands, run from the repository root after the data snapshot exists:

```sh
node quality/benchmark_ranking.mjs
node --env-file=.env quality/check_security.mjs
node --env-file=.env quality/check_service.mjs
npm audit --omit=dev --audit-level=low --prefix Changeme_Nasa
npm audit --omit=dev --audit-level=low --prefix Changeme_Nasa/dashboard
```

The service check performs 18 reads with concurrency 3 and eight sequential copilot cases. It checks measured evidence, causal limitations, an empty window, unsupported pressure, unrelated questions, injection attempts and changed ranking criteria. Reports identify real provider answers separately from fallback answers. Live results describe the existing published release until a new deployment is verified; deterministic regression suites exercise the local changes. Live acceptance is deliberately excluded from credential-free CI and uses a bounded provider budget. Provider outages or quota exhaustion are not silently classified as successful model evaluations.

Browser regressions independently alter airflow, oxygen, material, gravity and objective, assert that draft edits preserve the applied table/canvas, then verify both change after Apply. Existing tests cover pressure gaps, zero, tolerance boundaries, representatives, reset/history, overlays, ACME filters, exports and delayed-request races. Further cases reject ambiguous chart units and recover from a stalled read. Local CPU acceptance uses 300 calculations over the real 263-trial catalog with a p95 budget of 100 ms; HTTP acceptance uses a 10-second end-to-end budget. These budgets are acceptance checks, not production availability guarantees.

Shared URLs are inputs as well: unsupported scenario enums, oxygen above 100%, oversized material filters and non-decimal time windows are invalid. Ranking and Safety Insights suppress invalid applied evaluations until corrected or reset. A recovered default gas window is explicitly labeled in the UI instead of silently interpreting an invalid URL as a new selection.

## Forecast Lab acceptance

The [scientific protocol](../../forecast/README.md) freezes 10 development and 3 final SAFFIRE trials, causal aggregation, complete-window exclusion, training-only scaling and equal trial/gas/horizon weights. Model selection and stopping rules cannot use final-trial values. The exported release is checked against independent PyTorch vectors before Node inference. Git preserves artifact bytes across Windows and Linux, including hashed JSON and Markdown.

Public forecasts use a bounded, stateless same-origin endpoint. Only a trial, whole-second origin, supported horizon and model version are accepted. The server supplies observations and weights. Missing coverage, outdated versions and unavailable models produce explicit errors. Chart estimates, measured references and the original 1 Hz scoring reference remain distinct. Client and copilot validators recompute errors instead of accepting unchecked numbers.

The copilot checks both individual windows and aggregate evaluation evidence. Explicit gas follow-ups keep the same applied time window. Overall explanations verify the model and evaluation-file hash, unique trial/gas/horizon cells, origin counts and equal-weight normalized scores. LLM-selected evidence cannot remove required comparisons or limitations. Forecast evidence bypasses the catalog cache. Pure shared evidence code has its own strict TypeScript check in CI.

```sh
node forecast/check_release.mjs Changeme_Nasa/server/modules/forecast/artifacts
node Changeme_Nasa/dashboard/node_modules/typescript/bin/tsc --project supabase/functions/chart-assistant/tsconfig.json
node forecast/check_production.mjs
node forecast/check_copilot.mjs
```

The first two commands are local checks. The last two exercise public read/compute and assistant endpoints without login or credentials; they consume bounded API/provider quota. Live reports compare the deployed behavior with the verified local reference. [Release verification](../../forecast/reports/release-validation.json) records test counts, deployment scope, observed latency and limitations. Warm and cold-model timings are separate from provider latency. A cold-model header is not proof of a new platform process, and sparse cold samples do not certify a cold-start p95.

## Remaining scientific and release boundaries

The [deep interaction audit](../../forecast/reports/deep-quality-audit.json) extends coverage to malformed nested copilot replies, conversation scope after an applied-selection change, repeated gas follow-ups, offline recovery and delayed answers. The floating chat validates complete evidence/citation structures before rendering. Earlier answers remain visible but only successful turns from the current applied context enter a new request. Forecast follow-ups preserve the latest overall/window anchor within the retained conversation, while keeping the four-turn API history limit. Network/body timeouts preserve actionable retry messages. Model artifacts and numerical preprocessing are unchanged.

The [Forecast Lab follow-up audit](../../forecast/reports/quality-follow-up.json) records the additional quality review after release. Client-side checks now reject impossible coverage ranges, mismatched evaluation provenance, inconsistent scoring cadences and contradictory origin counts. Regression fixtures retain valid sparse, empty and single-origin coverage. The real immutable release is exercised at the first and last eligible origin of every trial/horizon, and browser coverage includes rejection and recovery from an inconsistent evaluation. This audit changes response validation, not trained weights or model selection.

The [closure acceptance report](../../quality/reports/closure-validation.json) records local regression results, bounded live timings, provider provenance, effective grants, dependency audits and their limitations. Measurements are tied to their observed environment; rerun acceptance after publication.

The current application uses catalog metadata, reported conditions, supported O₂/CO₂ channels, CLD Flame daily counts and published Notebook images. The older 420,421-row support master contains additional domains; its historical integration/expanded suites require the corresponding archived artifacts and are a separate reproduction check. The current release audit does not claim to have regenerated that complete historical master or to have independently compared every unused sensor/telemetry channel with its source.

Original sensor calibration, sensor response delays, NASA image/instrument clock alignment and ambiguous experimental fields are not independently established by software tests. External research links provide context and do not automatically extend the numerical catalog. Forecast Lab reports descriptive errors for its reserved trials; additional models or datasets require reviewed eligibility, continuity, holdout and baseline contracts. Adjacent readings are correlated and the release contains only 13 series trials.

Close a release only after required checks pass, reported defects are resolved or the affected capability is explicitly excluded, and production smoke checks confirm the deployed commit and Edge Function. Retain documented scientific restrictions after release.
