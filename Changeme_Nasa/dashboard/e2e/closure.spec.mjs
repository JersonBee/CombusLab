import { test, expect } from '@playwright/test'
import { installEvidence, trialA, trialB } from './fixtures.mjs'

test.beforeEach(async ({ page }) => { await installEvidence(page) })

for (const [field, label, match, miss, select] of [
  ['airflow', 'Airflow (cm/s)', '20', '80', false],
  ['oxygen', 'Ambient O₂ (%)', '21', '80', false],
  ['material', 'Material / fuel', 'SIBAL', 'missing-material', false],
  ['gravity', 'Gravity', 'microgravity', 'lunar', true],
  ['objective', 'Safety question', 'spread', 'soot', true],
]) {
  test(`ranking ${field} changes table and canvas only after Apply`, async ({ page }) => {
    test.setTimeout(180000)
    await page.goto('/ranking?' + new URLSearchParams({ gravity: '', objective: '', [field]: match }))
    await page.getByText('View chart data', { exact: true }).first().press('Enter')
    const table = page.getByRole('table', { name: 'Best trial relevance (%) by investigation', includeHidden: true })
    const plot = page.getByRole('img', { name: 'Best trial relevance (%) by investigation' })
    const form = page.getByRole('form', { name: 'Scenario evaluation' })
    await expect(table.getByRole('row', { name: /SAFFIRE-I 100/, includeHidden: true })).toHaveCount(1)
    const pixels = await plot.evaluate(canvas => canvas.toDataURL())
    const control = select ? form.getByRole('combobox', { name: label, exact: true }) : form.getByLabel(label, { exact: true })
    if (select) await control.selectOption(miss)
    else await control.fill(miss)
    await expect(table.getByRole('row', { name: /SAFFIRE-I 100/, includeHidden: true })).toHaveCount(1)
    expect(await plot.evaluate(canvas => canvas.toDataURL())).toBe(pixels)
    await form.getByRole('button', { name: 'Rank studies', exact: true }).click()
    await expect(table.getByRole('row', { name: /SAFFIRE-I 0/, includeHidden: true })).toHaveCount(1)
    await expect.poll(() => plot.evaluate(canvas => canvas.toDataURL())).not.toBe(pixels)
    await expect(page.getByRole('note')).toContainText('not a safety rating')
  })
}

test('ambiguous concentration units cannot generate a graph or invite a copilot explanation', async ({ page }) => {
  await page.route('**/api/series?**', route => route.fulfill({ json: {
    rows: [{ time_s: 0, o2: 20 }], units: [{ channel: 'o2', unit: '%' }, { channel: 'o2', unit: 'ppm' }],
    source: { url: 'https://psi.nasa.gov' }, time_reference: 'first_calibrated_record', truncated: false,
  } }))
  await page.goto('/discover?experiment_id=' + encodeURIComponent(trialA))
  const region = page.getByRole('region', { name: 'Synchronized measurements' })
  await expect(region.getByText('No readings with documented units in this window.')).toBeVisible()
  await expect(region.getByRole('img')).toHaveCount(0)
  await expect(region.getByRole('region', { name: 'Chart assistant', exact: true })).toHaveCount(0)
})

test('a stalled scientific read times out visibly and a retry recovers without stale data', async ({ page }) => {
  await page.clock.install()
  let first = true
  await page.route('**/api/series?**', async route => {
    if (first) { first = false; return } // Leave the request unresolved until the client aborts.
    await route.fallback()
  })
  await page.goto('/discover?experiment_id=' + encodeURIComponent(trialA))
  const region = page.getByRole('region', { name: 'Synchronized measurements' })
  await expect(region.getByText('Loading NASA records…')).toBeVisible()
  await page.clock.fastForward(15001)
  await expect(region.getByRole('alert')).toContainText('took too long')
  await expect(region.getByRole('img')).toHaveCount(0)
  await region.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(region.getByRole('img')).toBeVisible()
})

for (const query of ['oxygen=101', 'gravity=unknown', 'objective=unknown']) {
  test(`invalid shared ranking criteria cannot render a score: ${query}`, async ({ page }) => {
    await page.goto('/ranking?' + query)
    await expect(page.getByText('The applied URL criteria are invalid.', { exact: false })).toBeVisible()
    await expect(page.getByRole('img', { name: 'Best trial relevance (%) by investigation' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Reset evaluation', exact: true }).click()
    await expect(page.getByRole('img', { name: 'Best trial relevance (%) by investigation' })).toBeVisible()
  })
}

for (const [path, params, reset] of [
  ['/compare', { a: trialA, b: trialB }, 'Reset chart'],
  ['/data-lab', { experiment_id: trialA }, 'Reset export parameters'],
]) {
  test(`invalid URL numeric notation is disclosed and reset repairs ${path}`, async ({ page }) => {
    test.setTimeout(180000)
    await page.goto(path + '?' + new URLSearchParams({ ...params, from_s: '0x10', to_s: '30' }))
    // Wait for the selected trial's controls, rather than timing the cold page
    // bootstrap as though it were a scientific API response.
    await expect(page.getByRole('heading', { name: path === '/compare' ? 'Compare synchronized series' : 'Synchronized time-series export', exact: true })).toBeVisible({ timeout: 90000 })
    await expect(page.getByRole('alert').filter({ hasText: 'parameters in the URL. Showing the default' })).toBeVisible()
    await expect(page.getByText(/(?:Applied chart|Export selection) · O2 · 0–60 s/, { exact: false })).toBeVisible()
    await page.getByRole('button', { name: reset, exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'parameters in the URL. Showing the default' })).toHaveCount(0)
    expect(new URL(page.url()).searchParams.has('from_s')).toBe(false)
  })
}
