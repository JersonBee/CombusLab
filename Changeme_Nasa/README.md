# CombusLab developer guide

See the [project overview](../README.md) for the submission summary, feature tour, and NASA sources.

The React/Vite dashboard and Node.js API deploy together. Dashboard opens with a synchronized SAFFIRE series, Discover shows trial details, and Ranking orders investigations by documented scenario matches. Compare shows conditions side by side and overlays compatible measurements. Data Lab provides exports, Safety Insights explains evidence coverage, and Resources links to NASA PSI.

## Architecture and deployment

Use the Git repository root as the Vercel Root Directory so Vercel reads the [root configuration](../vercel.json). One deployment publishes the dashboard and its Node.js functions. Browser requests use relative `/api/*` URLs on the same domain.

The HTTP adapter validates requests and coordinates the catalog, experiments, series and export modules in `server/modules/`. Read operations share a read-only PostgreSQL snapshot. The chart assistant calls the Supabase Edge Function, which holds the provider credentials and serves public requests under a shared quota. Sentry monitors the dashboard and API.

## Local development

From the Git repository root, run `npm ci --prefix Changeme_Nasa` and `npm run api --prefix Changeme_Nasa`. The API listens on port 8787. In a second terminal, run `npm ci --prefix Changeme_Nasa/dashboard` and `npm run dev --prefix Changeme_Nasa/dashboard`. Vite proxies `/api` to the local server.

The API requires `COMBUSLAB_DB_HOST`, `COMBUSLAB_DB_USER`, `COMBUSLAB_DB_PASSWORD`, and `COMBUSLAB_DB_CA`. The CA variable contains the PEM certificate and the user includes the project suffix on the Supabase Session pooler. These values belong in the ignored root `.env` locally and in the server-side environment for deployment.

## Read endpoints

| Request | Response |
|---|---|
| `GET /api/catalog?view=inventory` | Per-investigation trial counts, quantitative coverage and NASA PSI sources. |
| `GET /api/catalog?view=test-days&investigation_id=PSI-21` | Versioned CLD Flame counts by test day and test type, with the NASA PSI source and file checksum. |
| `GET /api/catalog?investigation_id=PSI-25&page=1` | Up to 20 trial records with coverage flags. Optional filters are `q`, `flow_min` and `flow_max` in cm/s. |
| `GET /api/experiment?experiment_id=PSI-25:B10:r11` | BASS-II trial metadata, PSI provenance and six tabular conditions. |
| `GET /api/series?experiment_id=PSI-100:S1:r2&from_s=0&to_s=60` | Synchronized rows with O₂ and CO₂, units, provenance and time in seconds. |
| `GET /api/export?experiment_id=PSI-100:S1:r2&mode=series&channel=o2&from_s=0&to_s=60&format=csv` | The selected channel at native resolution with units and source references. The format can be `csv` or `json`. |
| `GET /api/export?experiment_id=PSI-25:B10:r11&mode=conditions&format=json` | Experimental conditions with units, qualifiers, bounds and provenance. |

The series endpoint accepts windows of up to 60 seconds, orders by epoch and has a maximum response of 5,000 rows. Its `truncated` property indicates when that limit is reached. PostgreSQL bigint values, including epoch milliseconds, are returned as decimal strings.

### ACME source snapshot

