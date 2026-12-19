<p align="center">
  <img src="documentacion/readme/orbital-notebook.svg" alt="CombusLab. Fire in microgravity. NASA Space Apps Challenge 2026. A blue pixel flame floats over orbital notebook paper." width="1120">
</p>

<p align="center">
  <img src="Changeme_Nasa/dashboard/src/assets/logo.svg" alt="Official CombusLab application logo" width="96">
</p>

<h1 align="center">CombusLab</h1>

<p align="center"><strong>A field notebook for fire in microgravity</strong></p>

<p align="center">
  <a href="https://github.com/JersonBee/CombusLab/actions/workflows/quality.yml"><img src="https://github.com/JersonBee/CombusLab/actions/workflows/quality.yml/badge.svg" alt="Dashboard quality checks"></a>
</p>

<p align="center">
  <a href="https://combuslab.vercel.app/"><strong>Open the dashboard</strong></a> ·
  <a href="https://combuslab.vercel.app/flight-notebook"><strong>Try Flight Notebook</strong></a> ·
  <a href="https://combuslab.vercel.app/forecast-lab"><strong>Explore Forecast Lab</strong></a> ·
  <a href="https://www.spaceappschallenge.org/2026/challenges/flame-in-freefall/">NASA Space Apps Challenge</a>
</p>

<p align="center">
  <a href="#start-with-a-question">Try it</a> ·
  <a href="#explore-the-lab">Features</a> ·
  <a href="#data-and-nasa-sources">NASA data</a> ·
  <a href="#architecture-and-technology">Tech stack</a> ·
  <a href="#verification">Quality checks</a> ·
  <a href="#run-locally">Run locally</a>
</p>

---

## Project summary

CombusLab is an interactive research dashboard built for the 2026 NASA Space Apps Challenge, *Flame in Freefall*. It brings NASA microgravity combustion records into one place so students, researchers, and curious explorers can see how flames behave when gravity and airflow differ from everyday experience. Users can inspect synchronized gas readings, compare documented trial conditions, rank investigations for a fire-safety scenario, and ask a scientific copilot to explain the evidence with NASA citations. Flight Notebook turns a real SAFFIRE comparison into a guided investigation. Visitors follow published flame-front images, choose what they would measure next, and download an evidence note with their own observations. Forecast Lab compares a small recurrent network, Ridge and persistence against recorded O₂ and CO₂ measurements from reserved trials. By making experimental conditions, missing measurements, prediction errors and sources visible, CombusLab helps people find evidence relevant to spacecraft fire-safety questions and see where further testing is needed for future missions to the Moon and Mars.

## Start with a question

