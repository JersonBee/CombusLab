// Public read/compute acceptance. No credentials or provider calls are needed.
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { loadForecastArtifacts } from '../Changeme_Nasa/server/modules/forecast/artifacts.mjs'

const endpoint=new URL('/api/forecast',process.argv[2]??'https://combuslab.vercel.app')
assert(!endpoint.username&&!endpoint.password,'Use an origin without credentials')
assert(endpoint.protocol==='https:'||['127.0.0.1','localhost'].includes(endpoint.hostname),'Use HTTPS or loopback')
const output=process.argv[3]??'quality-results/forecast-production-api.json'
const engine=await loadForecastArtifacts(),options=engine.options(),samples=[],validation=[]
const selectionFor=i=>{
  const trial=options.trials[i%3],horizon_s=[5,10,30][Math.floor(i/3)%3]
  return {trial:trial.id,origin_s:trial.coverage.find(row=>row.horizon_s===30).first_origin_s,
    horizon_s,model_version:options.model_version}
}
async function request(selection,extra={}) {
  const started=performance.now()
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json',Origin:endpoint.origin,...extra.headers},
    body:extra.raw??JSON.stringify(selection)})
  const body=await response.json(),elapsed_ms=performance.now()-started
  return {response,body,elapsed_ms}
}
function verify(actual,expected) {
  assert.equal(actual.schema,expected.schema)
  assert.deepEqual(actual.units,expected.units)
  assert.deepEqual(actual.model,expected.model)
  assert.deepEqual(actual.selection,expected.selection)
  assert.equal(actual.request_id,expected.request_id)
  assert.deepEqual(actual.provenance,expected.provenance)
  for(const name of ['history','reference','reference_1hz']) assert.deepEqual(actual[name],expected[name])
  const close=(a,b)=>assert(Math.abs(a-b)<=1e-9*(1+Math.abs(b)),'Production numerical mismatch')
  for(const name of ['RNN','Ridge','Persistence']) {
    assert.equal(actual.predictions[name].length,expected.predictions[name].length)
    actual.predictions[name].forEach((point,i)=>{
      assert.equal(point.time_s,expected.predictions[name][i].time_s)
      for(const gas of ['o2','co2']) close(point[gas],expected.predictions[name][i][gas])
    })
    for(const cadence of ['reference_1hz','native']) for(const gas of ['o2','co2'])
      for(const metric of ['mae_pp','rmse_pp','endpoint_absolute_error_pp'])
        close(actual.metrics.models[name][cadence][gas][metric],expected.metrics.models[name][cadence][gas][metric])
  }
}
// The server explicitly distinguishes an unloaded model from the warm path.
// This observes a cold model path, not a statistically certified platform p95.
for(let i=0;i<32&&samples.filter(row=>row.model_cache==='warm').length<20;i++) {
  const selection=selectionFor(i),{response,body,elapsed_ms}=await request(selection)
  assert.equal(response.status,200,JSON.stringify(body))
  assert.equal(response.headers.get('cache-control'),'no-store')
  const model_cache=response.headers.get('x-combuslab-model-cache')
  assert(['cold','warm'].includes(model_cache),'Missing model-cache observation')
  verify(body,engine.generate(selection))
  samples.push({selection,elapsed_ms,model_cache,server_timing:response.headers.get('server-timing')})
  if((i+1)%10===0) console.log(`Verified ${i+1} canonical forecast requests`)
}
assert(samples.filter(row=>row.model_cache==='warm').length>=20,'Too few warm observations')
const available=await fetch(endpoint,{redirect:'error',signal:AbortSignal.timeout(12000)})
assert.equal(available.status,200)
const metadata=await available.json()
assert.equal(metadata.model_version,options.model_version)
assert.equal(metadata.evaluation.status,'held_out_evaluation_complete')
assert.deepEqual(metadata.evaluation,engine.evaluation())
assert.deepEqual(metadata.trials.map(row=>row.id),options.trials.map(row=>row.id))
const base=selectionFor(0)
for(const [name,change,extra,status] of [
  ['outdated version',{model_version:'forecast-0000000000000000'},{},409],
  ['unknown trial',{trial:'unknown'},{},404],
  ['incomplete history',{origin_s:0},{},422],
  ['unsupported horizon',{horizon_s:15},{},400],
  ['client measurements',{measurements:[[0,0]]},{},400],
  ['cross-site origin',{}, {headers:{Origin:'https://invalid.example'}},403],
  ['wrong content type',{}, {headers:{'Content-Type':'text/plain'}},415],
  ['malformed JSON',{}, {raw:'{'},400],
  ['oversized body',{}, {raw:' '.repeat(8193)},413],
]) {
  const {response,body}=await request({...base,...change},extra)
  assert.equal(response.status,status,name)
  assert(body.error?.code,name);assert.equal(body.predictions,undefined,name)
  validation.push({name,http_status:response.status,code:body.error.code})
}
const concurrency=await Promise.all([0,1,2].map(async i=>{
  const selection=selectionFor(i),{response,body,elapsed_ms}=await request(selection)
  assert([200,429].includes(response.status),'Concurrent request failed unexpectedly')
  if(response.status===200) verify(body,engine.generate(selection))
  else {assert.equal(body.error.code,'FORECAST_BUSY');assert(Number(response.headers.get('retry-after'))>0)}
  return {http_status:response.status,elapsed_ms,model_cache:response.headers.get('x-combuslab-model-cache')}
}))
const percentile=rows=>[...rows].sort((a,b)=>a-b)[Math.ceil(rows.length*.95)-1]
const warm=samples.filter(row=>row.model_cache==='warm'),cold=samples.filter(row=>row.model_cache==='cold')
const report={observed_on:new Date().toISOString(),status:'production_api_verified',origin:endpoint.origin,
  model_version:options.model_version,model_files:options.files,samples,validation,concurrency,
  warm_p95_ms:percentile(warm.map(row=>row.elapsed_ms)),
  cold_model_observations:cold.length,cold_model_max_ms:cold.length?Math.max(...cold.map(row=>row.elapsed_ms)):null,
  limitations:['Warm p95 uses at least 20 successful end-to-end requests, including JSON transfer and parsing.',
    'A cold model-cache header establishes the unloaded-model path; it does not prove a new platform process.',
    'Sparse cold observations do not certify a platform cold-start p95. Copilot/provider latency is separate.',
    'Concurrent 429 responses are valid instance admission control; Vercel may distribute requests across instances.']}
assert(report.warm_p95_ms<=5000,'Warm forecast p95 exceeded 5 seconds')
assert(cold.every(row=>row.elapsed_ms<=10000),'An observed cold-model request exceeded 10 seconds')
await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify({status:report.status,requests:samples.length,validation:validation.length,
  warm_p95_ms:report.warm_p95_ms,cold_model_observations:cold.length,cold_model_max_ms:report.cold_model_max_ms,output},null,2))
