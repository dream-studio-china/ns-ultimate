import { useEffect } from 'react'

/** Ask the browser to confirm before losing an in-flight AI request or server write on reload/close. */
export function useBeforeUnload(active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [active])
}
