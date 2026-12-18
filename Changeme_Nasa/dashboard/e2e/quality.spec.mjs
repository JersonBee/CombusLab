import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { installEvidence, trialA } from './fixtures.mjs'

test.beforeEach(async ({ page }) => {
  page.applicationErrors = []
  page.on('pageerror', error => page.applicationErrors.push(error.message))
  await installEvidence(page)
})
test.afterEach(async ({ page }) => { expect(page.applicationErrors).toEqual([]) })

test('mixed BASS and SAFFIRE comparisons show conditions and explain why an overlay is unavailable', async ({ page }) => {
  await page.goto('/compare?' + new URLSearchParams({ a: trialA, b: 'PSI-25:B10:r11' }), { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('table', { name: 'Comparison of experimental conditions' })).toBeVisible()
  await expect(page.getByText(/A time-series overlay requires synchronized measurements from both trials/)).toBeVisible()
  await expect(page.getByRole('img', { name: 'Comparison of synchronized trial measurements' })).toHaveCount(0)
})

test('invalid chart drafts cannot replace the applied plot and inline fallback preserves measured evidence', async ({ page }) => {
  await page.route('**/functions/v1/chart-assistant', route => route.abort())
  await page.goto('/discover?experiment_id=' + encodeURIComponent(trialA), { waitUntil: 'domcontentloaded' })
  const series = page.getByRole('region', { name: 'Synchronized measurements' })
  await expect(series.getByRole('img')).toBeVisible()
  await series.getByRole('spinbutton', { name: 'From (s)', exact: true }).fill('50')
  await series.getByRole('spinbutton', { name: 'To (s)', exact: true }).fill('10')
  await series.getByRole('button', { name: 'Apply chart parameters' }).click()
  await expect(series.getByRole('alert')).toContainText('ascending')
  await expect(series.getByText('Applied chart · O2 · 0–60 s')).toBeVisible()
  await expect(series.getByRole('img')).toBeVisible()
  const assistant = page.getByRole('region', { name: 'Chart assistant', exact: true })
  await assistant.getByRole('button', { name: 'What does this chart show?' }).click()
  await expect(assistant.getByText('Readings in this window', { exact: true })).toBeVisible()
  await expect(assistant.getByText('Showing a summary calculated directly from the measurements.')).toBeVisible()
})

test('Flight Notebook exports the chosen measurement and the visitor observation', async ({ page }) => {
  await page.goto('/flight-notebook', { waitUntil: 'domcontentloaded' })
  await page.getByRole('radio').first().check()
  await page.getByRole('textbox', { name: 'My notes (optional)' }).fill('Check the documented airflow first.')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download evidence note (.md)' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('flight-notebook-saffire.md')
  const text = await readFile(await download.path(), 'utf8')
  expect(text).toContain('Check the documented airflow first.')
  expect(text).toContain('SAFFIRE')
  expect(text).toContain('https://ntrs.nasa.gov/')
})

test('Data Lab downloads conditions without turning a bound or missing value into a measurement', async ({ page }) => {
  await page.goto('/data-lab?experiment_id=PSI-25%3AB10%3Ar11', { waitUntil: 'domcontentloaded' })
  const promise = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download conditions (CSV)', exact: true }).click()
  const download = await promise
  const text = await readFile(await download.path(), 'utf8')
  expect(text).toContain('"carbon_monoxide_final",,"950","ppm"')
  await expect(page.getByRole('button', { name: 'Apply export parameters' })).toHaveCount(0)
})

test('resource details handle missing investigations and retry a failed catalog read', async ({ page }) => {
  await page.goto('/resources/PSI-999', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Investigation not found.', { exact: true })).toBeVisible()
  let attempt = 0
  await page.route('**/api/catalog?view=evidence', async route => {
    if (++attempt === 1) return route.fulfill({ status: 503, json: { error: 'Evidence temporarily unavailable' } })
    await route.fallback()
  })
  await page.goto('/discover', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('alert')).toContainText('Evidence temporarily unavailable')
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByText('Page 1 · 4 matching trials')).toBeVisible()
})

test('the public copilot reports a server error and can accept a new question', async ({ page }) => {
  await page.route('**/api/assistant/chat', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await page.goto('/ranking', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Open assistant', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Explain this chart')
  await dialog.getByRole('button', { name: 'Send question' }).click()
  await expect(dialog.getByRole('alert')).toContainText('I could not process your question')
  await dialog.getByRole('textbox').fill('Which NASA sources are available?')
  await expect(dialog.getByRole('button', { name: 'Send question' })).toBeEnabled()
})
