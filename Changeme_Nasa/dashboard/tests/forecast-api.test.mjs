import { afterEach, it, expect, vi } from 'vitest'
import { forecastJson, readForecastOptions, readForecastResult } from '../src/forecastApi.ts'
import { createForecastEngine } from '../../server/modules/forecast/engine.mjs'
import { forecastFixture } from './forecast-fixture.mjs'
import { loadForecastArtifacts } from '../../server/modules/forecast/artifacts.mjs'
const selection={trial:'final-1',origin_s:40,horizon_s:5,model_version:'test-only-model'}
const engine=()=>{const {model,data}=forecastFixture();return createForecastEngine(model,data,{})}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})

it('accepts complete canonical options and forecast curves',()=>{
  const e=engine()
  expect(readForecastOptions(e.options()).trials).toHaveLength(3)
  expect(readForecastResult(e.generate(selection),selection).predictions.RNN).toHaveLength(5)
})
it('rejects broken trial coverage, unsupported cadences and unexpected source hosts',()=>{
  for(const change of [v=>{v.hz=2},v=>{v.trials.pop()},v=>{v.trials[0].source_url='https://evil.test/'},
    v=>{v.trials[0].coverage[0].first_origin_s=0},v=>{v.trials[0].id=v.trials[1].id}]) {
    const value=engine().options();change(value);expect(()=>readForecastOptions(value)).toThrow()
  }
})
it.each([
  ['a window beyond the recorded trial',v=>{v.trials[0].coverage[0].last_origin_s=v.trials[0].end_s}],
  ['more eligible origins than the stated range',v=>{v.trials[0].coverage[0].eligible_origins+=1}],
  ['empty coverage with nonempty bounds',v=>{v.trials[0].coverage[0].eligible_origins=0}],
])('rejects inconsistent coverage: %s',(_,change)=>{
  const value=engine().options();change(value)
  expect(()=>readForecastOptions(value)).toThrow()
})

