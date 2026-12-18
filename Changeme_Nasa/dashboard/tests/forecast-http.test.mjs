import { afterEach, it, expect, vi } from 'vitest'
import { Readable } from 'node:stream'
import { createForecastHandler } from '../../server/modules/forecast/http.mjs'
import { createForecastEngine } from '../../server/modules/forecast/engine.mjs'
import { forecastFixture } from './forecast-fixture.mjs'
const selection={trial:'final-1',origin_s:40,horizon_s:5,model_version:'test-only-model'}
function request({method='POST',headers={},raw=JSON.stringify(selection),url='/api/forecast'}={}) {
  return Object.assign(Readable.from([Buffer.from(raw)]),{method,url,headers:{'content-type':'application/json',...headers}})
}
function response() {
  const result={status:0,headers:{},body:null}
  result.setHeader=(name,value)=>{result.headers[name]=value}
  result.writeHead=(status,headers)=>{result.status=status;Object.assign(result.headers,headers)}
  result.end=raw=>{result.body=JSON.parse(raw)}
  return result
}
function dependencies() {
  const {model,data}=forecastFixture(),engine=createForecastEngine(model,data,{})
  return {load:vi.fn(async()=>({...engine,evaluation:()=>({scope:'test-fixture-only'}),verification:{cases:3}})),
    report:vi.fn(async()=>{}),allowedOrigins:()=>['https://combuslab.vercel.app']}
}
afterEach(()=>vi.useRealTimers())
it('serves public options and canonical inference with one verified model load',async()=>{
  const deps=dependencies(),handle=createForecastHandler(deps),options=response(),generated=response()
  await handle(request({method:'GET',headers:{'content-type':''}}),options)
  await handle(request(),generated)
  expect(options.status).toBe(200);expect(options.body.trials).toHaveLength(3)
  expect(generated.status).toBe(200);expect(generated.body.predictions.RNN).toHaveLength(5)
  expect(generated.headers['Cache-Control']).toBe('no-store')
  expect(options.headers['X-CombusLab-Model-Cache']).toBe('cold')
  expect(generated.headers['X-CombusLab-Model-Cache']).toBe('warm')
  expect(generated.headers['Server-Timing']).toMatch(/^forecast;dur=\d+\.\d{3}$/)
  expect(deps.load).toHaveBeenCalledTimes(1)
})
it('rejects cross-site writes, wrong types, oversized headers and ambiguous query input before loading',async()=>{
  for(const [input,status] of [
    [{headers:{origin:'https://evil.test'}},403],
    [{headers:{'sec-fetch-site':'cross-site'}},403],
    [{headers:{'content-type':'text/plain'}},415],
    [{headers:{'content-length':'8193'}},413],
    [{url:'/api/forecast?origin_s=40&origin_s=41'},400],
    [{method:'DELETE'},405],
  ]) {
    const deps=dependencies(),result=response()
    await createForecastHandler(deps)(request(input),result)
    expect(result.status).toBe(status);expect(deps.load).not.toHaveBeenCalled()
  }
})
it('bounds chunked bodies and rejects malformed JSON before loading the model',async()=>{
  for(const [raw,status] of [[' '.repeat(8193),413],['{',400]]) {
    const deps=dependencies(),result=response()
    await createForecastHandler(deps)(request({raw}),result)
    expect(result.status).toBe(status);expect(deps.load).not.toHaveBeenCalled()
  }
})
it('returns explicit eligibility, request and stale-version errors',async()=>{
  const handle=createForecastHandler(dependencies())
  for(const [change,status,code] of [
    [{origin_s:20},422,'INCOMPLETE_HISTORY'],[{origin_s:95,horizon_s:30},422,'INCOMPLETE_REFERENCE'],
    [{model_version:'old'},409,'MODEL_VERSION_MISMATCH'],[{trial:'unknown'},404,'TRIAL_NOT_FOUND'],
    [{input:[[1,2]]},400,'INVALID_REQUEST'],
  ]) {
    const result=response();await handle(request({raw:JSON.stringify({...selection,...change})}),result)
    expect(result.status).toBe(status);expect(result.body.error.code).toBe(code)
    expect(result.body.predictions).toBeUndefined()
  }
})
it('reports artifact failure without returning a synthetic numerical fallback',async()=>{
  const deps=dependencies();deps.load.mockRejectedValue(new Error('private filesystem details'))
  const result=response();await createForecastHandler(deps)(request(),result)
  expect(result.status).toBe(503);expect(result.body.error.code).toBe('MODEL_UNAVAILABLE')
  expect(JSON.stringify(result.body)).not.toContain('private filesystem details')
  expect(result.body.predictions).toBeUndefined();expect(deps.report).toHaveBeenCalledTimes(1)
})
it('bounds loading time and releases admission on timeouts',async()=>{
  vi.useFakeTimers()
  const release=vi.fn(),deps={...dependencies(),load:()=>new Promise(()=>{}),admit:()=>release,loadTimeoutMs:10}
  const result=response(),pending=createForecastHandler(deps)(request({method:'GET'}),result)
  await vi.advanceTimersByTimeAsync(11);await pending
  expect(result.status).toBe(504);expect(result.body.error.code).toBe('MODEL_LOAD_TIMEOUT')
  expect(release).toHaveBeenCalledTimes(1)
})
it('returns a bounded busy response before computation when capacity is exhausted',async()=>{
  const deps={...dependencies(),admit:()=>null},result=response()
  await createForecastHandler(deps)(request(),result)
  expect(result.status).toBe(429);expect(result.headers['Retry-After']).toBe('5')
  expect(deps.load).not.toHaveBeenCalled()
})
