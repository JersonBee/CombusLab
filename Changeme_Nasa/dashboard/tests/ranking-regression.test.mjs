import { describe, expect, it } from 'vitest'
import { rankStudies, rankTrial, summarizeScenario } from '../src/scientificEvidence'
import { scenarioError, scenarios } from '../../../supabase/functions/_shared/scenarios'
import { records } from '../e2e/fixtures.mjs'

const empty = { gravity: '', oxygen: '', pressure: '', airflow: '', material: '', objective: '' }
const byId = (scenario, id = 'PSI-98') => rankStudies(records, scenario).find(study => study.id === id)

describe('ranking sensitivity to applied parameters', () => {
  it.each([
    ['airflow', '20', '40'], ['oxygen', '21', '40'], ['material', 'SIBAL', 'unmatched fabric'],
    ['gravity', 'microgravity', 'lunar'], ['objective', 'spread', 'soot'],
  ])('changes the expected score when %s crosses a known match', (field, match, mismatch) => {
    expect(byId({ ...empty, [field]: match }).score).toBe(100)
    expect(byId({ ...empty, [field]: mismatch }).score).toBe(0)
  })

  it.each([['airflow', '22', '22.01'], ['oxygen', '23', '23.01']])(
    'keeps inclusive tolerance boundaries for %s', (field, inside, outside) => {
      const base = records[0]
      expect(rankTrial(base, { ...empty, [field]: inside }).score).toBe(100)
      expect(rankTrial(base, { ...empty, [field]: outside }).score).toBe(0)
    },
  )

  it('updates the representative trial even when the best score stays the same', () => {
    const first = byId({ ...empty, airflow: '20' })
    const second = byId({ ...empty, airflow: '35' })
    expect([first.score, second.score]).toEqual([100, 100])
    expect(first.best.trial.experiment_id).toBe('PSI-98:S1:r2')
    expect(second.best.trial.experiment_id).toBe('PSI-98:S2:r3')
  })

  it('changes study order when the best matching study changes', () => {
    const first = rankStudies(records, { ...empty, airflow: '20' })
    const second = rankStudies(records, { ...empty, airflow: '30' })
    expect(first[0].id).toBe('PSI-98')
    expect(second[0].id).toBe('PSI-100')
  })

  it('keeps coverage constant while recalculating scenario matches', () => {
    const first = byId({ ...empty, airflow: '20' })
    const second = byId({ ...empty, airflow: '40' })
    expect(first.matching).toBe(1)
    expect(second.matching).toBe(0)
    expect(first.quantitative).toBe(2)
    expect(second.quantitative).toBe(2)
  })

  it('counts zero as a selected numeric criterion and a valid recorded airflow', () => {
    expect(byId({ ...empty, airflow: '0' }, 'PSI-25').score).toBe(100)
    expect(byId({ ...empty, oxygen: '0' }).score).toBe(0)
    expect(byId({ ...empty, pressure: '0' }).best.criteria[0].status).toBe('missing')
  })

  it('reconstructs the equal-weight example with a missing denominator criterion', () => {
    const result = rankTrial(records[0], { ...empty, gravity: 'lunar', objective: 'spread', oxygen: '21', pressure: '10.2' })
    expect(result.matches).toBe(2)
    expect(result.criteria).toHaveLength(4)
    expect(result.score).toBe(50)
  })

  it('reports pressure gaps consistently in ranking and safety coverage', () => {
    for (const pressure of ['5', '20']) {
      const value = { ...empty, pressure }
      expect(byId(value).score).toBe(0)
      expect(summarizeScenario(records, value)).toEqual([
        { label: 'Total pressure', match: 0, different: 0, missing: 4 },
      ])
    }
  })

  it('returns a finite unscored result when all criteria are empty', () => {
    const result = byId(empty)
    expect(result.score).toBe(0)
    expect(result.best.criteria).toEqual([])
    expect(result.matching).toBe(0)
  })

  it.each(['-1', 'Infinity', 'NaN', '101', ' '])('rejects invalid oxygen input %s before applying', oxygen => {
    expect(scenarioError({ ...scenarios.spacecraft, oxygen })).not.toBe('')
  })

  it.each(['0', '21.25', '100', ''])('supports valid oxygen input %s', oxygen => {
    expect(scenarioError({ ...scenarios.spacecraft, oxygen })).toBe('')
  })
})

