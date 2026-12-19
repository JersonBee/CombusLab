import { beforeAll, afterEach, expect, it, vi } from 'vitest'
import { loadForecastArtifacts } from '../../server/modules/forecast/artifacts.mjs'
import { forecastEvidence, forecastEvaluationEvidence } from '../../../supabase/functions/chart-assistant/forecastEvidence.ts'
import { parseChatRequest } from '../../../supabase/functions/chart-assistant/chatRequest.ts'
import { answerChat } from '../../../supabase/functions/chart-assistant/chat.ts'
import { createEvidenceReader } from '../../../supabase/functions/chart-assistant/retrieval.ts'
import { withCatalogCache } from '../../../supabase/functions/chart-assistant/catalogCache.ts'
import { forecastFixture } from './forecast-fixture.mjs'
import { createForecastEngine } from '../../server/modules/forecast/engine.mjs'
import { conversationHistoryFor, readChatReply } from '../src/assistantConversation.ts'

let engine, selected, result
beforeAll(async () => {
  engine = await loadForecastArtifacts()
  const options = engine.options(), trial = options.trials[0]
  selected = { trial: trial.id, origin_s: trial.coverage.find(row => row.horizon_s === 30).first_origin_s,
    horizon_s: 10, model_version: options.model_version, channel: 'o2' }
  const { channel, ...selection } = selected
  result = engine.generate(selection)
}, 15000)
afterEach(() => vi.unstubAllGlobals())
const ask = (forecast = selected) => parseChatRequest({ message: 'Compare this forecast and explain its errors.',
  context: { currentPage: '/forecast-lab', ...(forecast ? { forecast } : {}) }, conversationHistory: [] })

