import { hasSafeSource, type ChatContext, type EvidenceCard } from './chatContract.ts'

type Selection = NonNullable<ChatContext['forecast']>
type Point = { time_s: number; o2: number; co2: number }
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b))
const format = (value: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(value)

/** Only values fetched afresh from the fixed CombusLab API can enter this function. */
export function forecastEvidence(raw: unknown, selected: Selection) {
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
  add('Measured data', `Applied window: ${selected.trial}, origin ${selected.origin_s} s, horizon ${selected.horizon_s} s, ${label}. ` +
    `The last observed interval mean is ${format(observed.at(-1)![gas])}%; the recorded interval mean at the forecast endpoint is ${format(reference.at(-1)![gas])}%. ` +
    'The recorded future is shown for retrospective evaluation and is not an input to the forecast.')
  for (const result of validated) add('Comparison', `${result.name} on this applied window: MAE ${format(result.mae)}, RMSE ${format(result.rmse)}, ` +
    `endpoint absolute error ${format(result.endpoint)} percentage points against the common 1 Hz reference. ` +
    `Its predicted endpoint interval mean is ${format(result.points.at(-1)![gas])}%. ` +
    (result.name === 'Persistence' ? 'Persistence repeats the last observed value.' : 'This curve is a CombusLab model estimate, not a NASA measurement.'))
  add('Missing information', `Model ${selected.model_version}: ${model.kind}, ${history} seconds of history, ${hz} Hz. ` +
    'The full 30-second curve is generated directly; shorter horizons are prefixes. Three reserved trials are available. ' +
    'Window errors do not establish overall model superiority, statistical significance or performance on other experiments. ' +
    'Overlapping windows are not independent experiments. No confidence intervals, causal conclusions or spacecraft safety claims are supported. ' +
    'Missing windows are excluded, not imputed. Draft parameter changes require Generate before they change this explanation.')
  return { status: 'ANSWERED' as const, cards, subjects: [selected.trial], missing: '' }
}
