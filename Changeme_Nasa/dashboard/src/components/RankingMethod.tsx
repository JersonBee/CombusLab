import { rankingMethod } from '../scientificEvidence'

export function RankingMethod() {
  return <><p role="note" className="text-sm text-muted">Relevance measures documented matches to your applied criteria. It is not a safety rating or a probability of fire. Missing evidence does not mean a mismatch was measured.</p><details className="svg-subpanel space-y-3 p-4">
    <summary className="cursor-pointer font-semibold">How relevance is calculated</summary>
    <p>{rankingMethod.rationale}</p>
    <p>{rankingMethod.formula} For example, 2 matches across 4 selected criteria give 50% relevance.</p>
    <p>Match means the documented value meets the selected criterion. Different means the documented value differs.
      Unavailable means the integrated catalog lacks the required value. All selected criteria remain in the denominator.</p>
    <p>Oxygen uses a tolerance of ±2 percentage points and airflow ±2 cm/s. Values within the same tolerance can produce
      the same score. The displayed percentage is rounded to the nearest integer.</p>
    <p>{rankingMethod.limits}</p>
    <p>Each investigation is represented by its highest-scoring trial. Tied trials favor quantitative coverage, then trial ID.
      Investigations with equal scores are ordered by study name and investigation ID.</p>
  </details></>
}
