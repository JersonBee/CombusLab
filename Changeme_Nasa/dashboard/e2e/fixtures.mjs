export const trialA = 'PSI-98:S1:r2'
export const trialB = 'PSI-100:S1:r2'

const base = {
  material_original: 'SIBAL', material_normalized: 'sibal',
  has_series: true, has_conditions: false, source_doi: null, repository_version: 1,
  air_velocity_cm_s: 20, oxygen_ambient_pct: 21, oxygen_ambient_status: 'reported',
  oxygen_ambient_qualifier: null, oxygen_initial_pct: 21, oxygen_initial_status: 'reported', has_co: false,
  ignition_power_w: null, burn_duration_s: null, flow_direction: 'concurrent',
  length_mm: 940, width_mm: 406, thickness_mm: null, series_channels: ['o2', 'co2'],
}
export const records = [
  { ...base, experiment_id: trialA, investigation_id: 'PSI-98', study_name: 'SAFFIRE-I', source_url: 'https://psi.nasa.gov/physci/repo/data/investigations/PSI-98' },
  { ...base, experiment_id: 'PSI-98:S2:r3', investigation_id: 'PSI-98', study_name: 'SAFFIRE-I', air_velocity_cm_s: 35,
    material_original: 'PMMA', material_normalized: 'pmma', source_url: 'https://psi.nasa.gov/physci/repo/data/investigations/PSI-98' },
  { ...base, experiment_id: trialB, investigation_id: 'PSI-100', study_name: 'SAFFIRE-III', air_velocity_cm_s: 30,
    oxygen_ambient_pct: 30, source_url: 'https://psi.nasa.gov/physci/repo/data/investigations/PSI-100' },
  { ...base, experiment_id: 'PSI-25:B10:r11', investigation_id: 'PSI-25', study_name: 'BASS-II', has_series: false,
    has_conditions: true, series_channels: [], material_original: 'PMMA', material_normalized: 'pmma',
    oxygen_ambient_pct: null, air_velocity_cm_s: 0, source_url: 'https://psi.nasa.gov/physci/repo/data/investigations/PSI-25' },
]

// Deterministic test measurements exercise the app; these fixtures are not NASA measurement downloads.
export function measurementSeries(url) {
  const id = url.searchParams.get('experiment_id')
  const start = Number(url.searchParams.get('from_s'))
  return {
    experiment_id: id, from_s: start, to_s: Number(url.searchParams.get('to_s')),
    units: [{ channel: 'o2', unit: '%' }, { channel: 'co2', unit: '%' }],
    time_unit: 's', time_reference: 'first_calibrated_record', truncated: false,
    source: { url: records.find(row => row.experiment_id === id)?.source_url, doi: null },
    rows: start >= 120 ? [] : [
      { epoch_ms: '1000', time_s: start, o2: 21 - start / 10, co2: 1 + start / 20 },
      { epoch_ms: '2000', time_s: start + 1, o2: 20 - start / 10, co2: 2 + start / 20 },
    ],
  }
}

export async function installEvidence(page) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/catalog') {
      if (url.searchParams.get('view') === 'inventory') {
        const rows = [...new Set(records.map(row => row.investigation_id))].map(id => {
          const trials = records.filter(row => row.investigation_id === id)
          return { ...trials[0], trials: trials.length, series_trials: trials.filter(row => row.has_series).length,
            conditions_trials: trials.filter(row => row.has_conditions).length, observations: 0,
            quantitative_trials: trials.filter(row => row.has_series || row.has_conditions).length }
        })
        return route.fulfill({ json: { rows } })
      }
      if (url.searchParams.get('view') === 'test-days') return route.fulfill({ json: {
        source: { url: 'https://psi.nasa.gov/physci/repo/data/investigations/PSI-21', filename: 'test-fixture.xlsx', file_version: 1 },
        rows: [{ date: '2019-01-01', test_type: 'Coflow', flames_ignited: 10 },
          { date: '2019-01-02', test_type: 'Smoke', flames_ignited: 20 }],
      } })
      return route.fulfill({ json: { rows: records, has_next: false } })
    }
    if (url.pathname === '/api/experiment') {
      const experiment = records.find(row => row.experiment_id === url.searchParams.get('experiment_id'))
      return route.fulfill({ json: { experiment: { ...experiment, saffire_filas: experiment?.has_series ? 2 : 0, cygnus_filas: 0 },
        conditions: experiment?.has_conditions ? [{ field: 'oxygen_initial_pct', value: 21, unit: '%',
          lower_bound: null, upper_bound: null, status: 'reported', source_column: 'oxygen' }] : [] } })
    }
    if (url.pathname === '/api/series') return route.fulfill({ json: measurementSeries(url) })
    if (url.pathname === '/api/export') return route.continue()
    return route.fulfill({ status: 404, json: { error: 'Unexpected test request' } })
  })
}