function evaluatedOptions() {
  const options=engine().options(),ids=options.trials.map(t=>t.id)
  const rows=ids.flatMap(trial=>['o2','co2'].flatMap(gas=>[5,10,30].map(horizon_s=>({
    trial,gas,horizon_s,origins:2,mae_pp:1,rmse_pp:2,endpoint_absolute_error_pp:3,normalized_mae:.1}))))
  options.evaluation={status:'held_out_evaluation_complete',model_version:options.model_version,
    manifest_sha256:options.manifest_sha256,snapshot_sha256:options.snapshot_sha256,
    final_trial_ids:ids,common_origins:6,models:Object.fromEntries(['RNN','Ridge','Persistence'].map(name=>[
      name,{score:.1,reference_hz:1,native_hz:1,rows:structuredClone(rows)}]))}
  return options
}
it('keeps legitimate sparse, empty and single-origin coverage usable',()=>{
  for(const change of [c=>{c.eligible_origins--},c=>{c.eligible_origins=0;c.first_origin_s=null;c.last_origin_s=null},
    c=>{c.eligible_origins=1;c.last_origin_s=c.first_origin_s}]) {
    const value=engine().options();change(value.trials[0].coverage[0])
    expect(readForecastOptions(value)).toBe(value)
  }
})
it('accepts a complete evaluation with matching origins and provenance',()=>{
  expect(readForecastOptions(evaluatedOptions()).evaluation.common_origins).toBe(6)
})
it.each([
  ['different source snapshot',v=>{v.evaluation.snapshot_sha256='c'.repeat(64)}],
  ['different data manifest',v=>{v.evaluation.manifest_sha256='c'.repeat(64)}],
  ['incorrect aggregate origin count',v=>{v.evaluation.common_origins++}],
  ['inconsistent trial counts between gases',v=>{v.evaluation.models.RNN.rows[0].origins++}],
  ['inconsistent counts between models',v=>{v.evaluation.models.Ridge.rows.forEach(row=>{row.origins++})}],
  ['incorrect scoring cadence',v=>{v.evaluation.models.RNN.reference_hz=5}],
])('rejects inconsistent evaluation: %s',(_,change)=>{
  const value=evaluatedOptions();change(value)
  expect(()=>readForecastOptions(value)).toThrow()
})
it('accepts the immutable release and both boundaries for every trial and horizon',async()=>{
  const release=await loadForecastArtifacts()
  const options=readForecastOptions({...release.options(),evaluation:release.evaluation()})
  for(const trial of options.trials) for(const coverage of trial.coverage) {
    for(const origin_s of [coverage.first_origin_s,coverage.last_origin_s]) {
      const request={trial:trial.id,origin_s,horizon_s:coverage.horizon_s,model_version:options.model_version}
      expect(readForecastResult(release.generate(request),request).selection).toEqual(request)
    }
  }
},15000)
it('rejects wrong selections, gas units, missing points, nonfinite curves and misaligned clocks',()=>{
  for(const change of [v=>{v.selection.origin_s=41},v=>{v.units.o2='ppm'},v=>{v.reference.pop()},
    v=>{v.predictions.Ridge[0].o2=NaN},v=>{v.predictions.RNN[0].time_s+=.2},
    v=>{v.provenance.snapshot_sha256='other'},v=>{v.metrics.models.RNN.reference_1hz.o2.mae_pp=-1},
    v=>{v.metrics.models.Ridge.reference_1hz.co2.rmse_pp+=1},v=>{v.reference_1hz.pop()}]) {
    const value=engine().generate(selection);change(value);expect(()=>readForecastResult(value,selection)).toThrow()
  }
})
it('preserves signed readings and zero values instead of treating them as missing',()=>{
  const value=engine().generate({...selection,origin_s:30})
  expect(readForecastResult(value,{...selection,origin_s:30}).history[0].co2).toBeCloseTo(0,12)
  expect(readForecastResult(value,{...selection,origin_s:30}).reference[0].co2).toBe(-30)
})
it('sends only the applied canonical selection and exposes structured service errors',async()=>{
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({error:{code:'INCOMPLETE_REFERENCE',message:'Choose an earlier origin.'}}),{status:422}))
  vi.stubGlobal('fetch',fetcher)
  await expect(forecastJson('POST',new AbortController().signal,selection)).rejects.toThrow('Choose an earlier origin.')
  const [url,init]=fetcher.mock.calls[0]
  expect(url).toBe('/api/forecast');expect(JSON.parse(init.body)).toEqual(selection)
  expect(init.cache).toBe('no-store')
})
it('replaces unreadable service bodies with an actionable message',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('<html>error</html>',{status:503})))
  await expect(forecastJson('GET',new AbortController().signal)).rejects.toThrow('unreadable response')
})
it('cancels requests on graph reset and bounds a stalled network response',async()=>{
  vi.useFakeTimers()
  vi.stubGlobal('fetch',vi.fn((url,init)=>new Promise((resolve,reject)=>{
    init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})
  })))
  const controller=new AbortController()
  const reset=expect(forecastJson('POST',controller.signal,selection)).rejects.toMatchObject({name:'AbortError'})
  controller.abort();await reset
  const stalled=expect(forecastJson('GET',new AbortController().signal)).rejects.toMatchObject({name:'TimeoutError'})
  await vi.advanceTimersByTimeAsync(12001);await stalled
})
it('preserves the actionable timeout when the response body reports a generic abort',async()=>{
  vi.useFakeTimers()
  vi.stubGlobal('fetch',vi.fn(async(url,init)=>({ok:true,json:()=>new Promise((resolve,reject)=>{
    init.signal.addEventListener('abort',()=>reject(new DOMException('The operation was aborted.','AbortError')),{once:true})
  })})))
  const stalled=forecastJson('GET',new AbortController().signal).catch(error=>error)
  await vi.advanceTimersByTimeAsync(12001)
  expect(await stalled).toMatchObject({name:'TimeoutError',message:'Forecast data is taking longer than expected. Retry shortly.'})
})
it('turns an offline fetch failure into an actionable retry message',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw new TypeError('Failed to fetch')}))
  await expect(forecastJson('GET',new AbortController().signal)).rejects.toThrow('Check your connection and retry.')
})
