import { hasSafeSource, messages, type ChatReply, type Citation } from '../../../supabase/functions/chart-assistant/chatContract'

export type ConversationTurn = { question: string; reply: ChatReply; contextKey: string }
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
const kinds = ['Experimental evidence', 'Measured data', 'Derived calculation', 'Comparison', 'Interpretation', 'Missing information']
function citation(value: unknown): value is Citation {
  const item = record(value)
  return !!item && typeof item.id === 'string' && !!item.id && typeof item.title === 'string' && hasSafeSource(item.url) &&
    ['experimentId', 'investigationId', 'datasetId', 'href'].every(key => item[key] === undefined || typeof item[key] === 'string')
}

// A successful HTTP response still needs a complete renderable evidence contract.
export function readChatReply(value: unknown): ChatReply | null {
  const reply = record(value)
  if (!reply || typeof reply.status !== 'string' || !Object.hasOwn(messages, reply.status) || typeof reply.answer !== 'string' ||
    !strings(reply.subjects) || !strings(reply.relatedExperiments) || !strings(reply.relatedDatasets) ||
    (reply.provider !== undefined && typeof reply.provider !== 'string') ||
    !Array.isArray(reply.citations) || !reply.citations.every(citation) || !Array.isArray(reply.evidence)) return null
  const sources = new Map(reply.citations.map(item => [item.id, item]))
  if (sources.size !== reply.citations.length) return null
  const cards = new Set<string>()
  for (const raw of reply.evidence) {
    const card = record(raw)
    if (!card || typeof card.id !== 'string' || !card.id || cards.has(card.id) ||
      typeof card.kind !== 'string' || !kinds.includes(card.kind) || typeof card.text !== 'string' ||
      !Array.isArray(card.citations) || !card.citations.every(citation)) return null
    for (const source of card.citations) {
      const listed = sources.get(source.id)
      if (!listed || ['title', 'url', 'experimentId', 'investigationId', 'datasetId', 'href']
        .some(key => listed[key as keyof Citation] !== source[key as keyof Citation])) return null
    }
    cards.add(card.id)
  }
  return value as ChatReply
}

export function conversationHistoryFor(turns: ConversationTurn[], contextKey: string, forecast: boolean) {
  const candidates = turns.filter(turn => turn.contextKey === contextKey && turn.reply.status === 'ANSWERED' && turn.reply.subjects.length)
    .map(turn => ({ question: turn.question.slice(0, 300), subjects: turn.reply.subjects }))
  if (!forecast || candidates.length <= 4) return candidates.slice(-4)
  // Preserve the question establishing overall/window scope across long gas follow-ups.
  const continuation = /^(?:and\b|y\b|what about\b|how about\b|que hay de\b)/
  const window = /\b(this|current|applied|single) (forecast|window|plot|chart)\b/
  const overall = /\b(overall|global|aggregate)\b|\ball (?:three )?(?:reserved )?trials\b|\bheld[- ]out\b/
  const anchor = candidates.map(turn => {
    const text = turn.question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/^[¿¡]+/, '')
    return !continuation.test(text) || window.test(text) || overall.test(text)
  }).lastIndexOf(true)
  return anchor >= 0 && anchor < candidates.length - 4 ? [candidates[anchor], ...candidates.slice(-3)] : candidates.slice(-4)
}
