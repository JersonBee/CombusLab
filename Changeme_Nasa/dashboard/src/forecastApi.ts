import { sameForecastSelection, type ForecastSelection } from './forecastState'

export type Gas = 'o2' | 'co2'
export const forecastModels = ['RNN', 'Ridge', 'Persistence'] as const
export type ForecastModel = typeof forecastModels[number]
export type ForecastPoint = { time_s: number; o2: number; co2: number }
export type GasErrors = { mae_pp: number; rmse_pp: number; endpoint_absolute_error_pp: number }
export type ForecastEvaluation = {
  status: 'held_out_evaluation_complete'; model_version: string; final_trial_ids: string[]; common_origins: number
  models: Record<ForecastModel, { score: number; rows: (GasErrors & { trial: string; gas: Gas; horizon_s: number; normalized_mae: number })[] }>
}
export type ForecastOptions = {
  model_version: string; kind: 'GRU' | 'LSTM'; hz: 1 | 5; history_s: 30 | 60
  trials: { id: string; campaign: string; end_s: number; source_url: string;
    coverage: { horizon_s: number; eligible_origins: number; first_origin_s: number | null; last_origin_s: number | null }[] }[]
  evaluation?: ForecastEvaluation
}
export type ForecastResult = {
  schema: 'combuslab-forecast-response-v1'; request_id: string; selection: ForecastSelection
  model: { kind: 'GRU' | 'LSTM'; hz: 1 | 5; history_s: 30 | 60 }
  history: ForecastPoint[]; reference: ForecastPoint[]; reference_1hz: ForecastPoint[]; predictions: Record<ForecastModel, ForecastPoint[]>
  metrics: { reference_hz: 1; native_hz: 1 | 5; models: Record<ForecastModel,
    { reference_1hz: Record<Gas, GasErrors>; native: Record<Gas, GasErrors> }> }
  provenance: { model_version: string; manifest_sha256: string; snapshot_sha256: string;
    source: { source_url: string; source_doi: string; campaign: string } }
  warnings: string[]
}
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const oneOf = <T extends string | number>(value: unknown, values: readonly T[]): value is T => values.some(v => v === value)
const sourceLink = (value: unknown) => typeof value === 'string' && value.startsWith('https://psi.nasa.gov/')
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export function readForecastOptions(value: unknown): ForecastOptions {
  const v = record(value)
  if (!v || v.schema !== 'combuslab-forecast-options-v1' || typeof v.model_version !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(v.model_version) || !oneOf(v.kind, ['GRU', 'LSTM']) ||
    !oneOf(v.hz, [1, 5]) || !oneOf(v.history_s, [30, 60]) || !Array.isArray(v.trials) || v.trials.length !== 3) {
    throw new Error('The available forecast model could not be verified.')
  }
  const ids = new Set()
  for (const entry of v.trials) {
    const trial = record(entry)
    if (!trial || typeof trial.id !== 'string' || !trial.id || ids.has(trial.id) || typeof trial.campaign !== 'string' ||
      !finite(trial.end_s) || trial.end_s <= 0 || !sourceLink(trial.source_url) || !Array.isArray(trial.coverage) || trial.coverage.length !== 3) {
      throw new Error('The reserved-trial coverage could not be verified.')
    }
    ids.add(trial.id)
    const horizons = new Set()
    for (const item of trial.coverage) {
      const c = record(item)
      if (!c || !oneOf(c.horizon_s, [5, 10, 30]) || horizons.has(c.horizon_s) ||
        !Number.isSafeInteger(c.eligible_origins) || (c.eligible_origins as number) < 0 ||
        ((c.eligible_origins as number) > 0 && (!Number.isSafeInteger(c.first_origin_s) || !Number.isSafeInteger(c.last_origin_s) ||
          (c.first_origin_s as number) < v.history_s || (c.last_origin_s as number) < (c.first_origin_s as number) ||
          (c.last_origin_s as number) + c.horizon_s > trial.end_s ||
          (c.eligible_origins as number) > (c.last_origin_s as number) - (c.first_origin_s as number) + 1)) ||
        (c.eligible_origins === 0 && (c.first_origin_s !== null || c.last_origin_s !== null))) {
        throw new Error('The forecast horizon coverage could not be verified.')
      }
      horizons.add(c.horizon_s)
    }
  }
  if ('evaluation' in v) {
    const evaluation = record(v.evaluation), models = record(evaluation?.models)
    if (!evaluation || evaluation.status !== 'held_out_evaluation_complete' || evaluation.model_version !== v.model_version ||
      !Array.isArray(evaluation.final_trial_ids) || evaluation.final_trial_ids.length !== 3 ||
      new Set(evaluation.final_trial_ids).size !== 3 || evaluation.final_trial_ids.some(id => !ids.has(id)) ||
      !Number.isSafeInteger(evaluation.common_origins) || (evaluation.common_origins as number) < 1 || !models ||
      !hash(v.manifest_sha256) || !hash(v.snapshot_sha256) ||
      evaluation.manifest_sha256 !== v.manifest_sha256 || evaluation.snapshot_sha256 !== v.snapshot_sha256) {
      throw new Error('The held-out evaluation does not match the available model.')
    }
    const originCounts = new Map<unknown, number>()
    for (const name of forecastModels) {
      const model = record(models[name]), keys = new Set<string>()
      if (!model || !finite(model.score) || model.score < 0 || !Array.isArray(model.rows) || model.rows.length !== 18 ||
        model.reference_hz !== 1 || model.native_hz !== v.hz) {
        throw new Error('The held-out model comparison is incomplete.')
      }
      let score = 0
      for (const item of model.rows) {
        const row = record(item)
        if (!row || !ids.has(row.trial) || !oneOf(row.gas, ['o2', 'co2']) || !oneOf(row.horizon_s, [5, 10, 30]) ||
          ['mae_pp', 'rmse_pp', 'endpoint_absolute_error_pp', 'normalized_mae'].some(key => !finite(row[key]) || (row[key] as number) < 0)) {
          throw new Error('The held-out errors could not be verified.')
        }
        const key = `${row.trial}|${row.gas}|${row.horizon_s}`
        if (keys.has(key)) throw new Error('The held-out comparison contains repeated windows.')
        if (!Number.isSafeInteger(row.origins) || (row.origins as number) < 1 ||
          (originCounts.has(row.trial) && originCounts.get(row.trial) !== row.origins)) {
          throw new Error('The held-out origin counts are inconsistent.')
        }
        originCounts.set(row.trial, row.origins as number)
        keys.add(key); score += row.normalized_mae as number
      }
      if (Math.abs(score / 18 - model.score) > 1e-9 * (1 + model.score)) throw new Error('The held-out aggregate is inconsistent.')
    }
    if ([...originCounts.values()].reduce((sum, count) => sum + count, 0) !== evaluation.common_origins) {
      throw new Error('The held-out origin total is inconsistent.')
    }
  }
  return value as ForecastOptions
}