The bundled CLD Flame table comes from [NASA PSI-21](https://psi.nasa.gov/physci/repo/data/investigations/PSI-21). The original file is preserved under `datasets/acme/psi-21`. Run `python -m src.prepare_acme_cld` from the repository root to regenerate the API snapshot, or add `--check` to verify it. The importer verifies the NASA file version by checksum and converts the documented year/day-of-year codes to calendar dates. Daily flame counts are shown at investigation level and do not enter the integrated trial totals or time-series comparisons.

## Comparing and exporting

Filter controls keep a draft until **Apply filters** is pressed. Chart channel and interval changes also require **Apply chart parameters**; Data Lab uses **Apply export parameters**. The applied selection is stored in the URL. **Clear filters** preserves the selected trial or comparison pair. **Reset chart** restores O₂ and 0–60 seconds (all test types for ACME counts). **Reset export parameters** restores the trial's first available channel and default window. **Reset evaluation** restores the spacecraft preset in Ranking and Safety Insights. Chat controls clear conversations separately. Notebook observations remain intact when resetting its chart.

Relevance is the rounded percentage of selected criteria that match a representative trial; missing criteria remain in the denominator. All criteria have equal weight because scenario-specific priorities are unvalidated. The documented ±2 percentage-point oxygen and ±2 cm/s airflow tolerances are inclusive. A score can stay unchanged within a tolerance or when another trial becomes the best match. Pressure is unavailable; lunar and Martian gravity differ from flight microgravity. The catalog coverage chart counts all available trials and stays constant across scenarios. Shared evidence logic supplies this explanation to the frontend and copilot.

Open Compare and choose two distinct trial IDs from the catalog. The overlay supports O₂ and CO₂ when both trials have values for the selected channel, the same documented unit, and compatible relative time axes. For a BASS–SAFFIRE pair, the side-by-side table shows the available experimental context and the trial cards cite NASA PSI.

Downloads are per trial. The series links preserve the selected channel and time window. The conditions links export the test observations listed in the card. For CSV, see [export fields](docs/export-fields.md). Unquoted empty CSV fields and JSON nulls represent missing values.

## Scientific copilot

The floating copilot follows the active view and recent conversation. The inline assistant is available on synchronized trial charts. Both interfaces work without an account. The floating panel sends its question and recent subject context through the same-origin `/api/assistant/chat` endpoint. The inline assistant submits the active trial, channel, and time window. The Edge Function rereads the published series, calculates the summary, and asks the first available provider to choose verified observations. An alternate-channel suggestion requires available readings and an explicit click to change the chart.

The frontend uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The `chart-assistant` function uses `COMBUSLAB_ASSISTANT_ORIGINS` for allowed browser origins and `COMBUSLAB_EVIDENCE_ORIGIN` for the deployed scientific API. Groq, Cloudflare Workers AI, and Pollinations credentials stay in Supabase Edge Function secrets.

Apply the public assistant quota and catalog cache migrations before deploying `supabase/functions/chart-assistant` with gateway JWT verification disabled. The service-only quota allows up to 12 AI requests per minute across visitors. The assistant returns the calculated evidence summary when the quota is exhausted or unavailable, or when all providers fail. Publish the Edge Function alongside the Vercel frontend release. A Git push that triggers Vercel does not publish the Edge Function.

### Provider configuration

| Edge Function secrets | Purpose |
|---|---|
| `GROQ_API_KEY` | Groq credential. Override the configured default model with `GROQ_MODEL`. |
| `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` | Cloudflare Workers AI credentials. Override the model with `CLOUDFLARE_MODEL`. |
| `POLLINATIONS_API_KEY` | Pollinations credential. Override the model with `POLLINATIONS_MODEL`. |

The scientific copilot keeps recent subject context in the browser. The service-only Supabase cache keeps public catalog evidence for five minutes. If the cache is unavailable, the Edge Function reads from the source API. When editing shared evidence logic, rebuild the Node.js fallback with `npm run build:assistant --prefix Changeme_Nasa/dashboard`.

## Testing and error monitoring

See the [quality guide](docs/quality.md) for the coverage inventory, dataset contracts, Python checks and full original-source audit. Its fast source checks run separately from the dashboard command below.

Run the full local quality gate from the repository root:

```sh
# One-time browser installation on Linux/macOS (Windows uses installed Edge).
cd Changeme_Nasa/dashboard
npx playwright install --with-deps chromium
npm run test:quality
```

`test:quality` runs Vitest, the production TypeScript/Vite build and Playwright. Playwright builds the application and starts its own production preview server on port 4185 and intercepts evidence and assistant requests with synthetic, deterministic fixtures. No database secrets or AI quota are required. The browser suite exercises draft versus applied state, ranking chart pixels and scores, exports, URL navigation, independent resets, empty/error windows, request races, copilot context, ACME filters and Notebook notes. It also checks the mobile Resources flowchart and fails on unhandled browser errors. Generated traces and failure screenshots are ignored by Git. GitHub Actions runs the same quality gate for pull requests and pushes to `main`, and keeps failure artifacts for seven days. Husky retains the faster unit suite before a local commit.

Deterministic tests check behavior; the reference-data checker below verifies real measurement fidelity separately. After publishing, smoke-test applied values and reset controls against the live API and deploy the updated Edge Function with the frontend. A passing Actions run is visible evidence; enforcing it as a merge requirement requires repository rules.

After generating the reference DuckDB file described in the [dataset guide](../datasets/README.en.md), verify a deployed API window against it from the repository root.

```sh
python Changeme_Nasa/scripts/check_chart.py --base-url https://combuslab.vercel.app
```

The checker compares units, elapsed time, timestamps, values, and null positions with the local reference.

Use Node.js 24. From the Git repository root, run `npm ci --prefix Changeme_Nasa` and `npm ci --prefix Changeme_Nasa/dashboard`. The first command installs the Husky hook for local clones. The hook runs the Vitest suite before a commit. To run it separately, use `npm test --prefix Changeme_Nasa`. The API tests use a simulated database and cover validation, pagination, CSV nulls, and server errors.

| Vercel variable | Purpose |
|---|---|
| `VITE_SENTRY_DSN` | Public DSN of the React project in Sentry. Captures rendering errors and uncaught browser errors. |
| `SENTRY_DSN` | DSN of the Node project. Reports handled API failures with the route and a sanitized database error code. |
| `VITE_SENTRY_ENVIRONMENT`, `SENTRY_ENVIRONMENT` | Optional environment labels. Use distinct labels for production and preview. |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | Optional browser source-map upload. Use the React project slug and keep the token in the build environment as a sensitive variable. |

The dashboard and API run without a DSN. After setting the variables, redeploy and confirm event ingestion in the corresponding Sentry projects. When all upload variables are present, Vite generates hidden source maps and removes them after sending them to Sentry.

## Database bootstrap

`scripts/publish_metadata.py` initializes the `combuslab` schema from the project's synchronized DuckDB file. It requires DuckDB, psycopg, the official Supabase CA and an administrator connection to the database containing `public.nasa_synchronized`. The bootstrap is a one-time transaction, checks the four input row counts and provisions a login with SELECT grants for the four metadata tables and the synchronized readings. It prompts for the administrator password and writes the generated application login to the specified, previously absent local env file. Use `--help` for the file and connection arguments.
