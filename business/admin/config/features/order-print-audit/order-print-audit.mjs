export const statuses = [
  { key: 'all', label: 'All orders', mark: '≡' },
  { key: 'matched', label: 'Confirmed match', mark: '✓' },
  { key: 'review', label: 'Needs review', mark: '?' },
  { key: 'missing', label: 'Underprint', mark: '−' },
  { key: 'extra', label: 'Overprint', mark: '+' },
  { key: 'none', label: 'No print recorded', mark: '·' }
]

export const statusInfo = Object.fromEntries(statuses.map(status => [status.key, status]))

export const issueLabels = {
  wrong_output: 'Printed to the wrong destination',
  short_output: 'Confirmed copies are short',
  output_limit: 'Output exceeded the ticket limit',
  request_failed: 'Dispatch failed before a job was created',
  job_missing: 'Request has no matching printer job',
  current_rule_gap: 'Current rules suggest missing requests',
  unlinked_job: 'Job cannot be attributed to a single request',
  unconfirmed_job: 'Provider has not confirmed output',
  request_in_flight: 'Waiting for job dispatch'
}

export const eventLabels = { confirmed: 'Order confirmed', paid: 'Payment succeeded', accepted: 'Store accepted', manual: 'Manual print' }
export const jobLabels = { submitting: 'Submitting', submitted: 'Submitted', printed: 'Printed', failed: 'Failed', unknown: 'Unknown' }
export const requestLabels = { pending: 'Queued', dispatching: 'Dispatching', processed: 'Processed', failed: 'Failed' }
export const kindLabels = { receipt: 'Receipt', label: 'Label' }

const rank = { extra: 0, missing: 1, review: 2, matched: 3, none: 4 }

export function summarize(rows) {
  const counts = Object.fromEntries(statuses.map(({ key }) => [key, 0]))
  counts.all = rows.length
  for (const { audit } of rows) counts[audit.status]++
  return counts
}

export function sortRows(rows, status) {
  if (status !== 'all') return rows.filter(row => row.audit.status === status)
  return [...rows].sort((a, b) => rank[a.audit.status] - rank[b.audit.status])
}
