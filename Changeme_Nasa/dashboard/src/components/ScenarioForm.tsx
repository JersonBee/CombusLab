import { useEffect, useId, useState } from 'react'
import { objectives, type Scenario } from '../scientificEvidence'
import { PendingChanges } from './AppliedParameters'
import { scenarios, scenarioLabels, scenarioError } from '../../../../supabase/functions/_shared/scenarios'
export { scenarios }

export function ScenarioForm({ value, onApply, submitLabel }: {
  value: Scenario; onApply: (scenario: Scenario) => void; submitLabel: string
}) {
  const [draft, setDraft] = useState(value)
  const appliedSnapshot = JSON.stringify(value)
  useEffect(() => { setDraft(JSON.parse(appliedSnapshot)) }, [appliedSnapshot])
  const errorId = useId()
  const invalid = scenarioError(draft)
  const pending = JSON.stringify(draft) !== JSON.stringify(value)
  const preset = Object.entries(scenarios).find(([, scenario]) =>
    Object.keys(scenario).every(key => scenario[key as keyof Scenario] === draft[key as keyof Scenario]))?.[0] ?? ''
  const applied = [
    value.objective && objectives[value.objective],
    value.gravity && value.gravity + ' gravity',
    value.oxygen !== '' && value.oxygen + '% O₂',
    value.pressure !== '' && value.pressure + ' psi',
    value.airflow !== '' && value.airflow + ' cm/s airflow',
    value.material.trim() && 'material ' + value.material.trim(),
  ].filter(Boolean)

  function reset() {
    setDraft(scenarios.spacecraft)
    onApply(scenarios.spacecraft)
  }

  return <div className="space-y-3">
    <form aria-label="Scenario evaluation" className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault()
      if (!invalid) onApply({ ...draft })
    }}>
      <label className="flex flex-col">Scenario preset
        <select className="svg-input p-2" value={preset} onChange={e => {
          const selected = scenarios[e.target.value as keyof typeof scenarios]
          if (selected) setDraft(selected)
        }}>
          <option value="" disabled>Custom scenario</option>
          {Object.entries(scenarioLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="flex flex-col">Safety question
        <select className="svg-input p-2" value={draft.objective} onChange={e => setDraft({ ...draft, objective: e.target.value as Scenario['objective'] })}>
          <option value="">Any objective</option>
          {Object.entries(objectives).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      <label className="flex flex-col">Gravity
        <select className="svg-input p-2" value={draft.gravity} onChange={e => setDraft({ ...draft, gravity: e.target.value })}>
          <option value="">Any gravity</option><option value="microgravity">Microgravity</option>
          <option value="lunar">Lunar partial gravity</option><option value="martian">Martian partial gravity</option>
          <option value="earth">Earth gravity</option>
        </select>
      </label>
      {([
        ['oxygen', 'Ambient O₂ (%)', 100], ['pressure', 'Total pressure (psi)', undefined], ['airflow', 'Airflow (cm/s)', undefined],
      ] as const).map(([field, label, max]) => (
        <label key={field} className="flex flex-col">{label}
          <input className="svg-input p-2 w-28" type="number" min="0" max={max} step="any"
            aria-describedby={errorId} value={draft[field]} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </label>
      ))}
      <label className="flex flex-col">Material / fuel
        <input className="svg-input p-2" maxLength={120} value={draft.material} onChange={e => setDraft({ ...draft, material: e.target.value })} />
      </label>
      <button type="submit" className="svg-input px-4 py-2" disabled={!!invalid}>{submitLabel}</button>
      <button type="button" className="svg-input px-4 py-2" onClick={reset}>Reset evaluation</button>
    </form>
    <p id={errorId} role={invalid ? 'alert' : undefined} className="text-sm">{invalid || 'Edit the criteria, then apply to recalculate.'}</p>
    <PendingChanges pending={pending} />
    <p aria-label="Applied scenario" className="text-sm">Applied evaluation · {applied.join(' · ') || 'No criteria selected'}</p>
  </div>
}
