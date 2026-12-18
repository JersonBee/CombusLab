// A bounded reachability check supplements static NASA URL validation.
import { mkdir, writeFile } from 'node:fs/promises'
import { nasaResearch } from '../supabase/functions/_shared/nasaResearch.ts'
import { notebookSources } from '../supabase/functions/_shared/flightNotebook.ts'
import { researchContext } from '../supabase/functions/_shared/scientificEvidence.ts'

const urls = [...new Set([
  ...nasaResearch.flatMap(study => study.links.map(link => link.url)),
  ...notebookSources.map(source => source.url),
  ...Object.values(researchContext).map(study => study.reference),
])]
const results = []
// Keep requests sequential and cancel bodies, including large PDF downloads.
for (const url of urls) {
  const address = new URL(url)
  if (address.protocol !== 'https:' || !['psi.nasa.gov', 'science.nasa.gov', 'www.nasa.gov', 'ntrs.nasa.gov'].includes(address.hostname)) {
    throw new Error('Unexpected source host')
  }
  try {
    const response = await fetch(address, { signal: AbortSignal.timeout(15000) })
    await response.body?.cancel()
    results.push({ url, http: response.status, finalUrl: response.url,
      status: response.ok ? 'reachable' : [404, 410].includes(response.status) ? 'broken' : 'unverified' })
  } catch {
    results.push({ url, status: 'unverified' })
  }
}
await mkdir(new URL('../quality-results/', import.meta.url), { recursive: true })
await writeFile(new URL('../quality-results/links.json', import.meta.url), JSON.stringify({
  checkedAt: new Date().toISOString(), results,
  limitation: 'Reachability does not verify the scientific content of the destination or bypass access restrictions.',
}, null, 2) + '\n')
console.log(JSON.stringify({ checked: results.length, issues: results.filter(row => row.status !== 'reachable') }, null, 2))
process.exitCode = results.some(row => row.status === 'broken') ? 1 : 0
