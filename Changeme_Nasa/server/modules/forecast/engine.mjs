import { createHash } from 'node:crypto'
import { compileRecurrent } from './runtime.mjs'
import { compileRidge } from './ridge.mjs'

export class ForecastError extends Error {
  constructor(code, message, status=422) { super(message); this.code=code; this.status=status }
}
const finitePair = row => Array.isArray(row)&&row.length===2&&Array.from(row).every(x=>typeof x==='number'&&Number.isFinite(x))
const fail = (code, message, status) => { throw new ForecastError(code,message,status) }
const series = (values, start, hz) => values.map((row,i)=>({time_s:start+(i+1)/hz,o2:row[0],co2:row[1]}))

function complete(values, start, count, code) {
  if(start<0||start+count>values.length) fail(code,'This request does not have complete observed coverage.')
  const rows=values.slice(start,start+count)
  if(rows.some(row=>!finitePair(row))) fail(code,'This window contains missing gas measurements. No values were imputed.')
  return rows
}
function metrics(actual, predicted) {
  if(actual.length!==predicted.length||!actual.length) throw new Error('Misaligned forecast metrics')
  return Object.fromEntries(['o2','co2'].map((gas,c)=>{
    const errors=actual.map((row,i)=>Math.abs(row[c]-predicted[i][c]))
    if(errors.some(x=>!Number.isFinite(x))) throw new Error('Nonfinite forecast metric')
    return [gas,{mae_pp:errors.reduce((a,b)=>a+b,0)/errors.length,
      rmse_pp:Math.sqrt(errors.reduce((sum,x)=>sum+x*x,0)/errors.length),
      endpoint_absolute_error_pp:errors.at(-1)}]
  }))
}
function toOneHz(values,hz) {
  return Array.from({length:values.length/hz},(_,i)=>[0,1].map(c=>
    values.slice(i*hz,(i+1)*hz).reduce((sum,row)=>sum+row[c],0)/hz))
}

