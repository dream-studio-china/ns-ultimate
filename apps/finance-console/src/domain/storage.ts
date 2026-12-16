export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function browserStorage(): KeyValueStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function browserSessionStorage(): KeyValueStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function safeRead(storage: KeyValueStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function safeWrite(storage: KeyValueStorage | null, key: string, value: string): boolean {
  try {
    if (!storage) return false
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function safeRemove(storage: KeyValueStorage | null, key: string): void {
  try {
    storage?.removeItem(key)
  } catch { /* Storage may be unavailable in private or constrained browsers. */ }
}

export const STORAGE_PREFIX = 'ns-finance-console'
export const TOKEN_KEY = `${STORAGE_PREFIX}.auth.tokens`
export const LOCALE_KEY = `${STORAGE_PREFIX}.locale.v1`
export const THEME_KEY = `${STORAGE_PREFIX}.theme.v1`
export const MAPPING_PREFIX = `${STORAGE_PREFIX}.mapping.v1`
export const AI_PREFIX = `${STORAGE_PREFIX}.ai.v1`
export const PURCHASE_DRAFT_PREFIX = `${STORAGE_PREFIX}.purchase-draft.v1`
