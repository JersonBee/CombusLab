import { test, expect } from '@playwright/test'
import { loadForecastArtifacts } from '../../server/modules/forecast/artifacts.mjs'
import { parseChatRequest } from '../../../supabase/functions/chart-assistant/chatRequest.ts'
import { answerChat } from '../../../supabase/functions/chart-assistant/chat.ts'
import { installEvidence } from './fixtures.mjs'

// Include cold Edge startup and lazy route loading on the development laptop.
// API latency is measured separately; this timeout is not its response budget.
test.setTimeout(180000)

let engine
test.beforeAll(async () => { engine = await loadForecastArtifacts() })
test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => console.error('Forecast page error:', error.message))
  page.on('response', response => { if (response.status() >= 400) console.error('Forecast page response:', response.status(), response.url()) })
  await installEvidence(page)
  await page.route('**/api/forecast', async route => {
    const request = route.request()
    await route.fulfill({ json: request.method() === 'GET' ? { ...engine.options(), evaluation: engine.evaluation() } : engine.generate(request.postDataJSON()) })
  })
})

test('Discover opens Forecast Lab; draft changes apply only on Generate and reset clears results', async ({ page }) => {
  await page.goto('/discover')
  await expect(page.getByRole('heading', { name: 'Discover', exact: true })).toBeVisible({ timeout: 90000 })
  await expect(page.getByRole('link', { name: 'Explore Forecast Lab' })).toBeVisible()
  await page.getByRole('link', { name: 'Explore Forecast Lab' }).click()
  await expect(page.getByRole('heading', { name: 'Forecast Lab', exact: true })).toBeVisible()
  const requests = []
  page.on('request', request => { if (request.url().endsWith('/api/forecast') && request.method() === 'POST') requests.push(request.postDataJSON()) })
  const origin = page.getByLabel('Forecast origin (elapsed s)'), horizon = page.getByRole('combobox', { name: 'Horizon', exact: true })
  const initialOrigin = Number(await origin.inputValue())
  await expect(page.getByRole('region', { name: 'Applied forecast results' })).toHaveCount(0)
  expect(requests).toHaveLength(0)
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  const applied = page.getByRole('region', { name: 'Applied forecast results' })
  await expect(applied).toContainText(`origin ${initialOrigin} s · horizon 10 s`)
  const firstErrors = await applied.getByRole('table').first().innerText()
  await origin.fill(String(initialOrigin + 20))
  await horizon.selectOption('30')
  await page.getByLabel('Plot channel').selectOption('co2')
  await expect(page.getByText('Changes pending. Generate to apply this window and plot channel.')).toBeVisible()
  await expect(applied).toContainText(`origin ${initialOrigin} s · horizon 10 s`)
  await expect(applied.getByRole('heading')).toContainText('Oxygen')
  expect(requests).toHaveLength(1)
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(applied).toContainText(`origin ${initialOrigin + 20} s · horizon 30 s`)
  await expect(applied.getByRole('heading')).toContainText('Carbon dioxide')
  expect(requests[1]).toEqual({ ...requests[0], origin_s: initialOrigin + 20, horizon_s: 30 })
  expect(await applied.getByRole('table').first().innerText()).not.toBe(firstErrors)
  await page.screenshot({ path: test.info().outputPath('forecast-lab.png'), fullPage: true })
  await page.getByText('Inspect the forecast values', { exact: true }).click()
  await expect(applied.getByRole('table').nth(1).locator('tbody tr')).toHaveCount(30)
  await page.getByRole('button', { name: 'Reset chart', exact: true }).click()
  await expect(applied).toHaveCount(0)
  await expect(origin).toHaveValue(String(initialOrigin))
  await expect(horizon).toHaveValue('10')
  await expect(page.getByLabel('Plot channel')).toHaveValue('o2')
})

