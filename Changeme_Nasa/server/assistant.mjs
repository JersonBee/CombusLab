import { Readable } from 'node:stream'
import { answerChat, emptyReply, parseChatRequest, jsonRequestError, createAdmission, readJsonBody, createEvidenceReader } from './generated/assistant-evidence.mjs'
import { readSnapshot } from './db.mjs'
import { readEvidence, readInventory } from './modules/catalog.mjs'
import { findExperiment, readConditions } from './modules/experiments.mjs'
import { readSeries } from './modules/series.mjs'
import cldFlame from './data/psi-21.json' with { type: 'json' }

const errorReply = emptyReply('ERROR')
const admit = createAdmission()

function allowedOrigins() {
  return ['https://combuslab.vercel.app',
    ...(process.env.COMBUSLAB_ASSISTANT_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean),
    ...(process.env.VERCEL_URL ? ['https://' + process.env.VERCEL_URL] : []),
    ...(process.env.NODE_ENV !== 'production' ? [5173, 4173, 4185, 8787].flatMap(port =>
      ['http://localhost:' + port, 'http://127.0.0.1:' + port]) : []),
  ]
}

function readLocalEvidence(endpoint, params) {
  if (endpoint === 'forecast' || endpoint === 'forecast-summary') {
    // Fixed server-owned destination; never accept a model URL from chat input.
    const origin = process.env.NODE_ENV === 'production' ? 'https://combuslab.vercel.app' : 'http://127.0.0.1:8787'
    return createEvidenceReader(origin)(endpoint, params)
  }
  if (endpoint === 'catalog' && params.view === 'test-days') {
    return params.investigation_id === cldFlame.investigation_id ? cldFlame : null
  }
  return readSnapshot(async db => {
    if (endpoint === 'catalog') {
      if (params.view === 'inventory') return readInventory(db)
      if (params.view === 'evidence') return readEvidence(db)
      return null
    }
    const id = params.experiment_id
    const experiment = await findExperiment(db, id)
    if (!experiment) return null
    if (endpoint === 'experiment') return readConditions(db, experiment, id)
    if (endpoint === 'series') return readSeries(db, experiment, { id, from: Number(params.from_s), to: Number(params.to_s) })
    return null
  })
}

async function askEdge(input) {
  const origin = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  if (!origin) return null
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  try {
    const upstream = await fetch(new URL('/functions/v1/chart-assistant', origin), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: { 'Content-Type': 'application/json', ...(key ? { apikey: key } : {}) },
      body: JSON.stringify({ ...input, mode: 'chat' }),
    })
    if (!upstream.ok) {
      await upstream.body?.cancel()
      return null
    }
    const reply = await upstream.json()
    if (['ANSWERED', 'OUT_OF_SCOPE', 'INSUFFICIENT_EVIDENCE'].includes(reply?.status) &&
        typeof reply.answer === 'string' && Array.isArray(reply.evidence) &&
        Array.isArray(reply.citations) && Array.isArray(reply.subjects)) return reply
  } catch {
    // Recover the same structured evidence when the Edge Function is unavailable.
  }
  return null
}

export async function handleAssistant(request, response) {
  const send = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify(body))
  }
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    return send(405, errorReply)
  }
  const headers = new Headers(Object.entries(request.headers ?? {}).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name, value]] : []))
  const invalid = jsonRequestError(headers, allowedOrigins(), true)
  if (invalid) return send(invalid, errorReply)
  const release = admit()
  if (!release) {
    response.setHeader('Retry-After', '5')
    return send(429, emptyReply('ERROR', 'The assistant is busy. Retry shortly.'))
  }
  try {
    let input
    try {
      input = parseChatRequest(await readJsonBody(Readable.toWeb(request)))
    } catch (error) {
      return send([408, 413].includes(error?.status) ? error.status : 400, errorReply)
    }
    if (!input) return send(400, errorReply)

    const reply = await askEdge(input) ?? await answerChat(input, readLocalEvidence, async () => null)
    return send(reply.status === 'ERROR' ? 503 : 200, reply)
  } finally { release() }
}
