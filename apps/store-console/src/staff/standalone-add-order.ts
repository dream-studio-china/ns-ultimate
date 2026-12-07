export const STANDALONE_ADD_ORDER_VIEW = 'add-order'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface StandaloneAddOrderRoute {
  counterUuid: string | null
}

/** Returns null when the current URL is not the standalone add-order entry. */
export function standaloneAddOrderRoute(search: string): StandaloneAddOrderRoute | null {
  const params = new URLSearchParams(search)
  if (params.get('view') !== STANDALONE_ADD_ORDER_VIEW) return null
  const counterUuid = params.get('counter')?.trim() ?? ''
  return { counterUuid: uuidPattern.test(counterUuid) ? counterUuid : null }
}

/** The add-order entry stays on the Store Console origin so it can reuse the staff session. */
export function standaloneAddOrderUrl(counterUuid: string, base = window.location.href): string {
  const id = counterUuid.trim()
  if (!uuidPattern.test(id)) throw new Error('invalid counter UUID')
  const url = new URL(base)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid Store Console URL')
  url.search = ''
  url.hash = ''
  url.searchParams.set('view', STANDALONE_ADD_ORDER_VIEW)
  url.searchParams.set('counter', id)
  return url.toString()
}
