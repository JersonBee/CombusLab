export type ForecastSelection = {
  trial: string
  origin_s: number
  horizon_s: 5 | 10 | 30
  model_version: string
}
export type ForecastDraft = { trial: string; origin_s: string; horizon_s: string }

export function parseForecastDraft(draft: ForecastDraft, version: string, allowedTrials: string[]):
  { ok: true; selection: ForecastSelection } | { ok: false; error: string } {
  if (!allowedTrials.includes(draft.trial)) return { ok: false, error: 'Choose one of the reserved SAFFIRE trials.' }
  if (!/^\d+$/.test(draft.origin_s.trim()) || !Number.isSafeInteger(Number(draft.origin_s))) {
    return { ok: false, error: 'Use a nonnegative whole number of elapsed seconds.' }
  }
  if (!['5', '10', '30'].includes(draft.horizon_s)) return { ok: false, error: 'Choose a 5, 10 or 30 second horizon.' }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(version)) return { ok: false, error: 'Load a verified model version first.' }
  return { ok: true, selection: { trial: draft.trial, origin_s: Number(draft.origin_s),
    horizon_s: Number(draft.horizon_s) as 5 | 10 | 30, model_version: version } }
}
export function sameForecastSelection(a: ForecastSelection | null, b: ForecastSelection | null) {
  return a !== null && b !== null && a.trial === b.trial && a.origin_s === b.origin_s &&
    a.horizon_s === b.horizon_s && a.model_version === b.model_version
}

export type ForecastState<T extends { selection: ForecastSelection }> = {
  draft: ForecastDraft
  applied: ForecastSelection | null
  result: T | null
  pending: { token: number; selection: ForecastSelection } | null
  token: number
  error: string | null
}
export type ForecastAction<T extends { selection: ForecastSelection }> =
  | { type: 'edit'; draft: ForecastDraft }
  | { type: 'start'; token: number; selection: ForecastSelection }
  | { type: 'resolve'; token: number; result: T }
  | { type: 'reject'; token: number; error: string }
  | { type: 'reset'; token: number; defaults: ForecastDraft }

export function initialForecastState<T extends { selection: ForecastSelection }>(defaults: ForecastDraft): ForecastState<T> {
  return { draft: { ...defaults }, applied: null, result: null, pending: null, token: 0, error: null }
}

export function reduceForecastState<T extends { selection: ForecastSelection }>(state: ForecastState<T>, action: ForecastAction<T>): ForecastState<T> {
  if (action.type === 'edit') return { ...state, draft: { ...action.draft } }
  if (action.type === 'reset') {
    return action.token > state.token ? { ...initialForecastState<T>(action.defaults), token: action.token } : state
  }
  if (action.type === 'start') {
    if (action.token <= state.token) return state
    return { ...state, token: action.token, pending: { token: action.token, selection: { ...action.selection } }, error: null }
  }
  // An old success/failure cannot overwrite a newer generation or restore a reset graph.
  if (!state.pending || action.token !== state.pending.token) return state
  if (action.type === 'reject') return { ...state, pending: null, error: action.error }
  if (!sameForecastSelection(action.result.selection, state.pending.selection)) {
    return { ...state, pending: null, error: 'The forecast response did not match the requested parameters.' }
  }
  return { ...state, pending: null, error: null, result: action.result, applied: { ...state.pending.selection } }
}
