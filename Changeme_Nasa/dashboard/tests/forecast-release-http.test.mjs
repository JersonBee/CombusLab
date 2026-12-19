import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createForecastHandler } from '../../server/modules/forecast/http.mjs'
import { readForecastOptions, readForecastResult } from '../src/forecastApi.ts'

// Exercise the real release over HTTP, including the same browser-side contract.
// Synthetic fixtures alone cannot detect packaging or export incompatibilities.
let server, base, options
beforeAll(async () => {
  server = createServer(createForecastHandler())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = `http://127.0.0.1:${server.address().port}/api/forecast`
  const response = await fetch(base)
  expect(response.status).toBe(200)
  options = readForecastOptions(await response.json())
}, 15000)
afterAll(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})
const generate = selection => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(selection) })

it('serves all three reserved trials and exact horizon prefixes from the trained release', async () => {
  for (const trial of options.trials) {
    const origin_s = trial.coverage.find(row => row.horizon_s === 30).first_origin_s
    const curves = []
    for (const horizon_s of [5, 10, 30]) {
      const selection = { trial: trial.id, origin_s, horizon_s, model_version: options.model_version }
      const response = await generate(selection)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const result = readForecastResult(await response.json(), selection)
      for (const [name, points] of Object.entries(result.predictions)) {
        for (const gas of ['o2', 'co2']) {
          const errors = points.map((point, i) => Math.abs(point[gas] - result.reference[i][gas]))
          const reported = result.metrics.models[name].reference_1hz[gas]
          expect(reported.mae_pp).toBeCloseTo(errors.reduce((sum, value) => sum + value, 0) / errors.length, 12)
          expect(reported.rmse_pp).toBeCloseTo(Math.sqrt(errors.reduce((sum, value) => sum + value ** 2, 0) / errors.length), 12)
        }
      }
      curves.push(result)
    }
    for (const shorter of curves.slice(0, 2)) for (const name of ['RNN', 'Ridge', 'Persistence']) {
      expect(shorter.predictions[name]).toEqual(curves[2].predictions[name].slice(0, shorter.selection.horizon_s * options.hz))
    }
  }
}, 15000)

it('recomputes a different origin and refuses stale versions or client-supplied measurements', async () => {
  const trial = options.trials[0]
  const origin_s = trial.coverage.find(row => row.horizon_s === 30).first_origin_s
  const selection = { trial: trial.id, origin_s, horizon_s: 10, model_version: options.model_version }
  const first = readForecastResult(await (await generate(selection)).json(), selection)
  const next = { ...selection, origin_s: origin_s + 1 }
  const second = readForecastResult(await (await generate(next)).json(), next)
  expect(second.request_id).not.toBe(first.request_id)
  expect(second.history).not.toEqual(first.history)
  expect(second.predictions.RNN.map(point => [point.o2, point.co2]))
    .not.toEqual(first.predictions.RNN.map(point => [point.o2, point.co2]))
  expect(second.metrics.models.RNN).not.toEqual(first.metrics.models.RNN)
  for (const [change, status] of [[{ model_version: 'stale' }, 409], [{ measurements: [[0, 0]] }, 400]]) {
    const response = await generate({ ...selection, ...change })
    expect(response.status).toBe(status)
    expect((await response.json()).predictions).toBeUndefined()
  }
})
