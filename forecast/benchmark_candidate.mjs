// Same bounded Node measurement for every development candidate, in a fresh process.
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { compileRecurrent } from '../Changeme_Nasa/server/modules/forecast/runtime.mjs'
const raw = await readFile(process.argv[2])
const { artifact, input } = JSON.parse(raw)
const model = compileRecurrent(artifact)
let sampledPeakRss=process.memoryUsage().rss
for (let i=0;i<5;i++) {
  model.predict(input)
  sampledPeakRss=Math.max(sampledPeakRss,process.memoryUsage().rss)
}
const times=[]
for (let i=0;i<30;i++) {
  const start=performance.now()
  model.predict(input)
  times.push(performance.now()-start)
  sampledPeakRss=Math.max(sampledPeakRss,process.memoryUsage().rss)
}
times.sort((a,b)=>a-b)
// Colab/Linux maxRSS is KiB and can retain the Python parent's pre-exec fork peak.
// Keep it as a diagnostic; use sampled Node RSS for the declared resource screen.
if (process.platform!=='linux') throw new Error('Candidate resource selection must run in the declared Colab Linux environment')
console.log(JSON.stringify({p95_ms:times[28],samples:30,node:process.version,
  sampled_peak_rss_mb:sampledPeakRss/1024**2,
  os_maxrss_mb_including_pre_exec:process.resourceUsage().maxRSS/1024,
  artifact_bytes:Buffer.byteLength(JSON.stringify(artifact))}))