// Only trusted, file-hash-verified server artifacts enter this constructor.
// Request bodies can select a window; they cannot supply weights or observations.
export function createForecastEngine(sourceModel, sourceData, fileHashes) {
  const model=structuredClone(sourceModel),data=structuredClone(sourceData)
  if(model.schema!=='combuslab-forecast-model-v1'||data.schema!=='combuslab-forecast-data-v1'||
    model.version!==data.model_version||model.manifest_sha256!==data.manifest_sha256||
    model.snapshot_sha256!==data.snapshot_sha256||data.channels?.join(',')!=='o2,co2'||
    data.units?.o2!=='%'||data.units?.co2!=='%') throw new Error('Incompatible scientific release')
  const artifact=model.recurrent,hz=artifact.hz,history=artifact.history_s,scaler=model.preprocessing
  if(data.hz!==hz||model.ridge.features!==history*hz*2||model.ridge.output_steps!==30*hz||
    scaler.input_dtype!=='float32'||scaler.channels?.join(',')!=='o2,co2'||
    !finitePair(scaler.mean)||!finitePair(scaler.scale)||scaler.scale.some(x=>x<=0)||
    !Array.isArray(scaler.training_ids)||new Set(scaler.training_ids).size!==10||scaler.training_ids.length!==10) {
    throw new Error('Incompatible forecast preprocessing')
  }
  const ids=Object.keys(data.trials)
  if(ids.length!==3||ids.some(id=>scaler.training_ids.includes(id))) throw new Error('Invalid reserved trial coverage')
  for(const id of ids) {
    const trial=data.trials[id]
    if(!Array.isArray(trial.values)||!Array.isArray(trial.reference_1hz)||
      trial.metadata?.experiment_id!==id||trial.metadata?.role!=='final'||
      [...trial.values,...trial.reference_1hz].some(row=>row!==null&&!finitePair(row))) {
      throw new Error('Invalid canonical gas data')
    }
  }
  const recurrent=compileRecurrent(artifact),ridge=compileRidge(model.ridge)
  const denormalize=values=>values.map(row=>row.map((x,c)=>x*scaler.scale[c]+scaler.mean[c]))
  const provenance={model_version:model.version,manifest_sha256:model.manifest_sha256,
    snapshot_sha256:model.snapshot_sha256,files:structuredClone(fileHashes),
    preprocessing_sha256:createHash('sha256').update(JSON.stringify(scaler)).digest('hex')}
  const options=()=>({schema:'combuslab-forecast-options-v1',...provenance,
    kind:artifact.kind,hz,history_s:history,horizons_s:[5,10,30],
    scope:'Retrospective held-out NASA trials; experimental estimates.',
    trials:ids.map(id=>({id,campaign:data.trials[id].metadata.campaign,
      end_s:data.trials[id].values.length/hz,
      coverage:data.trials[id].metadata.coverage.filter(c=>c.hz===hz&&c.history_s===history),
      source_url:data.trials[id].metadata.source_url}))})
  return Object.freeze({options,generate(request) {
    const keys=['trial','origin_s','horizon_s','model_version']
    if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).length!==4||
      Object.keys(request).some(key=>!keys.includes(key))) fail('INVALID_REQUEST','Only trial, origin, horizon and model version are accepted.',400)
    if(typeof request.trial!=='string'||request.trial.length>100||
      !Number.isSafeInteger(request.origin_s)||request.origin_s<0||![5,10,30].includes(request.horizon_s)||
      typeof request.model_version!=='string') fail('INVALID_REQUEST','Choose a valid trial, whole-second origin and supported horizon.',400)
    if(request.model_version!==model.version) fail('MODEL_VERSION_MISMATCH','Reload the available model version before generating.',409)
    if(!Object.hasOwn(data.trials,request.trial)) fail('TRIAL_NOT_FOUND','Only the three reserved trials are available.',404)
    const {origin_s:origin,horizon_s:horizon,trial:id}=request,trial=data.trials[id]
    const observed=complete(trial.values,(origin-history)*hz,history*hz,'INCOMPLETE_HISTORY')
    const actual=complete(trial.values,origin*hz,horizon*hz,'INCOMPLETE_REFERENCE')
    const reference=complete(trial.reference_1hz,origin,horizon,'INCOMPLETE_REFERENCE')
    const normalized=observed.map(row=>row.map((x,c)=>Math.fround((x-scaler.mean[c])/scaler.scale[c])))
    const full={RNN:denormalize(recurrent.predict(normalized)),Ridge:denormalize(ridge.predict(normalized)),
      Persistence:Array.from({length:30*hz},()=>[...observed.at(-1)])}
    const predictions={},comparison={}
    for(const [name,values] of Object.entries(full)) {
      const prefix=values.slice(0,horizon*hz)
      predictions[name]=series(prefix,origin,hz)
      comparison[name]={reference_1hz:metrics(reference,toOneHz(prefix,hz)),native:metrics(actual,prefix)}
    }
    const identity={trial:id,origin_s:origin,horizon_s:horizon,model_version:model.version}
    const requestId=createHash('sha256').update(JSON.stringify(identity)).digest('hex')
    return {schema:'combuslab-forecast-response-v1',request_id:requestId,selection:identity,
      provenance:{...structuredClone(provenance),source:structuredClone(trial.metadata)},
      model:{kind:artifact.kind,history_s:history,hz,output_strategy:'Direct 30 seconds; selected horizon is a prefix'},
      units:{o2:'%',co2:'%',errors:'percentage points'},measurement_basis:'Trailing interval means, timestamped at interval end',
      history:series(observed,origin-history,hz),reference:series(actual,origin,hz),
      reference_1hz:series(reference,origin,1),predictions,
      metrics:{reference_hz:1,native_hz:hz,models:comparison},
      warnings:['Experimental retrospective estimate. Not a spacecraft safety or causal prediction.',
        'Three reserved trials; overlapping forecast windows are not independent experiments.']}
  }})
}