test('inconsistent evaluation is blocked and retry recovers without showing unchecked scores', async ({ page }) => {
  let corrupt = true
  await page.route('**/api/forecast', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const value = { ...engine.options(), evaluation: structuredClone(engine.evaluation()) }
    if (corrupt) value.evaluation.common_origins++
    await route.fulfill({ json: value })
  })
  await page.goto('/forecast-lab')
  await expect(page.getByRole('alert')).toContainText('origin total is inconsistent')
  await expect(page.getByRole('region', { name: 'Held-out evaluation' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generate forecast', exact: true })).toHaveCount(0)
  corrupt = false
  await page.getByRole('button', { name: 'Retry loading the model', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Held-out evaluation' })).toContainText('2,100')
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Applied forecast results' })).toBeVisible()
})

test('reset during generation invalidates a late response', async ({ page }) => {
  await page.goto('/forecast-lab')
  await expect(page.getByRole('button', { name: 'Generate forecast', exact: true })).toBeEnabled()
  let complete
  const blocked = new Promise(resolve => { complete = resolve })
  let received
  const started = new Promise(resolve => { received = resolve })
  await page.route('**/api/forecast', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const result = engine.generate(route.request().postDataJSON())
    received()
    await blocked
    await route.fulfill({ json: result }).catch(() => {})
  })
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await started
  await page.getByRole('button', { name: 'Reset chart', exact: true }).click()
  complete()
  await expect(page.getByText('Your next few seconds go here', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Applied forecast results' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generate forecast', exact: true })).toBeEnabled()
})

test('malformed nested copilot replies cannot crash the page and a new question recovers', async ({ page }) => {
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const valid={status:'ANSWERED',answer:'Verified recovery.',evidence:[],citations:[],subjects:['PSI-100:S1:r2'],relatedExperiments:[],relatedDatasets:[]}
  let malformed=true
  await page.route('**/api/assistant/chat',route=>route.fulfill({json:malformed?{...valid,citations:[null]}:valid}))
  await page.goto('/forecast-lab')
  await page.getByRole('button',{name:'Open assistant',exact:true}).click()
  await page.getByLabel('Ask the assistant',{exact:true}).fill('Explain this forecast.')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  const conversation=page.getByRole('log',{name:'Conversation'})
  await expect(conversation.getByRole('alert')).toContainText('Please try again')
  malformed=false
  await page.getByLabel('Ask the assistant',{exact:true}).fill('Try again.')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  await expect(conversation).toContainText('Verified recovery.')
  expect(errors).toEqual([])
})

test('regenerating a forecast keeps old answers visible but excludes their conversation scope', async ({ page }) => {
  const payloads=[]
  await page.route('**/api/assistant/chat',route=>{
    const input=route.request().postDataJSON();payloads.push(input)
    return route.fulfill({json:{status:'ANSWERED',answer:'Verified selection.',evidence:[],citations:[],
      subjects:[input.context.forecast.trial],relatedExperiments:[],relatedDatasets:[]}})
  })
  await page.goto('/forecast-lab')
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toBeVisible()
  await page.getByRole('button',{name:'Open assistant',exact:true}).click()
  await page.getByLabel('Ask the assistant',{exact:true}).fill('Which model performed best overall?')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  await expect(page.getByRole('log',{name:'Conversation'})).toContainText('Verified selection.')
  await page.getByRole('button',{name:'Minimize chat',exact:true}).click()
  await page.getByRole('combobox',{name:'Horizon',exact:true}).selectOption('30')
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toContainText('horizon 30 s')
  await page.getByRole('button',{name:'Restore assistant',exact:true}).click()
  await expect(page.getByRole('log',{name:'Conversation'})).toContainText('Answer from an earlier applied selection')
  await page.getByLabel('Ask the assistant',{exact:true}).fill('And CO2?')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  await expect.poll(()=>payloads.length).toBe(2)
  expect(payloads[1].conversationHistory).toEqual([])
})

test('failed generation preserves the previous applied chart and its labels', async ({ page }) => {
  await page.goto('/forecast-lab')
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  const applied = page.getByRole('region', { name: 'Applied forecast results' })
  await expect(applied).toBeVisible()
  const before = await applied.innerText()
  await page.route('**/api/forecast', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 422, json: { error: { message: 'This window contains missing gas measurements.' } } }) : route.fallback())
  await page.getByLabel('Plot channel').selectOption('co2')
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('The previous applied forecast is still shown.')
  expect(await applied.innerText()).toBe(before)
})

