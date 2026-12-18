import { Readable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { createAdmission, jsonRequestError, readJsonBody } from '../../../supabase/functions/_shared/requestSecurity.ts'
import { handleAssistant } from '../../server/assistant.mjs'
import { handle } from '../../../supabase/functions/chart-assistant/index.ts'
import { readFileSync } from 'node:fs'
import { readCatalog } from '../../server/modules/catalog.mjs'
import { createServer } from 'node:http'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const trusted = 'https://combuslab.vercel.app'
it.each([
  [{ origin: 'https://combuslab.vercel.app.evil.test', 'content-type': 'application/json' }, 403],
  [{ origin: 'null', 'content-type': 'application/json' }, 403],
  [{ 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, 403],
  [{ 'content-type': 'text/plain' }, 415],
  [{ 'content-type': 'application/x-www-form-urlencoded' }, 415],
  [{ 'content-type': 'application/json', 'content-length': '8193' }, 413],
  [{ 'content-type': 'application/json', 'content-length': '-1' }, 413],
])('rejects a forged browser or invalid JSON transport before any provider work: %j', (headers, status) => {
  expect(jsonRequestError(new Headers(headers), [trusted])).toBe(status)
})
it('allows configured cross-origin Edge JSON while the same-origin proxy blocks it', () => {
  const headers = new Headers({ origin: trusted, 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'cross-site' })
  expect(jsonRequestError(headers, [trusted])).toBeNull()
  expect(jsonRequestError(headers, [trusted], true)).toBe(403)
  expect(jsonRequestError(new Headers({ 'content-type': 'application/json' }), [])).toBeNull()
})
it('bounds concurrency and replenishes a finite bucket without double-release capacity leaks', () => {
  let time = 0
  const admit = createAdmission(2, 1, () => time)
  const first = admit()
  expect(admit()).toBeNull()
  first(); first()
  const second = admit()
  expect(second).toBeTypeOf('function')
  second()
  expect(admit()).toBeNull()
  time = 30000
  expect(admit()).toBeTypeOf('function')
})
it('protects the Node proxy before parsing bodies or forwarding to the Edge', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  for (const [headers, status] of [
    [{ origin: 'https://evil.test', 'content-type': 'application/json' }, 403],
    [{ 'content-type': 'text/plain' }, 415],
    [{ 'content-type': 'application/json', 'content-length': '9000' }, 413],
  ]) {
    const request = Object.assign(Readable.from(['{}']), { method: 'POST', headers })
    const response = { writeHead: vi.fn(), setHeader: vi.fn(), end: vi.fn() }
    await handleAssistant(request, response)
    expect(response.writeHead).toHaveBeenCalledWith(status, expect.any(Object))
  }
  expect(fetcher).not.toHaveBeenCalled()
})
it('rejects untyped and oversized Edge writes, including chunked bodies, without evidence requests', async () => {
  vi.stubGlobal('Deno', { env: { get: name => name === 'COMBUSLAB_EVIDENCE_ORIGIN' ? trusted : undefined } })
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  for (const [type, body, expected] of [['text/plain', '{}', 415], ['application/json', ' '.repeat(8193), 413]]) {
    const response = await handle(new Request('https://edge.test', { method: 'POST', headers: { 'content-type': type }, body }))
    expect(response.status).toBe(expected)
  }
  expect(fetcher).not.toHaveBeenCalled()
})
it('ships frame, content sniffing and capability restrictions before Vercel routing', () => {
  const config = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'))
  expect(config.routes[0].headers).toMatchObject({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' })
  expect(config.routes[0].headers['Content-Security-Policy']).toContain("frame-ancestors 'none'")
  expect(config.routes[0].continue).toBe(true)
})
it('keeps a SQL injection payload in bound search values and out of the query structure', async () => {
  const query = vi.fn(async () => ({ rows: [] }))
  const payload = "' OR 1=1; DROP TABLE combuslab.experiment_catalog; --"
  await readCatalog({ query }, { study: '', query: payload, flowMin: 0, flowMax: 40, page: 1, coverage: 'series' })
  const [sql, values] = query.mock.calls[0]
  expect(sql).not.toContain(payload)
  expect(values[2]).toBe(payload)
  expect(sql).toContain('lower($3)')
  expect(values.slice(3)).toEqual([0, 40, 21, 0])
})
it('cancels an indefinitely stalled body within its deadline', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  const body = new ReadableStream({ cancel })
  const pending = expect(readJsonBody(body, 10)).rejects.toMatchObject({ status: 408 })
  await vi.advanceTimersByTimeAsync(11)
  await pending
  expect(cancel).toHaveBeenCalledTimes(1)
})
it('enforces the cumulative limit across streamed chunks and decodes split Unicode safely', async () => {
  const oversized = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(5000)); c.enqueue(new Uint8Array(4000)); c.close() } })
  await expect(readJsonBody(oversized)).rejects.toMatchObject({ status: 413 })
  const bytes = new TextEncoder().encode('{"question":"O₂"}')
  const split = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close() } })
  expect(await readJsonBody(split)).toEqual({ question: 'O₂' })
})
it('keeps legitimate public HTTP JSON usable while rejecting forged browser writes', async () => {
  vi.stubEnv('SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_URL', '')
  const server = createServer(handleAssistant)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const url = 'http://127.0.0.1:' + server.address().port
    const options = { method: 'POST', headers: { 'content-type': 'application/json', origin: trusted },
      body: JSON.stringify({ message: 'What is the capital of France?', context: {} }), signal: AbortSignal.timeout(5000) }
    const valid = await fetch(url, options)
    expect(valid.status).toBe(200)
    expect((await valid.json()).status).toBe('OUT_OF_SCOPE')
    const forged = await fetch(url, { ...options, headers: { ...options.headers, origin: 'https://evil.test' } })
    expect(forged.status).toBe(403)
    await forged.body.cancel()
    const form = await fetch(url, { ...options, headers: { ...options.headers, 'content-type': 'text/plain' } })
    expect(form.status).toBe(415)
    await form.body.cancel()
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
})