it('explains canonical measurements and all model errors without an LLM inventing numbers', async () => {
  const read = vi.fn(async () => result)
  const reply = await answerChat(ask(), read, async () => ({ ids: ['F2'], provider: 'test-selection' }))
  expect(reply.status).toBe('ANSWERED')
  expect(reply.subjects).toEqual([selected.trial])
  const text = reply.evidence.map(card => card.text).join(' ')
  for (const required of ['RNN', 'Ridge', 'Persistence', 'MAE', 'RMSE', 'not an input', 'Three reserved trials', 'spacecraft safety']) expect(text).toContain(required)
  expect(reply.citations[0].url).toMatch(/^https:\/\/psi.nasa.gov\//)
  expect(read.mock.calls[0]).toEqual(['forecast', { trial: selected.trial, origin_s: String(selected.origin_s),
    horizon_s: '10', model_version: selected.model_version }])
})

it('rejects ambiguous forecast selections and user-supplied arrays instead of explaining defaults', () => {
  for (const change of [{ origin_s: '30' }, { origin_s: 30.5 }, { horizon_s: 15 }, { model_version: 'stale' },
    { channel: 'temperature' }, { values: [[1, 2]] }, { url: 'https://evil.test' }]) expect(ask({ ...selected, ...change })).toBeUndefined()
})

it('rejects altered curves, metrics, clocks, versions, sources and reference units', () => {
  for (const mutate of [
    v => { v.selection.origin_s++ }, v => { v.provenance.model_version = 'other' },
    v => { v.provenance.source.experiment_id = 'other' }, v => { v.provenance.source.source_url = 'https://evil.test/' },
    v => { v.units.o2 = 'ppm' }, v => { v.predictions.RNN[0].o2 += 1 },
    v => { v.predictions.Ridge[0].time_s += .5 }, v => { v.metrics.models.Persistence.reference_1hz.o2.mae_pp += 1 },
    v => { v.reference_1hz.pop() }, v => { v.history[0].co2 = null },
  ]) {
    const value = structuredClone(result); mutate(value)
    expect(forecastEvidence(value, selected)).toBeUndefined()
  }
})

it('requires Generate after a reset and never borrows a prior conversation forecast', async () => {
  const request = ask(null)
  request.conversationHistory = [{ question: 'Explain this forecast', subjects: [selected.trial] }]
  const read = vi.fn(), select = vi.fn()
  const reply = await answerChat(request, read, select)
  expect(reply.status).toBe('INSUFFICIENT_EVIDENCE')
  expect(reply.answer).toContain('Generate a forecast first')
  expect(read).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled()
})

it('does not substitute gas forecasts for an unsupported requested physical variable', async () => {
  const request = ask(); request.message = 'Predict the temperature in this chart.'
  const read = vi.fn(), select = vi.fn()
  const reply = await answerChat(request, read, select)
  expect(reply.status).toBe('INSUFFICIENT_EVIDENCE')
  expect(reply.answer).toContain('models only O₂ and CO₂')
  expect(read).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled()
})

it('fails closed when canonical forecast evidence does not match the applied window', async () => {
  const select = vi.fn()
  const reply = await answerChat(ask(), async () => ({ ...result, selection: { ...result.selection, origin_s: 0 } }), select)
  expect(reply.status).toBe('INSUFFICIENT_EVIDENCE')
  expect(reply.evidence).toEqual([]); expect(select).not.toHaveBeenCalled()
})

it('fetches forecast evidence with a bounded POST and bypasses catalog-only cache', async () => {
  vi.stubGlobal('Deno', { env: { get: () => 'test-only' } })
  const fetcher = vi.fn(async () => Response.json(result))
  vi.stubGlobal('fetch', fetcher)
  const read = withCatalogCache(createEvidenceReader('https://combuslab.vercel.app'))
  const reply = await answerChat(ask(), read, async () => null)
  expect(reply.status).toBe('ANSWERED'); expect(fetcher).toHaveBeenCalledTimes(1)
  const [url, init] = fetcher.mock.calls[0]
  expect(String(url)).toBe('https://combuslab.vercel.app/api/forecast')
  expect(init.method).toBe('POST'); expect(init.redirect).toBe('error')
  expect(JSON.parse(init.body)).toEqual(result.selection)
  expect(init.body).not.toContain('channel')
})

it('uses the independent 1 Hz scoring reference when a native 5 Hz grid differs', () => {
  const { model, data } = forecastFixture(5)
  for (const trial of Object.values(data.trials)) trial.reference_1hz.forEach(point => { point[0] += .25 })
  const e = createForecastEngine(model, data, {}), selection = { trial: 'final-1', origin_s: 40, horizon_s: 5, model_version: model.version }
  const value = e.generate(selection)
  expect(forecastEvidence(value, { ...selection, channel: 'o2' })?.status).toBe('ANSWERED')
  value.reference_1hz[0].o2 += 1
  expect(forecastEvidence(value, { ...selection, channel: 'o2' })).toBeUndefined()
})

it('answers a CO₂ follow-up from the same canonical window without changing the applied plot', async () => {
  const request = ask(); request.message = 'And CO₂?'
  request.conversationHistory = [{ question: 'Explain this forecast.', subjects: [selected.trial] }]
  const read = vi.fn(async () => result)
  const reply = await answerChat(request, read, async () => null)
  const text = reply.evidence.map(card => card.text).join(' ')
  expect(reply.status).toBe('ANSWERED')
  expect(text).toContain('carbon dioxide (CO₂)')
  expect(text).toContain('chart still plots O2')
  expect(text).toContain('MAE is the average size of a miss')
  expect(read.mock.calls[0][1]).not.toHaveProperty('channel')
  expect(request.context.forecast.channel).toBe('o2')
})

it('compares both gases with distinct evidence identifiers and preserved limitations', async () => {
  const request = ask(); request.message = 'Compare both gases in this forecast.'
  const reply = await answerChat(request, async () => result, async () => null)
  expect(reply.status).toBe('ANSWERED')
  expect(reply.evidence.map(card => card.text).join(' ')).toContain('oxygen (O₂)')
  expect(reply.evidence.map(card => card.text).join(' ')).toContain('carbon dioxide (CO₂)')
  expect(reply.evidence.filter(card => card.kind === 'Comparison')).toHaveLength(6)
  expect(new Set(reply.evidence.map(card => card.id)).size).toBe(reply.evidence.length)
  expect(reply.evidence.filter(card => card.kind === 'Missing information')).toHaveLength(1)
})

it('recognizes the applied trial explicitly and refuses to silently forecast another trial', async () => {
  const request = ask(); request.message = `Explain the forecast for ${selected.trial.toLowerCase()}.`
  const read = vi.fn(async () => result)
  expect((await answerChat(request, read, async () => null)).status).toBe('ANSWERED')
  expect(read.mock.calls.map(call => call[0])).toEqual(['forecast'])
  read.mockClear(); request.message = 'Explain the forecast for PSI-98:S1:r2.'
  expect((await answerChat(request, read, async () => null)).status).toBe('INSUFFICIENT_EVIDENCE')
  expect(read).not.toHaveBeenCalled()
})

const summary = () => ({ ...engine.options(), evaluation: engine.evaluation() })
it('retains a switch to overall scope even when that question starts with And',async()=>{
  const request=ask();request.message='And CO2?'
  request.conversationHistory=[{question:'Explain this window.',subjects:[selected.trial]},
    {question:'And overall?',subjects:[selected.trial]}]
  const read=vi.fn(async endpoint=>endpoint==='forecast-summary'?summary():result)
  const reply=await answerChat(request,read,async()=>null)
  expect(reply.status).toBe('ANSWERED')
  expect(reply.evidence.map(card=>card.text).join(' ')).toContain('held-out normalized MAE')
  expect(read.mock.calls.map(call=>call[0])).toEqual(['forecast','forecast-summary'])
})
it('keeps canonical overall evidence after six follow-ups and accepts its complete rendered contract',async()=>{
  const request=ask();request.message='And CO2?'
  const turn=question=>({question,contextKey:'current',reply:{status:'ANSWERED',subjects:[selected.trial]}})
  request.conversationHistory=conversationHistoryFor([turn('Which model performed best overall?'),
    ...Array.from({length:6},()=>turn('And O2?'))],'current',true)
  const read=vi.fn(async endpoint=>endpoint==='forecast-summary'?summary():result)
  const reply=await answerChat(request,read,async()=>null)
  expect(reply.status).toBe('ANSWERED');expect(readChatReply(reply)).toBe(reply)
  expect(reply.evidence.map(card=>card.text).join(' ')).toContain('held-out normalized MAE')
  expect(read.mock.calls.map(call=>call[0])).toEqual(['forecast','forecast-summary'])
})
it('explains overall performance with recomputed aggregates and channel-specific raw errors', async () => {
  const request = ask(); request.message = 'Which model performed best overall for CO₂?'
  const read = vi.fn(async endpoint => endpoint === 'forecast-summary' ? summary() : result)
  const reply = await answerChat(request, read, async () => null)
  const text = reply.evidence.map(card => card.text).join(' ')
  expect(reply.status).toBe('ANSWERED')
  for (const expected of ['2100 common origins', 'three reserved trials', 'Lowest computed aggregate score: RNN',
    'CO2 at 10 s', 'mean window RMSE', 'not the error of the single plotted window', 'do not establish statistical significance']) expect(text).toContain(expected)
  expect(reply.citations).toHaveLength(3)
  expect(read.mock.calls.map(call => call[0])).toEqual(['forecast', 'forecast-summary'])
})

it('retains overall scope for a gas follow-up and reads summary metadata through the fixed GET endpoint', async () => {
  const request = ask(); request.message = 'And O₂?'
  request.conversationHistory = [{ question: 'Which model is best overall?', subjects: [selected.trial] },
    { question: 'And CO₂?', subjects: [selected.trial] }]
  const reply = await answerChat(request, async endpoint => endpoint === 'forecast-summary' ? summary() : result, async () => null)
  expect(reply.status).toBe('ANSWERED')
  expect(reply.evidence.map(card => card.text).join(' ')).toContain('O2 at 10 s')
  expect(reply.evidence.map(card => card.text).join(' ')).toContain('held-out normalized MAE')
  request.message = 'And this window?'
  const read = vi.fn(async () => result)
  const windowReply = await answerChat(request, read, async () => null)
  expect(windowReply.status).toBe('ANSWERED')
  expect(windowReply.evidence.map(card => card.text).join(' ')).toContain('Applied window:')
  expect(read.mock.calls.map(call => call[0])).toEqual(['forecast'])
  const fetcher = vi.fn(async () => Response.json(summary()))
  vi.stubGlobal('fetch', fetcher)
  await createEvidenceReader('https://combuslab.vercel.app')('forecast-summary', {})
  expect(String(fetcher.mock.calls[0][0])).toBe('https://combuslab.vercel.app/api/forecast')
  expect(fetcher.mock.calls[0][1].method).toBeUndefined()
})

it('rejects mismatched, duplicated or tampered aggregate evidence before involving a provider', async () => {
  for (const mutate of [v => { v.model_version = 'other' }, v => { v.files['evaluation.json'] = '0'.repeat(64) },
    v => { v.evaluation.models.RNN.score += .01 }, v => { v.evaluation.models.Ridge.rows[0].origins++ },
    v => { v.evaluation.models.Persistence.rows[0] = v.evaluation.models.Persistence.rows[1] },
    v => { v.evaluation.common_origins++ }, v => { v.trials[0].source_url = 'https://evil.test/' },
    v => { v.evaluation.models.RNN.rows[0].rmse_pp = -1 }, v => { v.hz = 5 }]) {
    const value = structuredClone(summary()); mutate(value)
    expect(forecastEvaluationEvidence(value, selected, result)).toBeUndefined()
    const request = ask(); request.message = 'Explain the overall model errors.'
    const select = vi.fn()
    const reply = await answerChat(request, async endpoint => endpoint === 'forecast-summary' ? value : result, select)
    expect(reply.status).toBe('INSUFFICIENT_EVIDENCE')
    expect(reply.evidence).toEqual([]); expect(select).not.toHaveBeenCalled()
  }
})
