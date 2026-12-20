import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

const steps = [
  { title: 'NASA source files', text: 'PSI publishes the original experiment files, versions and references.' },
  { title: 'Prepare and validate', text: 'Python checks trial IDs, source hashes, units, duplicates and clock alignment.' },
  { title: 'Integrate the records', text: 'Validated tables and documented conditions are stored in PostgreSQL. Missing values remain explicit.' },
  { title: 'Select evidence', text: 'The scientific API retrieves the selected trial, channel, time window or scenario evidence.' },
  { title: 'Explore the results', text: 'Charts use measured values. Comparisons and relevance scores use the documented conditions.' },
  { title: 'Ask the copilot', text: 'The server retrieves evidence and calculates summaries. AI helps order supported explanations and NASA citations accompany the answer.' },
]

export function DataJourney() {
  const { hash } = useLocation()
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (hash === '#data-journey') {
      section.current?.scrollIntoView({ block: 'start' })
      section.current?.focus({ preventScroll: true })
    }
  }, [hash])

  return <section ref={section} id="data-journey" tabIndex={-1} aria-labelledby="data-journey-title"
    className="svg-black-panel space-y-5 p-4 md:p-7 scroll-mt-20">
    <h2 className="svg-section-heading" id="data-journey-title">From NASA files to your chart</h2>
    <p>Follow how published experiments become the evidence you explore in CombusLab.</p>
    <ol className="data-journey">
      {steps.map(({ title, text }, index) => <li key={title} className="svg-subpanel p-4 space-y-2">
        <span className="journey-border-glint" aria-hidden="true" />
        <span className="journey-step-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
        <h3 className="font-semibold">{title}</h3><p className="text-sm">{text}</p>
      </li>)}
    </ol>
    <div className="grid gap-4 md:grid-cols-3">
      <div><h3 className="font-semibold">Integrated trial records</h3>
        <p>SAFFIRE-I, II and III supply time series where calibrated readings are available. BASS and BASS-II supply trial metadata and reported conditions.</p></div>
      <div><h3 className="font-semibold">Partial ACME coverage</h3>
        <p>CLD Flame supplies counts grouped by test day and test type. These counts have their own chart and source table.</p></div>
      <div><h3 className="font-semibold">External research</h3>
        <p>Resources also links to FLEX, SPICE, SAME, SoFIE and other ACME investigations. Follow their NASA links for datasets beyond the integrated catalog.</p></div>
    </div>
    <p className="text-sm text-muted">The copilot shares public catalog evidence in a five-minute server cache.
      Gas readings are retrieved for the requested window. Each trial's gas clock starts at its first calibrated record.
      Flight Notebook labels the published image sequence separately.</p>
    <div className="flex flex-wrap gap-4">
      <a className="resource-link" href="https://www.nasa.gov/physical-sciences-informatics-psi/psi-investigations-by-research-area/">NASA PSI investigation index</a>
      <a className="resource-link" href="https://ntrs.nasa.gov/">NASA technical reports</a>
    </div>
  </section>
}
