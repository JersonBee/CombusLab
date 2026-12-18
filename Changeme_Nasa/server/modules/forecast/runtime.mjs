// Portable, single-layer PyTorch GRU/LSTM inference. No native/ML dependencies.
// Inputs/outputs are normalized; the API owns canonical data and preprocessing.
const schema = 'combuslab-recurrent-v1'
const keys = ['schema', 'kind', 'hidden', 'history_s', 'hz', 'output_steps', 'residual_last', 'weights']
const weightKeys = ['input', 'recurrent', 'input_bias', 'recurrent_bias', 'head', 'head_bias']

function exactKeys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== allowed.length || Object.keys(value).some(k => !allowed.includes(k))) {
    throw new TypeError('Unsupported recurrent artifact fields')
  }
}

function vector(value, length) {
  if (!Array.isArray(value) || value.length !== length || value.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
    throw new TypeError('Invalid recurrent artifact tensor')
  }
  return Float64Array.from(value)
}

const sigmoid = x => x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x))

export function compileRecurrent(artifact) {
  exactKeys(artifact, keys)
  const { kind, hidden: size, history_s: history, hz, output_steps: steps } = artifact
  if (artifact.schema !== schema || !['GRU', 'LSTM'].includes(kind) ||
      !Number.isInteger(size) || size < 1 || size > 64 || ![30, 60].includes(history) ||
      ![1, 5].includes(hz) || steps !== 30 * hz || artifact.residual_last !== true) {
    throw new TypeError('Unsupported recurrent architecture')
  }
  exactKeys(artifact.weights, weightKeys)
  const gates = kind === 'GRU' ? 3 : 4
  const width = gates * size
  const outputs = steps * 2
  const w = artifact.weights
  const input = vector(w.input, width * 2)
  const recurrent = vector(w.recurrent, width * size)
  const inputBias = vector(w.input_bias, width)
  const recurrentBias = vector(w.recurrent_bias, width)
  const head = vector(w.head, outputs * size)
  const headBias = vector(w.head_bias, outputs)
  const info = Object.freeze({ schema, kind, hidden: size, history_s: history, hz,
    output_steps: steps, parameters: input.length + recurrent.length + inputBias.length +
      recurrentBias.length + head.length + headBias.length })

  return Object.freeze({ info, predict(observed) {
    if (!Array.isArray(observed) || observed.length !== history * hz || observed.some(row =>
      !Array.isArray(row) || row.length !== 2 || row.some(x => typeof x !== 'number' || !Number.isFinite(x)))) {
      throw new TypeError('Invalid recurrent history shape or values')
    }
    // State belongs to one window, never another trial/request.
    let state = new Float64Array(size)
    let next = new Float64Array(size)
    const cell = new Float64Array(size)
    const xi = new Float64Array(width)
    const hh = new Float64Array(width)
    for (const row of observed) {
      for (let g = 0; g < width; g++) {
        xi[g] = inputBias[g] + input[g * 2] * row[0] + input[g * 2 + 1] * row[1]
        let sum = recurrentBias[g]
        for (let j = 0; j < size; j++) sum += recurrent[g * size + j] * state[j]
        hh[g] = sum
      }
      for (let j = 0; j < size; j++) {
        if (kind === 'GRU') {
          // PyTorch r,z,n gate order; reset acts on recurrent affine term, including bias.
          const r = sigmoid(xi[j] + hh[j])
          const z = sigmoid(xi[size + j] + hh[size + j])
          const n = Math.tanh(xi[2 * size + j] + r * hh[2 * size + j])
          next[j] = (1 - z) * n + z * state[j]
        } else {
          // PyTorch i,f,g,o gate order, no projections/bidirectionality/extra layers.
          const i = sigmoid(xi[j] + hh[j])
          const f = sigmoid(xi[size + j] + hh[size + j])
          const g = Math.tanh(xi[2 * size + j] + hh[2 * size + j])
          const o = sigmoid(xi[3 * size + j] + hh[3 * size + j])
          cell[j] = f * cell[j] + i * g
          next[j] = o * Math.tanh(cell[j])
        }
      }
      ;[state, next] = [next, state]
    }
    const last = observed.at(-1)
    const predicted = Array.from({ length: steps }, () => [0, 0])
    for (let k = 0; k < outputs; k++) {
      let sum = headBias[k] + last[k % 2]
      for (let j = 0; j < size; j++) sum += head[k * size + j] * state[j]
      if (!Number.isFinite(sum)) throw new RangeError('Nonfinite recurrent output')
      predicted[Math.floor(k / 2)][k % 2] = sum
    }
    return predicted
  } })
}
