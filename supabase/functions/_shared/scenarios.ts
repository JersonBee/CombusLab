import type { Scenario } from './scientificEvidence.ts'
import { objectives } from './scientificEvidence.ts'

export const scenarios = {
  spacecraft: { gravity: 'microgravity', oxygen: '', pressure: '', airflow: '', material: '', objective: 'spread' },
  lunar: { gravity: 'lunar', oxygen: '32', pressure: '10.2', airflow: '', material: '', objective: 'materials' },
  martian: { gravity: 'martian', oxygen: '', pressure: '', airflow: '', material: '', objective: 'extinction' },
} satisfies Record<string, Scenario>

export const scenarioLabels = { spacecraft: 'Spacecraft in microgravity', lunar: 'Lunar habitat example', martian: 'Martian habitat example' }

export function scenarioError(scenario: Scenario) {
  if (!['', 'microgravity', 'lunar', 'martian', 'earth'].includes(scenario.gravity)) return 'Select a documented gravity context.'
  if (scenario.objective !== '' && !Object.hasOwn(objectives, scenario.objective)) return 'Select a documented research objective.'
  if (scenario.material.length > 120) return 'Material must contain at most 120 characters.'
  for (const [field, label, maximum] of [
    ['oxygen', 'Ambient oxygen', 100], ['pressure', 'Total pressure', Infinity], ['airflow', 'Airflow', Infinity],
  ] as const) {
    const value = scenario[field]
    if (value !== '' && (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ||
        !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > maximum)) {
      return label + ' must be a finite, nonnegative number' + (maximum === 100 ? ' up to 100%.' : '.')
    }
  }
  return ''
}
