import { it, expect } from 'vitest'
import { readChatReply, conversationHistoryFor } from '../src/assistantConversation.ts'
import { emptyReply } from '../../../supabase/functions/chart-assistant/chat.ts'

const source={id:'nasa',title:'NASA PSI',url:'https://psi.nasa.gov/physci/repo/data/investigations/PSI-100'}
const valid=()=>({...emptyReply('ANSWERED'),subjects:['PSI-100:S1:r2'],citations:[{...source}],
  evidence:[{id:'F1',kind:'Measured data',text:'Verified test evidence.',citations:[{...source}]}]})

it('accepts complete evidence and every canonical empty reply status',()=>{
  const reply=valid();expect(readChatReply(reply)).toBe(reply)
  for(const status of ['ANSWERED','ERROR','OUT_OF_SCOPE','INSUFFICIENT_EVIDENCE']) expect(readChatReply(emptyReply(status))?.status).toBe(status)
})
it.each([
  ['null citation',v=>{v.citations=[null]}],
  ['null card',v=>{v.evidence=[null]}],
  ['missing nested citations',v=>{v.evidence[0].citations=null}],
  ['invalid subject',v=>{v.subjects=[{}]}],
  ['conflicting source',v=>{v.evidence[0].citations[0].url='https://www.nasa.gov/'}],
  ['unlisted source',v=>{v.evidence[0].citations[0].id='other'}],
  ['duplicate source',v=>{v.citations.push({...source})}],
  ['duplicate card',v=>{v.evidence.push(structuredClone(v.evidence[0]))}],
  ['unsafe source',v=>{v.citations[0].url='javascript:alert(1)'}],
  ['object answer',v=>{v.answer={text:'invalid'}}],
])('rejects malformed replies before rendering: %s',(_,mutate)=>{
  const reply=valid();mutate(reply);expect(readChatReply(reply)).toBeNull()
})
const turn=(question,contextKey='current')=>({question,contextKey,reply:valid()})
it('does not reuse previous selections or unsuccessful replies as conversation context',()=>{
  expect(conversationHistoryFor([turn('Old overall question','old'),{...turn('Failure'),reply:emptyReply('ERROR')},turn('Current question')],'current',true))
    .toEqual([{question:'Current question',subjects:['PSI-100:S1:r2']}])
})
it('keeps the overall anchor after more than four gas follow-ups within the request limit',()=>{
  const turns=[turn('Which model performed best overall?'),...Array.from({length:6},(_,i)=>turn(i%2?'And O2?':'And CO2?'))]
  const history=conversationHistoryFor(turns,'current',true)
  expect(history).toHaveLength(4);expect(history[0].question).toBe('Which model performed best overall?')
  expect(history.slice(1).map(t=>t.question)).toEqual(turns.slice(-3).map(t=>t.question))
})
it('uses the latest explicit window scope instead of restoring an older overall anchor',()=>{
  const turns=[turn('Best overall?'),turn('And this window?'),...Array.from({length:6},()=>turn('And CO2?'))]
  expect(conversationHistoryFor(turns,'current',true)[0].question).toBe('And this window?')
})
it('keeps an explicit overall scope introduced as a continuation',()=>{
  const turns=[turn('Explain this window.'),turn('And overall?'),...Array.from({length:6},()=>turn('And CO2?'))]
  expect(conversationHistoryFor(turns,'current',true)[0].question).toBe('And overall?')
})
