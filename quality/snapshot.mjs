// Read-only release audit. Load backend configuration with node --env-file=.env.
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { readSnapshot } from '../Changeme_Nasa/server/db.mjs'
import { assertFiniteRows } from './contracts.mjs'

const root = new URL('../', import.meta.url)
const dest = new URL('quality-results/', root)
await mkdir(dest, { recursive: true })
const result = await readSnapshot(async db => {
  // A full-table audit has a separate session budget from interactive API reads.
  await db.query("SET LOCAL statement_timeout = '45s'")
  const { rows: checks } = await db.query(await readFile(new URL('./published.sql', import.meta.url), 'utf8'))
  const tables = {}
  for (const table of ['experiment_catalog', 'experiment_conditions', 'saffire_channel_units', 'cygnus_channel_units']) {
    tables[table] = (await db.query('SELECT * FROM combuslab.' + table)).rows
    assertFiniteRows(tables[table])
  }
  const { rows: trials } = await db.query('SELECT DISTINCT experiment_id FROM public.nasa_synchronized ORDER BY experiment_id')
  const file = await open(new URL('measurements.ndjson', dest), 'w')
  const hash = createHash('sha256')
  let records = 0
  try {
    for (const trial of trials) {
      let after = '-9223372036854775808'
      while (true) {
        const { rows } = await db.query(`SELECT experiment_id,epoch_ms,time_s,o2,co2,saffire_file_id,saffire_source_row,
          cygnus_file_id,cygnus_source_row FROM public.nasa_synchronized
          WHERE experiment_id=$1 AND epoch_ms>$2 ORDER BY epoch_ms LIMIT 4000`, [trial.experiment_id, after])
        if (!rows.length) break
        assertFiniteRows(rows)
        const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n'
        await file.write(text)
        hash.update(text)
        records += rows.length
        after = rows.at(-1).epoch_ms
      }
    }
  } finally { await file.close() }
  return { checkedAt: new Date().toISOString(), checks, tables, measurementRecords: records, measurementSha256: hash.digest('hex') }
})
await writeFile(new URL('published.json', dest), JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ checks: result.checks, records: result.measurementRecords }, null, 2))
// This is a read-only audit executable; close the idle pool promptly after all writes.
process.exitCode = result.checks.every(check => check.passed) && result.measurementRecords === 226124 ? 0 : 1
