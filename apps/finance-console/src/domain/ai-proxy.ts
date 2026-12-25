export const OPEN_CODE_GO_PROXY_PREFIX = '/api/finance-ai/opencode'
export const OPEN_CODE_GO_PROXY_TARGET = 'https://opencode.ai'
export const OPEN_CODE_GO_UPSTREAM_BASE = '/inference/go'

export function rewriteOpenCodeGoProxyPath(path: string): string {
  if (path === OPEN_CODE_GO_PROXY_PREFIX) return OPEN_CODE_GO_UPSTREAM_BASE
  if (!path.startsWith(`${OPEN_CODE_GO_PROXY_PREFIX}/`)) return path
  return `${OPEN_CODE_GO_UPSTREAM_BASE}${path.slice(OPEN_CODE_GO_PROXY_PREFIX.length)}`
}
