// Synthetic test-only weights and measurements; never a NASA release or public forecast.
export function forecastFixture(hz=1) {
  const recurrent={schema:'combuslab-recurrent-v1',kind:'GRU',hidden:1,history_s:30,hz,
    output_steps:30*hz,residual_last:true,weights:{input:Array(6).fill(0),recurrent:Array(3).fill(0),
      input_bias:Array(3).fill(0),recurrent_bias:Array(3).fill(0),head:Array(60*hz).fill(0),head_bias:Array(60*hz).fill(0)}}
  const model={schema:'combuslab-forecast-model-v1',version:'test-only-model',manifest_sha256:'a'.repeat(64),snapshot_sha256:'b'.repeat(64),recurrent,
    preprocessing:{input_dtype:'float32',channels:['o2','co2'],mean:[0,0],scale:[1,1],training_ids:Array.from({length:10},(_,i)=>`dev-${i}`)},
    ridge:{schema:'combuslab-ridge-v1',alpha:1,features:60*hz,output_steps:30*hz,
      residual_last:true,coefficients:Array(60*hz*60*hz).fill(0),intercept:Array(60*hz).fill(0)}}
  const data={schema:'combuslab-forecast-data-v1',model_version:model.version,manifest_sha256:model.manifest_sha256,snapshot_sha256:model.snapshot_sha256,
    hz,channels:['o2','co2'],units:{o2:'%',co2:'%'},trials:Object.fromEntries([1,2,3].map(k=>[
      `final-${k}`,{metadata:{experiment_id:`final-${k}`,role:'final',campaign:'Synthetic fixture',
        coverage:[5,10,30].map(horizon_s=>({hz,history_s:30,horizon_s,eligible_origins:71-horizon_s,first_origin_s:30,last_origin_s:100-horizon_s})),
        source_doi:'10.0000/test-fixture',source_url:'https://psi.nasa.gov/'},
        values:Array.from({length:100*hz},(_,i)=>[k*100+Math.floor(i/hz),-Math.floor(i/hz)]),
        reference_1hz:Array.from({length:100},(_,i)=>[k*100+i,-i])}]))}
  return {model,data}
}
