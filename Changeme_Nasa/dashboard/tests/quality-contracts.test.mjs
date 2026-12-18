import { expect, it } from 'vitest'
import { assertFiniteRows } from '../../../quality/contracts.mjs'

it.each([NaN, Infinity, -Infinity])('does not let JSON silently turn invalid number %s into missing evidence', value => {
  expect(() => assertFiniteRows([{ experiment_id: 'test', o2: value }])).toThrow('Nonfinite scientific value in o2')
})

it('preserves zeros, signed instrument baselines, nulls and exact bigint strings', () => {
  const rows = [{ epoch_ms: '9007199254740993', o2: 0, co2: -.01, pressure: null }]
  expect(() => assertFiniteRows(rows)).not.toThrow()
  expect(JSON.parse(JSON.stringify(rows))).toEqual(rows)
})
