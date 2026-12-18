// Public JSON endpoints have no cookie-authenticated session. Reject browser
// cross-origin writes before reading a body; this is not client authentication.
export function jsonRequestError(headers: Headers, allowedOrigins: string[], sameOriginOnly = false) {
  const origin = headers.get('origin')
  if (origin !== null && !allowedOrigins.includes(origin)) return 403
  const site = headers.get('sec-fetch-site')
  if (sameOriginOnly && site && !['same-origin', 'none'].includes(site)) return 403
  if (!origin && site && !['same-origin', 'none'].includes(site)) return 403
  if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return 415
  const length = headers.get('content-length')
  if (length && (!/^\d+$/.test(length) || Number(length) > 8192)) return 413
  return null
}

export async function readJsonBody(body: ReadableStream<Uint8Array> | null, timeout = 5000): Promise<unknown> {
  if (!body) throw Object.assign(new Error('Missing JSON'), { status: 400 })
  const reader = body.getReader()
  let expired = false
  const timer = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}) }, timeout)
  try {
    let bytes = 0
    let text = ''
    const decoder = new TextDecoder()
    while (true) {
      const { done, value } = await reader.read()
      if (expired) throw Object.assign(new Error('Body deadline exceeded'), { status: 408 })
      if (done) break
      bytes += value.byteLength
      if (bytes > 8192) {
        await reader.cancel()
        throw Object.assign(new Error('Request too large'), { status: 413 })
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } finally { clearTimeout(timer); reader.releaseLock() }
}

// Instance-level resource protection, additional to the distributed provider
// quota in Postgres. No spoofable client IP or unbounded per-IP map is used.
export function createAdmission(limit = 60, concurrent = 8, clock = () => Date.now()) {
  let tokens = limit
  let updated = clock()
  let active = 0
  return () => {
    const now = clock()
    tokens = Math.min(limit, tokens + Math.max(0, now - updated) * limit / 60000)
    updated = now
    if (tokens < 1 || active >= concurrent) return null
    tokens--
    active++
    let released = false
    return () => { if (!released) { active--; released = true } }
  }
}