export function readForecastResult(value: unknown, requested: ForecastSelection): ForecastResult {
  const v = record(value), selection = record(v?.selection), model = record(v?.model)
  const provenance = record(v?.provenance), source = record(provenance?.source), units = record(v?.units)
  if (!v || v.schema !== 'combuslab-forecast-response-v1' || !hash(v.request_id) ||
    !selection || !sameForecastSelection(selection as ForecastSelection, requested) || !model ||
    !oneOf(model.kind, ['GRU', 'LSTM']) || !oneOf(model.hz, [1, 5]) || !oneOf(model.history_s, [30, 60]) ||
    !provenance || provenance.model_version !== requested.model_version || !hash(provenance.manifest_sha256) ||
    !hash(provenance.snapshot_sha256) || !source || !sourceLink(source.source_url) ||
    typeof source.source_doi !== 'string' || typeof source.campaign !== 'string' ||
    units?.o2 !== '%' || units?.co2 !== '%' || units?.errors !== 'percentage points') {
    throw new Error('The forecast response did not match its verified request and source.')
  }
  const hz = model.hz
  const points = (rows: unknown, count: number, start: number, frequency = hz) => {
    if (!Array.isArray(rows) || rows.length !== count) return false
    return rows.every((value, i) => {
      const p = record(value)
      return p && finite(p.time_s) && finite(p.o2) && finite(p.co2) &&
        Math.abs(p.time_s - (start + (i + 1) / frequency)) < 1e-6
    })
  }
  const count = requested.horizon_s * model.hz, predictions = record(v.predictions)
  if (!points(v.history, model.history_s * model.hz, requested.origin_s - model.history_s) ||
    !points(v.reference, count, requested.origin_s) || !points(v.reference_1hz, requested.horizon_s, requested.origin_s, 1) || !predictions ||
    forecastModels.some(name => !points(predictions[name], count, requested.origin_s))) {
    throw new Error('The forecast curves contain incomplete or misaligned measurements.')
  }
  const metrics = record(v.metrics), comparisons = record(metrics?.models)
  if (!metrics || metrics.reference_hz !== 1 || metrics.native_hz !== model.hz || !comparisons) {
    throw new Error('The forecast comparison could not be verified.')
  }
  for (const name of forecastModels) for (const cadence of ['reference_1hz', 'native']) {
    const gases = record(record(comparisons[name])?.[cadence])
    for (const gas of ['o2', 'co2']) {
      const errors = record(gases?.[gas])
      if (!errors || ['mae_pp', 'rmse_pp', 'endpoint_absolute_error_pp'].some(key => !finite(errors[key]) || (errors[key] as number) < 0)) {
        throw new Error('The forecast error metrics contain an invalid value.')
      }
      const channel = gas as Gas, curve = predictions[name] as ForecastPoint[]
      const actual = (cadence === 'native' ? v.reference : v.reference_1hz) as ForecastPoint[]
      const differences = actual.map((point, index) => {
        const predicted = cadence === 'native' ? curve[index][channel] : curve.slice(index * hz, (index + 1) * hz)
          .reduce((sum, entry) => sum + entry[channel], 0) / hz
        return Math.abs(point[channel] - predicted)
      })
      const expected = { mae_pp: differences.reduce((sum, error) => sum + error, 0) / differences.length,
        rmse_pp: Math.sqrt(differences.reduce((sum, error) => sum + error ** 2, 0) / differences.length),
        endpoint_absolute_error_pp: differences.at(-1)! }
      if (Object.entries(expected).some(([key, value]) => Math.abs((errors[key] as number) - value) > 1e-9 * (1 + value))) {
        throw new Error('The reported errors do not match the forecast curves and measurements.')
      }
    }
  }
  if (!Array.isArray(v.warnings) || v.warnings.some(item => typeof item !== 'string')) throw new Error('Missing forecast limitations.')
  return value as ForecastResult
}

export async function forecastJson(method: 'GET' | 'POST', signal: AbortSignal, selection?: ForecastSelection): Promise<unknown> {
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException('Forecast data is taking longer than expected. Retry shortly.', 'TimeoutError')), 12000)
  try {
    const response = await fetch('/api/forecast', { method, signal: controller.signal, cache: 'no-store',
      ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection) } : {}) })
    let value: unknown
    try { value = await response.json() }
    catch (error) {
      if (controller.signal.aborted) throw error
      throw new Error('The forecast service returned an unreadable response. Retry shortly.')
    }
    if (!response.ok) {
      const error = record(record(value)?.error)
      throw new Error(typeof error?.message === 'string' ? error.message.slice(0, 300) : 'Forecast data is temporarily unavailable. Retry shortly.')
    }
    return value
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason
    if (error instanceof TypeError) throw new Error('The forecast service could not be reached. Check your connection and retry.')
    throw error
  } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel) }
}
