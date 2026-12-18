import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { rankStudies } from '../supabase/functions/_shared/scientificEvidence.ts'

const snapshot = JSON.parse(await readFile('quality-results/published.json', 'utf8'))
// Reproduce the public evidence projection from the already audited catalog.
const rows = snapshot.tables.experiment_catalog.map(row => ({ ...row,
  has_series: Number(row.saffire_filas ?? 0) + Number(row.cygnus_filas ?? 0) > 0,
  has_conditions: Number(row.condiciones_filas ?? 0) > 0, series_channels: [],
}))
assert.equal(rows.length, 263)
const times = []
for (let index = 0; index < 300; index++) {
  const scenario = { gravity: index % 2 ? 'microgravity' : 'lunar', objective: 'spread', material: '', pressure: '', oxygen: '21', airflow: String(index % 50) }
  const start = performance.now()
  const ranked = rankStudies(rows, scenario)
  times.push(performance.now() - start)
  assert(ranked.every(study => Number.isFinite(study.score) && study.score >= 0 && study.score <= 100))
}
times.sort((a, b) => a - b)
const report = { checked_at: new Date().toISOString(), scope: 'Local CPU; real audited catalog; no model inference', catalog_trials: rows.length, evaluations: times.length, p50_ms: times[149], p95_ms: times[284], acceptance_p95_ms: 100, passed: times[284] < 100 }
await mkdir('quality-results', { recursive: true })
await writeFile('quality-results/ranking-performance.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report))
assert(report.passed, 'Ranking calculation exceeded the local CPU acceptance budget')
