import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

export function useAppliedFilters<T extends Record<string, string>>(defaults: T, prefix = '') {
  const [params, setParams] = useSearchParams()
  const applied = Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
    [key, params.get(prefix + key) ?? value])) as T
  const snapshot = JSON.stringify(applied)
  const [draft, setDraft] = useState(applied)
  useEffect(() => { setDraft(JSON.parse(snapshot)) }, [snapshot])

  function apply(values: T, extra: Record<string, string> = {}) {
    setDraft(values)
    setParams(previous => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries({ ...values, ...extra })) {
        const name = Object.hasOwn(defaults, key) ? prefix + key : key
        if (value === defaults[key] || (!Object.hasOwn(defaults, key) && value === '')) next.delete(name)
        else next.set(name, value)
      }
      return next
    })
  }

  return { applied, draft, setDraft, apply, pending: snapshot !== JSON.stringify(draft), reset: () => apply(defaults) }
}
