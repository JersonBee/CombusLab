import { describe, it, expect } from 'vitest'
import { compileRecurrent } from '../../server/modules/forecast/runtime.mjs'

// Independent PyTorch 2.14.1 CPU references observed in the Colab notebook.
// Synthetic weights only; these are never scientific predictions.
const references = {
  GRU: {
    zero: [[-.10153046995401382,-.07018876820802689],[-.038847073912620544,-.007505383342504501],[-.007505383342504501,.02383631095290184]],
    ramp: [[.8102904558181763,.8867786526679993],[.8966000080108643,.9730882048606873],[.9397547841072083,1.0162429809570312]],
    signed: [[-.2975878119468689,.2304663211107254],[-.24147957563400269,.2865745723247528],[-.21342545747756958,.3146286904811859]],
  },
  LSTM: {
    zero: [[-.10140363872051239,-.07027819007635117],[-.03915274143218994,-.008027303032577038],[-.008027303032577038,.023098142817616463]],
    ramp: [[.8248655200004578,.8931799530982971],[.8948275446891785,.963141918182373],[.929808497428894,.9981229305267334]],
    signed: [[-.29944896697998047,.2300707995891571],[-.24040943384170532,.28911036252975464],[-.21088966727256775,.3186301290988922]],
  },
}
const tensor = (n, parameter) => Array.from({length:n}, (_, i) => {
  // Match each float32 operation in the reference generator.
  const f = Math.fround
  return f(f(f(f(i % 11) * f(.03)) - f(.15)) + f(parameter * .01))
})
function artifact(kind = 'GRU') {
  const width = (kind === 'GRU' ? 3 : 4) * 2
  return {schema:'combuslab-recurrent-v1',kind,hidden:2,history_s:30,hz:1,
    output_steps:30,residual_last:true,weights:{
      input:tensor(width*2,0),recurrent:tensor(width*2,1),
      input_bias:tensor(width,2),recurrent_bias:tensor(width,3),
      head:tensor(120,4),head_bias:tensor(60,5),
    }}
}
const history = name => Array.from({length:30}, (_, i) => name === 'zero' ? [0,0] :
  name === 'signed' ? [Math.fround(-.2),Math.fround(.3)] :
  [0,1].map(j => Math.fround(Math.fround((i*2+j)/30)-1)))

describe.each(['GRU','LSTM'])('%s portable runtime', kind => {
  it.each(['zero','ramp','signed'])('matches independent PyTorch %s vectors', name => {
    const result = compileRecurrent(artifact(kind)).predict(history(name))
    expect(result).toHaveLength(30)
    for (const [k, index] of [0,1,29].entries()) {
      for (let gas=0;gas<2;gas++) expect(Math.abs(result[index][gas]-references[kind][name][k][gas])).toBeLessThan(1e-6)
    }
  })
  it('isolates state, input and compiled weights across calls', () => {
    const source = artifact(kind), input = history('ramp'), before = structuredClone(input)
    const model = compileRecurrent(source), expected = model.predict(input)
    source.weights.head.fill(500)
    model.predict(history('signed'))
    expect(model.predict(input)).toEqual(expected)
    expect(input).toEqual(before)
  })
  it('rejects incomplete or nonfinite observations', () => {
    const model = compileRecurrent(artifact(kind))
    expect(() => model.predict(history('zero').slice(1))).toThrow()
    const input = history('zero'); input[12][0] = NaN
    expect(() => model.predict(input)).toThrow()
    input[12] = [0]
    expect(() => model.predict(input)).toThrow()
  })
})

it('rejects incompatible and corrupted model artifacts', () => {
  for (const mutation of [a=>{a.kind='RNN'},a=>{a.hz=2},a=>{a.output_steps=10},
    a=>{a.hidden=65},a=>{a.extra=true},a=>{a.weights.head.pop()},
    a=>{a.weights.input[0]=Infinity},a=>{a.residual_last=false}]) {
    const a = artifact(); mutation(a)
    expect(() => compileRecurrent(a)).toThrow()
  }
})
