import { createContext, useContext, useEffect } from 'react'

export interface WriteLockValue {
  locked: boolean
  begin: () => () => void
}

export const WriteLockContext = createContext<WriteLockValue>({ locked: false, begin: () => () => {} })

/** Hold the workspace navigation lock while a server mutation is in flight or unresolved. */
export function useWriteLock(active: boolean): void {
  const { begin } = useContext(WriteLockContext)
  useEffect(() => {
    if (!active) return
    return begin()
  }, [active, begin])
}