test('offline metadata loading can retry and generate without reloading the page',async({page})=>{
  let offline=true
  await page.route('**/api/forecast',route=>offline?route.abort('internetdisconnected'):route.fallback())
  await page.goto('/forecast-lab')
  await expect(page.getByRole('alert')).toContainText('Check your connection and retry.')
  offline=false
  await page.getByRole('button',{name:'Retry loading the model',exact:true}).click()
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('applying another horizon cancels an old copilot answer and permits a fresh question',async({page})=>{
  let release,received
  const blocked=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{received=resolve})
  let calls=0
  await page.route('**/api/assistant/chat',async route=>{
    const input=route.request().postDataJSON(),first=++calls===1
    if(first){received();await blocked}
    await route.fulfill({json:{status:'ANSWERED',answer:first?'Obsolete horizon explanation.':'Current horizon explanation.',
      evidence:[],citations:[],subjects:[input.context.forecast.trial],relatedExperiments:[],relatedDatasets:[]}}).catch(()=>{})
  })
  await page.goto('/forecast-lab')
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toBeVisible()
  await page.getByRole('button',{name:'Open assistant',exact:true}).click()
  await page.getByLabel('Ask the assistant',{exact:true}).fill('Explain this forecast.')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  await started
  await page.getByRole('button',{name:'Minimize chat',exact:true}).click()
  await page.getByRole('combobox',{name:'Horizon',exact:true}).selectOption('30')
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toContainText('horizon 30 s')
  release()
  await page.getByRole('button',{name:'Restore assistant',exact:true}).click()
  await page.getByLabel('Ask the assistant',{exact:true}).fill('Explain the current forecast.')
  await page.getByRole('button',{name:'Send question',exact:true}).click()
  const conversation=page.getByRole('log',{name:'Conversation'})
  await expect(conversation).toContainText('Current horizon explanation.')
  await expect(conversation).not.toContainText('Obsolete horizon explanation.')
})

test('long gas follow-ups preserve overall scope and explicit window/overall switches',async({page})=>{
  await page.route('**/api/assistant/chat',async route=>{
    const input=parseChatRequest(route.request().postDataJSON())
    expect(input.conversationHistory.length).toBeLessThanOrEqual(4)
    const reply=await answerChat(input,async(endpoint,params)=>endpoint==='forecast-summary'
      ? {...engine.options(),evaluation:engine.evaluation()}
      : engine.generate({trial:params.trial,origin_s:Number(params.origin_s),horizon_s:Number(params.horizon_s),model_version:params.model_version}),async()=>null)
    await route.fulfill({json:reply})
  })
  await page.goto('/forecast-lab')
  await page.getByRole('button',{name:'Generate forecast',exact:true}).click()
  await expect(page.getByRole('region',{name:'Applied forecast results'})).toBeVisible()
  await page.getByRole('button',{name:'Open assistant',exact:true}).click()
  const questions=[['Explain this window.','Applied window:'],['And overall?','held-out normalized MAE'],
    ...Array.from({length:5},()=>['And CO2?','held-out normalized MAE']),
    ['And this window?','Applied window:'],['And overall?','held-out normalized MAE'],['And O2?','held-out normalized MAE']]
  const turns=page.getByRole('log',{name:'Conversation'}).locator('.assistant-chat-turn')
  for(const [index,[question,expected]] of questions.entries()){
    await page.getByLabel('Ask the assistant',{exact:true}).fill(question)
    await page.getByRole('button',{name:'Send question',exact:true}).click()
    await expect(turns).toHaveCount(index+1)
    await expect(turns.last()).toContainText(expected)
  }
})

test('an outdated model can reload verified metadata and generate again without a page refresh', async ({ page }) => {
  await page.goto('/forecast-lab')
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  const applied = page.getByRole('region', { name: 'Applied forecast results' })
  await expect(applied).toBeVisible()
  let rejectOnce = true
  await page.route('**/api/forecast', async route => {
    if (route.request().method() === 'POST' && rejectOnce) {
      rejectOnce = false
      return route.fulfill({ status: 409, json: { error: { code: 'MODEL_VERSION_MISMATCH',
        message: 'Reload the available model version before generating.' } } })
    }
    return route.fallback()
  })
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Reload the available model version')
  await page.getByRole('button', { name: 'Reload model and trials', exact: true }).click()
  await expect(applied).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generate forecast', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(applied).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('copilot follows applied parameters; chart reset and conversation deletion remain independent', async ({ page }) => {
  const contexts = []
  await page.route('**/api/assistant/chat', async route => {
    const input = parseChatRequest(route.request().postDataJSON())
    contexts.push(input.context)
    const reply = await answerChat(input, async (endpoint, params) => {
      if (endpoint !== 'forecast') throw new Error('Unexpected evidence request')
      return engine.generate({ trial: params.trial, origin_s: Number(params.origin_s),
        horizon_s: Number(params.horizon_s), model_version: params.model_version })
    }, async () => null)
    await route.fulfill({ json: reply })
  })
  await page.goto('/forecast-lab')
  await page.getByRole('button', { name: 'Generate forecast', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Applied forecast results' })).toBeVisible()
  await page.getByRole('button', { name: 'Open assistant', exact: true }).click()
  await page.getByLabel('Ask the assistant', { exact: true }).fill('Explain this forecast.')
  await page.getByRole('button', { name: 'Send question', exact: true }).click()
  const conversation = page.getByRole('log', { name: 'Conversation' })
  await expect(conversation).toContainText('Three reserved trials')
  await page.getByRole('button', { name: 'Minimize chat', exact: true }).click()
  await page.getByRole('combobox', { name: 'Horizon', exact: true }).selectOption('30')
  await page.getByRole('button', { name: 'Restore assistant', exact: true }).click()
  await page.getByLabel('Ask the assistant', { exact: true }).fill('Compare its errors.')
  await page.getByRole('button', { name: 'Send question', exact: true }).click()
  await expect(conversation.locator('.assistant-chat-turn')).toHaveCount(2)
  await expect(conversation.locator('.assistant-chat-turn').last()).toContainText('endpoint absolute error')
  expect(contexts[1].forecast).toEqual(contexts[0].forecast)
  await page.getByRole('button', { name: 'Clear conversation and close chat', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Applied forecast results' })).toBeVisible()
  await page.getByRole('button', { name: 'Open assistant', exact: true }).click()
  await expect(conversation.locator('.assistant-chat-turn')).toHaveCount(0)
  await page.getByLabel('Ask the assistant', { exact: true }).fill('Explain this forecast.')
  await page.getByRole('button', { name: 'Send question', exact: true }).click()
  await expect(conversation).toContainText('Three reserved trials')
  await page.getByRole('button', { name: 'Minimize chat', exact: true }).click()
  await page.getByRole('button', { name: 'Reset chart', exact: true }).click()
  await page.getByRole('button', { name: 'Restore assistant', exact: true }).click()
  await expect(conversation.locator('.assistant-chat-turn')).toHaveCount(1)
  await expect(conversation).toContainText('Answer from an earlier applied selection')
  await page.getByLabel('Ask the assistant', { exact: true }).fill('Explain this forecast again.')
  await page.getByRole('button', { name: 'Send question', exact: true }).click()
  await expect(conversation).toContainText('Generate a forecast first')
  expect(contexts.at(-1).forecast).toBeUndefined()
})
