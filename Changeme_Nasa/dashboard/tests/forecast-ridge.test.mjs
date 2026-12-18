import { it, expect } from 'vitest'
import { compileRidge } from '../../server/modules/forecast/ridge.mjs'

const artifact = () => {
  const coefficients=Array(60*60).fill(0)
  for(let output=0;output<60;output++) {
    coefficients[output*60]=2
    coefficients[output*60+59]=3
  }
  return {schema:'combuslab-ridge-v1',alpha:1,features:60,output_steps:30,
    residual_last:true,coefficients,intercept:Array(60).fill(.5)}
}
it('computes a known affine reference and adds the correct last gas residual',()=>{
  const history=Array.from({length:30},()=>[1,4])
  history[29]=[7,2]
  const result=compileRidge(artifact()).predict(history)
  expect(result).toHaveLength(30)
  expect(result.every(row=>row[0]===15.5&&row[1]===10.5)).toBe(true)
})
it('keeps weights private and history unchanged across independent calls',()=>{
  const source=artifact(),history=Array.from({length:30},()=>[1,2]),before=structuredClone(history)
  const model=compileRidge(source),expected=model.predict(history)
  source.coefficients.fill(90)
  model.predict(Array.from({length:30},()=>[-5,7]))
  expect(model.predict(history)).toEqual(expected)
  expect(history).toEqual(before)
})
it('rejects malformed or nonfinite coefficients and incompatible shapes',()=>{
  for (const mutate of [a=>a.coefficients.pop(),a=>{a.coefficients[2]=NaN},
    a=>{a.features=59},a=>{a.output_steps=5},a=>{a.alpha=0},a=>{a.extra=true}]) {
    const a=artifact();mutate(a);expect(()=>compileRidge(a)).toThrow()
  }
  const model=compileRidge(artifact())
  expect(()=>model.predict(Array(30))).toThrow()
  expect(()=>model.predict(Array.from({length:30},()=>[1,Infinity]))).toThrow()
  expect(()=>model.predict(Array.from({length:29},()=>[1,2]))).toThrow()
})
