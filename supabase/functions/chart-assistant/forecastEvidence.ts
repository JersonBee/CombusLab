import { hasSafeSource, type ChatContext, type EvidenceCard } from './chatContract.ts'

type Selection = NonNullable<ChatContext['forecast']>
export type ForecastGas = Selection['channel']
type Point = { time_s: number; o2: number; co2: number }
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b))
const format = (value: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(value)

/** Only values fetched afresh from the fixed CombusLab API can enter this function. */
export function forecastEvidence(raw: unknown, selected: Selection, plottedChannel = selected.channel) {
  const value = object(raw), selection = object(value?.selection), model = object(value?.model)
  const provenance = object(value?.provenance), source = object(provenance?.source), units = object(value?.units)
  const metrics = object(value?.metrics), comparisons = object(metrics?.models), predictions = object(value?.predictions)
  if (!value || value.schema !== 'combuslab-forecast-response-v1' || !hash(value.request_id) || !selection ||
      ['trial', 'origin_s', 'horizon_s', 'model_version'].some(key => selection[key] !== selected[key as keyof Selection]) ||
      !model || !['LSTM', 'GRU'].includes(model.kind as string) || ![1, 5].includes(model.hz as number) ||
      ![30, 60].includes(model.history_s as number) || !provenance || provenance.model_version !== selected.model_version ||
      !hash(provenance.manifest_sha256) || !hash(provenance.snapshot_sha256) || !source ||
      source.experiment_id !== selected.trial || !hasSafeSource(source.source_url) ||
      new URL(source.source_url).hostname !== 'psi.nasa.gov' || units?.o2 !== '%' || units?.co2 !== '%' ||
      units?.errors !== 'percentage points' || metrics?.reference_hz !== 1 || metrics?.native_hz !== model.hz ||
      !comparisons || !predictions) return
  const hz = model.hz as number, history = model.history_s as number
  function points(rows: unknown, count: number, start: number, frequency = hz): rows is Point[] {
    return Array.isArray(rows) && rows.length === count && rows.every((item, i) => {
      const point = object(item)
      return point && finite(point.o2) && finite(point.co2) && finite(point.time_s) && close(point.time_s, start + (i + 1) / frequency)
    })
  }
  if (!points(value.history, history * hz, selected.origin_s - history) ||
      !points(value.reference, selected.horizon_s * hz, selected.origin_s) ||
      !points(value.reference_1hz, selected.horizon_s, selected.origin_s, 1)) return
  const reference = value.reference, referenceOneHz = value.reference_1hz, observed = value.history
  const validated: { name: string; points: Point[]; mae: number; rmse: number; endpoint: number }[] = []
  for (const name of ['RNN', 'Ridge', 'Persistence']) {
    const curve = predictions[name], comparison = object(comparisons[name])
    if (!points(curve, selected.horizon_s * hz, selected.origin_s)) return
    for (const cadence of ['reference_1hz', 'native']) for (const gas of ['o2', 'co2'] as const) {
      const reported = object(object(comparison?.[cadence])?.[gas])
      const errors = cadence === 'native' ? reference.map((point, i) => Math.abs(point[gas] - curve[i][gas])) :
        Array.from({ length: selected.horizon_s }, (_, i) => {
          const actual = referenceOneHz[i][gas]
          const predicted = curve.slice(i * hz, (i + 1) * hz).reduce((sum, point) => sum + point[gas], 0) / hz
          return Math.abs(actual - predicted)
        })
      const expected = { mae_pp: errors.reduce((sum, error) => sum + error, 0) / errors.length,
        rmse_pp: Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length),
        endpoint_absolute_error_pp: errors.at(-1)! }
      if (!reported || Object.entries(expected).some(([key, number]) =>
        !finite(reported[key]) || (reported[key] as number) < 0 || !close(reported[key] as number, number))) return
      if (cadence === 'reference_1hz' && gas === selected.channel) validated.push({ name, points: curve,
        mae: expected.mae_pp, rmse: expected.rmse_pp, endpoint: expected.endpoint_absolute_error_pp })
    }
  }
  const citation = { id: source.source_url + '|' + selected.trial, title: 'NASA PSI · SAFFIRE gas measurements',
    url: source.source_url, experimentId: selected.trial, investigationId: selected.trial.split(':')[0], href: '/forecast-lab' }
  const cards: EvidenceCard[] = []
  const add = (kind: EvidenceCard['kind'], text: string) => cards.push({ id: 'F' + (cards.length + 1), kind, text, citations: [citation] })
  const gas = selected.channel, label = gas === 'o2' ? 'oxygen (O₂)' : 'carbon dioxide (CO₂)'
  const lowest = Math.min(...validated.map(row => row.mae))
  const best = validated.filter(row => row.mae === lowest).map(row => row.name).join(' and ')
  add('Measured data', `Applied window: ${selected.trial}, origin ${selected.origin_s} s, horizon ${selected.horizon_s} s, ${label}. ` +
    `The last observed interval mean is ${format(observed.at(-1)![gas])}%; the recorded interval mean at the forecast endpoint is ${format(reference.at(-1)![gas])}%. ` +
    'The recorded future is shown for retrospective evaluation and is not an input to the forecast.' +
    (gas !== plottedChannel ? ` You asked about ${label} in the same applied time window; the chart still plots ${plottedChannel.toUpperCase()}.` : ''))
  for (const result of validated) add('Comparison', `${result.name} on this applied window: MAE ${format(result.mae)}, RMSE ${format(result.rmse)}, ` +
    `endpoint absolute error ${format(result.endpoint)} percentage points against the common 1 Hz reference. ` +
    `Its predicted endpoint interval mean is ${format(result.points.at(-1)![gas])}%. ` +
    (result.name === 'Persistence' ? 'Persistence repeats the last observed value.' : 'This curve is a CombusLab model estimate, not a NASA measurement.') +
    (result.name === 'RNN' ? ` Lowest computed MAE in this gas and window: ${best}. This does not establish overall superiority.` : ''))
  add('Missing information', `Model ${selected.model_version}: ${model.kind}, ${history} seconds of history, ${hz} Hz. ` +
    'MAE is the average size of a miss; RMSE gives larger misses more influence. ' +
    'The full 30-second curve is generated directly; shorter horizons are prefixes. Three reserved trials are available. ' +
    'Window errors do not establish overall model superiority, statistical significance or performance on other experiments. ' +
    'Overlapping windows are not independent experiments. No confidence intervals, causal conclusions or spacecraft safety claims are supported. ' +
    'Missing windows are excluded, not imputed. Draft parameters require Generate before they change the applied chart or time window.')
  return { status: 'ANSWERED' as const, cards, subjects: [selected.trial], missing: '' }
}

