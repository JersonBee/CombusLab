import { describe, it, expect } from 'vitest'
import { createForecastEngine } from '../../server/modules/forecast/engine.mjs'

import { forecastFixture as fixture } from './forecast-fixture.mjs'
const request=(updates={})=>({trial:'final-1',origin_s:40,horizon_s:5,model_version:'test-only-model',...updates})
const engineFor=(hz=1)=>{const {model,data}=fixture(hz);return createForecastEngine(model,data,{'model.json':'test-hash'})}

describe.each([1,5])('%i Hz canonical forecast engine',hz=>{
  it('aligns observed/future interval ends and computes known percentage-point errors',()=>{
    const response=engineFor(hz).generate(request())
    expect(response.history.at(-1)).toEqual({time_s:40,o2:139,co2:-39})
    expect(response.reference[0].time_s).toBe(40+1/hz)
    expect(response.predictions.RNN).toHaveLength(5*hz)
    expect(response.metrics.models.Persistence.reference_1hz.o2.mae_pp).toBe(3)
    expect(response.metrics.models.Persistence.reference_1hz.co2.endpoint_absolute_error_pp).toBe(5)
    expect(response.units.errors).toBe('percentage points')
    expect(response.provenance.preprocessing_sha256).toMatch(/^[a-f0-9]{64}$/)
  })
  it('uses the same full curve across horizon prefixes and applies changed origins/trials',()=>{
    const engine=engineFor(hz),short=engine.generate(request()),long=engine.generate(request({horizon_s:30}))
    for (const name of ['RNN','Ridge','Persistence']) {
      expect(short.predictions[name]).toEqual(long.predictions[name].slice(0,5*hz))
      expect(engine.generate(request({origin_s:41})).predictions[name]).not.toEqual(short.predictions[name])
      expect(engine.generate(request({trial:'final-2'})).predictions[name]).not.toEqual(short.predictions[name])
    }
    expect(short.request_id).not.toBe(long.request_id)
    expect(short.metrics.models.RNN.reference_1hz.o2.mae_pp).not.toBe(long.metrics.models.RNN.reference_1hz.o2.mae_pp)
    expect(engine.generate(request()).request_id).toBe(short.request_id)
  })
  it('allows short reference coverage and excludes incomplete histories or longer future windows',()=>{
    const engine=engineFor(hz)
    expect(engine.generate(request({origin_s:95})).reference).toHaveLength(5*hz)
    expect(()=>engine.generate(request({origin_s:95,horizon_s:30}))).toThrow(expect.objectContaining({code:'INCOMPLETE_REFERENCE'}))
    expect(()=>engine.generate(request({origin_s:29}))).toThrow(expect.objectContaining({code:'INCOMPLETE_HISTORY'}))
  })
})
it('rejects client tensors, unsupported parameters, stale versions and unlisted trials',()=>{
  const engine=engineFor()
  for(const invalid of [request({history:[[1,2]]}),request({origin_s:40.5}),request({origin_s:true}),request({origin_s:1e20}),
    request({horizon_s:15}),request({horizon_s:'5'})]) {
    expect(()=>engine.generate(invalid)).toThrow(expect.objectContaining({code:'INVALID_REQUEST',status:400}))
  }
  expect(()=>engine.generate(request({model_version:'old'}))).toThrow(expect.objectContaining({code:'MODEL_VERSION_MISMATCH'}))
  expect(()=>engine.generate(request({trial:'__proto__'}))).toThrow(expect.objectContaining({code:'TRIAL_NOT_FOUND'}))
})
it('never imputes missing gases or lets caller mutations change canonical evidence',()=>{
  const {model,data}=fixture();data.trials['final-1'].values[35]=null
  const engine=createForecastEngine(model,data,{})
  expect(()=>engine.generate(request())).toThrow(expect.objectContaining({code:'INCOMPLETE_HISTORY'}))
  data.trials['final-1'].values[35]=[135,-35]
  expect(()=>engine.generate(request())).toThrow(expect.objectContaining({code:'INCOMPLETE_HISTORY'}))
  const clean=engineFor(),before=clean.generate(request())
  before.reference[0].o2=99999;before.provenance.source.role='development'
  expect(clean.generate(request()).reference[0].o2).toBe(140)
  expect(clean.generate(request()).provenance.source.role).toBe('final')
})
it('refuses mismatched source versions, units and preprocessing at initialization',()=>{
  for(const mutate of [f=>{f.data.units.o2='ppm'},f=>{f.data.snapshot_sha256='other'},
    f=>{f.model.preprocessing.scale[0]=0},f=>{f.model.preprocessing.training_ids[0]='final-1'},
    f=>{f.model.ridge.output_steps=150}]) {
    const f=fixture();mutate(f);expect(()=>createForecastEngine(f.model,f.data,{})).toThrow()
  }
})
it('changing unseen future measurements changes errors, never the generated predictions',()=>{
  const original=fixture(),changed=fixture()
  changed.data.trials['final-1'].values[42]=[9999,-9999]
  changed.data.trials['final-1'].reference_1hz[42]=[9999,-9999]
  const a=createForecastEngine(original.model,original.data,{}).generate(request())
  const b=createForecastEngine(changed.model,changed.data,{}).generate(request())
  expect(a.predictions).toEqual(b.predictions)
  expect(a.metrics).not.toEqual(b.metrics)
})
