// Portable Ridge reference. Normalized inputs follow the frozen preprocessing contract.
export function compileRidge(artifact) {
  const keys=['schema','alpha','features','output_steps','residual_last','coefficients','intercept']
  if (!artifact || typeof artifact!=='object' || Array.isArray(artifact) ||
      Object.keys(artifact).length!==keys.length || Object.keys(artifact).some(k=>!keys.includes(k))) {
    throw new TypeError('Unsupported Ridge artifact fields')
  }
  const {features,output_steps:steps,alpha}=artifact
  const hz=steps/30
  if (artifact.schema!=='combuslab-ridge-v1' || ![1,5].includes(hz) ||
      ![30,60].includes(features/(2*hz)) || !Number.isFinite(alpha) || alpha<=0 ||
      artifact.residual_last!==true) throw new TypeError('Unsupported Ridge architecture')
  const tensor=(data,length)=>{
    if(!Array.isArray(data)||data.length!==length||Array.from(data).some(x=>typeof x!=='number'||!Number.isFinite(x))) {
      throw new TypeError('Invalid Ridge coefficients')
    }
    return Float64Array.from(data)
  }
  const coefficients=tensor(artifact.coefficients,features*steps*2)
  const intercept=tensor(artifact.intercept,steps*2)
  return Object.freeze({predict(observed){
    if (!Array.isArray(observed)||observed.length!==features/2||Array.from(observed).some(row=>
      !Array.isArray(row)||row.length!==2||Array.from(row).some(x=>typeof x!=='number'||!Number.isFinite(x)))) {
      throw new TypeError('Invalid Ridge history')
    }
    const flat=observed.flat(),last=observed.at(-1)
    return Array.from({length:steps},(_,step)=>[0,1].map(gas=>{
      const output=step*2+gas
      let sum=intercept[output]+last[gas]
      for(let feature=0;feature<features;feature++) sum+=coefficients[output*features+feature]*flat[feature]
      if(!Number.isFinite(sum)) throw new RangeError('Nonfinite Ridge output')
      return sum
    }))
  }})
}
