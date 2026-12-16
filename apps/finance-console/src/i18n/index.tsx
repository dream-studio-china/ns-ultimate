import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { zhCN } from './zh-CN'
import { en } from './en'
import { LOCALE_KEY, browserStorage, safeRead, safeWrite } from '../domain/storage'

export type MessageKey = keyof typeof zhCN
export type Locale = 'zh-CN' | 'en'
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

export const translate = (locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string => {
  const table = locale === 'en' ? en : zhCN
  const fallback = locale === 'en' ? zhCN[key] : undefined
  let text: string = table[key] ?? fallback ?? String(key)
  if (vars) {
    for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
  }
  return text
}

const initialLocale = (): Locale => {
  const stored = safeRead(browserStorage(), LOCALE_KEY)
  return stored === 'en' ? 'en' : 'zh-CN'
}

interface I18nValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: Translate
}

const Context = createContext<I18nValue>({ locale: 'zh-CN', setLocale: () => {}, t: (key, vars) => translate('zh-CN', key, vars) })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, updateLocale] = useState<Locale>(initialLocale)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
  const setLocale = useCallback((next: Locale) => {
    updateLocale(next)
    if (typeof document !== 'undefined') document.documentElement.lang = next
    safeWrite(browserStorage(), LOCALE_KEY, next)
  }, [])
  const t = useCallback<Translate>((key, vars) => translate(locale, key, vars), [locale])
  return <Context.Provider value={{ locale, setLocale, t }}>{children}</Context.Provider>
}

export const useI18n = () => useContext(Context)
