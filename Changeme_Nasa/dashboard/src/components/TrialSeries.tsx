import { useAssistantContext } from '../assistantContext'
import { useId, useState } from 'react'
import { useAppliedFilters } from '../appliedFilters'
import { PendingChanges } from './AppliedParameters'
import { Link } from 'react-router-dom'
import type { ChartOptions } from 'chart.js'
import { Line } from 'react-chartjs-2'
import { chartColors, chartTooltip } from './Charts'
import { ChartAssistant } from './ChartAssistant'
import { RequestStatus, useReading } from './ScientificReading'
import { defaultSeriesWindow, isSeriesWindowValid } from '../seriesSelection'
import type { Series } from '../../../../supabase/functions/chart-assistant/evidence'

const channels = [
  { name: 'o2', label: 'Oxygen (O₂)', color: chartColors.cyan },
  { name: 'co2', label: 'Carbon dioxide (CO₂)', color: chartColors.orbital },
] as const

type Channel = typeof channels[number]['name']

export function TrialSeries({ id, showAssistant = false }: { id: string; showAssistant?: boolean }) {
  const errorId = useId()
  const defaults = { ...defaultSeriesWindow, channel: 'o2' }
  const { draft, setDraft, applied, apply, pending } = useAppliedFilters(defaults)
  const selection = isSeriesWindowValid(applied) && ['o2', 'co2'].includes(applied.channel) ? applied : defaults
  const invalidApplied = selection === defaults
  const interval = { from_s: selection.from_s, to_s: selection.to_s }
  const [revision, setRevision] = useState(0)
  function resetChart() {
    apply(defaults)
    setRevision(value => value + 1)
  }
  const params = new URLSearchParams({ experiment_id: id, ...interval })
  const series = useReading<Series>('/api/series?' + params)
  const data = series.data
  const available = channels.flatMap(channel => {
    const units = data?.units.filter(item => item.channel === channel.name) ?? []
    const unit = units.length === 1 && ['%', 'ppm'].includes(units[0].unit) ? units[0].unit : null
    return unit ? [{ ...channel, unit }] : []
  })
  const selected = available.find(channel => channel.name === selection.channel)
  const invalidInterval = !isSeriesWindowValid(draft)
  useAssistantContext({
    experimentId: id,
    chart: { kind: 'gas', channel: selection.channel as Channel, from: Number(interval.from_s), to: Number(interval.to_s) },
  })

  return (
    <section className="svg-subpanel min-w-0 space-y-4 p-4 md:p-5" aria-label="Synchronized measurements">
      <h2 className="svg-section-heading">Synchronized measurements</h2>
      <form className="series-window" onSubmit={event => {
        event.preventDefault()
        if (!invalidInterval) apply(draft)
      }}>
        <label className="series-window-channel flex flex-col">Channel
          <select className="svg-input p-2" value={draft.channel}
            onChange={event => setDraft({ ...draft, channel: event.target.value })}>
            {channels.map(channel => <option key={channel.name} value={channel.name}>{channel.label}</option>)}
          </select>
        </label>
        {(['from_s', 'to_s'] as const).map(field => (
          <label key={field} className="flex flex-col">{field === 'from_s' ? 'From (s)' : 'To (s)'}
            <input className="svg-input w-24 p-2" type="number" min="0" step="any" required
              aria-describedby={errorId} value={draft[field]}
              onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
          </label>
        ))}
        <button className="svg-input px-3 py-2" type="submit">Apply chart parameters</button>
        <button className="svg-input px-3 py-2" type="button" onClick={resetChart}>Reset chart</button>
      </form>
      <p className="series-window-note" id={errorId} role={invalidInterval ? 'alert' : undefined}>
        {invalidInterval ? 'Use an ascending time window of up to 60 seconds.' : 'Up to 60 seconds per window.'}
      </p>
      <PendingChanges pending={pending} />
      {invalidApplied && <p role="alert">Invalid chart parameters in the URL. Showing the default O₂ window of 0–60 s; correct the fields and apply, or reset the chart.</p>}
      <p className="text-sm">Applied chart · {selection.channel.toUpperCase()} · {interval.from_s}–{interval.to_s} s</p>
      <p className="text-sm text-muted">Gaps are missing readings, not zero. Lines connect available samples; they do not prove a continuous trend or explain its cause.</p>
      {!data ? <RequestStatus {...series} /> : (
        <>
          {selected && data.rows.some(row => Number.isFinite(row[selected.name])) ? (
            <SeriesChart label={selected.label} unit={selected.unit} color={selected.color}
              points={data.rows.map(row => ({ x: row.time_s, y: row[selected.name] }))} />
          ) : (
            <p role="status">{data.rows.length ? 'No readings with documented units in this window.' : 'No measurements in this window.'}</p>
          )}
          <p>{data.rows.length.toLocaleString('en-US')} synchronized rows · {interval.from_s}–{interval.to_s} s from the first calibrated record.
            {data.truncated && ' The response reached the row limit.'}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {data.source.url && <a className="resource-link" href={data.source.url}>NASA PSI measurement source</a>}
            {data.source.doi && <a className="resource-link" href={'https://doi.org/' + data.source.doi}>Dataset DOI</a>}
            {selected && !data.truncated && <Link className="resource-link" to={'/data-lab?' + new URLSearchParams({
              experiment_id: id, channel: selected.name, ...interval,
            })}>Export in Data Lab</Link>}
          </div>
          {showAssistant && !data.truncated && selected && data.rows.some(row => Number.isFinite(row[selected.name])) && (
            <ChartAssistant key={params.toString() + selected.name + revision} id={id}
              from={Number(interval.from_s)} to={Number(interval.to_s)} channel={selected.name}
              series={data} availableChannels={available.map(channel => channel.name)} onSelectChannel={channel => setDraft({ ...draft, channel })} />
          )}
        </>
      )}
    </section>
  )
}

function SeriesChart({ label, unit, color, points }: {
  label: string; unit: string; color: string; points: { x: number; y: number | null }[]
}) {
  const options: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    parsing: false,
    animation: false,
    plugins: { legend: { display: false }, tooltip: chartTooltip },
    scales: {
      x: { type: 'linear', title: { display: true, text: 'Elapsed time (s)', color: chartColors.text },
        ticks: { color: chartColors.muted }, grid: { color: chartColors.grid } },
      y: { title: { display: true, text: label + ' (' + unit + ')', color: chartColors.text },
        ticks: { color: chartColors.muted }, grid: { color: chartColors.grid } },
    },
  }
  return (
    <div className="h-[320px] min-w-0 md:h-[380px]">
      <Line role="img" aria-label={label + ' concentration over elapsed time'} options={options}
        data={{ datasets: [{ label: label + ' (' + unit + ')', data: points, borderColor: color,
          pointRadius: points.filter(point => point.y !== null).length === 1 ? 4 : 0,
          pointHitRadius: 5, spanGaps: false }] }} />
    </div>
  )
}
