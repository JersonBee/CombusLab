import { useEffect, useReducer, useRef, useState } from 'react'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { Play, RotateCcw } from 'lucide-react'
import { useAssistantContext } from '../assistantContext'
import { chartColors, chartTooltip } from '../components/Charts'
import { forecastJson, forecastModels, readForecastOptions, readForecastResult,
  type ForecastOptions, type ForecastResult, type Gas } from '../forecastApi'
import { initialForecastState, parseForecastDraft, reduceForecastState,
  sameForecastSelection, type ForecastDraft } from '../forecastState'

const blank = { trial: '', origin_s: '', horizon_s: '10' }
const number = (value: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 5 }).format(value)
const gasLabel = { o2: 'Oxygen (O₂)', co2: 'Carbon dioxide (CO₂)' }
function defaultsFor(options: ForecastOptions): ForecastDraft {
  const trial = options.trials[0], coverage = trial.coverage.find(item => item.horizon_s === 10)
  return { trial: trial.id, origin_s: String(coverage?.first_origin_s ?? options.history_s), horizon_s: '10' }
}

export function ForecastLab() {
  const [options, setOptions] = useState<ForecastOptions | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [draftGas, setDraftGas] = useState<Gas>('o2')
  const [appliedGas, setAppliedGas] = useState<Gas>('o2')
  const [state, dispatch] = useReducer(reduceForecastState<ForecastResult>, initialForecastState<ForecastResult>(blank))
  const serial = useRef(0), active = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    active.current?.abort()
    setOptions(null); setLoadError(null)
    void forecastJson('GET', controller.signal).then(readForecastOptions).then(value => {
      if (controller.signal.aborted) return
      setOptions(value)
      dispatch({ type: 'reset', token: ++serial.current, defaults: defaultsFor(value) })
      setDraftGas('o2'); setAppliedGas('o2')
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Forecast data is temporarily unavailable.')
    })
    return () => { controller.abort(); active.current?.abort() }
  }, [revision])

  const parsed = options ? parseForecastDraft(state.draft, options.model_version, options.trials.map(trial => trial.id)) : null
  const pendingChanges = state.result && (!parsed?.ok || !sameForecastSelection(parsed.selection, state.applied) || draftGas !== appliedGas)
  const trial = options?.trials.find(item => item.id === state.draft.trial)
  const coverage = trial?.coverage.find(item => item.horizon_s === Number(state.draft.horizon_s))
  async function generate() {
    if (!parsed?.ok || state.pending) return
    active.current?.abort()
    const controller = new AbortController(), token = ++serial.current, gas = draftGas
    active.current = controller
    dispatch({ type: 'start', token, selection: parsed.selection })
    try {
      const result = readForecastResult(await forecastJson('POST', controller.signal, parsed.selection), parsed.selection)
      if (controller.signal.aborted || token !== serial.current) return
      setAppliedGas(gas)
      dispatch({ type: 'resolve', token, result })
    } catch (error) {
      if (!controller.signal.aborted) dispatch({ type: 'reject', token,
        error: error instanceof Error ? error.message : 'The forecast could not be generated. Retry shortly.' })
    }
  }
  function reset() {
    active.current?.abort()
    dispatch({ type: 'reset', token: ++serial.current, defaults: options ? defaultsFor(options) : blank })
    setDraftGas('o2'); setAppliedGas('o2')
  }
  const result = state.result
  useAssistantContext({ currentPage: '/forecast-lab',
    ...(result ? { forecast: { ...result.selection, channel: appliedGas } } : {}) })
  return <section className="space-y-6" aria-label="Forecast Lab">
    <header className="svg-black-panel p-5 md:p-7 space-y-3">
      <p className="text-sm text-muted">SAFFIRE · Experimental time-series models</p>
      <h1 className="svg-page-title">Forecast Lab</h1>
      <p>A little look ahead, with the measurements beside it.</p>
      <p className="text-sm text-muted">Explore O₂ and CO₂ forecasts on three reserved NASA trials. Compare a recurrent network,
        Ridge and a baseline that holds the last reading, then inspect their errors against the recorded future.</p>
    </header>
    {loadError && <div className="svg-subpanel p-5 space-y-3">
      <p role="alert">{loadError}</p>
      <button type="button" className="svg-input px-4 py-2" onClick={() => setRevision(value => value + 1)}>Retry loading the model</button>
    </div>}
    {!options && !loadError && <p role="status">Loading the verified model and trial coverage…</p>}
    {options && <section className="svg-subpanel p-5 space-y-4" aria-label="Forecast parameters">
      <h2 className="svg-section-heading">Choose a recorded window</h2>
      <p className="text-sm">{options.kind} · {options.history_s} seconds of observed history · {options.hz} Hz interval means</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void generate() }}>
        <label className="flex flex-col gap-1">Reserved trial
          <select className="svg-input p-2" value={state.draft.trial} onChange={event => dispatch({ type: 'edit', draft: { ...state.draft, trial: event.target.value } })}>
            {options.trials.map(trial => <option key={trial.id} value={trial.id}>{trial.campaign} · {trial.id}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Forecast origin (elapsed s)
          <input className="svg-input p-2 w-40" type="number" min={options.history_s} max={coverage?.last_origin_s ?? undefined}
            step="1" required value={state.draft.origin_s} aria-describedby="forecast-coverage"
            onChange={event => dispatch({ type: 'edit', draft: { ...state.draft, origin_s: event.target.value } })} />
        </label>
        <label className="flex flex-col gap-1">Horizon
          <select className="svg-input p-2" value={state.draft.horizon_s} onChange={event => dispatch({ type: 'edit', draft: { ...state.draft, horizon_s: event.target.value } })}>
            {[5, 10, 30].map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Plot channel
          <select className="svg-input p-2" value={draftGas} onChange={event => {
            const value = event.target.value
            if (value === 'o2' || value === 'co2') setDraftGas(value)
          }}>
            <option value="o2">Oxygen (O₂)</option><option value="co2">Carbon dioxide (CO₂)</option>
          </select>
        </label>
        <button className="svg-input px-4 py-2 inline-flex items-center gap-2" type="submit" disabled={!parsed?.ok || !!state.pending}>
          <Play size={16} aria-hidden="true" />{state.pending ? 'Generating…' : 'Generate forecast'}
        </button>
        <button className="svg-input px-4 py-2 inline-flex items-center gap-2" type="button" onClick={reset}>
          <RotateCcw size={16} aria-hidden="true" />Reset chart
        </button>
      </form>
      <p id="forecast-coverage" className="text-sm text-muted">{coverage?.eligible_origins
        ? `Complete reference windows are available between ${coverage.first_origin_s} and ${coverage.last_origin_s} elapsed seconds. Windows containing missing readings are excluded.`
        : 'No complete reference windows are available for this selection.'}</p>
      {parsed && !parsed.ok && <p role="alert">{parsed.error}</p>}
      <p className="text-sm text-muted" role="status">{state.pending ? 'Generating the selected window. The applied chart stays visible until the response is verified.'
        : pendingChanges ? 'Changes pending. Generate to apply this window and plot channel.'
        : result ? 'The chart uses the applied parameters shown below.' : 'Generate to apply the selected parameters.'}</p>
    </section>}
    {state.error && <div className="svg-subpanel p-4 space-y-3">
      <p role="alert">{state.error}{result && ' The previous applied forecast is still shown.'}</p>
      <button type="button" className="svg-input px-4 py-2" onClick={() => setRevision(value => value + 1)}>
        Reload model and trials
      </button>
    </div>}
    {!result ? <section className="svg-subpanel p-6 space-y-2" aria-label="Forecast workspace">
      <h2 className="svg-section-heading">Your next few seconds go here</h2>
      <p>Choose an origin and generate a forecast. The measured reference and all three model comparisons appear together.</p>
    </section> : <section className="svg-subpanel p-5 space-y-5" aria-label="Applied forecast results" aria-busy={!!state.pending}>
      <h2 className="svg-section-heading">{gasLabel[appliedGas]} · {result.provenance.source.campaign}</h2>
      <p className="text-sm">Applied · <code>{result.selection.trial}</code> · origin {result.selection.origin_s} s · horizon {result.selection.horizon_s} s</p>
      <ForecastChart result={result} gas={appliedGas} />
      <p className="text-sm text-muted">Lines connect interval means, timestamped at the end of each interval. Dashed curves are model estimates.
        The measured future is displayed after generation. Negative instrument baselines and estimates remain visible.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <caption className="text-left mb-2">{gasLabel[appliedGas]} errors in percentage points · common 1 Hz measurement reference</caption>
          <thead><tr>{['Model', 'MAE', 'RMSE', 'Endpoint error'].map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
          <tbody>{forecastModels.map(name => {
            const errors = result.metrics.models[name].reference_1hz[appliedGas]
            return <tr key={name}><th scope="row" className="p-2">{name === 'RNN' ? `${result.model.kind} (RNN)` : name}</th>
              <td className="p-2">{number(errors.mae_pp)}</td><td className="p-2">{number(errors.rmse_pp)}</td>
              <td className="p-2">{number(errors.endpoint_absolute_error_pp)}</td></tr>
          })}</tbody>
        </table>
      </div>
      <p className="text-sm text-muted">MAE is the average size of a miss. RMSE gives larger misses more influence.
        Endpoint error checks the final interval. Lower values mean a closer match for this window.</p>
      <details><summary className="cursor-pointer">Inspect the forecast values</summary>
        <div className="overflow-auto max-h-80 mt-3"><table className="w-full text-left text-sm">
          <caption className="text-left">{gasLabel[appliedGas]} interval means (%)</caption>
          <thead><tr>{['Elapsed s', 'Measured', ...forecastModels].map(label => <th scope="col" className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{result.reference.map((point, index) => <tr key={point.time_s}>
            <th scope="row" className="p-2">{number(point.time_s)}</th><td className="p-2">{number(point[appliedGas])}</td>
            {forecastModels.map(name => <td key={name} className="p-2">{number(result.predictions[name][index][appliedGas])}</td>)}
          </tr>)}</tbody>
        </table></div>
      </details>
      <details><summary className="cursor-pointer">Method and traceability</summary><div className="mt-3 space-y-3 text-sm">
        <p>A single direct 30-second curve is generated from observed history. Shorter horizons use its prefixes.
          Ridge uses the same history; persistence holds its final reading. Errors compare both cadences against the same 1 Hz measurements.</p>
        <p>Model selection used ten development trials. Three complete trials were reserved for evaluation.
          Overlapping windows are correlated and do not add independent experiments.</p>
        <p><a className="resource-link" href={result.provenance.source.source_url}>NASA PSI source</a> ·
          <a className="resource-link" href={'https://doi.org/' + result.provenance.source.source_doi}> Dataset DOI</a></p>
        <dl className="break-all space-y-2"><div><dt>Model version</dt><dd><code>{result.selection.model_version}</code></dd></div>
          <div><dt>Source snapshot</dt><dd><code>{result.provenance.snapshot_sha256}</code></dd></div>
          <div><dt>Scientific manifest</dt><dd><code>{result.provenance.manifest_sha256}</code></dd></div>
          <div><dt>Request identity</dt><dd><code>{result.request_id}</code></dd></div></dl>
      </div></details>
      {result.warnings.map(warning => <p key={warning} className="text-sm text-muted">{warning}</p>)}
    </section>}
    {options?.evaluation && <section className="svg-subpanel p-5 space-y-4" aria-label="Held-out evaluation">
      <h2 className="svg-section-heading">Before this window: the reserved-trial check</h2>
      <p className="text-sm">All three models were evaluated on the same {options.evaluation.common_origins.toLocaleString('en-US')} forecast origins
        from three reserved trials, after model selection on ten development trials. Lower errors are better.</p>
      <div className="overflow-x-auto"><table className="w-full text-left">
        <caption className="text-left">Held-out normalized MAE · dimensionless</caption>
        <thead><tr><th scope="col" className="p-2">Model</th><th scope="col" className="p-2">Equal-weight score</th></tr></thead>
        <tbody>{forecastModels.map(name => <tr key={name}><th scope="row" className="p-2">{name === 'RNN' ? `${options.kind} (RNN)` : name}</th>
          <td className="p-2">{number(options.evaluation!.models[name].score)}</td></tr>)}</tbody>
      </table></div>
      <p className="text-sm text-muted">Each trial, gas and horizon has equal weight. Errors are scaled using development data only.
        A small difference in this score is descriptive; it does not establish statistical significance or performance on other experiments.
        The applied-window errors above can favor a different model.</p>
      <details><summary className="cursor-pointer">Inspect errors by trial, gas and horizon</summary>
        <div className="overflow-auto max-h-96 mt-3"><table className="w-full text-left text-sm">
          <caption className="text-left">Common 1 Hz reference · errors in percentage points</caption>
          <thead><tr>{['Model', 'Trial', 'Gas', 'Horizon (s)', 'MAE', 'RMSE', 'Endpoint error'].map(label =>
            <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{forecastModels.flatMap(name => options.evaluation!.models[name].rows.map(row =>
            <tr key={`${name}-${row.trial}-${row.gas}-${row.horizon_s}`}>
              <th scope="row" className="p-2">{name}</th><td className="p-2">{row.trial}</td><td className="p-2">{row.gas.toUpperCase()}</td>
              <td className="p-2">{row.horizon_s}</td><td className="p-2">{number(row.mae_pp)}</td>
              <td className="p-2">{number(row.rmse_pp)}</td><td className="p-2">{number(row.endpoint_absolute_error_pp)}</td>
            </tr>))}</tbody>
        </table></div>
        <p className="text-sm mt-3">Each cell averages per-origin errors within one trial. RMSE is the mean of window RMSEs.
          Windows overlap, so the origin count is not a count of independent experiments.</p>
      </details>
    </section>}
  </section>
}

function ForecastChart({ result, gas }: { result: ForecastResult; gas: Gas }) {
  const points = (rows: ForecastResult['history']) => rows.map(row => ({ x: row.time_s, y: row[gas] }))
  const colors = [chartColors.cyan, chartColors.orbital, chartColors.muted]
  const options: ChartOptions<'line'> = { responsive: true, maintainAspectRatio: false, animation: false, parsing: false, locale: 'en-US',
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    plugins: { legend: { labels: { color: chartColors.text } }, tooltip: chartTooltip },
    scales: { x: { type: 'linear', title: { display: true, text: 'Elapsed seconds', color: chartColors.text },
      ticks: { color: chartColors.muted }, grid: { color: chartColors.grid } },
      y: { title: { display: true, text: `${gasLabel[gas]} (%)`, color: chartColors.text },
        ticks: { color: chartColors.muted }, grid: { color: chartColors.grid } } } }
  const datasets = [{ label: 'NASA measurements', data: points([...result.history, ...result.reference]),
    borderColor: chartColors.text, borderWidth: 2, pointRadius: 0, borderDash: [] },
    ...forecastModels.map((name, index) => ({ label: name === 'RNN' ? `${result.model.kind} estimate` : name,
      data: points(result.predictions[name]), borderColor: colors[index], borderWidth: 2, pointRadius: 0,
      borderDash: [[8, 4], [4, 4], [1, 4]][index] }))]
  return <div className="h-80 md:h-96 min-w-0"><Line options={options} data={{ datasets }} role="img"
    aria-label={`${gasLabel[gas]} measured history, future reference and three model estimates for ${result.selection.trial}`} /></div>
}
