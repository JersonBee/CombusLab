// Independent Node execution of PyTorch-exported synthetic reference vectors.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { compileRecurrent } from '../Changeme_Nasa/server/modules/forecast/runtime.mjs'

const path = process.argv[2] ?? new URL('../forecast-results/recurrent-probe.json', import.meta.url)
const raw = await readFile(path)
const probe = JSON.parse(raw)
if (probe.scope !== 'synthetic_runtime_probe_not_a_scientific_forecast' || probe.trained !== false) {
  throw new Error('Expected an explicitly synthetic untrained probe')
}
const results = []
for (const entry of probe.models) {
  const start = performance.now()
  const model = compileRecurrent(entry.artifact)
  const parseMs = performance.now() - start
  let maxError = 0, elements = 0
  for (const c of entry.cases) {
    const output = model.predict(c.input)
    for (let i = 0; i < output.length; i++) for (let j = 0; j < 2; j++) {
      const error = Math.abs(output[i][j] - c.expected[i][j])
      if (error > probe.absolute_tolerance + probe.relative_tolerance * Math.abs(c.expected[i][j])) {
        throw new Error(`Recurrent parity failed: ${entry.id}/${c.name}/${i}/${j}: ${error}`)
      }
      maxError = Math.max(maxError, error)
      elements++
    }
    // Another window cannot leave state behind, even after a different input.
    model.predict(entry.cases.at(-1).input)
    if (JSON.stringify(output) !== JSON.stringify(model.predict(c.input))) throw new Error('Recurrent state leaked')
  }
  const times = []
  for (let i = 0; i < 30; i++) {
    const t = performance.now()
    model.predict(entry.cases[i % entry.cases.length].input)
    times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  results.push({ id: entry.id, ...model.info, parity_elements: elements,
    maximum_absolute_error: maxError, parse_ms: parseMs,
    warm_compute_p95_ms: times[Math.ceil(times.length * .95) - 1],
    artifact_bytes: Buffer.byteLength(JSON.stringify(entry.artifact)) })
}
const report = { scope: probe.scope, status: 'local_parity_passed_cloud_resources_not_yet_verified',
  probe_sha256: createHash('sha256').update(raw).digest('hex'), torch: probe.torch_version,
  node: process.version, platform: process.platform, absolute_tolerance: probe.absolute_tolerance,
  relative_tolerance: probe.relative_tolerance, rss_mb: process.memoryUsage().rss / 1024**2,
  models: results }
await mkdir(new URL('./reports/', import.meta.url), { recursive: true })
await writeFile(new URL('./reports/runtime-parity.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
