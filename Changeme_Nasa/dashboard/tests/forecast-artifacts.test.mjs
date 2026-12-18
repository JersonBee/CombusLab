import { it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { verifyForecastArtifacts } from '../../server/modules/forecast/artifacts.mjs'
import { forecastFixture } from './forecast-fixture.mjs'

function releaseFixture() {
  const {model,data}=forecastFixture()
  const rows=Object.keys(data.trials).flatMap(trial=>['o2','co2'].flatMap(gas=>[5,10,30].map(horizon_s=>({
    trial,gas,horizon_s,origins:1,mae_pp:0,rmse_pp:0,endpoint_absolute_error_pp:0,native_mae_pp:0,normalized_mae:0}))))
  const evaluation={status:'held_out_evaluation_complete',model_version:model.version,manifest_sha256:model.manifest_sha256,
    snapshot_sha256:model.snapshot_sha256,final_trial_ids:Object.keys(data.trials),models:Object.fromEntries(['RNN','Ridge','Persistence'].map(name=>[
      name,{reference_hz:1,native_hz:1,score:0,rows:structuredClone(rows)}]))}
  const vectors={model_version:model.version,absolute_tolerance:1e-5,relative_tolerance:1e-5,cases:Array.from({length:3},(_,k)=>({
    trial:`dev-${k}`,origin:40,input:Array.from({length:30},()=>[1,-2]),
    recurrent_expected:Array.from({length:30},()=>[1,-2]),ridge_expected:Array.from({length:30},()=>[1,-2])}))}
  const files={'model.json':Buffer.from(JSON.stringify(model)),'deployment-data.json.gz':gzipSync(JSON.stringify(data)),
    'evaluation.json':Buffer.from(JSON.stringify(evaluation)),'parity-vectors.json':Buffer.from(JSON.stringify(vectors)),
    'MODEL_CARD.md':Buffer.from('# Synthetic fixture only')}
  const release={schema:'combuslab-forecast-release-v1',model_version:model.version,manifest_sha256:model.manifest_sha256,
    snapshot_sha256:model.snapshot_sha256,files:{}}
  const resign=()=>{release.files=Object.fromEntries(Object.entries(files).map(([name,raw])=>[name,createHash('sha256').update(raw).digest('hex')]))}
  const edit=(name,mutate)=>{const value=JSON.parse(files[name]);mutate(value);files[name]=Buffer.from(JSON.stringify(value));resign()}
  resign();return {release,files,resign,edit}
}
it('requires intact release hashes and independent numerical parity before creating an engine',()=>{
  const {release,files}=releaseFixture()
  const engine=verifyForecastArtifacts(release,files)
  expect(engine.verification.maximum_absolute_error).toBe(0)
  expect(engine.generate({trial:'final-1',origin_s:40,horizon_s:5,model_version:'test-only-model'}).reference).toHaveLength(5)
})
it('rejects altered bytes, missing artifacts and unexpected file paths',()=>{
  for(const mutation of [f=>{f.files['model.json'][0]=0},f=>{delete f.files['MODEL_CARD.md']},
    f=>{f.release.files['../other.json']='a'.repeat(64)}]) {
    const f=releaseFixture();mutation(f);expect(()=>verifyForecastArtifacts(f.release,f.files)).toThrow()
  }
})
it('rejects incorrect reference vectors even when their new checksum matches',()=>{
  const f=releaseFixture();f.edit('parity-vectors.json',v=>{v.cases[0].ridge_expected[0][0]=2})
  expect(()=>verifyForecastArtifacts(f.release,f.files)).toThrow('Forecast numerical parity check failed')
})
it('rejects permissive tolerances and incomplete or inconsistent held-out evidence',()=>{
  for(const [name,mutate] of [
    ['parity-vectors.json',v=>{v.absolute_tolerance=10}],
    ['evaluation.json',v=>{v.snapshot_sha256='other'}],
    ['evaluation.json',v=>{v.models.RNN.rows.pop()}],
    ['evaluation.json',v=>{v.models.RNN.rows[0].mae_pp=-1}],
    ['evaluation.json',v=>{v.models.RNN.score=2}],
    ['evaluation.json',v=>{v.models.RNN.rows[0]=v.models.RNN.rows[1]}],
  ]) {
    const f=releaseFixture();f.edit(name,mutate);expect(()=>verifyForecastArtifacts(f.release,f.files)).toThrow()
  }
})
it('bounds decompressed scientific input size before JSON parsing',()=>{
  const f=releaseFixture()
  f.files['deployment-data.json.gz']=gzipSync(Buffer.alloc(16*1024**2+1,32));f.resign()
  expect(()=>verifyForecastArtifacts(f.release,f.files)).toThrow()
})
