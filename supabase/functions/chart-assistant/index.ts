import { withCatalogCache } from './catalogCache.ts'
import { answerChat, emptyReply } from './chat.ts'
import { parseChatRequest } from './chatRequest.ts'
import { createEvidenceReader } from './retrieval.ts'
import { completions, selectScientificEvidence } from './providers.ts'
import { channels, chartObservations, summarizeChart, type Channel } from './evidence.ts'
import { reserveAssistantRequest } from './quota.ts'
import { createAdmission, jsonRequestError, readJsonBody } from '../_shared/requestSecurity.ts'
const admit = createAdmission()
const json = (body: unknown, status = 200) => Response.json(body, { status })

export async function handle(request: Request) {
  const origin = request.headers.get('Origin')
  const allowedOrigins = (Deno.env.get('COMBUSLAB_ASSISTANT_ORIGINS') ?? '').split(',').map((item) => item.trim())
  if (origin && !allowedOrigins.includes(origin)) return json({ error: 'Origin not allowed' }, 403)
  let response: Response
  if (request.method === 'OPTIONS') response = new Response(null, { status: 204 })
  else if (request.method !== 'POST') response = json({ error: 'Use POST' }, 405)
  else {
    const invalid = jsonRequestError(request.headers, allowedOrigins)
    if (invalid) response = json({ error: 'Request rejected' }, invalid)
    else {
      const release = admit()
      if (!release) response = json({ error: 'Assistant busy; retry shortly' }, 429)
      else { try { response = await explain(request) } finally { release() } }
    }
  }
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  if (response.status === 429) response.headers.set('Retry-After', '5')
  if (origin) {
    response.headers.set('Access-Control-Allow-Origin', origin)
    response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    response.headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info')
    response.headers.set('Vary', 'Origin')
  }
  return response
}

async function explain(request: Request) {
  if (request.method !== 'POST') return json({ error: 'Use POST' }, 405)
  const evidenceOrigin = Deno.env.get('COMBUSLAB_EVIDENCE_ORIGIN')
  if (!evidenceOrigin) return json({ error: 'Service not configured' }, 503)

  let chart: Record<string, unknown>
  try {
    chart = await readJsonBody(request.body) as Record<string, unknown>
    if (!chart || typeof chart !== 'object' || Array.isArray(chart)) throw new Error('Invalid payload')
  } catch (error) {
    const status = (error as { status?: number })?.status
    return json({ error: 'Invalid or incomplete JSON' }, status === 408 || status === 413 ? status : 400)
  }
  if (chart.mode === 'chat') {
    const input = parseChatRequest(chart)
    if (!input) return json(emptyReply('ERROR'), 400)
    const reply = await answerChat(input, withCatalogCache(createEvidenceReader(evidenceOrigin)), async (request, evidence) =>
      await reserveAssistantRequest() === 'granted' ? await selectScientificEvidence(request, evidence) : null)
    return json(reply)
  }
  const { experiment_id, channel, from_s, to_s, question } = chart
  if (typeof experiment_id !== 'string' || !/^PSI-(98|99|100):[\w.-]+:r\d+$/.test(experiment_id) ||
    !channels.includes(channel as Channel) || typeof from_s !== 'number' || typeof to_s !== 'number' ||
    !Number.isFinite(from_s) || !Number.isFinite(to_s) || from_s < 0 || to_s < from_s || to_s - from_s > 60 ||
    typeof question !== 'string' || !question.trim() || question.length > 1200) {
    return json({ error: 'Invalid trial, channel, window or question' }, 400)
  }

  try {
    const url = new URL('/api/series', evidenceOrigin)
    url.search = new URLSearchParams({ experiment_id, from_s: String(from_s), to_s: String(to_s) }).toString()
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (response.status === 404) return json({ error: 'Trial not found' }, 404)
    if (!response.ok) return json({ error: 'Evidence service unavailable' }, 502)
    const series = await response.json()
    const summary = summarizeChart(series, channel as Channel)
    if (!summary) {
      return json({ answer: null, reason: 'Insufficient evidence for this window', sources: [series.source] })
    }
    const evidence = { ...summary.evidence, experiment_id, from_s, to_s }
    const observations = chartObservations(evidence)
    const alternates = summary.availableChannels.filter(name => name !== channel)
    const quota = await reserveAssistantRequest()
    const result = quota === 'granted' ? await completions(question.trim(), evidence.channel, observations, alternates) : null
    const fallback = Object.values(observations).join('\n\n')
    return json(result
      ? { ...result, evidence, sources: [series.source] }
      : { answer: fallback, fallback: true, fallback_reason: quota === 'granted' ? 'providers' : quota,
          evidence, sources: [series.source] })
  } catch {
    return json({ error: 'Chart assistant temporarily unavailable' }, 503)
  }
}

if (import.meta.main) Deno.serve(handle)
