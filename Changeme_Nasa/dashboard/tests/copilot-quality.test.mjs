import { expect, it } from 'vitest'
import { chartObservations, readExplanation, summarizeChart } from '../../../supabase/functions/chart-assistant/evidence.ts'
import { answerChat, validateSelection } from '../../../supabase/functions/chart-assistant/chat.ts'
import { isSeriesWindowValid } from '../src/seriesSelection.ts'
import { scenarioError, scenarios } from '../../../supabase/functions/_shared/scenarios.ts'

const series = { units: [{ channel: 'o2', unit: '%' }], rows: [{ time_s: 0, o2: 0 }, { time_s: 1, o2: null }, { time_s: 2, o2: -0.1 }], time_reference: 'first_calibrated_record', truncated: false }
it.each([
  { units: [{ channel: 'o2', unit: '%' }, { channel: 'o2', unit: 'ppm' }] },
  { units: [{ channel: 'o2', unit: 'unknown' }] },
  { rows: [{ time_s: 2, o2: 1 }, { time_s: 1, o2: 2 }] },
  { rows: [{ time_s: 1, o2: 1 }, { time_s: 1, o2: 2 }] },
  { time_reference: 'unknown' },
])('refuses ambiguous units or clocks instead of explaining apparently valid values: %j', mutation => {
  expect(summarizeChart({ ...series, ...mutation }, 'o2')).toBeNull()
})
it('retains zero, signed baselines and missing rows and forces scientific caveats for model selections', () => {
  const summary = summarizeChart(series, 'o2')
  expect(summary.evidence).toMatchObject({ first: 0, last: -0.1, missing: 1, valid: 2 })
  const observations = chartObservations(summary.evidence)
  const reply = readExplanation('{"observations":["overview"],"answer":"This proves a fire is safe"}', observations, [])
  expect(reply.answer).toContain(observations.gaps)
  expect(reply.answer).toContain(observations.limits)
  expect(reply.answer).not.toContain('proves')
})
it('rejects injected evidence IDs, even when a provider supplies a plausible citation', () => {
  expect(() => validateSelection('{"evidenceIds":["invented"],"source":"https://www.nasa.gov"}', [{ id: 'E1' }])).toThrow()
})
it.each(['0x10', '0b10', '', ' ', 'Infinity', 'NaN'])('uses the API decimal contract for chart bounds: %s', from_s => {
  expect(isSeriesWindowValid({ from_s, to_s: '30' })).toBe(false)
})
it.each([{ gravity: 'unknown' }, { objective: 'unknown' }, { material: 'x'.repeat(121) }])('rejects invalid shared-link criteria: %j', mutation => {
  expect(scenarioError({ ...scenarios.spacecraft, ...mutation })).not.toBe('')
})
