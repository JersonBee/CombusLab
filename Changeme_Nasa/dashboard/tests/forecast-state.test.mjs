import { it, expect } from 'vitest'
import { initialForecastState, parseForecastDraft, reduceForecastState as reduce } from '../src/forecastState.ts'
const defaults={trial:'reserved-1',origin_s:'40',horizon_s:'10'}
const selection={trial:'reserved-1',origin_s:40,horizon_s:10,model_version:'test-model'}
const result=(updates={})=>({selection:{...selection,...updates},curves:'test-only-placeholder'})

it('rejects ambiguous numeric input, unknown trials and unsupported horizons before generation',()=>{
  expect(parseForecastDraft(defaults,'test-model',['reserved-1'])).toEqual({ok:true,selection})
  for(const draft of [{...defaults,origin_s:'0x28'},{...defaults,origin_s:'4e1'},
    {...defaults,origin_s:'40.5'},{...defaults,origin_s:'-1'},{...defaults,origin_s:'9007199254740992'},
    {...defaults,trial:'unknown'},{...defaults,horizon_s:'15'}]) {
    expect(parseForecastDraft(draft,'test-model',['reserved-1']).ok).toBe(false)
  }
})
it('keeps draft edits separate from the applied chart until a new result is verified',()=>{
  let state=initialForecastState(defaults)
  state=reduce(state,{type:'start',token:1,selection})
  state=reduce(state,{type:'resolve',token:1,result:result()})
  const previous=state.result
  state=reduce(state,{type:'edit',draft:{...defaults,origin_s:'41'}})
  expect(state.applied.origin_s).toBe(40);expect(state.result).toBe(previous)
  state=reduce(state,{type:'start',token:2,selection:{...selection,origin_s:41}})
  expect(state.applied.origin_s).toBe(40)
  state=reduce(state,{type:'resolve',token:2,result:result({origin_s:41})})
  expect(state.applied.origin_s).toBe(41)
})
it('ignores stale successes and failures after a newer generation',()=>{
  let state=reduce(initialForecastState(defaults),{type:'start',token:1,selection})
  state=reduce(state,{type:'start',token:2,selection:{...selection,horizon_s:30}})
  state=reduce(state,{type:'resolve',token:1,result:result()})
  expect(state.result).toBeNull()
  state=reduce(state,{type:'resolve',token:2,result:result({horizon_s:30})})
  const latest=state
  expect(reduce(state,{type:'reject',token:1,error:'old error'})).toBe(latest)
  expect(state.applied.horizon_s).toBe(30)
})
it('restores defaults and prevents an outstanding response from resurrecting a cleared graph',()=>{
  let state=reduce(initialForecastState(defaults),{type:'start',token:1,selection})
  state=reduce(state,{type:'reset',token:2,defaults})
  state=reduce(state,{type:'resolve',token:1,result:result()})
  expect(state.draft).toEqual(defaults);expect(state.result).toBeNull();expect(state.applied).toBeNull()
})
it('rejects a response for different parameters while retaining the previous verified chart',()=>{
  let state=reduce(initialForecastState(defaults),{type:'start',token:1,selection})
  state=reduce(state,{type:'resolve',token:1,result:result()})
  const previous=state.result
  state=reduce(state,{type:'start',token:2,selection:{...selection,trial:'reserved-2'}})
  state=reduce(state,{type:'resolve',token:2,result:result()})
  expect(state.result).toBe(previous);expect(state.applied.trial).toBe('reserved-1')
  expect(state.error).toContain('did not match')
})
