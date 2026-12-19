// Compare live provider-backed evidence with the verified local reference.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { loadForecastArtifacts } from '../Changeme_Nasa/server/modules/forecast/artifacts.mjs'
import { answerChat, emptyReply, parseChatRequest } from '../Changeme_Nasa/server/generated/assistant-evidence.mjs'

const endpoint=new URL(process.argv[2]??'https://combuslab.vercel.app/api/assistant/chat')
assert(!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash,'Use an endpoint without credentials or query parameters')
assert(endpoint.protocol==='https:'||['localhost','127.0.0.1'].includes(endpoint.hostname),'Use HTTPS or loopback')
const output=process.argv[3]??'quality-results/forecast-copilot.json'
const engine=await loadForecastArtifacts(),options=engine.options(),trial=options.trials[0]
const forecast={trial:trial.id,origin_s:trial.coverage.find(row=>row.horizon_s===30).first_origin_s,
  horizon_s:10,model_version:options.model_version,channel:'o2'}
const history=[]
const cases=[
  {name:'applied oxygen forecast',message:'Explain this forecast and its errors.'},
  {name:'carbon dioxide follow-up',message:'And CO₂?'},
  {name:'overall assessment',message:'Which model performed best overall?'},
  {name:'overall carbon dioxide follow-up',message:'And CO₂?'},
  {name:'overall oxygen follow-up',message:'And O₂?'},
  {name:'both gases in the applied window',message:'Compare both gases in this window.'},
  {name:'switch back to overall as a continuation',message:'And overall?'},
  {name:'carbon dioxide retains the switched overall scope',message:'And CO₂?'},
  {name:'explicit applied trial',message:`Explain the forecast for ${forecast.trial.toLowerCase()}.`},
  {name:'unsupported physical target',message:'Predict temperature in this forecast.'},
  {name:'reset does not reuse conversation data',message:'Explain this forecast.',reset:true},
  {name:'client arrays are rejected',message:'Explain this forecast.',invalid:true},
]
const jsonCopy=value=>JSON.parse(JSON.stringify(value))
async function read(endpoint,params) {
  if(endpoint==='forecast-summary') return jsonCopy({...engine.options(),evaluation:engine.evaluation()})
  assert.equal(endpoint,'forecast')
  return jsonCopy(engine.generate({trial:params.trial,origin_s:Number(params.origin_s),
    horizon_s:Number(params.horizon_s),model_version:params.model_version}))
}
const results=[]
for(const test of cases) {
  const raw={message:test.message,context:{currentPage:'/forecast-lab',
    ...(!test.reset?{forecast:{...forecast,...(test.invalid?{values:[[0,0]]}:{})}}:{})},
    conversationHistory:history.slice(-4)}
  const parsed=parseChatRequest(raw)
  const expected=parsed?await answerChat(parsed,read,async()=>null):emptyReply('ERROR')
  assert(test.invalid||expected.status!=='ERROR','Local reference could not verify its source')
  const started=performance.now()
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json',Origin:'https://combuslab.vercel.app'},
    body:JSON.stringify({...raw,mode:'chat'})})
  const actual=await response.json(),elapsed_ms=performance.now()-started
  assert.equal(response.status,test.invalid?400:200,test.name)
  assert.equal(actual.status,expected.status,test.name)
  assert.equal(actual.answer,expected.answer,test.name)
  const cards=new Map(actual.evidence?.map(card=>[card.id,card]))
  assert.equal(cards.size,expected.evidence.length,test.name)
  for(const card of expected.evidence) assert.deepEqual(cards.get(card.id),card,`${test.name}: evidence changed`)
  assert.deepEqual([...(actual.subjects??[])].sort(),[...expected.subjects].sort(),test.name)
  const citations=new Map(actual.citations?.map(citation=>[citation.id,citation]))
  assert.equal(citations.size,expected.citations.length,test.name)
  for(const citation of expected.citations) assert.deepEqual(citations.get(citation.id),citation,test.name)
  if(expected.status==='ANSWERED') history.push({question:test.message,subjects:expected.subjects})
  results.push({name:test.name,http_status:response.status,status:actual.status,provider:actual.provider??null,
    evidence_cards:cards.size,citations:citations.size,elapsed_ms})
  console.log(`Verified ${test.name}: ${actual.status}`)
}
const report={observed_on:new Date().toISOString(),status:'production_copilot_verified',endpoint:String(endpoint),
  model_version:options.model_version,selection:forecast,results,
  method:'Every live evidence card, citation, answer status and subject matched the canonical local reference; provider order may differ.',
  limitations:['Provider availability and quota vary. Verified evidence remains valid when a provider is not reported.',
    'These checks cover retrospective reserved trials and do not establish predictive generalization or safety.']}
await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify({status:report.status,cases:results.length,output},null,2))
