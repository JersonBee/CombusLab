import { readFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { createForecastEngine } from './engine.mjs'
import { compileRecurrent } from './runtime.mjs'
import { compileRidge } from './ridge.mjs'

const limits={'model.json':8*1024**2,'deployment-data.json.gz':4*1024**2,
  'parity-vectors.json':2*1024**2,'evaluation.json':1024**2,'MODEL_CARD.md':65536}
const sha=raw=>createHash('sha256').update(raw).digest('hex')

export function verifyForecastArtifacts(release, files) {
  const names=Object.keys(limits)
  if(release?.schema!=='combuslab-forecast-release-v1'||typeof release.model_version!=='string'||
    !release.files||Object.keys(release.files).length!==names.length||
    Object.keys(release.files).some(name=>!names.includes(name))) throw new Error('Invalid forecast release manifest')
  for(const name of names) {
    if(!/^[a-f0-9]{64}$/.test(release.files[name])||!Buffer.isBuffer(files[name])||
      files[name].length>limits[name]||sha(files[name])!==release.files[name]) throw new Error('Forecast artifact integrity check failed')
  }
  const model=JSON.parse(files['model.json']),data=JSON.parse(gunzipSync(files['deployment-data.json.gz'],{maxOutputLength:16*1024**2}))
  const evaluation=JSON.parse(files['evaluation.json']),vectors=JSON.parse(files['parity-vectors.json'])
  if(model.version!==release.model_version||model.manifest_sha256!==release.manifest_sha256||
    model.snapshot_sha256!==release.snapshot_sha256||evaluation.status!=='held_out_evaluation_complete'||
    evaluation.model_version!==model.version||evaluation.manifest_sha256!==model.manifest_sha256||
    evaluation.snapshot_sha256!==model.snapshot_sha256||vectors.model_version!==model.version||
    vectors.absolute_tolerance!==1e-5||vectors.relative_tolerance!==1e-5||
    !Array.isArray(vectors.cases)||vectors.cases.length!==3) throw new Error('Inconsistent forecast evaluation or parity evidence')
  const ids=Object.keys(data.trials??{}),namesModels=['RNN','Ridge','Persistence']
  if(!Array.isArray(evaluation.final_trial_ids)||evaluation.final_trial_ids.length!==3||
    new Set(evaluation.final_trial_ids).size!==3||evaluation.final_trial_ids.some(id=>!ids.includes(id))||
    !evaluation.models||Object.keys(evaluation.models).length!==3||Object.keys(evaluation.models).some(name=>!namesModels.includes(name))) {
    throw new Error('Invalid held-out evaluation coverage')
  }
  for(const report of Object.values(evaluation.models)) {
    if(report.reference_hz!==1||report.native_hz!==model.recurrent.hz||!Array.isArray(report.rows)||report.rows.length!==18||
      typeof report.score!=='number'||!Number.isFinite(report.score)||report.score<0) throw new Error('Invalid held-out metrics')
    const seen=new Set()
    for(const row of report.rows) {
      const identity=JSON.stringify([row.trial,row.gas,row.horizon_s])
      if(!ids.includes(row.trial)||!['o2','co2'].includes(row.gas)||![5,10,30].includes(row.horizon_s)||
        !Number.isSafeInteger(row.origins)||row.origins<1||seen.has(identity)||
        ['mae_pp','rmse_pp','endpoint_absolute_error_pp','native_mae_pp','normalized_mae'].some(name=>
          typeof row[name]!=='number'||!Number.isFinite(row[name])||row[name]<0)) throw new Error('Invalid held-out metric row')
      seen.add(identity)
    }
    const score=report.rows.reduce((sum,row)=>sum+row.normalized_mae,0)/report.rows.length
    if(Math.abs(score-report.score)>1e-9*Math.max(1,score)) throw new Error('Inconsistent held-out aggregation')
  }
  const recurrent=compileRecurrent(model.recurrent),ridge=compileRidge(model.ridge)
  let maximumError=0
  for(const test of vectors.cases) for(const [predictor,expected] of [
    [recurrent,test.recurrent_expected],[ridge,test.ridge_expected]]) {
    const result=predictor.predict(test.input)
    if(!Array.isArray(expected)||expected.length!==result.length||expected.some(row=>!Array.isArray(row)||row.length!==2)) throw new Error('Incomplete forecast parity evidence')
    for(let i=0;i<result.length;i++) for(let gas=0;gas<2;gas++) {
      const value=expected[i]?.[gas],error=Math.abs(result[i][gas]-value)
      if(typeof value!=='number'||!Number.isFinite(value)||error>1e-5+1e-5*Math.abs(value)) {
        throw new Error('Forecast numerical parity check failed')
      }
      maximumError=Math.max(maximumError,error)
    }
  }
  const engine=createForecastEngine(model,data,release.files)
  return Object.freeze({...engine,evaluation:()=>structuredClone(evaluation),
    verification:Object.freeze({cases:3,maximum_absolute_error:maximumError,absolute_tolerance:1e-5,relative_tolerance:1e-5})})
}

// This directory is a server constant. No request parameter can choose a file or URL.
export async function loadForecastArtifacts(directory=new URL('./artifacts/',import.meta.url)) {
  const manifestUrl=new URL('release.json',directory)
  if((await stat(manifestUrl)).size>65536) throw new Error('Oversized forecast release manifest')
  const release=JSON.parse(await readFile(manifestUrl)),files={}
  for(const [name,maximum] of Object.entries(limits)) {
    const path=new URL(name,directory)
    if((await stat(path)).size>maximum) throw new Error('Oversized forecast artifact')
    files[name]=await readFile(path)
  }
  return verifyForecastArtifacts(release,files)
}
