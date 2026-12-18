// JSON would silently turn NaN/Infinity into null. Reject them before a snapshot
// can erase the distinction between an invalid number and a missing observation.
export function assertFiniteRows(rows) {
  for (const row of rows) {
    for (const [field, value] of Object.entries(row)) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new Error('Nonfinite scientific value in ' + field)
      }
    }
  }
}
