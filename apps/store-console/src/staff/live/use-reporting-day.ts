import { useEffect, useState } from 'react'
import { readReportingDay, REPORTING_DAY_CHANGE_EVENT } from '../reporting'

/** Read the saved reporting day and refresh when the preference changes. */
export function useReportingDay(storeUuid: string): number {
  const [reportingDay, setReportingDay] = useState(() => readReportingDay(storeUuid))
  useEffect(() => {
    const refresh = () => setReportingDay(readReportingDay(storeUuid))
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener(REPORTING_DAY_CHANGE_EVENT, refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener(REPORTING_DAY_CHANGE_EVENT, refresh)
    }
  }, [storeUuid])
  return reportingDay
}