/** Verify aggregate evidence independently; never trust a provider's score or winner. */
export function forecastEvaluationEvidence(raw: unknown, selected: Selection, current: unknown,
  channels: Selection['channel'][] = [selected.channel]) {
  const options = object(raw), evaluation = object(options?.evaluation), models = object(evaluation?.models)
  const provenance = object(object(current)?.provenance), files = object(options?.files), expectedFiles = object(provenance?.files)
  const currentModel = object(object(current)?.model)
  if (!options || options.schema !== 'combuslab-forecast-options-v1' || options.model_version !== selected.model_version ||
      ![1, 5].includes(options.hz as number) || options.hz !== currentModel?.hz ||
      ![30, 60].includes(options.history_s as number) || options.history_s !== currentModel?.history_s ||
      options.kind !== currentModel?.kind || ![5, 10, 30].includes(selected.horizon_s) ||
      !provenance || provenance.model_version !== selected.model_version || !hash(options.manifest_sha256) ||
      !hash(options.snapshot_sha256) || options.manifest_sha256 !== provenance.manifest_sha256 ||
      options.snapshot_sha256 !== provenance.snapshot_sha256 || !files || !expectedFiles ||
      !hash(files['evaluation.json']) || files['evaluation.json'] !== expectedFiles['evaluation.json'] ||
      !evaluation || evaluation.status !== 'held_out_evaluation_complete' || evaluation.model_version !== selected.model_version ||
      evaluation.manifest_sha256 !== options.manifest_sha256 || evaluation.snapshot_sha256 !== options.snapshot_sha256 ||
      !Number.isSafeInteger(evaluation.common_origins) || (evaluation.common_origins as number) < 1 ||
      !Array.isArray(options.trials) || options.trials.length !== 3 ||
      !Array.isArray(evaluation.final_trial_ids) || new Set(evaluation.final_trial_ids).size !== 3 || evaluation.final_trial_ids.length !== 3 ||
      !models || Object.keys(models).length !== 3 || !channels.length || channels.length > 2 ||
      new Set(channels).size !== channels.length || channels.some(gas => gas !== 'o2' && gas !== 'co2')) return
  const citations: EvidenceCard['citations'] = [], ids = new Set<string>()
  for (const item of options.trials) {
    const trial = object(item)
    if (!trial || typeof trial.id !== 'string' || ids.has(trial.id) || !evaluation.final_trial_ids.includes(trial.id) ||
        !hasSafeSource(trial.source_url) || new URL(trial.source_url).hostname !== 'psi.nasa.gov') return
    ids.add(trial.id)
    citations.push({ id: trial.source_url + '|' + trial.id, title: 'NASA PSI · SAFFIRE measurements', url: trial.source_url,
      experimentId: trial.id, investigationId: trial.id.split(':')[0], href: '/forecast-lab' })
  }
  if (!ids.has(selected.trial)) return
  const originCounts = new Map<string, number>()
  const verified: { name: string; score: number; raw: string[] }[] = []
  for (const name of ['RNN', 'Ridge', 'Persistence']) {
    const model = object(models[name]), keys = new Set<string>()
    if (!model || !finite(model.score) || model.score < 0 || model.reference_hz !== 1 || model.native_hz !== options.hz ||
        !Array.isArray(model.rows) || model.rows.length !== 18) return
    let normalized = 0
    const rows: { gas: string; horizon_s: number; mae_pp: number; rmse_pp: number }[] = []
    for (const item of model.rows) {
      const row = object(item)
      if (!row || typeof row.trial !== 'string' || !ids.has(row.trial) || !['o2', 'co2'].includes(row.gas as string) ||
          ![5, 10, 30].includes(row.horizon_s as number) || !Number.isSafeInteger(row.origins) || (row.origins as number) < 1 ||
          ['mae_pp', 'rmse_pp', 'endpoint_absolute_error_pp', 'normalized_mae'].some(key => !finite(row[key]) || (row[key] as number) < 0)) return
      const key = `${row.trial}|${row.gas}|${row.horizon_s}`
      if (keys.has(key) || originCounts.has(row.trial) && originCounts.get(row.trial) !== row.origins) return
      keys.add(key); originCounts.set(row.trial, row.origins as number)
      normalized += row.normalized_mae as number
      rows.push(row as typeof rows[number])
    }
    if (!close(normalized / 18, model.score)) return
    verified.push({ name, score: model.score, raw: channels.map(gas => {
      const selectedRows = rows.filter(row => row.gas === gas && row.horizon_s === selected.horizon_s)
      if (selectedRows.length !== 3) throw new Error('Incomplete verified aggregate')
      return `${gas.toUpperCase()} at ${selected.horizon_s} s: mean MAE ${format(selectedRows.reduce((sum, row) => sum + row.mae_pp, 0) / 3)}, ` +
        `mean window RMSE ${format(selectedRows.reduce((sum, row) => sum + row.rmse_pp, 0) / 3)} percentage points`
    }) })
  }
  if ([...originCounts.values()].reduce((sum, count) => sum + count, 0) !== evaluation.common_origins) return
  const best = Math.min(...verified.map(row => row.score)), winners = verified.filter(row => row.score === best).map(row => row.name).join(' and ')
  const cards: EvidenceCard[] = []
  const add = (kind: EvidenceCard['kind'], text: string) => cards.push({ id: 'F' + (cards.length + 1), kind, text, citations })
  add('Derived calculation', `CombusLab evaluated ${evaluation.common_origins} common origins from three reserved trials, after development-only model selection. ` +
    'The dimensionless normalized MAE gives equal weight to trials, both gases and all three horizons, using development-only scales. ' +
    `Lowest computed aggregate score: ${winners}. The raw errors below average the three trials equally for the requested gas and applied ${selected.horizon_s}-second horizon.`)
  for (const model of verified) add('Comparison', `${model.name}: held-out normalized MAE ${format(model.score)}. ${model.raw.join('; ')}. ` +
    'These are aggregate retrospective errors, not the error of the single plotted window.')
  add('Missing information', 'MAE averages absolute misses; RMSE gives larger misses more influence. RMSE here is the mean of per-window RMSEs. ' +
    'Three independent trials and overlapping windows do not establish statistical significance, causal effects or transfer to new spacecraft conditions. ' +
    'A small aggregate difference does not make a model best for every gas, horizon or window. No confidence intervals or safety guarantees are supported.')
  return { status: 'ANSWERED' as const, cards, subjects: [...ids], missing: '' }
}
