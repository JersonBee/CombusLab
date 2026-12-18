// Preview-only diagnostic entry. Do not wire into the production router.
import { performance } from 'node:perf_hooks'
import { compileRecurrent } from '../Changeme_Nasa/server/modules/forecast/runtime.mjs'
import { readdirSync, lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const started = performance.now()
const tensor = length => Array.from({length}, (_, i) => ((i % 17) - 8) / 100)
const models = ['GRU', 'LSTM'].map(kind => {
  const width = (kind === 'GRU' ? 3 : 4) * 32
  return compileRecurrent({schema:'combuslab-recurrent-v1',kind,hidden:32,
    history_s:60,hz:5,output_steps:150,residual_last:true,weights:{
      input:tensor(width*2),recurrent:tensor(width*32),input_bias:tensor(width),
      recurrent_bias:tensor(width),head:tensor(300*32),head_bias:tensor(300),
    }})
})
const input = Array.from({length:300}, (_,i) => [Math.sin(i/30), Math.cos(i/30)])
const initializationMs = performance.now() - started
let invocations = 0

// Count deployed regular-file bytes without reading file contents or following links.
function bundleSize(directory, depth=0) {
  if (depth>20) throw new Error('Unexpected bundle depth')
  let files=0,bytes=0
  for (const name of readdirSync(directory)) {
    const path=join(directory,name), stat=lstatSync(path)
    if (stat.isSymbolicLink()) continue
    if (stat.isDirectory()) {
      const child=bundleSize(path,depth+1); files+=child.files; bytes+=child.bytes
    } else if (stat.isFile()) {files++;bytes+=stat.size}
    if (files>10000) throw new Error('Unexpected bundle file count')
  }
  return {files,bytes}
}
function goldenParity() {
  const expected={GRU:[-.10153046995401382,-.07018876820802689],LSTM:[-.10140363872051239,-.07027819007635117]}
  const tensor=(n,p)=>Array.from({length:n},(_,i)=>{
    const f=Math.fround; return f(f(f(f(i%11)*f(.03))-f(.15))+f(p*.01))
  })
  let maxError=0
  for (const kind of ['GRU','LSTM']) {
    const width=(kind==='GRU'?3:4)*2
    const model=compileRecurrent({schema:'combuslab-recurrent-v1',kind,hidden:2,
      history_s:30,hz:1,output_steps:30,residual_last:true,weights:{
        input:tensor(width*2,0),recurrent:tensor(width*2,1),input_bias:tensor(width,2),
        recurrent_bias:tensor(width,3),head:tensor(120,4),head_bias:tensor(60,5)}})
    const result=model.predict(Array.from({length:30},()=>[0,0]))
    for (let gas=0;gas<2;gas++) maxError=Math.max(maxError,Math.abs(result[0][gas]-expected[kind][gas]))
  }
  if(maxError>1e-6) throw new Error('Cloud PyTorch reference mismatch')
  return {maximum_absolute_error:maxError,tolerance:1e-6}
}

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET'); res.statusCode=405; return res.end()
  }
  const firstInvocation = invocations++ === 0
  const parity=goldenParity()
  const bundle=bundleSize(fileURLToPath(new URL('../',import.meta.url)))
  const results = models.map(model => {
    const times=[]
    for (let i=0;i<30;i++) {
      const t=performance.now(), result=model.predict(input)
      if (result.length !== 150 || result.some(row=>row.some(x=>!Number.isFinite(x)))) throw new Error('Invalid probe')
      times.push(performance.now()-t)
    }
    times.sort((a,b)=>a-b)
    return {kind:model.info.kind, warm_compute_p95_ms:times[28], samples:times.length}
  })
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({scope:'synthetic_runtime_probe_not_a_scientific_forecast',
    first_invocation_in_instance:firstInvocation,initialization_ms:initializationMs,
    node:process.version,rss_mb:process.memoryUsage().rss/1024**2,models:results,parity,bundle,
    limitation:'Compute only. NASA retrieval and full forecast API latency are validated in later stages.'}))
}
