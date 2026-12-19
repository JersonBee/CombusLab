import { afterEach, it, expect, vi } from 'vitest'
import { forecastJson, readForecastOptions, readForecastResult } from '../src/forecastApi.ts'
import { createForecastEngine } from '../../server/modules/forecast/engine.mjs'
import { forecastFixture } from './forecast-fixture.mjs'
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
