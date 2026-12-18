// Colab/Node verification of frozen Python exports, before any deployment.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { loadForecastArtifacts } from '../Changeme_Nasa/server/modules/forecast/artifacts.mjs'
const start=performance.now()
const engine=await loadForecastArtifacts(pathToFileURL(resolve(process.argv[2])+'/'))
const loadMs=performance.now()-start,options=engine.options(),times=[]
for(const trial of options.trials) {
  const coverage=trial.coverage.find(c=>c.horizon_s===30)
  assert(coverage&&coverage.eligible_origins>0)
  const results=[]
  for(const horizon of [5,10,30]) {
    const t=performance.now()
    const result=engine.generate({trial:trial.id,origin_s:coverage.first_origin_s,
      horizon_s:horizon,model_version:options.model_version})
    times.push(performance.now()-t)
    assert.equal(result.reference.length,horizon*options.hz)
    results.push(result)
  }
  for(const name of ['RNN','Ridge','Persistence']) {
    assert.deepEqual(results[0].predictions[name],results[2].predictions[name].slice(0,5*options.hz))
    assert.deepEqual(results[1].predictions[name],results[2].predictions[name].slice(0,10*options.hz))
  }
}
times.sort((a,b)=>a-b)
console.log(JSON.stringify({status:'portable_release_verified',model_version:options.model_version,
  node:process.version,trials:options.trials.length,requests:times.length,parity:engine.verification,
  local_load_and_parity_ms:loadMs,local_generate_p95_ms:times[Math.ceil(times.length*.95)-1],
  sampled_rss_mb:process.memoryUsage().rss/1024**2,
  limitation:'Local Colab/Node computation. This does not certify full Vercel API latency.'},null,2))