| I want to know… | Where to start |
| --- | --- |
| How do the published flame fronts look under two airflow conditions? | Open [Flight Notebook](https://combuslab.vercel.app/flight-notebook) and step through the SAFFIRE case. |
| Do two trials share a material or similar gas conditions? | Open [Compare](https://combuslab.vercel.app/compare?a=PSI-98%3AS1%3Ar2&b=PSI-100%3AS1%3Ar2) with the SAFFIRE pair preselected. |
| Which experiments could inform a lunar habitat question? | In [Ranking](https://combuslab.vercel.app/ranking), select the lunar preset and inspect the evidence behind each match. |
| Can I take the measurements into my own analysis? | Open [Data Lab](https://combuslab.vercel.app/data-lab?experiment_id=PSI-100%3AS1%3Ar2), select the channel and time window, then export CSV or JSON. |
| Can a short gas history anticipate the next few seconds? | Open [Forecast Lab](https://combuslab.vercel.app/forecast-lab), generate a 5-, 10- or 30-second forecast and compare its errors with the recorded future. |

## Explore the lab

| View | What you can do |
| --- | --- |
| **Dashboard and Discover** | Inspect SAFFIRE oxygen and carbon dioxide time series, search experiments by material or conditions, and view trial metadata and sources. |
| **Compare** | Compare trials across SAFFIRE and BASS. Overlay gas readings when both trials have documented compatible units and time references. Each trial's clock starts at its first calibrated reading. |
| **Ranking and Safety Insights** | Match documented trial conditions to adjustable spacecraft, lunar, or Martian scenarios. See which criteria match, differ, or lack evidence. Scores measure relevance to the selected scenario. |
| **Data Lab** | Inspect candidate variables and export available series or experimental conditions as CSV or JSON. |
| **Flight Notebook** | Step through NASA's published SAFFIRE-I and SAFFIRE-III flame-front composites, compare gas readings, and download a Markdown evidence note with your proposed next measurement. |
| **Forecast Lab** | Request O₂/CO₂ forecasts on reserved SAFFIRE trials, compare LSTM, Ridge and persistence, inspect actual measurements and MAE/RMSE, and ask the copilot about window or aggregate errors. |
| **Scientific copilot** | Open the pixel-art copilot from any view, ask a follow-up about the active study or chart, and inspect NASA citations. The dashboard and copilot are public. |
| **Resources** | Browse the NASA research library and see which investigations have integrated records, partial coverage, or external datasets. |

## Inside Flight Notebook

<table>
  <tr>
    <td align="center" width="138">
      <img src="Changeme_Nasa/dashboard/src/assets/pixil-frame-0.svg" alt="CombusLab's pixel-art copilot" width="80">
    </td>
    <td>
      <strong>Same fabric, different airflow.</strong><br>
      Follow the published flame fronts from SAFFIRE-I and SAFFIRE-III. Inspect the oxygen and carbon dioxide traces, then ask the copilot to explain the chart you have open.
    </td>
  </tr>
</table>

1. **Observe.** Step through NASA's composite images. The source images were taken 40 seconds apart.
2. **Compare.** Open both trials side by side and check which conditions differ.
3. **Record.** Choose what to measure next and save a Markdown evidence note with your own observations.

## Inside Forecast Lab

**A little look ahead, with the measurements beside it.**

1. **Choose a recorded window.** Select a reserved SAFFIRE trial, an elapsed-time origin, a gas and a horizon of 5, 10 or 30 seconds.
2. **Generate.** The server uses the preceding 30 seconds of observed O₂/CO₂ history at 1 Hz. A one-layer, 32-unit LSTM produces a complete 30-second curve; shorter horizons use its prefixes. Ridge and persistence use the same observed history.
3. **Inspect the misses.** See all estimates beside the recorded future, compare MAE, RMSE and endpoint error in percentage points, then ask the copilot to explain the applied window or the held-out assessment.

| Method | What it learns or assumes |
| --- | --- |
| **LSTM** | Learns temporal patterns from the preceding O₂/CO₂ sequence and estimates changes from the last observed gas pair. |
| **Ridge** | Fits a regularized linear relationship between the same history and future changes. |
| **Persistence** | Holds the last measured value constant throughout the forecast. |

Model selection compared small GRUs and LSTMs using ten development trials in free Google Colab. Three complete trials were reserved for evaluation. Missing windows are excluded, and signed sensor baselines remain visible. The published [model card](Changeme_Nasa/server/modules/forecast/artifacts/MODEL_CARD.md) records the data, exported model and limitations.

The published model is `forecast-5b9ca5945d8b630c`. The recorded future appears after generation so visitors can evaluate the estimates; it is never an input to numerical inference. Changing a draft control leaves the applied result in place until **Generate forecast** succeeds. A failed request preserves the previous verified chart and provides a recovery action.

| Window metric | How to read it |
| --- | --- |
| **MAE** | Average absolute miss; lower is better. |
| **RMSE** | Gives larger misses more influence; lower is better. |
| **Endpoint error** | Absolute miss at the final interval of the selected horizon. |

These errors use percentage points. Predicting 20.1% when the measurement is 20.0% gives an absolute error of 0.1 percentage points. The normalized scores below are dimensionless and summarize **2,100 forecast origins across three trials**; overlapping windows are not independent experiments.

| Model | Held-out normalized MAE · lower is better |
| --- | ---: |
| LSTM (RNN) | 0.0488543 |
| Ridge | 0.0491543 |
| Persistence | 0.0493586 |

These dimensionless scores give equal weight to trials, gases and horizons. The LSTM's improvement is small and descriptive; three trials and overlapping windows do not establish statistical significance or transfer to new spacecraft conditions. Individual windows can favor another model. This is an experimental retrospective demonstration with no safety guarantees or confidence intervals.

## Design and development

We designed Flight Notebook around a question a visitor could investigate in a few minutes. How does changing airflow affect flame spread over the same fabric? Flight Notebook makes that question hands-on. A pixel-art flame marks the selected front in the published images, and the downloadable note captures the visitor's choice of measurement, their observations, and an open research question. The same trial pair opens directly in Compare. The visual identity combines a small pixel-art crew member with an orbital backdrop. The interface supports keyboard input and reduced motion.

We prioritized sources with documented units, usable clocks, and trial-level provenance. The pipeline checks for duplicates and preserves missing values. Flight Notebook labels the published image interval separately from the instrument clocks because alignment between them has not been verified. Coverage varies by experiment, so comparison and ranking expose gaps instead of assuming equivalent conditions. The copilot retrieves evidence before calling a model and distinguishes insufficient evidence from questions outside its scope. The hardware behind the measurements was NASA's flight experiment equipment. Our team developed the software and worked with published data.

## How the copilot follows the evidence

1. Open the pixel-art copilot from the view you are exploring. The chat receives the current trial, dataset, chart channel and time window when those selections are available.
2. Ask **“Explain this chart”** or start with a study, for example **“What does SAFFIRE-I study?”** Then ask **“Which datasets?”** to continue on the same subject.
3. Check the linked NASA citations and distinguish the recorded measurements from the calculations and comparisons used to explain them.

In Forecast Lab, try **“Explain this forecast”**, **“And CO₂?”**, or **“Which model performed best overall?”** The copilot fetches canonical results again and checks the errors before replying. An explicit gas question can explain the other channel in the same applied time window while the chart keeps its current channel. Model estimates come from numerical inference; LLM providers select verified evidence.

Follow-ups preserve the distinction between a single window and the overall assessment, including **“And overall?” → “And CO₂?”**. After applying a different selection, earlier replies remain visible with an earlier-selection label, but their conversation context does not enter the new request. Pending explanations are cancelled when the applied context changes. Nested evidence cards and citations are validated before rendering; malformed replies produce a recoverable error.

The chat is public. Minimizing it keeps the draft and conversation in the browser. The trash button clears both and cancels a pending request. The shared cache holds catalog evidence for five minutes; forecast evidence bypasses that cache. Conversation history stays in the current page session, with up to 30 displayed turns and four relevant turns per request. It is not stored as a cloud conversation history, and reloading the page clears it.

## How to interpret the results

In measured-series and scenario views, edit the controls, then press **Apply** to update a chart or evaluation. Pending changes are marked explicitly; the applied selection stays visible beside the results. Scenario presets follow the same rule. These views preserve applied selections in URLs for sharing and browser navigation. Forecast Lab uses **Generate forecast** to apply its trial, origin, horizon and plotted gas together.

Use **Clear filters** to restore a search and **Reset evaluation** to restore the spacecraft scenario. In measured-series views, **Reset chart** returns to the default channel and 0–60 second window while keeping the selected trial or comparison pair. Forecast Lab's reset clears estimates and restores its default trial, origin, gas and horizon. Conversation controls clear chat history separately, and Flight Notebook observations survive chart resets. Resources includes a **From NASA files to your chart** flowchart, linked directly from Dashboard.

| What the app shows | What to check before drawing a conclusion |
| --- | --- |
| A gas-series overlay | Both trials must have readings in compatible units and time references. Each zero is the first calibrated record of its own trial. |
| A scenario ranking | Each selected criterion has equal weight. Missing criteria stay in the denominator, so a score describes how much documented evidence matches the scenario. |
| Flame-front images alongside gas charts | NASA's published composites and the gas traces use separate time references. The images illustrate the progression of the front and the gas charts show measured concentrations. |
| Blank or unavailable values | A blank means a usable value is missing. Check the source and coverage before using the data in a calculation or model. |
| A forecast curve | Dashed lines are model estimates. The recorded future is an evaluation reference, separate from the observed history used as input. Window errors and held-out aggregate scores describe different comparisons. |

Equal ranking weights provide a reproducible baseline because scenario-specific priorities have not been validated. Two matches across four selected criteria yield 50% relevance. Oxygen uses ±2 percentage points and airflow ±2 cm/s; small changes inside a tolerance can keep the same score. The catalog coverage chart counts available trials independently of scenario matches. Lunar and Martian gravity differ from the microgravity experiments, and total pressure is unavailable in the integrated catalog. The interface and copilot expose these limits.

## Data and NASA sources

The [dataset guide](datasets/README.en.md) documents the processing pipeline, source versions and DOIs. The [current-data audit](quality/reports/current-data-audit.json) records **263 experimental catalog records**, **735 condition observations** and **225,300 calibrated measurement rows across 13 SAFFIRE trials**. Forecast Lab uses the audited O₂/CO₂ channels from those trials; ten belong to development and three to final evaluation.

The historical support master contains **420,421 rows**, while the unified measurements artifact contains **226,124 unique rows**, including additional aligned telemetry. Those archive figures describe different processing stages and are not the number of forecasting examples or independent experiments. Larger generated artifacts require the reproduction workflow rather than being included in a fresh clone. ACME CLD Flame contributes daily test/flame counts, not interchangeable O₂/CO₂ forecast sequences.

| Coverage in CombusLab | NASA source |
| --- | --- |
| Integrated trial metadata and synchronized gas readings where available | [SAFFIRE-I · PSI-98](https://psi.nasa.gov/physci/repo/data/investigations/PSI-98), [SAFFIRE-II · PSI-99](https://psi.nasa.gov/physci/repo/data/investigations/PSI-99), [SAFFIRE-III · PSI-100](https://psi.nasa.gov/physci/repo/data/investigations/PSI-100) |
| Integrated trial metadata and reported conditions where available | [BASS · PSI-26](https://psi.nasa.gov/physci/repo/data/investigations/PSI-26), [BASS-II · PSI-25](https://psi.nasa.gov/physci/repo/data/investigations/PSI-25) |
| Test-day counts for the ACME CLD Flame subset | [CLD Flame · PSI-21](https://psi.nasa.gov/physci/repo/data/investigations/PSI-21) |
| Published images and experimental context for Flight Notebook | [SAFFIRE flame-front composites · slide 17](https://ntrs.nasa.gov/api/citations/20180004258/downloads/20180004258.pdf#page=17) |
| External references and datasets indexed in Resources | [FLEX · PSI-69](https://psi.nasa.gov/physci/repo/data/investigations/PSI-69), [SPICE · PSI-107](https://psi.nasa.gov/physci/repo/data/investigations/PSI-107), [SAME · PSI-102](https://psi.nasa.gov/physci/repo/data/investigations/PSI-102), [ACME](https://science.nasa.gov/mission/acme/), [SoFIE](https://science.nasa.gov/biological-physical/investigations/sofie/) |

The [Physical Sciences Informatics (PSI) combustion index](https://www.nasa.gov/physical-sciences-informatics-psi/psi-investigations-by-research-area/) is the primary route to the original measurement files. The [NASA Technical Reports Server (NTRS)](https://ntrs.nasa.gov/) provides reports and figures used for scientific context. Related discovery portals include the [NASA Open Data Portal](https://data.nasa.gov/), the [NASA Open Science Data Repository (OSDR)](https://science.nasa.gov/biological-physical/data/osdr/), and the [NASA Open Source Software Catalog](https://github.com/nasa/Open-Source-Catalog). The measurement imports in the table are attributed to their PSI records.

## Architecture and technology

CombusLab uses a **modular monolith** for the dashboard and scientific API. Vercel deploys them together. The Node.js API serves the catalog, trial metadata, series, and exports through same-origin routes backed by read-only PostgreSQL queries. The scientific copilot routes through a Supabase Edge Function. The backend calculates and validates the evidence and citations, while the model selects and orders supported observations. A private, five-minute Supabase cache stores public catalog evidence. Recent conversation context stays in the browser, and the trash button clears it. A server-side backup can return evidence when the Edge Function is unavailable.

Forecast Lab has a dedicated entry point in the same codebase and deployment. It verifies frozen weights, canonical trial traces and independent Python reference vectors before inference. The shared dashboard router does not load a native ML runtime. Forecast and evaluation evidence bypass the catalog cache and remain bound to the active model version.

```mermaid
flowchart LR
  NASA["NASA PSI files"] --> Python["Python data pipeline"]
  Python --> DB["Supabase PostgreSQL"]
  Python -->|Audited temporal windows| Training["Google Colab<br/>GRU/LSTM + Ridge"]
  Training --> Artifacts["Frozen model<br/>and canonical traces"]
  UI["React dashboard"] --> API["Node.js API<br/>Vercel"]
  UI --> Forecast["Forecast API<br/>Node.js numerical inference"]
  Artifacts --> Forecast
  API --> DB
  API --> Edge["Scientific copilot<br/>Supabase Edge Function"]
  Edge --> Models["Groq · Workers AI · Pollinations"]
  Edge -->|Catalog cache| DB
  Edge -->|Verified forecasts and evaluation| Forecast
  classDef navy fill:#111C30,stroke:#82A7FF,color:#F0F6FF
  classDef aqua fill:#1B2A42,stroke:#58E0ED,color:#F0F6FF
  classDef amber fill:#1B2A42,stroke:#F3BE78,color:#F0F6FF
  class NASA,Python,DB,Artifacts navy
  class UI,API,Forecast aqua
  class Edge,Models,Training amber
```

| Layer | Stack |
| --- | --- |
| Front end | React, TypeScript, Vite, React Router, Tailwind CSS, Chart.js, Lucide |
| API and hosting | Node.js 24 locally, Node.js 26 on Vercel Functions |
| Storage and AI | Supabase PostgreSQL, Supabase Edge Functions running Deno, Groq, Cloudflare Workers AI, Pollinations AI |
| Dataset preparation | Python, pandas, NumPy, DuckDB, PyArrow, Pint, Pandera |
| Forecast training and inference | Google Colab, PyTorch, scikit-learn Ridge; portable Node.js recurrent inference |
| Quality and observability | Vitest, Playwright, GitHub Actions, Husky, Python test suites, Sentry |

### AI tools used

| Where | Tools |
| --- | --- |
| Development and iteration | Google Gemini, Anthropic Claude, and OpenAI Codex |
| Copilot at runtime | Groq, Cloudflare Workers AI, and Pollinations AI |
| Forecast models and references | PyTorch-trained LSTM, scikit-learn Ridge, and persistence; exported numerical inference in Node.js |

## Verification

The [software and scientific data quality guide](Changeme_Nasa/docs/quality.md) documents functional coverage, source-specific contracts, original-source reconciliation and the release audit. GitHub Actions checks the small NASA source pipeline and ACME snapshot alongside the dashboard suite.

Forecast Lab's [scientific protocol](forecast/README.md), [training record](forecast/TRAINING.md) and [serving guide](forecast/SERVING.md) document data separation, cross-language parity, release hashes and the replacement refit after a Colab runtime reset. The [release verification](forecast/reports/release-validation.json) records regression coverage and measured public API/copilot checks. Performance observations apply to the tested environment; sparse cold-model observations do not certify a platform cold-start p95.

The latest audited application revision, [da9b736](https://github.com/JersonBee/CombusLab/commit/da9b7362cc9f6cf732fb81b46ad45670f92b00a8), passed [GitHub Actions](https://github.com/JersonBee/CombusLab/actions/runs/50456093335) and production verification. Its [deep interaction audit](forecast/reports/deep-quality-audit.json) follows the earlier [metadata and coverage audit](forecast/reports/quality-follow-up.json). The numerical weights and preprocessing remained unchanged during both reviews.

| Verification layer | Recorded result |
| --- | --- |
| Vitest | **262 passing tests** across 23 files |
| Python data and training contracts | **47 passing tests** |
| Playwright | **41 passing browser tests** in CI |
| Public copilot acceptance | **12 cases** compared with canonical local evidence |
| Numerical compatibility | Three independent Python/Node vectors; maximum absolute difference below **2.35 × 10⁻⁷** |

Counts describe that audited revision. CI also checks TypeScript, the production build, artifact integrity and production dependency advisories. These checks establish the tested behavior, not perfect predictions, exhaustive defect discovery or a spacecraft safety certification.

- **Data preparation.** The pipeline checks source versions and hashes, units, unique trial and timestamp keys, and clock alignment before exporting the synchronized table.
- **API and evidence.** The Vitest suite covers export semantics, chart interpretation, comparisons, citations, conversation follow-ups, and cache fallback. Husky runs it before commits.
- **Chart fidelity.** The [developer guide](Changeme_Nasa/README.md#testing-and-error-monitoring) shows how to compare an API window with the reference DuckDB file, including timestamps, units, readings, and null positions.

Playwright covers applied filters, ranking calculations and rendered chart pixels, resets, exports, copilot context, stale requests, mobile navigation and Notebook notes. Deterministic fixtures exercise behavior independently of NASA availability and AI quotas. GitHub Actions runs the unit and browser suites and production build on pushes to `main` and pull requests.

Failure-path regressions include malformed nested copilot replies, offline retry, timeouts while reading a response, late answers after a selection change, inconsistent evaluation metadata, and repeated gas follow-ups that switch between a window and the overall assessment. Separate chart and conversation resets remain independent.

## What comes next

The next research iteration will investigate development-only error patterns, causal history features, regularization and stability across seeds before considering another model release. This work is planned; no improved neural weights or new accuracy results are included in the current release.

The three original reserved-trial outcomes are already known. Future tuning must remain within the ten development trials; comparisons on the original reserved trials must be labeled as a historical benchmark. A fresh independent evaluation requires new compatible trials. A replacement will be published only if its evidence and serving costs justify it; retaining the current model is an acceptable outcome.

## Run locally

Use Node.js 24. From the repository root, install both packages.

```sh
npm ci --prefix Changeme_Nasa
npm ci --prefix Changeme_Nasa/dashboard
```

Start the API and the front end in separate terminals.

```sh
npm run api --prefix Changeme_Nasa
npm run dev --prefix Changeme_Nasa/dashboard
```

Open `http://localhost:5173`. Vite forwards `/api` requests to port `8787`. The [developer guide](Changeme_Nasa/README.md) covers environment variables, data access, and deployment. The [dataset guide](datasets/README.en.md) covers Python setup and data reproduction.

Run the unit tests and build:

```sh
npm test --prefix Changeme_Nasa/dashboard
npm run build --prefix Changeme_Nasa/dashboard
```

For the complete dashboard check, install the Playwright browser once (`npx playwright install chromium` from `Changeme_Nasa/dashboard`; Windows uses the installed Microsoft Edge), then run:

```sh
npm run test:quality --prefix Changeme_Nasa/dashboard
```

With Python dependencies installed as described in the dataset guide, check data contracts and the frozen numerical release from the repository root:

```sh
python -m quality.check_fast
python -m src.prepare_acme_cld --check
node forecast/check_release.mjs Changeme_Nasa/server/modules/forecast/artifacts
node Changeme_Nasa/dashboard/node_modules/typescript/bin/tsc --project supabase/functions/chart-assistant/tsconfig.json
```

The [serving guide](forecast/SERVING.md) lists optional live API and copilot checks. Those calls consume bounded public API/provider quota and are separate from deterministic CI tests.
