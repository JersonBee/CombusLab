export function PendingChanges({ pending }: { pending: boolean }) {
  return <p role="status" className="text-sm text-muted">
    {pending ? 'Changes pending. Apply to update the results. The current results use the last applied parameters.' : 'All changes applied.'}
  </p>
}
